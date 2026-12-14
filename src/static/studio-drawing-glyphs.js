const missingFace = 'd09GRgABAAAAAAOAAAoAAAAD4iQAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAABPUy8yAAABXAAAADkAAABgRR8sBWNtYXAAAAIsAAAANwAAADzf79BbZ2x5ZgAAAvgAAAABAAAAAQAAAABoZWFkAAAA9AAAADYAAAA2LaFommhoZWEAAAEsAAAAGwAAACQDIgcKaG10eAAAAZgAAACUAAHvwAfQAABsb2NhAAACZAAAAJEAAe/AAAAAAG1heHAAAAFIAAAAFAAAACD34AACbmFtZQAAAvwAAAB3AAAAupVksaFwb3N0AAADdAAAAAwAAAAgAAMAAAABAAAAAQAAz7EDyF8PPPUAAwPoAAAAAOdFk90AAAAA50WT3QAAAAAAAAAAAAAAAwACAAAAAAAAeJxjYGRgYFb4b8HAwH6BAQIYGVABIwA92QI1AHicY2BkYPh+nwEGmBjQAAAy6gHaeJxjYGa/wDiBgZWBhYEA+A8EP4H4hfz//wz1DPL2QAAUVvj/l1nhvwUDA7MCwwk0LQoMDABOEhKHAAAAeJztwTEBAAAMAqB99m+2SAYRyB8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADCiYa4A2HicY2BgYGJgYGAGYhEgyQimWRg0gDQbkGZkYLr+///f//+BfIUHDP///3/4/SFYFRAAAOt3DPIAeJztwQEBAAAAgiD/r25IQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC8G788AAQAAAAAAAAB4nF2KMQqDQBRE35rFRIUUIqlSeIacwGLLrfQEFj8iLFuIe/98jQHJFMObxwA33hi2GKq9t2RcdX3ZnnxOSc0FYws1D54HZ9x5HWxPPqehc74dJK5zlNDLlMK4OP8TODwtA0JkZdYWAr32RFIaWfbP3+MDBLIXOQB4nGNgZsALAAB9AAQ=';
const units = 160;
const width = 2 * units;
const origin = units / 3 | 0;
const baseline = units * 1.3;
const hex = (value, length) => value.toString(16).padStart(length, '0');
const stream = (content) => '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';

function checkFontFile(bytes) {
  const data = new DataView(bytes);
  if (data.byteLength < 12 || ![0x10000, 0x4f54544f].includes(data.getUint32(0))) throw new Error('請選擇單一 TTF 或 OTF 字型。');
  for (let i = 0; i < data.getUint16(4); i++) {
    const directory = 12 + i * 16;
    if (data.getUint32(directory) !== 0x4f532f32) continue;
    const permissions = data.getUint16(data.getUint32(directory + 8) + 8);
    if ((permissions & 0x302) === 0) return;
    break;
  }
  throw new Error('此字型不允許嵌入或擷取子集。請另選已取得文件嵌入授權的字型。');
}

