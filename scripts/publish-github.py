"""Publish the reviewed main branch and matching Windows/Android installers together."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import requests

REPO = "zero-npm/pipimao-browser"
ORIGIN = f"https://github.com/{REPO}.git"
API = f"https://api.github.com/repos/{REPO}"
ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], encoding="utf-8").strip()


def digest(file):
    with file.open("rb") as stream:
        return "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()


def check_source(repo, version):
    require(git(repo, "remote", "get-url", "--push", "origin") == ORIGIN, "公开仓库 origin 地址不符")
    require(git(repo, "branch", "--show-current") == "main" and not git(repo, "status", "--porcelain"),
            "请先将审核后的公开源码提交到 main")
    require(json.loads(git(repo, "show", "HEAD:package.json"))["version"] == version, "公开源码版本与安装包不一致")
    if repo != ROOT:
        # These two account adapters substitute the deployment hostname in the public snapshot.
        adapters = {"src/main/account.ts", "android/app/src/main/java/cn/woodhxxy/pipimao/AccountService.java"}
        for directory in ("src", "android/app/src"):
            local = {p.relative_to(ROOT).as_posix() for p in (ROOT / directory).rglob("*") if p.is_file()}
            tracked = set(git(repo, "ls-files", directory).splitlines())
            require(local == tracked, f"{directory} 的公开源码文件列表需要同步")
            for name in sorted(local):
                data = (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
                public = (repo / name).read_bytes().replace(b"\r\n", b"\n")
                if name in adapters:
                    pattern = rb'((?:publicOrigin=|else origin=)[\x22\x27])https://[a-zA-Z0-9.-]+'
                    data = re.sub(pattern, rb'\1https://browser.example.invalid', data)
                require(data == public, "公开源码需要同步：" + name)
    return git(repo, "rev-parse", "HEAD")


def installers(version, formal):
    variant = "release" if formal else "candidate"
    directory = ROOT / "release" / ("正式安装包" if formal else "候选安装包")
    exe, apk = [directory / f"皮皮猫浏览器_{version}.{ext}" for ext in ("exe", "apk")]
    build = ROOT / "android/app/build/outputs/apk" / variant
    metadata = json.loads((build / "output-metadata.json").read_text(encoding="utf-8"))
    item, = metadata["elements"]
    require(metadata["applicationId"] == "cn.woodhxxy.pipimao" and metadata["variantName"] == variant
            and item["versionName"] == version, "APK 构建标识或版本不符")
    hashes = {f: digest(f) for f in (exe, apk)}
    require(hashes[apk] == digest(build / item["outputFile"]), "APK 与 Gradle 构建产物不一致")
    info = subprocess.check_output(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "(Get-Item -LiteralPath $env:PIPIMAO_RELEASE_EXE).VersionInfo.FileVersion"],
        env={**os.environ, "PIPIMAO_RELEASE_EXE": str(exe)}, text=True).strip()
    require(info == version, "Windows 安装包资源中的版本不符")
    return hashes


def session():
    token = os.environ.get("GH_TOKEN")
    if not token:
        result = subprocess.run(["git", "-c", "credential.interactive=false", "credential", "fill"],
            input="protocol=https\nhost=github.com\nusername=zero-npm\n\n", capture_output=True,
            text=True, check=True, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        token = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)["password"]
    client = requests.Session()
    client.headers.update(Authorization="Bearer " + token, Accept="application/vnd.github+json")
    return client


def request(client, method, url, **kwargs):
    response = client.request(method, url, timeout=(25, 600), **kwargs)
    if not response.ok:
        raise RuntimeError(f"{method} {response.status_code}: {response.text[:250]}")
    return response.json()


def publish(repo, version, formal, hashes, commit):
    tag = "v" + version
    client = session()
    git(repo, "push", "origin", "HEAD:refs/heads/main")
    ref = f"refs/tags/{tag}"
    current = git(repo, "ls-remote", "--refs", "origin", ref)
    if current:
        require(current.split()[0] == commit, "现有标签指向另一提交，不能覆盖")
    else:
        git(repo, "push", "origin", f"{commit}:{ref}")

    # The list includes drafts for the authenticated maintainer.
    url = API + "/releases?per_page=100"
    release = None
    while url and not release:
        page = client.get(url, timeout=30)
        page.raise_for_status()
        release = next((r for r in page.json() if r["tag_name"] == tag), None)
        url = page.links.get("next", {}).get("url")
    if release is None:
        kind = "正式签名安装包" if formal else "候选安装包。Windows 未使用发布证书签名，Android 使用候选构建签名。"
        checks = "\n".join(f"- `{f.name}` · SHA-256 `{value[7:]}`" for f, value in hashes.items())
        release = request(client, "POST", API + "/releases", json={
            "tag_name": tag, "target_commitish": commit, "draft": True, "name": f"皮皮猫浏览器 {version}",
            "body": kind + "\n\n请按设备选择 Windows EXE 或 Android APK。\n\n" + checks})

    for file, expected in hashes.items():
        assets = request(client, "GET", release["assets_url"])
        asset = next((a for a in assets if file.name in (a["name"], a["label"])), None)
        if asset is None:
            require(release["draft"], "已公开版本缺少资产，请核对，不覆盖历史版本")
            upload = release["upload_url"].split("{")[0]
            require(upload.startswith("https://uploads.github.com/"), "发布上传地址异常")
            print("上传", file.name, flush=True)
            with file.open("rb") as stream:
                asset = request(client, "POST", upload, params={"name": file.name, "label": file.name},
                                headers={"Content-Type": "application/octet-stream"}, data=stream)
        require(asset["state"] == "uploaded" and asset["size"] == file.stat().st_size and
                asset.get("digest") == expected, "远端文件校验失败：" + file.name)
    assets = request(client, "GET", release["assets_url"])
    require({a.get("digest") for a in assets} == set(hashes.values()) and len(assets) == 2,
            "Release 附件与本次两个安装包不一致")
    if release["draft"]:
        release = request(client, "PATCH", release["url"], json={"draft": False, "make_latest": "true"})
    print(release["html_url"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=ROOT if (ROOT / ".git").is_dir() else ROOT.parent / "pipimao-browser-public")
    parser.add_argument("--formal", action="store_true", help="发布正式签名包，默认使用候选包")
    parser.add_argument("--check", action="store_true", help="只校验本地源码、版本和安装包")
    options = parser.parse_args()
    try:
        version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
        repo = options.repo.resolve()
        commit = check_source(repo, version)
        hashes = installers(version, options.formal)
        for file, value in hashes.items():
            print(file.name, value, flush=True)
        if not options.check:
            publish(repo, version, options.formal, hashes, commit)
    except (OSError, ValueError, RuntimeError, requests.RequestException, subprocess.SubprocessError) as error:
        sys.exit(str(error))
