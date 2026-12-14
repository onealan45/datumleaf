const mm = 25.4 / 72;
const gap = 1.5;

export function drawingTextWidth(text, size) {
  let units = 0;
  for (const ch of String(text)) {
    units += /[^\x20-\xff]/u.test(ch) ? 1.05 : /[MW@%]/.test(ch) ? 0.98 : /[ .,:;ilI|]/.test(ch) ? 0.34 : /[A-Z]/.test(ch) ? 0.76 : 0.61;
  }
  return units * size * mm;
}

function conflict(id, other = '圖框') {
  const error = new Error('無法排入「' + id + '」，與「' + other + '」衝突。請另增圖紙分開放置、解除位置鎖定、選較大圖紙或較小比例。');
  error.code = 'DRAWING_LAYOUT_CONFLICT';
  error.details = { id, other };
  throw error;
}

function rectangle(x, y, w, h, id) {
  return { x, y, w, h, id, right: x + w, bottom: y + h };
}

function overlaps(a, b) {
  return a.x < b.right + gap && a.right + gap > b.x && a.y < b.bottom + gap && a.bottom + gap > b.y;
}

function crosses(a, b, target) {
  let start = 0;
  let end = 1;
  for (const [axis, min, max] of [[0, target.x, target.right], [1, target.y, target.bottom]]) {
    const delta = b[axis] - a[axis];
    if (!delta) {
      if (a[axis] < min || a[axis] > max) return false;
      continue;
    }
    const p = (min - a[axis]) / delta;
    const q = (max - a[axis]) / delta;
    start = Math.max(start, Math.min(p, q));
    end = Math.min(end, Math.max(p, q));
    if (end < start) return false;
  }
  return true;
}

