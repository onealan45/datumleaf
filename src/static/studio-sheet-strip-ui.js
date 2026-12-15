import { sheetStripFromSolid } from './studio-sheet-strip.js';
import { planSheetStrip, studioSheetMetalFlatSketch } from './studio-sheet-metal.js';
import { createStudioSketchDxf } from './studio-drawing-dxf.js';
import { studioV5RootPart } from './studio-v5-runtime-document.js';

const tr = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
const digits = value => Number(value.toFixed(5));
const rowsOf = (value, label) => value.split(/\r?\n/u).map(row => row.trim()).filter(Boolean).map((row, i) => {
  const cells = row.split(/[,，\t]/u).map(v => v.trim());
  if (cells.length !== 3 || cells.some(v => !v || !Number.isFinite(Number(v)))) {
    throw new Error(label + ' · ' + tr('第 ' + (i + 1) + ' 列需輸入三個數字。', 'Enter three numbers in row ' + (i + 1) + '.'));
  }
  return cells.map(Number);
});
const linesOf = rows => rows.map(row => row.join(', ')).join('\n');
const presets = {
  channel: [[90, 2, 20], [90, 2, 15]],
  offset: [[90, 2, 12], [-90, 2, 18]],
  hem: [[180, 1, 12]],
  partial: [[90, 2, 15]],
  plain: [],
};
const defaultStrip = {
  origin: [0, 0, 0], length: 80, width: 50, thickness: 2, k: 0.44, stock: 'base',
  mode: 'manual', table: [], bends: presets.channel, left: 0, right: 0, flat: false,
};

function profilePreview(svg, plan, strip) {
  const along = plan.section.filter(entity => entity.id.endsWith('-lower') || entity.id.endsWith('-lower-leg'));
  const points = [[0, 0], [plan.base, 0]];
  for (const entity of along) {
    if (entity.kind === 'arc') {
      const [cx, cy] = entity.center2;
      const start = Math.atan2(entity.a2[1] - cy, entity.a2[0] - cx);
      const angle = plan.bends[Number(entity.id.split('-')[1]) - 1].radians;
      for (let step = 1; step < 24; step++) {
        const a = start + angle * step / 24;
        points.push([cx + entity.radius * Math.cos(a), cy + entity.radius * Math.sin(a)]);
      }
    }
    points.push(entity.b2);
  }
  const range = points.map(([x, y]) => [x, -y]);
  const x = Math.min(...range.map(p => p[0]));
  const y = Math.min(...range.map(p => p[1]));
  const maxX = Math.max(...range.map(p => p[0]));
  const maxY = Math.max(...range.map(p => p[1]));
  const scale = Math.min(230 / (maxX - x), 90 / Math.max(maxY - y, 1));
  const flat = Math.min(230 / plan.total, 90 / strip.width);
  const path = (pts, color, close = false) => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    element.setAttribute('d', 'M' + pts.map(p => p.join(' ')).join('L') + (close ? 'Z' : ''));
    element.setAttribute('stroke', color);
    element.setAttribute('stroke-width', close ? 1.5 : 2);
    element.setAttribute('fill', close ? '#264157' : 'none');
    svg.appendChild(element);
  };
  svg.replaceChildren();
  path(range.map(([u, v]) => [12 + (u - x) * scale, 10 + (v - y) * scale]), '#65d7ce');
  const paper = ([u, v]) => [280 + u * flat, 10 + v * flat];
  path(plan.entities.map(e => paper(e.a2)), '#a9c9f5', true);
  for (const bend of plan.bendLines.filter(line => !line.layer.endsWith('TANGENT'))) {
    path([paper(bend.a), paper(bend.b)], bend.layer === 'FC-BEND-UP' ? '#6ceac9' : '#ffad75');
  }
}

