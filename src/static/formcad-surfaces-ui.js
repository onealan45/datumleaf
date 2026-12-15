import { studioV5RootPart } from './studio-v5-runtime-document.js';
import { appendFormcadSurfaceFeature, assertFormcadSurfaceFeature, FORMCAD_SURFACE_SCHEMA } from './formcad-surfaces.js';

export function mountSurfaceTools({ showPanel = panel => panel.show(), getProject, commitProject, beginOperation, notify, newId }) {
  const anchor = document.querySelector('[data-v5-command="loft"]');
  if (!anchor) return;
  const button = document.createElement('button');
  button.type = 'button'; button.id = 'formcad-surface-open'; button.className = 'wsr-btn is-compact';
  button.innerHTML = '<span class="wsr-i" aria-hidden="true">▱</span><span class="wsr-label">曲面</span>';
  button.title = '建立或編輯精確曲面、縫合與加厚'; anchor.after(button);
  const dialog = document.createElement('dialog'); dialog.id = 'formcad-surfaces'; dialog.className = 'ws-v5-command';
  dialog.setAttribute('aria-labelledby', 'fc-surface-title');
  dialog.innerHTML = `<form id="fc-surface-form"><header><span>精確曲面</span><h2 id="fc-surface-title">曲面建構與編輯</h2></header><div class="ws-v5-command-fields">
    <label class="is-wide">特徵<select id="fc-surface-existing"><option value="">新增特徵</option></select></label>
    <label>名稱<input id="fc-surface-name" value="曲面" maxlength="160" required></label>
    <label>操作<select id="fc-surface-operation"><option value="plane">平面曲面</option><option value="boundary">邊界曲面</option><option value="loft">放樣曲面</option><option value="sweep">掃掠曲面</option><option value="trim">修剪曲面</option><option value="extend">延伸曲面</option><option value="sew">縫合曲面</option><option value="offset">偏移曲面</option><option value="thicken">加厚成實體</option><option value="solidify">封閉成實體</option></select></label>
    <label class="is-wide">幾何輸入<select id="fc-surface-input-mode"><option value="basic">基本欄位</option><option value="advanced">進階 JSON 定義</option></select></label>
    <label data-fc-ops="plane loft sweep">截面<select id="fc-surface-profile"><option value="rectangle">矩形</option><option value="circle">圓形</option></select></label>
    <label data-fc-ops="plane sweep">寬度／半徑（mm）<input id="fc-surface-width" value="100" required></label>
    <label data-fc-ops="plane sweep">高度（矩形，mm）<input id="fc-surface-height" value="60" required></label>
    <label class="is-wide" data-fc-ops="plane">中心 X, Y, Z（mm）<input id="fc-surface-origin" value="0, 0, 0" required></label>
    <label class="is-wide" data-fc-ops="plane">法向量<input id="fc-surface-normal" value="0, 0, 1" required></label>
    <label class="is-wide" data-fc-ops="plane sweep">截面 X 方向<input id="fc-surface-xdirection" value="1, 0, 0" required></label>
    <label class="is-wide" data-fc-ops="loft">截面：每行 Z, 寬度, 高度（圓形：Z, 半徑）<textarea id="fc-surface-sections" rows="4" required>0, 100, 60\n50, 60, 40</textarea></label>
    <label data-fc-ops="loft">連接方式<select id="fc-surface-ruled"><option value="false">平滑放樣</option><option value="true">直紋放樣</option></select></label>
    <label class="is-wide" data-fc-ops="sweep">路徑：每行 X, Y, Z（mm）<textarea id="fc-surface-path" rows="4" required>0, 0, 0\n0, 0, 50</textarea></label>
    <label class="is-wide" data-fc-ops="boundary">邊界頂點：每行 X, Y, Z（mm，依序連接並自動封閉）<textarea id="fc-surface-boundary" rows="4" required>-50, -30, 0\n50, -30, 0\n50, 30, 0\n-50, 30, 0</textarea></label>
    <label class="is-wide" data-fc-ops="boundary">接縫連續性<select id="fc-surface-continuity"><option value="">G0 位置</option><option value="G1">直邊填面 · G1 相切</option><option value="G2">直邊填面 · G2 曲率檢查</option><option value="blend-G1">平行邊轉接 · G1 三次曲線</option><option value="blend-G2">平行邊轉接 · G2 五次曲線</option></select></label>
    <label class="is-wide" data-fc-ops="trim extend">輪廓<select id="fc-surface-region"><option value="rectangle">矩形範圍</option><option value="polygon">自訂直線、圓弧、貝茲及內孔</option></select></label>
    <label class="is-wide" data-fc-ops="trim extend">範圍：U 起點, U 終點, V 起點, V 終點（%）<input id="fc-surface-bounds" value="25, 75, 25, 75" required></label>
    <label class="is-wide" data-fc-ops="trim extend">每行填終點 U,V（%）。圓弧再填一個通過點，三次貝茲再填兩個控制點，以逗號分隔。先填外框，每個孔隔一空行，自動封閉。<textarea id="fc-surface-contours" rows="6" required>10,10\n90,10\n90,70\n70,90\n10,90\n\n40,40\n60,40\n60,60\n40,60</textarea></label>
    <label class="is-wide" data-fc-ops="boundary trim extend sew offset thicken solidify">來源曲面（Ctrl 可複選）<select id="fc-surface-sources" multiple size="5"></select></label>
    <label data-fc-ops="offset thicken">帶正負號距離／厚度（mm）<input id="fc-surface-distance" value="2" required></label>
    <label data-fc-ops="boundary trim extend sew offset solidify">幾何容差（mm）<input id="fc-surface-tolerance" value="0.000001" required></label>
    <p class="is-wide" id="fc-surface-hint" role="status"></p>
    <div class="is-wide" id="fc-surface-advanced" hidden><p>目前使用進階 JSON；基本幾何欄位已停用。可定義任意位置與方向的截面，尺寸可使用專案參數運算式。完整驗證通過後才會更新專案。</p><label>曲面定義 JSON<textarea id="fc-surface-json" rows="8" spellcheck="false" required disabled></textarea></label></div>
    </div><p id="fc-surface-error" class="ws-v5-command-error" role="alert"></p><footer><button type="button" id="fc-surface-cancel">取消</button><button type="submit" class="ws-primary">套用</button></footer></form>`;
  document.querySelector('.cadstudio-app').appendChild(dialog);
  const $ = id => document.getElementById(id);
  const hints = {
    plane:'建立矩形或圓形的開放曲面，只有面積，沒有實體體積。',
    boundary:'依 3～32 個頂點建立直線邊界。G1、G2 各來源需與輪廓共用一條完整直邊。每條接縫取 9 點檢查位置和法向，G2 另檢查橫截面曲率差不大於 0.0001/mm。',
    loft:'依序連接 2～16 個封閉截面，保留兩端開口；截面皆以原點為中心。',
    sweep:'沿 2～32 個點的折線路徑掃掠截面；截面法向由路徑起始方向決定。',
    trim:'沿單一曲面的 U/V 方向裁切，保留原有孔洞。0～100% 代表原範圍，25～75% 保留中間一半。可指定外框與多個內孔。',
    extend:'沿平面或圓柱面的 U/V 方向延伸，並保留原範圍。例如 -25～125% 向兩側各延伸四分之一；圓周不能超過一圈。',
    sew:'選取相接的曲面並縫合。斷開或非流形結果會拒絕建立。',
    offset:'選取一個來源曲面。正負距離決定偏移側，零距離不接受。',
    thicken:'選取一個來源曲面。通過實體有效性檢查後才會產生體積。',
    solidify:'選取一個封閉曲面殼，或能縫合成封閉殼的曲面集合。開口殼會回報錯誤。',
  };
  const part = project => {
    if (project.rootDocument.kind !== 'part') throw new Error('請開啟零件，或進入組合件內編輯後建立曲面。');
    return studioV5RootPart(project);
  };
  const cell = text => { const trimmed = text.trim(); if (!trimmed) throw new Error('座標或尺寸不能空白。'); const n = Number(trimmed); return Number.isFinite(n) ? n : trimmed; };
  const row = (text, count) => { const values = text.split(',').map(cell); if (values.length !== count) throw new Error('需要 ' + count + ' 個以逗號分隔的值。'); return values; };
  const advancedMode = () => $('fc-surface-input-mode').value === 'advanced';
  function availableSources() {
    const current = part(getProject()); const editing = $('fc-surface-existing').value;
    const limit = editing ? current.featureOrder.indexOf(editing) : Infinity;
    return current.bodies.filter(body => body.kind === 'surface' && !body.suppressed && current.featureOrder.indexOf(body.createdByFeatureId) < limit);
  }
  function updateFields() {
    const operation = $('fc-surface-operation').value;
    const advanced = advancedMode();
    dialog.querySelectorAll('[data-fc-ops]').forEach(label => {
      const polygon = $('fc-surface-region').value === 'polygon';
      const visible = !advanced && label.dataset.fcOps.split(' ').includes(operation)
        && !(label.contains($('fc-surface-bounds')) && polygon)
        && !(label.contains($('fc-surface-contours')) && !polygon)
        && !(label.contains($('fc-surface-sources')) && operation === 'boundary' && !$('fc-surface-continuity').value);
      label.hidden = !visible; label.querySelectorAll('input,select,textarea').forEach(control => { control.disabled = !visible; });
    });
    $('fc-surface-advanced').hidden = !advanced;
    $('fc-surface-json').disabled = !advanced;
    $('fc-surface-hint').textContent = operation==='boundary' && $('fc-surface-continuity').value.startsWith('blend-')
      ? '輸入四個角點，指定兩條等長平行直邊。以一或兩片共邊曲面控制相切或曲率，兩側以曲線接合。只有一個來源時，另一端使用平行切面及零曲率。' : hints[operation];
    const selected = new Set([...$('fc-surface-sources').selectedOptions].map(option => option.value));
    $('fc-surface-sources').replaceChildren();
    const available = availableSources();
    for (const [index,body] of available.entries()) {
      const duplicate = available.some(other=>other!==body && other.name===body.name);
      const option = new Option(duplicate ? (index+1)+' · '+body.name : body.name,body.id,false,selected.has(body.id)); $('fc-surface-sources').append(option);
    }
  }
  function basicDefinition() {
    const operation = $('fc-surface-operation').value;
    const shape = (w,h) => $('fc-surface-profile').value === 'circle' ? {kind:'circle',radius:w} : {kind:'rectangle',width:w,height:h};
    const section = (profile,origin) => ({profile,origin,normal:[0,0,1],xDirection:[1,0,0]});
    const data = {schema:FORMCAD_SURFACE_SCHEMA};
    if (operation === 'plane') data.section = {...section(shape(cell($('fc-surface-width').value),cell($('fc-surface-height').value)),row($('fc-surface-origin').value,3)),normal:row($('fc-surface-normal').value,3),xDirection:row($('fc-surface-xdirection').value,3)};
    else if (operation === 'boundary') {
      data.points = $('fc-surface-boundary').value.trim().split(/\n+/).map(line => row(line,3));
      data.tolerance = cell($('fc-surface-tolerance').value);
      if ($('fc-surface-continuity').value) {
        const selected=$('fc-surface-continuity').value;
        data.continuity=selected.slice(-2);
        if (selected.startsWith('blend-')) data.blend=true;
        data.sourceBodyIds=[...$('fc-surface-sources').selectedOptions].map(option=>option.value);
      }
    } else if (operation === 'loft') {
      data.sections = $('fc-surface-sections').value.trim().split(/\n+/).map(line => { const values = row(line,$('fc-surface-profile').value==='circle'?2:3); return section(shape(values[1],values[2]),[0,0,values[0]]); });
      data.ruled = $('fc-surface-ruled').value==='true';
    } else if (operation === 'sweep') {
      data.profile = shape(cell($('fc-surface-width').value),cell($('fc-surface-height').value));
      data.path = $('fc-surface-path').value.trim().split(/\n+/).map(line => row(line,3)); data.xDirection = row($('fc-surface-xdirection').value,3);
    } else {
      data.sourceBodyIds = [...$('fc-surface-sources').selectedOptions].map(option=>option.value);
      if (operation==='thicken') data.thickness=cell($('fc-surface-distance').value);
      else {
        data.tolerance=cell($('fc-surface-tolerance').value);
        if(operation==='offset')data.distance=cell($('fc-surface-distance').value);
        if(['trim','extend'].includes(operation)) {
          const ratio = value=>typeof value==='number'?value/100:'('+value+')/100';
          if ($('fc-surface-region').value === 'polygon') data.contours=$('fc-surface-contours').value.trim().split(/\n\s*\n/).map(ring=>ring.split('\n').map(line=>line.split(',').map(cell).map(ratio)));
          else data.bounds=row($('fc-surface-bounds').value,4).map(ratio);
        }
      }
    }
    return data;
  }
  function definition() {
    return advancedMode() ? JSON.parse($('fc-surface-json').value) : basicDefinition();
  }
  function canUseBasic(operation, data) {
    const scalar = value => !/[\r\n]/u.test(String(value));
    const rowCell = value => scalar(value) && !String(value).includes(',');
    const vector = values => values.every(rowCell);
    const profile = value => value.kind === 'circle' ? scalar(value.radius) : scalar(value.width) && scalar(value.height);
    const sameVector = (actual, expected) => actual.every((value,index) => value === expected[index]);
    if (operation === 'plane') return profile(data.section.profile) && vector(data.section.origin) && vector(data.section.normal) && vector(data.section.xDirection);
    if (operation === 'boundary') return data.points.every(vector) && scalar(data.tolerance);
    if (operation === 'sweep') return profile(data.profile) && data.path.every(vector) && vector(data.xDirection);
    if (operation === 'loft') return data.sections.every(entry => entry.profile.kind === data.sections[0].profile.kind
      && entry.origin[0] === 0 && entry.origin[1] === 0 && sameVector(entry.normal,[0,0,1]) && sameVector(entry.xDirection,[1,0,0])
      && rowCell(entry.origin[2]) && (entry.profile.kind === 'circle' ? rowCell(entry.profile.radius) : rowCell(entry.profile.width) && rowCell(entry.profile.height)));
    const sources = new Set(availableSources().map(body => body.id));
    return data.sourceBodyIds.every(id => sources.has(id)) && [data.distance,data.thickness,data.tolerance].filter(value => value !== undefined).every(scalar)
      && (!data.bounds || data.bounds.every(value => typeof value === 'number'))
      && (!data.contours || data.contours.flat(2).every(value=>typeof value==='number'));
  }
  function populateBasic(operation, data) {
    const set = (id, value) => { $(id).value = String(value); };
    const profile = value => {
      set('fc-surface-profile',value.kind);
      set('fc-surface-width',value.kind === 'circle' ? value.radius : value.width);
      set('fc-surface-height',value.kind === 'rectangle' ? value.height : 60);
    };
    if (operation === 'plane') {
      profile(data.section.profile); set('fc-surface-origin',data.section.origin.join(', '));
      set('fc-surface-normal',data.section.normal.join(', ')); set('fc-surface-xdirection',data.section.xDirection.join(', '));
    } else if (operation === 'boundary') {
      set('fc-surface-boundary',data.points.map(point=>point.join(', ')).join('\n')); set('fc-surface-tolerance',data.tolerance);
      set('fc-surface-continuity',(data.blend?'blend-':'')+(data.continuity || ''));
      for (const option of $('fc-surface-sources').options) option.selected = data.sourceBodyIds?.includes(option.value) || false;
    } else if (operation === 'loft') {
      set('fc-surface-profile',data.sections[0].profile.kind); set('fc-surface-ruled',data.ruled);
      set('fc-surface-sections',data.sections.map(entry => [entry.origin[2],...(entry.profile.kind === 'circle' ? [entry.profile.radius] : [entry.profile.width,entry.profile.height])].join(', ')).join('\n'));
    } else if (operation === 'sweep') {
      profile(data.profile); set('fc-surface-path',data.path.map(point => point.join(', ')).join('\n')); set('fc-surface-xdirection',data.xDirection.join(', '));
    } else {
      for (const option of $('fc-surface-sources').options) option.selected = data.sourceBodyIds.includes(option.value);
      if (operation === 'thicken') set('fc-surface-distance',data.thickness);
      else {
        set('fc-surface-tolerance',data.tolerance);
        if (operation === 'offset') set('fc-surface-distance',data.distance);
        if (['trim','extend'].includes(operation)) {
          set('fc-surface-region',data.contours?'polygon':'rectangle');
          if (data.contours) set('fc-surface-contours',data.contours.map(ring=>ring.map(at=>at.map(v=>v*100).join(', ')).join('\n')).join('\n\n'));
          else set('fc-surface-bounds',data.bounds.map(value=>value*100).join(', '));
        }
      }
    }
  }
  function loadDefinition(operation, data) {
    const basic = canUseBasic(operation,data);
    $('fc-surface-input-mode').value = basic ? 'basic' : 'advanced';
    $('fc-surface-json').value = basic ? '' : JSON.stringify(data,null,2);
    updateFields();
    if (basic) { populateBasic(operation,data); updateFields(); }
  }
  $('fc-surface-region').addEventListener('change',updateFields);
  $('fc-surface-continuity').addEventListener('change',updateFields);
  $('fc-surface-operation').addEventListener('change', () => {
    if (!$('fc-surface-existing').value && ['trim','extend'].includes($('fc-surface-operation').value)) $('fc-surface-bounds').value=$('fc-surface-operation').value==='trim'?'25, 75, 25, 75':'-25, 125, -25, 125';
    updateFields();
  });
  $('fc-surface-input-mode').addEventListener('change', () => {
    try {
      $('fc-surface-error').textContent = '';
      if (advancedMode()) $('fc-surface-json').value = JSON.stringify(basicDefinition(),null,2);
      else {
        const data = JSON.parse($('fc-surface-json').value); const operation = $('fc-surface-operation').value;
        assertFormcadSurfaceFeature({type:'surface',operation,resultPolicy:{kind:['thicken','solidify'].includes(operation)?'new-body':'surface'},surface:data});
        if (!canUseBasic(operation,data)) throw new Error('此定義含基本欄位無法完整表示的截面、運算式或來源，請繼續使用進階 JSON。');
        updateFields(); populateBasic(operation,data); $('fc-surface-json').value = '';
      }
      updateFields();
    } catch (error) {
      $('fc-surface-input-mode').value = advancedMode() ? 'basic' : 'advanced';
      updateFields(); $('fc-surface-error').textContent = String(error.message||error);
    }
  });
  $('fc-surface-existing').addEventListener('change', () => {
    const feature=part(getProject()).features.find(entry=>entry.id===$('fc-surface-existing').value);
    $('fc-surface-operation').disabled=Boolean(feature);
    $('fc-surface-error').textContent='';
    if (feature) { $('fc-surface-operation').value=feature.operation; $('fc-surface-name').value=feature.name; loadDefinition(feature.operation,feature.surface); }
    else { $('fc-surface-name').value='曲面'; $('fc-surface-input-mode').value='basic'; $('fc-surface-json').value=''; }
    updateFields();
  });
  function open(featureId = null) {
    try {
      const current=part(getProject()); $('fc-surface-existing').replaceChildren(new Option('新增特徵',''));
      for(const feature of current.features.filter(entry=>entry.type==='surface'))$('fc-surface-existing').append(new Option(feature.name,feature.id));
      $('fc-surface-operation').disabled=false; $('fc-surface-input-mode').value='basic'; $('fc-surface-json').value=''; $('fc-surface-error').textContent=''; updateFields(); showPanel(dialog);
      if(featureId) { $('fc-surface-existing').value=featureId; $('fc-surface-existing').dispatchEvent(new Event('change')); }
    } catch(error) { notify(error.message); }
  }
  button.addEventListener('click', () => beginOperation(() => open()));
  $('fc-surface-cancel').addEventListener('click',()=>dialog.close());
  $('fc-surface-form').addEventListener('submit',event=>{
    event.preventDefault();
    try {
      const surface=definition(); const operation=$('fc-surface-operation').value; const name=$('fc-surface-name').value.trim();
      const featureId=$('fc-surface-existing').value;
      commitProject(featureId?'編輯曲面':'建立曲面',project=>{
        const current=part(project);
        if(!featureId)return appendFormcadSurfaceFeature(project,{partId:current.id,featureId:'surface-'+newId(),bodyId:'surface-body-'+newId(),name,operation,surface});
        const next=structuredClone(project); const edited=part(next).features.find(entry=>entry.id===featureId);
        if(!edited)throw new Error('曲面特徵已不存在。');
        edited.name=name; edited.surface=surface; assertFormcadSurfaceFeature(edited); return next;
      });
      dialog.close(); notify('曲面特徵已更新，正在重新計算幾何。');
    } catch(error) { $('fc-surface-error').textContent=String(error.message||error); }
  });
  return { open };
}