function intersects(a, b, c, d) {
  const side = (start, end, point) => (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function sheetSpace(sheet) {
  const taken = [];
  const leaders = [];
  const left = 7, top = 7, right = sheet.widthMm - 7, bottom = sheet.heightMm - 7;
  const obstacle = (box) => {
    if (box.x < left || box.y < top || box.right > right || box.bottom > bottom) return '圖框';
    const hit = taken.find(entry => overlaps(entry, box));
    if (hit) return hit.id;
    return leaders.find(({ anchor, to }) => crosses(anchor, to, box))?.id;
  };
  const place = (box, { fixed = false, anchor, source, offset = [0, 0] } = {}) => {
    const candidates = [[box.x, box.y]];
    if (!fixed) {
      const x0 = Math.min(right - box.w, Math.max(left, box.x));
      const y0 = Math.min(bottom - box.h, Math.max(top, box.y));
      candidates.push([x0, y0], [left, top], [left, bottom - box.h], [right - box.w, top], [right - box.w, bottom - box.h]);
      for (const entry of taken) {
        for (const x of [entry.x - gap - box.w, entry.right + gap]) {
          for (const y of [y0, entry.y, entry.bottom - box.h, top, bottom - box.h]) candidates.push([x, y]);
        }
        for (const y of [entry.y - gap - box.h, entry.bottom + gap]) {
          for (const x of [x0, entry.x, entry.right - box.w, left, right - box.w]) candidates.push([x, y]);
        }
      }
      const cost = ([x, y]) => (x - box.x) ** 2 + (y - box.y) ** 2
        + (anchor ? 2 * ((x + offset[0] - anchor[0]) ** 2 + (y + offset[1] - anchor[1]) ** 2) : 0);
      candidates.sort((a, b) => cost(a) - cost(b));
    }
    for (const [x, y] of candidates) {
      const item = rectangle(x, y, box.w, box.h, box.id);
      if (obstacle(item)) continue;
      if (anchor) {
        const to = [x + offset[0], y + offset[1]];
        if (taken.some(entry => entry.id !== source && crosses(anchor, to, entry))) continue;
        if (leaders.some(line => intersects(anchor, to, line.anchor, line.to))) continue;
        leaders.push({ anchor, to, id: box.id });
      }
      taken.push(item);
      return item;
    }
    conflict(box.id, obstacle(box) || '尺寸或引線');
  };
  return { taken, place, obstacle };
}

export function drawingTableCells(headers, rows, width, title) {
  const entries = [headers, ...rows].map(row => row.map(value => String(value ?? '')));
  const preferred = headers.map((_, i) => Math.max(7, ...entries.map(row => drawingTextWidth(row[i], 5.5) + 3)));
  const total = preferred.reduce((a, b) => a + b, 0);
  const weights = preferred.map(w => Math.max(5, w - 2));
  const sum = weights.reduce((a, b) => a + b, 0);
  const columns = [0];
  for (const weight of weights) columns.push(columns.at(-1) + 2 + (width - 2 * weights.length) * weight / sum);
  const size = Math.max(5, Math.min(5.5, 5.5 * width / total));
  const wrap = (text, space) => {
    const lines = [''];
    let length = 0;
    for (const char of text) {
      const w = drawingTextWidth(char, size);
      if (length + w > space || char === '\n') { lines.push(''); length = 0; }
      if (char !== '\n') { lines[lines.length - 1] += char; length += w; }
    }
    return lines;
  };
  if (Math.min(...columns.slice(1).map((value, i) => value - columns[i])) < 4.1) conflict(title || 'BOM', '欄寬');
  const lines = entries.map(row => row.map((value, i) => wrap(value, columns[i + 1] - columns[i] - 2)));
  const heights = lines.map(row => 2 + Math.max(...row.map(cell => cell.length)) * 3);
  const titleHeight = title ? 6 : 0;
  return { columns, heights, lines, size, titleHeight, height: titleHeight + heights.reduce((a, b) => a + b, 0) };
}

function labelBox(item) {
  switch (item.kind) {
    case 'note': {
      const lines = item.text.split(/\r?\n/u);
      return [0, item.sizePt * mm, Math.max(...lines.map(line => drawingTextWidth(line, item.sizePt))), lines.length * item.sizePt * 0.45];
    }
    case 'balloon': return [4, 4, 8, 8];
    case 'datum-symbol': return [0, 3, 10, 6];
    case 'feature-control-frame': return [0, 4, 42 + 9 * item.datumIdentifiers.length, 8];
    case 'tolerance-stack': return [0, 0, 102, 5 * (item.entries.length + 3)];
    case 'hole-callout': return [0, 4, Math.max(48, drawingTextWidth(item.callout, 6) + 2), 5];
    case 'weld-symbol': return [0, 5, Math.max(50, 34 + drawingTextWidth(item.tail || '', 5.5)), 10];
    case 'surface-finish': return [0, 6, Math.max(36, 13 + drawingTextWidth(item.process || '', 5.5)), 15];
    case 'block': return [0, 0, item.block.widthMm * item.scale, item.block.heightMm * item.scale];
    default: return null;
  }
}

export function arrangeDrawingPage(layout, response, arrangement) {
  const { sheet, margin, placements, scale } = layout;
  const space = sheetSpace(sheet);
  const locks = new Set(arrangement.lockedIds);
  const visible = role => layout.drawingStyle.layers.some(entry => entry.id === role && entry.visible && entry.printable);
  const annotations = layout.drawingAnnotations.annotations.filter(item => visible(item.kind.endsWith('-dimension') ? 'dimensions' : 'annotations'));
  const tables = visible('tables') ? layout.drawingTables.tables : [];
  const titleX = sheet.widthMm - margin - 92;
  const titleY = sheet.heightMm - margin - 24;
  space.place(rectangle(titleX, titleY, 92, 24, '圖名欄'), { fixed: true });
  for (const item of annotations.filter(item => item.kind === 'revision-cloud')) {
    const [x, y, w, h] = item.boundsMm;
    const r = Math.max(1.5, Math.min(4, Math.min(w, h) / 5));
    if (x - r < 6 || y - r < 6 || x + w + r > sheet.widthMm - 6 || y + h + r > sheet.heightMm - 6) conflict(item.id);
    const labelWidth = drawingTextWidth('REV ' + item.revision, 7);
    const areas = [
      rectangle(x - r, y - r, w + r * 2, r * 2, item.id),
      rectangle(x - r, y + h - r, w + r * 2, r * 2, item.id),
      rectangle(x - r, y - r, r * 2, h + r * 2, item.id),
      rectangle(x + w - r, y - r, r * 2, h + r * 2, item.id),
      rectangle(x + (w - labelWidth) / 2, y + h / 2 - 2, labelWidth, 4, item.id),
    ];
    for (const area of areas) {
      const collision = space.taken.find(other => overlaps(area, other));
      if (collision) conflict(item.id, collision.id);
    }
    space.taken.push(...areas);
  }
  const byView = new Map(placements.map(view => [view.view, view]));
  const map = (view, [x, y]) => [view.x + (x - view.source.viewBox[0]) * scale, view.y + (y - view.source.viewBox[1]) * scale];
  const placeLabel = (item, fixed) => {
    const box = labelBox(item);
    if (!box || locks.has(item.id) !== fixed) return;
    const [dx, dy, w, h] = box;
    const position = item.positionMm || item.labelMm;
    const view = byView.get(item.viewId);
    const anchor = item.anchor && view ? map(view, item.anchor) : null;
    const spot = space.place(rectangle(position[0] - dx, position[1] - dy, w, h, item.id), {
      fixed, anchor: fixed ? null : anchor, source: view === dedicatedIso ? 'iso' : 'views', offset: [dx, dy],
    });
    position[0] = spot.x + dx;
    position[1] = spot.y + dy;
  };
  const dedicatedIso = !layout.alignmentEvidence.length && placements.length > 1 ? byView.get('iso') : null;
  for (const item of annotations) placeLabel(item, true);
  const placeTable = (table) => {
    const cells = drawingTableCells(table.headers, table.rows, table.widthMm, table.name);
    const spot = space.place(rectangle(...table.positionMm, table.widthMm, cells.height, table.id), { fixed: locks.has(table.id) });
    table.positionMm = [spot.x, spot.y];
  };
  for (const item of tables.filter(item => locks.has(item.id))) placeTable(item);
  const bom = visible('tables') ? response.manifest?.bom || [] : [];
  if (bom.length) {
    const headers = ['ITEM', 'PART NUMBER', 'DESCRIPTION', 'QTY', 'REV'];
    const rows = bom.map(item => [item.itemNumber, item.partNumber, item.description, item.quantity, item.revision]);
    const width = Math.min(sheet.widthMm - margin * 2, Math.max(92, headers.reduce((sum, head, index) =>
      sum + Math.max(...[head, ...rows.map(row => row[index])].map(value => drawingTextWidth(value ?? '', 5.5) + 4)), 0)));
    const cells = drawingTableCells(headers, rows, width);
    const spot = space.place(rectangle(sheet.widthMm - margin - width, titleY - cells.height - 2, width, cells.height, 'BOM'));
    layout.arrangedBom = { cells, ...spot };
  }
  for (const table of tables.filter(item => !locks.has(item.id))) placeTable(table);
  const group = placements.filter(view => view !== dedicatedIso);
  const x0 = Math.min(...group.map(v => v.x));
  const y0 = Math.min(...group.map(v => v.y));
  const x1 = Math.max(...group.map(v => v.x + v.width));
  const y1 = Math.max(...group.map(v => v.y + v.height));
  const pad = visible('dimensions') && layout.frontPlacement ? 16 : 1;
  const bounds = space.place(rectangle(x0 - pad, y0 - 4, x1 - x0 + 2 * pad, y1 - y0 + 15, 'views'));
  const dx = bounds.x + pad - x0;
  const dy = bounds.y + 4 - y0;
  for (const view of group) { view.x += dx; view.y += dy; }
  for (const alignment of layout.alignmentEvidence) {
    for (const key of ['parentBounds', 'childBounds', 'parentCenter', 'childCenter']) {
      alignment[key][0] += dx;
      alignment[key][1] += dy;
    }
  }
  if (dedicatedIso) {
    const iso = space.place(rectangle(dedicatedIso.x, dedicatedIso.y, dedicatedIso.width, dedicatedIso.height, 'iso'));
    dedicatedIso.x = iso.x;
    dedicatedIso.y = iso.y;
  }
  for (const item of annotations.filter(item => item.kind.endsWith('-dimension')).sort((a, b) => Number(locks.has(b.id)) - Number(locks.has(a.id)))) {
    const view = byView.get(item.viewId);
    const [a, b] = item.anchors.map(point => map(view, point));
    const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (distance < 1e-9) conflict(item.id, '投影重合');
    const nx = (a[1] - b[1]) / distance;
    const ny = (b[0] - a[0]) / distance;
    const initial = (item.labelMm[0] - a[0]) * nx + (item.labelMm[1] - a[1]) * ny;
    const offsets = [initial];
    if (!locks.has(item.id)) {
      for (let offset = 10; offset < Math.max(sheet.widthMm, sheet.heightMm); offset += 6) offsets.push(offset, -offset);
    }
    const w = drawingTextWidth(item.displayText, 6) + 1;
    const found = offsets.some(offset => {
      const mx = (a[0] + b[0]) / 2 + nx * offset;
      const my = (a[1] + b[1]) / 2 + ny * offset;
      const area = rectangle(mx - w / 2, my - 4, w, 5, item.id);
      if (space.obstacle(area)) return false;
      const ends = [a, b].map(([x, y]) => [x + nx * offset, y + ny * offset]);
      if (ends.some(([x, y]) => x < 8 || x > sheet.widthMm - 8 || y < 8 || y > sheet.heightMm - 8)) return false;
      if (space.taken.some(entry => crosses(ends[0], ends[1], entry))) return false;
      space.taken.push(area);
      if (!locks.has(item.id)) item.labelMm = [mx, my];
      return true;
    });
    if (!found) conflict(item.id, '尺寸線');
  }
  for (const item of annotations) placeLabel(item, false);
  const plan = response.manifest?.annotations || response.manifest?.drawingPlan?.annotations;
  layout.arrangedBalloons = new Map();
  if (visible('annotations')) for (const balloon of plan?.balloons || []) {
    const view = byView.get(balloon.view);
    if (!view) continue;
    const anchor = map(view, balloon.anchor);
    const [x, y] = map(view, balloon.label);
    const spot = space.place(rectangle(x - 4, y - 4, 8, 8, '氣球 ' + balloon.itemNumber), { anchor, source: view === dedicatedIso ? 'iso' : 'views', offset: [4, 4] });
    layout.arrangedBalloons.set(balloon, { anchor, label: [spot.x + 4, spot.y + 4] });
  }
  layout.arrangement = { lockedIds: [...locks], occupied: space.taken };
  return layout;
}
