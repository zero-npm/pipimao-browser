import iconv from "iconv-lite";

function encodingName(value: string) {
  let name = value.toLowerCase().replace(/["']/g, "").trim();
  if (["gb2312", "gbk", "x-gbk"].includes(name)) name = "gb18030";
  if (!["utf-8", "utf8", "gb18030", "big5", "windows-1252", "iso-8859-1", "utf-16le", "utf-16be"].includes(name))
    throw Error("不支持网页字符编码：" + name);
  return name;
}
export function decodePluginResponse(bytes: Uint8Array, contentType: string) {
    const buffer = Buffer.from(bytes);
    let encoding: string;
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) encoding = "utf-8";
    else if (buffer[0] === 0xff && buffer[1] === 0xfe) encoding = "utf-16le";
    else if (buffer[0] === 0xfe && buffer[1] === 0xff) encoding = "utf-16be";
    else {
      const header = /charset\s*=\s*([^\s;]+)/i.exec(contentType)?.[1];
      const prefix = buffer.subarray(0, 1024).toString("latin1");
      const meta = /<meta\s[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(prefix)?.[1];
      encoding = encodingName(header || meta || "utf-8");
    }
    return iconv.decode(buffer, encoding).replace(/^\uFEFF/, "");
}
