import fs from "node:fs/promises";
import path from "node:path";
export async function readPluginFile(
  file: string,
  parent: string | undefined,
  signal: AbortSignal,
  timeout: number,
) {
  if (signal.aborted) throw Error("脚本已停止");
  if (!parent && !path.isAbsolute(file)) throw Error("请选择插件完整路径");
  const absolute = parent ? path.resolve(path.dirname(parent), file) : file;
  if (![".js", ".zdjs"].includes(path.extname(absolute).toLowerCase()))
    throw Error("插件只支持明文 .js/.zdjs；旧版加密 zdp 尚未兼容");
  const work = async () => {
    const real = await fs.realpath(absolute);
    if (![".js", ".zdjs"].includes(path.extname(real).toLowerCase()))
      throw Error("插件文件类型无效");
    const h = await fs.open(real, "r");
    try {
      const stat = await h.stat();
      if (!stat.isFile() || stat.size > 256 * 1024)
        throw Error("插件需为256 KiB以内普通文件");
      const b = Buffer.alloc(256 * 1024 + 1);
      let n = 0;
      while (n < b.length) {
        if (signal.aborted) throw Error("脚本已停止");
        const r = await h.read(b, n, b.length - n, null);
        if (!r.bytesRead) break;
        n += r.bytesRead;
      }
      if (n > 256 * 1024) throw Error("插件超过256 KiB");
      const code = new TextDecoder("utf-8", { fatal: true })
        .decode(b.subarray(0, n))
        .replace(/^\uFEFF/, "");
      if (!code.trim()) throw Error("插件内容为空");
      return { code, filePath: real };
    } finally {
      await h.close();
    }
  };
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void = () => {};
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("读取插件超时")), timeout);
        abort = () => reject(Error("脚本已停止"));
        signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener("abort", abort);
  }
}