export async function prepareDrawingFont(file) {
  const faces = [];
  const add = async (name, source) => {
    const face = await new FontFace(name, source).load();
    faces.push(face);
    document.fonts.add(face);
    return name;
  };
  const dispose = () => faces.forEach((face) => document.fonts.delete(face));
  try {
    const families = [];
    if (file) {
      if (file.size > 48 * 1024 * 1024) throw new Error('請選擇小於 48 MiB 的字型。');
      const bytes = await file.arrayBuffer();
      checkFontFile(bytes);
      families.push(await add('DrawingLocal', bytes));
    }
    for (const name of ['Noto Sans TC', 'Noto Serif TC', 'Source Han Sans TC', 'Source Han Serif TC', 'Noto Sans CJK TC', 'Noto Sans HK']) {
      try {
        families.push(await add('DrawingTC' + families.length, 'local("' + name + '")'));
      } catch {
        continue;
      }
    }
    families.push(await add('DrawingMissing', 'url(data:font/woff;base64,' + missingFace + ')'));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = width;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.font = units + 'px DrawingMissing';
    if (ctx.measureText('字').width !== width) throw new Error('未能檢查字型覆蓋範圍。');
    ctx.font = units + 'px ' + families.join(',');
    return { ctx, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

function simplify(points) {
  const keep = new Set([0, points.length - 1]);
  const ranges = [[0, points.length - 1]];
  while (ranges.length) {
    const [start, end] = ranges.pop();
    const [ax, ay] = points[start];
    const dx = points[end][0] - ax;
    const dy = points[end][1] - ay;
    const length = dx * dx + dy * dy || 1;
    let max = 0.35 ** 2;
    let chosen = start;
    for (let i = start + 1; i < end; i++) {
      const x = points[i][0] - ax;
      const y = points[i][1] - ay;
      const t = Math.max(0, Math.min(1, (x * dx + y * dy) / length));
      const distance = (x - dx * t) ** 2 + (y - dy * t) ** 2;
      if (distance > max) { max = distance; chosen = i; }
    }
    if (chosen > start) {
      keep.add(chosen);
      ranges.push([start, chosen], [chosen, end]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

function glyphPath(pixels) {
  const links = new Map();
  const connect = (a, b) => {
    if (!links.has(a)) links.set(a, []);
    if (!links.has(b)) links.set(b, []);
    links.get(a).push(b);
    links.get(b).push(a);
  };
  const alpha = (i) => pixels[4 * i + 3];
  const inside = (i) => alpha(i) >= 128;
  for (let y = 0; y < width - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      const a = inside(i);
      const b = inside(i + 1);
      const c = inside(i + width + 1);
      const d = inside(i + width);
      if (a === b && b === c && c === d) continue;
      const edges = [];
      if (a !== b) edges.push(i * 2);
      if (b !== c) edges.push(i * 2 + 3);
      if (c !== d) edges.push((i + width) * 2);
      if (d !== a) edges.push(i * 2 + 1);
      connect(edges[0], edges[1]);
      if (edges.length === 4) connect(edges[2], edges[3]);
    }
  }
  const paths = [];
  while (links.size) {
    const start = links.keys().next().value;
    let edge = start;
    let previous = -1;
    const ring = [];
    do {
      const i = edge >> 1;
      const vertical = edge & 1;
      const position = (127.5 - alpha(i)) / (alpha(i + (vertical ? width : 1)) - alpha(i));
      ring.push([i % width + 0.5 + (vertical ? 0 : position), Math.floor(i / width) + 0.5 + (vertical ? position : 0)]);
      const adjacent = links.get(edge);
      if (adjacent?.length !== 2) throw new Error('字形超出範圍，請改選其他字型或使用列印。');
      links.delete(edge);
      const next = adjacent[0] === previous ? adjacent[1] : adjacent[0];
      previous = edge;
      edge = next;
    } while (edge !== start);
    ring.push(ring[0]);
    const outline = simplify(ring).slice(0, -1);
    if (outline.length < 3) continue;
    paths.push(outline.map(([x, y], i) => Math.round((x - origin) * 1000 / units) + ' ' + Math.round((baseline - y) * 1000 / units) + (i ? ' l' : ' m')).join(' ') + ' h');
  }
  return paths.join('\n');
}

function glyph(ctx, char) {
  if (char === '⌀') return { advance: 1000, path: '500 780 m 700 780 860 620 860 420 c 860 220 700 60 500 60 c 300 60 140 220 140 420 c 140 620 300 780 500 780 c h 500 715 m 663 715 795 583 795 420 c 795 257 663 125 500 125 c 337 125 205 257 205 420 c 205 583 337 715 500 715 c h f* 170 -80 m 235 -80 l 830 920 l 765 920 l h' };
  const metric = ctx.measureText(char);
  const advance = Math.round(metric.width * 1000 / units);
  if (char === '\u3000') return { advance: 1000, path: '' };
  if (char.length === 1 && advance > 0 && advance < 2000) {
    ctx.clearRect(0, 0, width, width);
    ctx.fillText(char, origin, baseline);
    const path = glyphPath(ctx.getImageData(0, 0, width, width).data);
    if (path) return { advance, path };
  }
  throw new Error('缺少可嵌入的字形「' + char + '」U+' + hex(char.codePointAt(0), 4).toUpperCase() + '。請選擇含此字的授權字型或改用列印。');
}

export function embedDrawingText(pages, ctx, firstObject, encode) {
  const objects = [];
  const append = (object) => firstObject + objects.push(object) - 1 + ' 0 R';
  const subset = new Map();
  const chars = [];
  let converted = 0;
  const reference = (char) => {
    if (!subset.has(char)) {
      if (chars.length >= 4096) throw new Error('用字超過 4096 種，請分批匯出圖紙或使用列印。');
      subset.set(char, chars.length);
      chars.push(char);
    }
    const index = subset.get(char);
    return { font: 'U' + Math.floor(index / 255), bytes: hex(index % 255 + 1, 2) };
  };
  const content = pages.map(page => page.content.replace(/^% formcad-text (.+)\nBT \/F1 ([.\d]+) Tf (.+? Tm) \(.*\) Tj ET$/gmu, (line, metadata, size, position) => {
    const { text, pdfSupported } = JSON.parse(metadata);
    if (pdfSupported) return line;
    converted++;
    const runs = [];
    for (const char of text) {
      const base = encode(char);
      const { font, bytes } = base.supported ? { font: 'F1', bytes: base.encoded } : reference(char);
      if (runs.at(-1)?.font === font) runs.at(-1).bytes += bytes;
      else runs.push({ font, bytes });
    }
    const commands = runs.map(({ font, bytes }) => '/' + font + ' ' + size + ' Tf ' + (font === 'F1' ? '(' + bytes + ')' : '<' + bytes + '>') + ' Tj');
    return 'BT ' + position + ' ' + commands.join(' ') + ' ET';
  }));
  if (converted !== pages.reduce((n, page) => n + [...page.content.matchAll(/^% formcad-text .*"pdfSupported":false\}$/gmu)].length, 0)) {
    throw new Error('無法完整轉換所有標註，請使用列印。');
  }
  const resources = [];
  for (let start = 0; start < chars.length; start += 255) {
    const group = chars.slice(start, start + 255);
    const widths = [];
    const names = [];
    const mappings = [];
    const programs = group.map((char, i) => {
      const { advance, path } = glyph(ctx, char);
      const name = '/g' + (i + 1);
      widths.push(advance);
      names.push(name);
      mappings.push('<' + hex(i + 1, 2) + '> <' + hex(char.charCodeAt(0), 4) + '>');
      return name + ' ' + append(stream(advance + ' 0 d0\n' + path + ' f*'));
    });
    const map = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap', '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def', '/CMapName /DLUnicode def', '/CMapType 2 def', '1 begincodespacerange', '<01> <FF>', 'endcodespacerange'];
    for (let i = 0; i < mappings.length; i += 100) {
      const chunk = mappings.slice(i, i + 100);
      map.push(chunk.length + ' beginbfchar', ...chunk, 'endbfchar');
    }
    map.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
    const unicode = append(stream(map.join('\n')));
    const font = append('<< /Type /Font /Subtype /Type3 /FontBBox [-350 -700 1700 1300] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ' + programs.join(' ') + ' >> /Encoding << /Type /Encoding /Differences [1 ' + names.join(' ') + '] >> /FirstChar 1 /LastChar ' + group.length + ' /Widths [' + widths.join(' ') + '] /Resources << >> /ToUnicode ' + unicode + ' >>');
    resources.push('/U' + start / 255 + ' ' + font);
  }
  return { content, objects, resources: resources.join(' ') };
}
