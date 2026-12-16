const tr = (zh, en) => document.documentElement.lang.startsWith('en') ? en : zh;
const num = value => typeof value === 'number' ? Number(value.toFixed(3)) : value;
const bodyName = name => String(name || '').replace(/^Body (\d+)$/, tr('實體 $1', 'Body $1'));
const dimensions = vector => vector.map(num).join(' × ') + ' mm';

function describe(feature, part, fallback, dims) {
  const f = feature;
  const policy = f.resultPolicy || {};
  const target = policy.kind;
  const transform = f.transform;
  const types = {
    extrude: { 'new-body': '伸長凸台', add: '伸長合併', subtract: '伸長除料', intersect: '伸長交集' },
    revolve: { 'new-body': '旋轉凸台', add: '旋轉合併', subtract: '旋轉除料', intersect: '旋轉交集' },
    boolean: { add: '布林聯集', subtract: '布林差集', intersect: '布林交集' },
  };
  const verbs = { move: '移動', rotate: '旋轉實體', scale: '縮放', mirror: '鏡射', copy: '複製', align: '對齊' };
  const common = { cut: '伸長除料', shell: '薄殼', fillet: '圓角', chamfer: '倒角', sweep: '掃掠', loft: '疊層',
    draft: '拔模', thicken: '加厚', 'imported-step': '匯入實體', 'boolean-split-side': '分割實體', surface: '曲面' };
  let title = types[f.type]?.[target] || common[f.type] || fallback;
  if (transform) title = verbs[transform.mode] || fallback;
  if (f.extensions?.holeWizard) title = '異型孔';
  if (f.extensions?.thread) title = '螺紋';
  if (f.extensions?.sheetMetal || f.extensions?.structuralMember || f.extensions?.weldmentTreatment) title = fallback;
  const english = transform?.mode || (types[f.type] ? f.type + ' · ' + target : fallback);
  title = tr(title, english);
  const custom = f.name && ![fallback, f.type, 'Extrude', 'Revolve', 'Cut', 'Boolean'].includes(f.name)
    && !/^(Transform |Subtract .* from |Union |Intersect )/.test(f.name);
  if (custom && f.name !== title && !(tr(true,false) && /^(Extrude|Cut|Revolve|Fillet|Chamfer|Shell) \d+$/.test(f.name))) title += ' · ' + f.name;
  const details = [];
  const bodies = part.bodies;
  const nameOf = id => bodyName(bodies.find(item => item.id === id)?.name || id);
  const targets = policy.targetBodyIds || (f.createdBodyId ? [f.createdBodyId] : []);
  const names = targets.map(nameOf).join('、');
  let summary = dims;
  if (f.type === 'fillet' || f.type === 'chamfer') {
    const amount = f.variableRadii?.length ? num(f.variableRadii[0].startRadius) + ' → ' + num(f.variableRadii[0].endRadius) : num(f.r);
    const count = f.faces?.length ? f.faces.length + ' 個面' : (f.edges?.length || 0) + ' 條邊線';
    summary = tr((f.type === 'fillet' ? '半徑 ' : '距離 ') + amount + ' mm · ' + count + (f.tangentPropagation ? ' · 相切連鎖' : ''), dims);
  }
  if (f.type === 'revolve') summary = num(f.angle ?? 360) + '° · ' + names;
  if (f.type === 'boolean') summary = names + ' ' + ({ add: '∪', subtract: '−', intersect: '∩' }[target] || '·') + ' ' + (f.toolBodyIds || []).map(nameOf).join('、');
  if (transform?.translation) summary = 'Δ ' + transform.translation.map(num).join(', ') + ' mm';
  if (transform?.angle != null) summary = num(transform.angle) + '° · ' + names;
  if (transform?.factor != null) summary = '× ' + num(transform.factor) + ' · ' + names;
  if (f.type === 'shell') summary = num(f.t) + ' mm · ' + tr('開口 ', 'Openings ') + f.faces.length;
  if (f.type === 'loft') summary = f.sections.length + tr(' 個截面', ' sections') + (f.ruled ? tr(' · 直紋', ' · Ruled') : tr(' · 平滑', ' · Smooth'));
  if (f.type === 'imported-step') summary = tr('無原始建模歷程', 'No prior feature history');
  if (f.suppressed) summary = tr('已抑制 · ', 'Suppressed · ') + summary;
  const add = (label, value) => { if (value) details.push([label, value]); };
  if (f.sketch) {
    const plane = f.onFace ? tr('支撐面', 'Support face') : f.plane?.name || tr('基準面', 'Base plane');
    add(tr('草圖', 'Sketch'), plane + (f.sketch.z ? ' · Z ' + f.sketch.z + ' mm' : ''));
    for (const s of f.sketch.shapes || []) {
      if (s.kind === 'rect') add(tr('矩形', 'Rectangle'), dimensions([s.w, s.h]));
      else if (s.kind === 'circle') add(tr('圓', 'Circle'), 'R ' + num(s.r) + ' mm');
      else if (s.kind === 'poly') {
        const points = s.pts.flatMap(point => point.length === 4 ? [point.slice(0, 2), point.slice(2)] : [point]);
        const extents = [0, 1].map(axis => points.map(p => p[axis]));
        const spans = extents.map(values => Math.max(...values) - Math.min(...values));
        add(tr('輪廓', 'Profile'), s.pts.length + tr(' 段', ' segments') + (spans.every(Number.isFinite) && s.pts.every(p => p.length === 2) ? ' · ' + dimensions(spans) : ''));
      } else add(tr('圖形', 'Shape'), s.kind);
      if (s.x != null && s.y != null) add(tr('中心', 'Center'), [s.x, s.y].map(num).join(', ') + ' mm');
    }
  }
  const refs = new Set([f.sketchId, f.profileSketchId, f.pathSketchId, f.centerlineSketchId, ...(f.guideSketchIds || []),
    ...(f.sections || []).map(s => s.sketchId), ...(f.inputRefs || []).filter(ref => ref.ownerKind === 'sketch').map(ref => ref.ownerId)]);
  for (const id of refs) if (id) add(tr('草圖', 'Sketch'), part.sketches.find(s => s.id === id)?.name || id);
  for (const ref of f.inputRefs || []) if (ref.ownerKind === 'datum') add(tr('基準', 'Datum'), part.referenceGeometry.find(d => d.id === ref.ownerId)?.name || ref.ownerId);
  add(target === 'new-body' ? tr('建立', 'Creates') : tr('作用於', 'Target'), names);
  if (f.sourceBodyId) add(tr('來源', 'Source'), nameOf(f.sourceBodyId));
  if (f.toolBodyIds?.length) add(tr('工具', 'Tool'), f.toolBodyIds.map(nameOf).join('、') + (policy.keepTools === false ? tr(' · 併入', ' · Consumed') : tr(' · 保留', ' · Kept')));
  const dependencies = new Set((f.inputRefs || []).filter(ref => ref.ownerKind === 'feature').map(ref => ref.ownerId));
  for (const id of new Set([...targets, f.sourceBodyId, ...(f.toolBodyIds || []), ...(f.inputRefs || []).filter(ref => ref.ownerKind === 'body').map(ref => ref.ownerId)])) {
    if (!id) continue;
    const body = bodies.find(item => item.id === id);
    const previous = body?.featureIds.filter(key => part.featureOrder.indexOf(key) < part.featureOrder.indexOf(f.id)).at(-1);
    if (previous) dependencies.add(previous);
  }
  const earlier = [...dependencies].map(id => part.featureOrder.indexOf(id) + 1).filter(Boolean);
  if (earlier.length) add(tr('依賴步驟', 'Depends on'), earlier.map(index => '#' + index).join('、'));
  if (f.faces?.length || f.edges?.length) add(tr('參照', 'References'), f.faces?.length ? f.faces.length + tr(' 個面', ' faces') : f.edges.length + tr(' 條邊', ' edges'));
  return { title, summary, details };
}

