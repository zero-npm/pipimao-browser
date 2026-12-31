export function checkTemplatePng(bytes) {
  if (
    bytes.length < 33 ||
    bytes.length > 524288 ||
    ![137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every(
      (b, i) => b === bytes[i],
    )
  )
    throw Error("请选择 512 KiB 以内的 PNG 模板");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  if (!width || !height || width > 64 || height > 64)
    throw Error("模板尺寸限 1–64 像素");
}
