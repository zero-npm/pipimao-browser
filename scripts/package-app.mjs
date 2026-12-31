import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

function inside(candidate, parent) {
  const resolved = path.resolve(candidate),
    base = path.resolve(parent);
  if (!resolved.toLowerCase().startsWith(base.toLowerCase() + path.sep))
    throw Error("Build destination is outside its release directory");
  return resolved;
}
async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
function bundleHash(root) {
  const hash = createHash("sha256");
  const visit = (relative) => {
    const absolute = path.join(root, relative);
    for (const name of fs.readdirSync(absolute).sort()) {
      const next = path.join(relative, name),
        file = path.join(root, next);
      if (fs.statSync(file).isDirectory()) visit(next);
      else hash.update(next).update(fs.readFileSync(file));
    }
  };
  visit("dist-electron");
  visit("dist-renderer");
  return hash.digest("hex").slice(0, 16);
}
export async function packageApp(root, runtime) {
  const release = path.join(root, "release");
  fs.mkdirSync(release, { recursive: true });
  const metadata = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  if (!/^\d+\.\d+\.\d+(?:[-+][a-z\d.-]+)?$/i.test(metadata.version))
    throw Error("Invalid app version");
  const expectedRuntimeHash = await fileHash(runtime),
    buildHash = bundleHash(root);
  async function matchingRuntime(output) {
    const executable = path.join(output, "皮皮猫浏览器.exe");
    return (
      fs.existsSync(executable) &&
      (await fileHash(executable)) === expectedRuntimeHash
    );
  }
  function checkedDirectory(directory, parent) {
    inside(directory, parent);
    fs.mkdirSync(directory, { recursive: true });
    inside(fs.realpathSync(directory), fs.realpathSync(parent));
    return directory;
  }
  function installBundle(output) {
    inside(fs.realpathSync(output), fs.realpathSync(release));
    const appDir = checkedDirectory(path.join(output, "resources/app"), output);
    const bundles = checkedDirectory(path.join(appDir, "bundles"), appDir);
    const bundle = inside(
      path.join(bundles, `${metadata.version}-${buildHash}`),
      bundles,
    );
    if (!fs.existsSync(bundle)) {
      const staging = checkedDirectory(
        `${bundle}.staging-${process.pid}`,
        bundles,
      );
      for (const dir of ["dist-electron", "dist-renderer"])
        fs.cpSync(
          path.join(root, dir),
          inside(path.join(staging, dir), staging),
          { recursive: true },
        );
      fs.writeFileSync(
        path.join(staging, "bundle.json"),
        JSON.stringify({ version: metadata.version, hash: buildHash }),
      );
      inside(fs.realpathSync(staging), fs.realpathSync(bundles));
      inside(bundle, bundles);
      fs.renameSync(staging, bundle);
    } else {
      inside(fs.realpathSync(bundle), fs.realpathSync(bundles));
      const existing = JSON.parse(
        fs.readFileSync(path.join(bundle, "bundle.json"), "utf8"),
      );
      if (existing.hash !== buildHash || existing.version !== metadata.version)
        throw Error("Incomplete application bundle");
    }
    const manifest = path.join(appDir, "package.json"),
      temporary = path.join(appDir, `package.json.next-${process.pid}`);
    if (fs.existsSync(manifest))
      fs.copyFileSync(manifest, path.join(appDir, "package.previous.json"));
    fs.writeFileSync(
      temporary,
      JSON.stringify({
        name: "pipimao-browser",
        productName: "皮皮猫浏览器",
        version: metadata.version,
        main: path
          .relative(appDir, path.join(bundle, "dist-electron/main.cjs"))
          .split(path.sep)
          .join("/"),
      }),
    );
    fs.renameSync(temporary, manifest);
    console.log(
      `Published ${metadata.version}: ${path.join(output, "皮皮猫浏览器.exe")} (restart to load)`,
    );
  }
  const output = checkedDirectory(
    path.join(release, "win-unpacked-latest"),
    release,
  );
  if (!(await matchingRuntime(output))) {
    if (fs.existsSync(path.join(output, "皮皮猫浏览器.exe")))
      throw Error(
        "Electron runtime changed; close the installed version before replacing its runtime",
      );
    fs.cpSync(path.dirname(runtime), output, {
      recursive: true,
      dereference: true,
    });
    fs.renameSync(
      path.join(output, "electron.exe"),
      path.join(output, "皮皮猫浏览器.exe"),
    );
  }
  installBundle(output);
  const legacy = path.join(release, "win-unpacked");
  if (fs.existsSync(legacy)) {
    inside(fs.realpathSync(legacy), fs.realpathSync(release));
    if (await matchingRuntime(legacy)) installBundle(legacy);
    else
      console.log("Legacy runtime differs; use the latest output directory.");
  }
  console.log(`Keep the entire ${path.basename(output)} folder together.`);
}