export function mountFeatureTimeline({ THREE, scene, partGroup, canvas, fetchFrame, ready, invalidate, notify, select, failureText }) {
  const list = document.getElementById('bw-history');
  const hud = document.createElement('div');
  hud.className = 'ft-hud';
  hud.hidden = true;
  hud.innerHTML = '<div><strong></strong><span role="status"></span></div><button type="button"></button>';
  canvas.parentElement.append(hud);
  const status = hud.querySelector('span');
  const group = new THREE.Group();
  group.quaternion.copy(partGroup.quaternion);
  scene.add(group);
  let part, step = null, selected = null, debounce, serial = 0, busy = false;
  const expanded = new Set();
  const handle = document.createElement('span');
  handle.className = 'ft-handle';
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-valuemin', '0');
  handle.tabIndex = 0;
  handle.draggable = false;
  let dragging = false;
  const rows = [];
  const total = () => rows.length;
  const marker = () => rows.findIndex(row => row.id === part?.metadata?.rollbackFeatureId) + 1 || total();
  const position = () => step ?? marker();
  function clearGeometry() {
    for (const item of group.children) {
      item.geometry.dispose();
      item.material.dispose();
    }
    group.clear();
    partGroup.visible = true;
    invalidate();
  }
  function display(meshes) {
    clearGeometry();
    const colors = { base: 0x91a9bc, selected: 0x48aee5 };
    for (const data of meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(data.vertices, 3));
      geometry.setIndex(new THREE.BufferAttribute(data.triangles, 1));
      if (data.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      else geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color: colors[data.role], roughness: 0.68, metalness: 0.1, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.modelSolid = true;
      group.add(mesh);
    }
    partGroup.visible = false;
    invalidate();
  }
  function sync() {
    const at = position();
    hud.hidden = step === null;
    hud.querySelector('button').textContent = tr('返回設計', 'Exit preview');
    const current = rows[at - 1];
    hud.querySelector('strong').textContent = tr('預覽 ', 'Preview ') + at + ' / ' + total() + '　' + (current?.title || tr('空白零件', 'Blank part'));
    for (const [i, row] of rows.entries()) {
      row.li.classList.toggle('ft-future', step !== null && i >= at);
      row.li.classList.toggle('ft-current', step !== null && i + 1 === at);
    }
    handle.title = tr('上下拖曳以回溯歷程，按 Esc 返回設計', 'Drag to preview earlier steps. Esc to exit.');
    handle.setAttribute('aria-label', handle.title);
    handle.setAttribute('aria-valuemax', total());
    handle.setAttribute('aria-valuenow', at);
    handle.classList.toggle('ft-first', !at);
    const destination = (current || rows[0])?.li;
    if (!dragging && destination && handle.parentElement !== destination) destination.append(handle);
  }
  function exit() {
    if (step === null) return;
    clearTimeout(debounce);
    serial++;
    step = null;
    clearGeometry();
    sync();
  }
  let queued = false;
  async function draw() {
    if (busy) { queued = true; return; }
    const token = serial;
    busy = true;
    try {
      const frame = step === 0 ? { meshes: [] } : await fetchFrame(step);
      if (token !== serial) return;
      display(frame.meshes);
      const row = rows[step - 1];
      if (frame.suppressed) status.textContent = tr('此特徵已抑制', 'Suppressed');
      else status.textContent = row?.summary || tr('尚未建立特徵', 'No features yet');
      if (part.bodyPatterns?.length) status.append(tr(' · 陣列另列', ' · Patterns excluded'));
    } catch (error) {
      if (token !== serial) return;
      clearGeometry();
      sync();
      status.textContent = tr('預覽失敗，已恢復原圖。', 'Preview failed. Original restored. ') + failureText(error);
    } finally {
      busy = false;
      if (queued) {
        queued = false;
        if (step !== null) draw();
      }
    }
  }
  function seek(index, drag = false) {
    if (!total() || !ready()) {
      sync();
      return notify(tr('請先完成目前操作並等模型重建。', 'Finish the current command and rebuild first.'));
    }
    serial++;
    clearTimeout(debounce);
    step = Math.min(total(), Math.max(0, index));
    sync();
    status.textContent = tr('正在產生預覽…', 'Preparing preview…');
    const row = rows[step - 1]?.li;
    if (row && !drag) row.scrollIntoView({ block: 'nearest' });
    if (drag) debounce = setTimeout(draw, 90);
    else draw();
  }
  handle.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = event => {
    if (!dragging) return;
    const y = event.clientY;
    const tree = list.closest('.ws-tree');
    const bounds = tree.getBoundingClientRect();
    if (y < bounds.top + 60) tree.scrollTop -= 18;
    else if (y > bounds.bottom - 30) tree.scrollTop += 18;
    const index = rows.findIndex(row => {
      const rect = row.li.getBoundingClientRect();
      return rect.height && y < rect.top + rect.height / 2;
    });
    const next = index < 0 ? total() : index;
    if (next !== position()) seek(next, true);
    const target = rows[next ? next - 1 : 0].li.getBoundingClientRect();
    const home = handle.parentElement.getBoundingClientRect();
    handle.style.transform = 'translateY(' + ((next ? target.bottom : target.top) - (handle.classList.contains('ft-first') ? home.top : home.bottom)) + 'px)';
  };
  handle.onlostpointercapture = () => {
    dragging = false;
    handle.style.transform = '';
    sync();
  };
  handle.onclick = event => event.stopPropagation();
  handle.onkeydown = event => {
    const next = { ArrowUp: position() - 1, ArrowDown: position() + 1, Home: 0, End: total() }[event.key];
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    seek(next);
    handle.focus({ preventScroll: true });
  };
  hud.querySelector('button').onclick = exit;
  document.addEventListener('pointerdown', event => {
    if (step === null || event.target === canvas || hud.contains(event.target)) return;
    if (!event.target.closest('#bw-history .hi-sel, #bw-history .ft-expand, #bw-history .ft-handle')) exit();
  }, true);
  window.addEventListener('keydown', event => {
    if (step === null || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      exit();
    } else if (event.ctrlKey || event.metaKey || event.key === 'Delete') exit();
  }, true);
  function reset(next, selectedId) {
    if (step !== null && part !== next) exit();
    if (part?.id !== next?.id) expanded.clear();
    part = next;
    selected = selectedId;
    rows.length = 0;
  }
  function addRow(li, f, fallback, dims) {
    const { details } = describe(f, part, fallback, dims);
    const index = rows.length + 1;
    const primary = li.querySelector('.hi-sel');
    const edit = li.querySelector('[data-edit]');
    const row = { id: f.id, li };
    row.refresh = () => {
      const { title, summary } = describe(f, part, fallback, dims);
      row.title = title;
      row.summary = summary;
      primary.querySelector('.hi-n').textContent = index + '. ' + title;
      primary.querySelector('.hi-d').textContent = summary + (li.classList.contains('err') ? tr(' · 失敗', ' · Failed') : '');
      primary.title = title + ' · ' + summary + (edit ? tr(' · 雙擊編輯', ' · Double-click to edit') : '');
    };
    row.refresh();
    rows.push(row);
    const expand = document.createElement('button');
    expand.className = 'ft-expand';
    expand.type = 'button';
    expand.setAttribute('aria-label', tr('展開步驟 ', 'Expand step ') + index);
    const info = document.createElement('div');
    info.className = 'ft-info';
    const toggle = open => {
      expand.textContent = open ? '▾' : '▸';
      expand.setAttribute('aria-expanded', String(open));
      info.hidden = !open;
      if (open) expanded.add(f.id);
      else expanded.delete(f.id);
    };
    for (const [key, value] of details) {
      const line = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = key;
      line.append(label, document.createTextNode(value));
      info.append(line);
    }
    const preview = document.createElement('button');
    preview.type = 'button';
    preview.textContent = tr('預覽至此步', 'Preview to here');
    preview.onclick = () => seek(index);
    info.append(preview);
    info.onclick = event => event.stopPropagation();
    expand.onclick = event => {
      event.stopPropagation();
      toggle(info.hidden);
    };
    toggle(expanded.has(f.id));
    li.prepend(expand);
    li.append(info);
    primary.onclick = event => {
      event.stopPropagation();
      if (step !== null) seek(index);
      else {
        selected = selected === f.id ? null : f.id;
        select(selected);
      }
    };
    primary.ondblclick = event => {
      event.stopPropagation();
      exit();
      if (edit) edit.click();
      else {
        select(f.id);
        selected = f.id;
        toggle(true);
      }
    };
  }
  function finish() {
    if (!rows.length) { exit(); return; }
    sync();
  }
  new MutationObserver(() => {
    for (const row of rows) row.refresh();
    sync();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  return { reset, addRow, finish, exit, active: () => step !== null, title: id => rows.find(row => row.id === id)?.title };
}
