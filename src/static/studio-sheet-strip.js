export function sheetStripFromSolid(geometry) {
  if (!geometry?.valid || geometry.solidCount !== 1 || geometry.faceCount !== 6 || geometry.edgeCount !== 12 || geometry.vertexCount !== 8) {
    throw new Error('僅能轉換無孔、無倒角、等厚的矩形實體。原始模型未變更。');
  }
  const [low, high] = geometry.bounds;
  const [length, width, thickness] = high.map((v, i) => v - low[i]);
  const volume = width * length * thickness;
  if (thickness >= Math.min(width, length) || !(volume > 0) || Math.abs(geometry.volume - volume) > Math.max(1e-6, volume * 1e-7)) {
    throw new Error('請選擇平行 XY 面、沿 Z 等厚的矩形板。旋轉、錐度或變厚實體無法轉換。');
  }
  return { origin: [...low], width, length, thickness, stock: 'blank', left: 0, right: 0, mode: 'manual', k: 0.44, table: [], bends: [], flat: false };
}
