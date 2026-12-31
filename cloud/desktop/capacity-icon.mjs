// An opaque two-color cross with an asymmetric corner. Used both for the fixture
// raster and for the exported template on the capacity driver.
export function iconPixels() {
  const size = 12,
    rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const bright = x === 4 || y === 7 || (x < 3 && y < 2);
      rgba.set(
        bright ? [244, 202, 26, 255] : [52, 27, 103, 255],
        (y * size + x) * 4,
      );
    }
  return rgba;
}