export function mountStrip(host) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'bw-strip-open';
  button.className = 'wsr-btn is-large';
  button.innerHTML = '<span class="wsr-i" aria-hidden="true"><svg class="ws-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 19h9a2 2 0 0 0 2-2V8a2 2 0 0 1 2-2h7M2 15h7V8a6 6 0 0 1 6-6h7"/></svg></span><span class="wsr-label"></span>';
  const translateButton = () => {
    button.lastElementChild.textContent = tr('多段折彎', 'Multi-bend');
    button.title = tr('連續折彎、局部翻邊、開口摺邊、偏移及矩形平板轉換', 'Bends, partial flanges, open hems, offsets and rectangular blank conversion');
  };
  translateButton();
  new MutationObserver(translateButton).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  document.getElementById('bw-sheet-metal-open').after(button);
  const dialog = document.createElement('dialog');
  dialog.id = 'bw-strip';
  dialog.className = 'ws-v5-command';
  dialog.style.cssText = 'width:min(660px,94vw);max-height:92dvh;overflow:auto';
  dialog.setAttribute('aria-labelledby', 'bw-strip-title');
  document.querySelector('.cadstudio-app').appendChild(dialog);
  const get = key => dialog.querySelector('#bw-strip-' + key);
  const configure = () => {
    const label = (key, zh, en) => '<label>' + tr(zh, en) + '<input id="bw-strip-' + key + '" required type="number" step="any"></label>';
    dialog.innerHTML = '<form><header><span>' + tr('等厚板 · 直線平行折彎', 'Constant thickness · Parallel bends') + '</span><h2 id="bw-strip-title">' + tr('多段折彎與展開', 'Multi-bend strip') + '</h2></header>'
      + '<div class="ws-v5-command-fields" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,174px),1fr))">'
      + '<label class="is-wide">' + tr('建立、編輯或轉換矩形板', 'Create, edit or convert a rectangular blank') + '<select id="bw-strip-target"></select></label>'
      + '<p id="bw-strip-source" class="is-wide"></p>'
      + '<label>' + tr('名稱', 'Name') + '<input id="bw-strip-name" required maxlength="160"></label>'
      + '<label>' + tr('長度基準', 'Length type') + '<select id="bw-strip-stock"><option value="base">' + tr('第一折前直段', 'Straight before first bend') + '</option><option value="blank">' + tr('固定展開總長', 'Fixed blank length') + '</option></select></label>'
      + '<label>' + tr('載入折彎範例', 'Load preset') + '<select id="bw-strip-preset"><option value="">' + tr('自訂', 'Custom') + '</option>'
      + ['channel','offset','hem','partial','plain'].map((key, i) => '<option value="' + key + '">' + tr(['雙折回邊','Z 形偏移','180° 開口摺邊','局部折彎','平板'][i], ['Channel','Z offset','180° open hem','Partial flange','Plain sheet'][i]) + '</option>').join('') + '</select></label>'
      + label('length','長度 X (mm)','Length X (mm)') + label('width','寬度 Y (mm)','Width Y (mm)') + label('thickness','板厚 Z (mm)','Thickness Z (mm)')
      + label('left','起側退縮 (mm)','Start inset (mm)') + label('right','末側退縮 (mm)','End inset (mm)') + label('k','手動 K 值','Manual K-factor')
      + '<label class="is-wide">' + tr('各折依序輸入「有號角度 °，內半徑 mm，折後直段 mm」', 'One row per bend: signed angle °, inside radius mm, following straight mm') + '<textarea style="min-height:62px" id="bw-strip-bends" rows="3" spellcheck="false"></textarea></label>'
      + '<p class="is-wide">' + tr('正角往上，負角往下。最多 16 折。兩側退縮適用於整條折彎帶，平板請留空折彎列。', 'Positive bends rise, negative bends descend. Both insets apply to all 16 possible bends. Leave empty for a blank.') + '</p>'
      + '<label class="is-wide">' + tr('折彎表', 'Bend table') + '<select id="bw-strip-mode"><option value="manual">' + tr('手動 K 值','Manual K-factor') + '</option><option value="exact">' + tr('依板厚與半徑精確查表','Exact lookup') + '</option><option value="interpolate">' + tr('依板厚與半徑線性內插','Linear interpolation') + '</option></select></label>'
      + '<div class="is-wide" id="bw-strip-rows"><label>' + tr('每列「板厚，內半徑，K 值」。只做區間內插。', 'Thickness, inside radius, K-factor. No extrapolation.') + '<textarea style="min-height:74px" rows="4" id="bw-strip-table"></textarea></label>'
      + '<button type="button" id="bw-strip-copy">' + tr('複製目前零件折彎表','Copy part bend table') + '</button></div>'
      + '<p class="is-wide">' + tr('折彎側視示意與展開外框。綠線向上，橘線向下。', 'Side profile and flat outline. Green bends up, orange bends down.') + '</p>'
      + '<svg class="is-wide" id="bw-strip-preview" style="width:100%;max-height:112px;background:#101b26" viewBox="0 0 522 112"></svg>'
      + '<p id="bw-strip-summary" class="is-wide" role="status" style="white-space:pre-wrap"></p></div>'
      + '<p id="bw-strip-error" class="ws-v5-command-error" role="alert"></p>'
      + '<footer style="position:sticky;bottom:0;flex-wrap:wrap"><button type="button" id="bw-strip-cancel">' + tr('取消', 'Cancel') + '</button><button type="button" id="bw-strip-dxf">' + tr('下載展開 DXF', 'Download flat DXF') + '</button><button type="button" id="bw-strip-flat">' + tr('套用展開', 'Apply flat') + '</button><button type="submit" class="ws-primary" id="bw-strip-fold">' + tr('套用折彎', 'Apply folded') + '</button></footer></form>';
  };
  let origin;
  let source;
  let valid;
  let ticket = 0;
  const numbers = ['width', 'length', 'thickness', 'left', 'right', 'k'];
  const read = flat => ({
    ...Object.fromEntries(numbers.map(key => [key, get(key).valueAsNumber])),
    origin, stock: get('stock').value, mode: get('mode').value, flat,
    bends: rowsOf(get('bends').value, tr('折彎','Bend')),
    table: get('mode').value === 'manual' ? [] : rowsOf(get('table').value, tr('折彎表','Table')),
  });
  const update = () => {
    valid = false;
    get('rows').hidden = get('mode').value === 'manual';
    get('k').disabled = !get('rows').hidden;
    get('preview').replaceChildren();
    get('summary').textContent = '';
    get('error').textContent = '';
    try {
      const strip = read(false);
      const plan = planSheetStrip(strip);
      profilePreview(get('preview'), plan, strip);
      get('summary').textContent = tr('展開長度 ', 'Blank length ') + digits(plan.total) + ' mm · ' + tr('基板 ', 'Base ') + digits(plan.base)
        + ' mm · ' + tr('折彎寬 ', 'Span ') + digits(plan.span) + ' mm · ' + digits(plan.flatArea) + ' mm²'
        + plan.bends.map((bend, i) => '\n' + (i + 1) + ' · ' + bend.degrees + '° · R' + bend.radius + ' · K ' + digits(bend.k)
          + ' · ' + tr('展開補償 ', 'Allowance ') + digits(bend.allowance) + ' mm · X ' + digits(bend.center) + ' mm').join('');
      valid = true;
    } catch (error) {
      get('error').textContent = error.message;
    }
  };
  const load = (strip, name) => {
    origin = strip.origin;
    get('name').value = name;
    get('preset').value = '';
    for (const key of [...numbers, 'stock', 'mode']) get(key).value = strip[key];
    get('bends').value = linesOf(strip.bends);
    get('table').value = linesOf(strip.table);
    update();
  };
  const busy = value => {
    dialog.querySelector('.ws-v5-command-fields').inert = value;
    for (const key of ['target','dxf','flat','fold']) get(key).disabled = value;
    dialog.setAttribute('aria-busy', String(value));
  };
  const revision = () => host.revision();
  const open = featureId => {
    const doc = host.project();
    if (doc.rootDocument?.kind !== 'part') return host.notify(tr('請先開啟零件。','Open a part first.'));
    const part = studioV5RootPart(doc);
    const rev = revision();
    configure();
    const target = get('target');
    const strips = part.features.filter(item => item.extensions?.sheetMetal?.kind === 'bend-strip');
    target.add(new Option(tr('新增獨立折彎件', 'New independent strip'), 'new'));
    for (const item of strips) target.add(new Option(tr('編輯 · ', 'Edit · ') + item.name, 'feature:' + item.id));
    for (const body of part.bodies.filter(item => item.kind === 'solid' && !item.suppressed && !strips.some(f => f.id === item.createdByFeatureId))) {
      target.add(new Option(tr('轉換 · ', 'Convert · ') + body.name, 'body:' + body.id));
    }
    const choose = async () => {
      const token = ++ticket;
      source = null;
      get('source').textContent = '';
      const feature = strips.find(item => target.value === 'feature:' + item.id);
      if (feature) return load(feature.extensions.sheetMetal.strip, feature.name);
      load(defaultStrip, tr('多段折彎', 'Bent strip'));
      if (!target.value.startsWith('body:')) return;
      const body = part.bodies.find(item => 'body:' + item.id === target.value);
      busy(true);
      try {
        const result = await host.inspect(doc);
        if (token !== ticket || !dialog.open) return;
        const match = result.bodies?.find(entry => entry.bodyId === body.id && !entry.error && !entry.lastValid);
        const converted = sheetStripFromSolid(match?.geometry);
        source = body.id;
        load(converted, body.name + tr(' 鈑金', ' blank'));
        get('source').textContent = tr('依精確外框建立獨立平板，套用後隱藏原實體。兩者不會連動。', 'Creates a separate blank at the same origin and hides the original. Changes are independent.');
      } catch (error) {
        if (token !== ticket) return;
        source = null;
        get('error').textContent = error.message;
      } finally {
        if (token === ticket) busy(false);
      }
    };
    const execute = async action => {
      if (dialog.getAttribute('aria-busy') === 'true') return;
      update();
      if (!valid) return;
      const token = ++ticket;
      busy(true);
      try {
        if (target.value.startsWith('body:') && !source) throw new Error(tr('來源實體無法轉換。請選擇其他來源。','Select a valid conversion source.'));
        if (action === 'dxf' && !await host.allowOutput()) throw new Error(tr('請先核對連結來源。','Review the linked source first.'));
        if (!dialog.open || token !== ticket) return;
        if (rev !== revision()) throw new Error(tr('專案已變更，請重開工具。','Project changed. Reopen this tool.'));
        const strip = read(action !== 'fold');
        const name = get('name').value.trim();
        if (!name) throw new Error(tr('請輸入名稱。','Enter a name.'));
        const editing = target.value.startsWith('feature:');
        const id = editing ? target.value.slice(8) : 'strip-' + host.newId();
        const operations = [];
        if (source) operations.push({ kind: 'body.setVisibility', input: { bodyId: source, visible: false } });
        operations.push(editing ? { kind: 'sheetMetal.flange.update', input: { featureId: id, patch: { name, strip } } }
          : { kind: 'sheetMetal.flange.create', input: { id, name, kind: 'bend-strip', strip } });
        let candidate = host.candidate(operations);
        const owner = studioV5RootPart(candidate).bodies.find(body => body.createdByFeatureId === id);
        if (!owner || owner.suppressed || owner.featureIds.length !== 1) throw new Error(tr('此板已有後續加工或已被抑制，請先處理相依特徵。','Resolve downstream operations or suppression first.'));
        if (!editing && studioV5RootPart(candidate).metadata?.activeBodyId !== owner.id) {
          operations.push({ kind: 'body.activate', input: { bodyId: owner.id } });
          candidate = host.candidate(operations);
        }
        get('error').textContent = tr('正在檢查精確實體…','Checking exact geometry…');
        const result = await host.inspect(candidate);
        if (!dialog.open || token !== ticket) return;
        if (rev !== revision()) throw new Error(tr('專案已變更，請重開工具。','Project changed. Reopen this tool.'));
        const body = result.bodies?.find(entry => entry.bodyId === owner.id);
        if (result.errors?.length || body?.error || body?.lastValid || !body?.geometry?.valid) throw new Error(result.errors?.[0]?.message || body?.error?.message || tr('精確鈑金重建失敗。','Exact build failed.'));
        if (action === 'dxf') {
          const plan = planSheetStrip(strip);
          const dxf = createStudioSketchDxf(studioSheetMetalFlatSketch(plan), { bendLines: plan.bendLines });
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([dxf], { type: 'image/vnd.dxf' }));
          link.download = name.replace(/[\\/:*?"<>|]/gu, '_') + '-flat.dxf';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          get('error').textContent = '';
          get('summary').textContent += tr('\n已下載目前參數的 DXF，未更動專案。','\nDXF downloaded. Project unchanged.');
        } else {
          const label = strip.flat ? tr('展開多段鈑金','Develop strip') : tr('建立多段折彎','Form strip');
          host.apply(label, operations, body.geometry.bounds);
          dialog.close();
          host.notify(label);
        }
      } catch (error) {
        if (token === ticket) get('error').textContent = String(error.message || error);
      } finally {
        if (token === ticket) busy(false);
      }
    };
    const form = dialog.querySelector('form');
    form.oninput = event => {
      if (event.target === target) return;
      ++ticket;
      busy(false);
      if (event.target === get('bends')) get('preset').value = '';
      update();
    };
    get('preset').onchange = () => {
      const key = get('preset').value;
      if (!key) return;
      get('bends').value = linesOf(presets[key]);
      get('left').value = get('right').value = key === 'partial' ? '8' : '0';
      update();
    };
    get('copy').onclick = () => {
      const rows = part.extensions?.sheetMetalBendTable?.rows;
      if (!rows?.length) { get('error').textContent = tr('此零件尚未設定折彎表。','No bend table in this part.'); return; }
      get('table').value = linesOf(rows.map(row => [row.thickness, row.bendRadius, row.kFactor]));
      update();
    };
    target.onchange = choose;
    get('cancel').onclick = () => dialog.close();
    get('flat').onclick = () => execute('flat');
    get('dxf').onclick = () => execute('dxf');
    form.onsubmit = event => { event.preventDefault(); execute('fold'); };
    if (featureId) target.value = 'feature:' + featureId;
    if (host.showPanel) host.showPanel(dialog); else dialog.show();
    busy(false);
    choose();
  };
  dialog.onclose = () => { ++ticket; };
  button.onclick = () => host.begin(() => open());
  return { open };
}
