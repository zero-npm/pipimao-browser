export function isWebUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function normalizeNavigation(
  input: string,
  search: "bing" | "baidu" | "google" = "baidu",
  defaultScheme: "http" | "https" = "http",
): string {
  const value = input.trim();
  if (!value) throw new Error("请输入网址或搜索关键词");
  if (value.length > 8192) throw new Error("输入内容太长，请缩短后重试");
  if (/[\u0000-\u001f\u007f]/.test(value))
    throw new Error("输入内容含有无效字符");
  const local =
    /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(value);
  let target: string;
  if (/^https?:\/\//i.test(value)) target = value;
  else if (local || /^\[[\da-f:.]+\](?::\d+)?(?:[/?#]|$)/i.test(value)) target = "http://" + value;
  else if (
    /^[a-z][a-z\d+.-]*:/i.test(value) &&
    !/^[^\s/:]+\.\S+:\d+/.test(value)
  ) {
    throw new Error("目前仅支持 HTTP 和 HTTPS 网页");
  } else if (/^[^\s/]+\.[^\s/]+(?:[/?#].*)?$/.test(value))
    target = defaultScheme + "://" + value;
  else
    return (
      ({
        bing: "https://www.bing.com/search?q=",
        baidu: "https://www.baidu.com/s?wd=",
        google: "https://www.google.com/search?q=",
      }[search] || "https://www.baidu.com/s?wd=") + encodeURIComponent(value)
    );
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new Error("网址格式不正确，请检查后重试");
  }
  if (!isWebUrl(url.href) || !url.hostname)
    throw new Error("目前仅支持 HTTP 和 HTTPS 网页");
  if (url.username || url.password) throw new Error("请使用不含账号密码的网址");
  return url.href;
}

export const searchHomepages = {
  baidu: "https://www.baidu.com/",
  bing: "https://www.bing.com/",
  google: "https://www.google.com/",
} as const;
/** Script addresses are URLs; arbitrary text never becomes a search query. */
export function normalizeScriptUrl(
  input: string,
  baseUrl = "",
  search: keyof typeof searchHomepages = "baidu",
): string {
  if (typeof input !== "string" || input.length > 8192)
    throw Error("目标网址无效，最多 8192 字");
  const value = input.trim();
  if (!value) return searchHomepages[search];
  if (/[\u0000-\u001f\u007f]/.test(input)) throw Error("目标网址含有无效字符");
  let url: URL;
  try {
    if (/^(?:\/|\.\.?\/|[?#])/.test(value)) {
      if (!isWebUrl(baseUrl)) throw Error("relative-base");
      url = new URL(value, baseUrl);
    } else if (/^https?:\/\//i.test(value)) url = new URL(value);
    else if (
      /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(
        value,
      ) ||
      /^[^\s/:]+\.[^\s/]+(?::\d+)?(?:[/?#].*)?$/.test(value)
    )
      url = new URL(normalizeNavigation(value, search, "https"));
    else throw Error("address-only");
  } catch (error) {
    if ((error as Error).message === "relative-base")
      throw Error("相对网址需要先打开一个 HTTP 或 HTTPS 网页");
    throw Error(
      "请输入 HTTP/HTTPS 网址、域名或以 /、./、../、?、# 开始的相对网址",
    );
  }
  if (!isWebUrl(url.href) || !url.hostname)
    throw Error("仅支持 HTTP 和 HTTPS 网址");
  if (url.username || url.password) throw Error("目标网址不能内嵌账号密码");
  return url.href;
}
