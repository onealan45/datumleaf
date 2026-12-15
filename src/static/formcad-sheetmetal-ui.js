import { studioV5RootPart } from './studio-v5-runtime-document.js';
import { createFlatPatternWithBendLines } from './formcad-sheetmetal.js';

export function mountSheetMetalTools({ showPanel = panel => panel.show(), getProject, commitOperations, notify, newId }) {
  const sourceButton = document.getElementById('bw-sheet-metal-open');
  if (!sourceButton) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wsr-btn is-large';
  button.id = 'formcad-flat-open';
  button.title = '建立鈑金角落避讓、精確展開與含折彎線 DXF';
  button.innerHTML = '<span class="wsr-i" aria-hidden="true"><svg class="ws-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"><path d="M7 3h10v5h5v8h-5v5H7v-5H2V8h5z"/><path d="M7 8h10v8H7z" stroke-dasharray="2 2"/></svg></span><span class="wsr-label">展開／避讓</span>';
  sourceButton.after(button);
  const dialog = document.createElement('dialog');
  dialog.className = 'ws-v5-command';
  dialog.id = 'formcad-sheetmetal';
  dialog.setAttribute('aria-labelledby', 'formcad-sheetmetal-title');
  dialog.innerHTML = `<form id="formcad-sheetmetal-form"><header><span>鈑金 · 基板邊翻邊</span><h2 id="formcad-sheetmetal-title">展開與折彎參照</h2></header><div class="ws-v5-command-fields">
    <label class="is-wide">鈑金基板<select id="formcad-sheetmetal-base" required></select></label>
    <label class="is-wide">操作<select id="formcad-sheetmetal-action"><option value="flat">建立或檢視展開</option><option value="relief">新增角落避讓</option></select></label>
    <fieldset id="formcad-relief-fields" class="is-wide" hidden disabled><label>角落索引（由 0 起）<input id="formcad-relief-index" type="number" min="0" max="63" value="0" step="1"></label><label>避讓形狀<select id="formcad-relief-style"><option value="rectangular">矩形</option><option value="circular">圓形</option></select></label></fieldset>
    <p class="is-wide">先建立基板與角落避讓，再新增翻邊，最後建立展開。此工具支援基板直邊的 1°～179° 翻邊。連續平行折彎、局部翻邊與開口摺邊請使用「多段折彎」。</p>
    <p id="formcad-flat-summary" class="is-wide" role="status"></p></div>
    <p id="formcad-flat-error" class="ws-v5-command-error" role="alert"></p>
    <footer><button type="button" id="formcad-flat-close">關閉</button><button type="button" id="formcad-flat-folded">顯示折彎件</button><button type="button" id="formcad-flat-dxf">下載 DXF</button><button type="submit" class="ws-primary" id="formcad-flat-apply">建立／顯示展開</button></footer></form>`;
  document.querySelector('.cadstudio-app').appendChild(dialog);
  const $ = (id) => document.getElementById(id);
  const baseSelect = $('formcad-sheetmetal-base');
  const error = $('formcad-flat-error');
  const summary = $('formcad-flat-summary');
  function part() {
    const project = getProject();
    if (project.rootDocument.kind !== 'part') throw new Error('請先開啟鈑金零件，或進入組合件內編輯。');
    return studioV5RootPart(project);
  }
  function flatFeature() {
    return part().features.find((entry) => entry.extensions?.sheetMetal?.kind === 'flat-pattern'
      && entry.extensions.sheetMetal.baseFeatureId === baseSelect.value);
  }
  function refresh() {
    const flat = flatFeature();
    $('formcad-flat-dxf').disabled = !flat;
    $('formcad-flat-folded').disabled = !flat;
    if (!flat) { summary.textContent = '尚未建立展開。'; return; }
    const output = createFlatPatternWithBendLines(getProject(), flat.id);
    summary.textContent = '展開面積 ' + output.plan.flatArea.toFixed(3) + ' mm² · ' + output.bends.length
      + ' 個折彎。DXF 分層輸出外框、折彎中心線與彎曲區邊界。';
  }
  function showRepresentation(flatVisible) {
    const flat = flatFeature();
    if (!flat) throw new Error('請先建立展開。');
    const bodies = part().bodies;
    const flatBody = bodies.find((entry) => entry.createdByFeatureId === flat.id);
    const baseBodyId = flat.extensions.sheetMetal.baseBodyId;
    if (!flatBody || !bodies.some((entry) => entry.id === baseBodyId)) throw new Error('鈑金實體參照已失效。');
    commitOperations(flatVisible ? '顯示鈑金展開' : '顯示鈑金折彎件', [
      { kind: 'body.setVisibility', input: { bodyId: baseBodyId, visible: !flatVisible } },
      { kind: 'body.setVisibility', input: { bodyId: flatBody.id, visible: flatVisible } },
    ]);
  }
  button.addEventListener('click', () => {
    try {
      baseSelect.replaceChildren();
      for (const base of part().features.filter((entry) => entry.extensions?.sheetMetal?.kind === 'base-flange')) {
        const option = document.createElement('option'); option.value = base.id; option.textContent = base.name; baseSelect.append(option);
      }
      if (!baseSelect.options.length) throw new Error('請使用「鈑金」建立基板。若要展開多段折彎，請編輯該特徵並選「套用展開」。');
      error.textContent = ''; refresh(); showPanel(dialog);
    } catch (reason) { notify(String(reason?.message || reason)); }
  });
  baseSelect.addEventListener('change', () => { try { refresh(); error.textContent = ''; } catch (reason) { error.textContent = reason.message; } });
  $('formcad-sheetmetal-action').addEventListener('change', (event) => {
    const relief = event.target.value === 'relief';
    $('formcad-relief-fields').hidden = !relief;
    $('formcad-relief-fields').disabled = !relief;
    $('formcad-flat-apply').textContent = relief ? '新增避讓' : '建立／顯示展開';
  });
  $('formcad-flat-close').addEventListener('click', () => dialog.close());
  $('formcad-sheetmetal-form').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      error.textContent = '';
      if ($('formcad-sheetmetal-action').value === 'relief') {
        commitOperations('新增鈑金角落避讓', [{ kind: 'sheetMetal.cornerRelief.create', input: {
          id: 'relief-' + newId(), baseFeatureId: baseSelect.value,
          cornerIndex: Number($('formcad-relief-index').value), style: $('formcad-relief-style').value,
        } }]);
      } else {
        if (!flatFeature()) commitOperations('建立鈑金展開', [{ kind: 'sheetMetal.flatPattern.create', input: {
          id: 'flat-' + newId(), name: '鈑金展開', bodyName: '展開實體', baseFeatureId: baseSelect.value,
        } }]);
        showRepresentation(true);
      }
      refresh();
    } catch (reason) { error.textContent = String(reason?.message || reason); }
  });
  $('formcad-flat-folded').addEventListener('click', () => {
    try { showRepresentation(false); dialog.close(); } catch (reason) { error.textContent = reason.message; }
  });
  $('formcad-flat-dxf').addEventListener('click', () => {
    try {
      const flat = flatFeature();
      if (!flat) throw new Error('請先建立展開。');
      const output = createFlatPatternWithBendLines(getProject(), flat.id);
      const url = URL.createObjectURL(new Blob([output.dxf], { type: 'image/vnd.dxf' }));
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = 'sheet-metal-flat.dxf'; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { error.textContent = String(reason?.message || reason); }
  });
}
