import {withMass, grams, summary as materialSummary} from './studio-materials.js';
import { createStudioBom, studioBomCsv, updateStudioBomDefinition, setStudioBomOccurrenceState } from './studio-bom.js';

const words = {
  title: ['物料清單 BOM', 'Bill of materials'],
  close: ['返回模型', 'Back to model'],
  flat: ['零件彙總', 'Flat parts'],
  bodies:['實體展開','Solid bodies'],
  mass:['重量（合計）','Mass (total)'],
  hierarchy: ['組合階層', 'Assembly hierarchy'],
  search: ['搜尋名稱、PN 或工程屬性', 'Search name, PN or properties'],
  csv: ['匯出目前表格 CSV', 'Export current table CSV'],
  name: ['名稱', 'Name'],
  quantity: ['數量', 'Quantity'],
  revision: ['版次', 'Revision'],
  material: ['工程材料', 'Material'],
  manufacturerModel: ['製造商型號', 'Manufacturer model'],
  classification: ['分類', 'Classification'],
  properties: ['自訂工程屬性', 'Custom engineering properties'],
  definition: ['零件／組合定義', 'Part / assembly definition'],
  identity: ['固定識別碼', 'Immutable identifier'],
  add: ['新增屬性', 'Add property'],
  apply: ['套用屬性', 'Apply properties'],
  reset: ['重設欄位', 'Reset fields'],
  focus: ['在模型中定位', 'Locate in model'],
  occurrence: ['元件實例納入規則', 'Occurrence inclusion'],
  reference: ['參考件：保留幾何，排除 BOM', 'Reference: retain geometry, exclude from BOM'],
  suppressed: ['抑制：暫停此元件', 'Suppress this occurrence'],
  shared: ['此設定屬於所選組合定義；重複使用該組合的每個實例都會更新。', 'This setting belongs to the selected assembly definition and affects each use of that assembly.'],
  empty: ['沒有符合條件的項目。', 'No matching items.'],
  discard: ['尚有未套用的屬性。捨棄變更？', 'Discard unapplied property changes?'],
  saved: ['工程屬性已更新。', 'Engineering properties updated.'],
  conflict: ['相同 PN 指向不同定義，以下識別碼保持分列：', 'The same PN identifies different definitions. These identifiers remain separate:'],
  total: ['納入零件總數', 'Included part quantity'],
  omitted: ['參考件排除數', 'Reference parts excluded'],
  rows: ['顯示列數', 'Displayed rows'],
  counted: ['隱藏元件仍計數；參考件與抑制元件不計數。', 'Hidden occurrences count. Reference and suppressed occurrences do not.'],
  customName: ['屬性名稱', 'Property name'],
  customValue: ['屬性值', 'Property value'],
  text: ['文字', 'Text'],
  number: ['數值', 'Number'],
  boolean: ['布林值', 'Boolean'],
  remove: ['移除屬性', 'Remove property'],
  materialHelp: ['已指定材料的零件會從實體自動彙總。請在材質面板編輯。', 'Assigned materials follow the solid bodies. Edit them in Materials.'],
  stale: ['此定義已被其他操作更新。請重設欄位後重新套用。', 'This definition changed. Reset the fields before applying your edit.'],
  parent: ['組合實例', 'Assembly occurrence'],
  noOccurrence: ['此專案沒有組合實例。', 'This project has no assembly occurrences.'],
  invalidProperty: ['請填寫唯一的屬性名稱，以及符合類型的值。', 'Enter unique property names and values matching their types.'],
  modelMissing: ['此項目目前沒有可見的模型幾何。', 'This item currently has no model geometry to select.'],
  scope: ['數量依目前專案的組合實例即時計算。', 'Quantities follow the current project occurrence tree.'],
  view: ['清單檢視', 'BOM view'],
  pn: ['料號 PN', 'Part number (PN)'],
  type: ['屬性類型', 'Property type'],
  appliedState: ['元件納入規則已更新。', 'Occurrence inclusion updated.'],
};

export function mountStudioBom({ getMass, getProject, commitProject, beginOperation, notify, focusOccurrence, selectedDefinition }) {
  const tabs = document.querySelector('.ws-document-tabs');
  const main = document.querySelector('.ws-main');
  if (!tabs || !main) return null;
  const modelTab = tabs.querySelector('.ws-doc-tab');
  const t = (key) => words[key][document.documentElement.lang.startsWith('en') ? 1 : 0];
  const button = document.createElement('button');
  button.type = 'button'; button.id = 'bw-bom-open'; button.className = 'ws-doc-tab'; button.textContent = 'BOM';
  button.setAttribute('aria-controls', 'bw-bom-workspace'); button.setAttribute('aria-expanded', 'false');
  modelTab.after(button);
  const panel = document.createElement('section');
  panel.id = 'bw-bom-workspace'; panel.hidden = true; panel.setAttribute('aria-labelledby', 'bw-bom-title');
  panel.innerHTML = `<header class="bom-header"><div><h2 id="bw-bom-title" data-bom-word="title"></h2><p data-bom-word="scope"></p></div><button id="bw-bom-close" type="button" data-bom-word="close"></button></header>
    <div class="bom-toolbar"><label><span class="bom-sr" data-bom-word="view"></span><select id="bw-bom-view"><option value="flat" data-bom-word="flat"></option><option value="bodies" data-bom-word="bodies"></option><option value="hierarchy" data-bom-word="hierarchy"></option></select></label><input id="bw-bom-search" type="search"><button id="bw-bom-csv" type="button" data-bom-word="csv"></button></div>
    <div id="bw-bom-summary" role="status"></div><div id="bw-bom-diagnostics" role="alert"></div>
    <div class="bom-content"><div class="bom-list"><table id="bw-bom-table"><thead><tr><th>#</th><th>PN</th><th data-bom-word="name"></th><th data-bom-word="quantity"></th><th data-bom-word="material"></th><th data-bom-word="mass"></th><th data-bom-word="manufacturerModel"></th><th data-bom-word="classification"></th></tr></thead><tbody></tbody></table><p id="bw-bom-empty" data-bom-word="empty" hidden></p><p class="bom-note" data-bom-word="counted"></p></div>
    <aside class="bom-properties"><form id="bw-bom-properties"><label><span data-bom-word="definition"></span><select id="bw-bom-definition"></select></label><label><span data-bom-word="identity"></span><input id="bw-bom-id" readonly></label>
    <label><span data-bom-word="name"></span><input id="bw-bom-name" maxlength="180" required></label><label><span data-bom-word="pn"></span><input id="bw-bom-partNumber" maxlength="180"></label><label><span data-bom-word="revision"></span><input id="bw-bom-revision" maxlength="180"></label><label><span data-bom-word="material"></span><input id="bw-bom-material" maxlength="180"><small data-bom-word="materialHelp"></small></label><label><span data-bom-word="manufacturerModel"></span><input id="bw-bom-manufacturerModel" maxlength="180"></label><label><span data-bom-word="classification"></span><input id="bw-bom-classification" maxlength="180"></label>
    <fieldset><legend data-bom-word="properties"></legend><div id="bw-bom-custom"></div><button id="bw-bom-add-property" type="button" data-bom-word="add"></button></fieldset><p id="bw-bom-error" role="alert"></p><div class="bom-actions"><button type="submit" class="ws-primary" data-bom-word="apply"></button><button id="bw-bom-reset" type="button" data-bom-word="reset"></button><button id="bw-bom-focus" type="button" data-bom-word="focus"></button></div></form>
    <section class="bom-inclusion"><h3 data-bom-word="occurrence"></h3><select id="bw-bom-occurrence"></select><label class="bom-check"><input id="bw-bom-reference" type="checkbox"><span data-bom-word="reference"></span></label><label class="bom-check"><input id="bw-bom-suppressed" type="checkbox"><span data-bom-word="suppressed"></span></label><p data-bom-word="shared"></p><p id="bw-bom-state-error" role="alert"></p></section></aside></div>`;
  main.append(panel);
  const style = document.createElement('style');
  style.textContent = `.cadstudio-app .ws-main{position:relative}
#bw-bom-workspace{position:absolute;inset:0;z-index:35;background:var(--v3-panel,#202a35);color:var(--v3-text,#d6dde5);display:flex;flex-direction:column;overflow:hidden;padding:18px 22px;gap:12px;font-size:13px}
#bw-bom-workspace[hidden]{display:none}
.bom-header,.bom-toolbar,.bom-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.bom-header{justify-content:space-between}
.bom-header h2{margin:0;padding:0;border:0;font:600 20px "Segoe UI",Arial,sans-serif;color:inherit}
.bom-header p,.bom-note,.bom-inclusion p{margin:5px 0;color:var(--v3-muted,#a8b7c5);font-size:12px}
.bom-toolbar input{flex:1;min-width:180px}
#bw-bom-workspace input,#bw-bom-workspace select,#bw-bom-workspace button{font:inherit;min-height:32px;border:1px solid var(--v3-line,#485361);border-radius:3px;background:var(--v3-panel-2,#26313d);color:var(--v3-text,#d6dde5);padding:5px 8px}
#bw-bom-workspace button{cursor:pointer}
#bw-bom-workspace button:focus-visible,#bw-bom-workspace input:focus-visible,#bw-bom-workspace select:focus-visible{outline:2px solid #2176a4;outline-offset:2px}
#bw-bom-workspace button.ws-primary{background:#146184;color:#fff}
.bom-content{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;min-height:0;flex:1}
.bom-list,.bom-properties{overflow:auto}
.bom-list{border-top:1px solid var(--v3-line,#485361)}
.bom-properties{padding:0 4px 8px 0}
.bom-properties form>label{display:flex;flex-direction:column;gap:4px;margin-bottom:10px}
.bom-properties small{font-size:11px;color:var(--v3-muted,#a8b7c5)}
.bom-properties fieldset{margin:12px 0;padding:8px;border:1px solid var(--v3-line,#485361)}
.bom-custom-row{display:grid;grid-template-columns:1fr 80px 1fr 30px;gap:4px;margin-bottom:6px}
.bom-custom-row input,.bom-custom-row select{min-width:0;width:100%}
.bom-custom-row button{padding:0!important}
#bw-bom-table{width:100%;border-collapse:collapse;text-align:left;font-variant-numeric:tabular-nums}
#bw-bom-table th{position:sticky;top:0;background:var(--v3-panel-2,#26313d);color:var(--v3-text,#d6dde5);font-size:12px;z-index:1}
#bw-bom-table th,#bw-bom-table td{padding:10px 9px;border-bottom:1px solid var(--v3-line-soft,#35404d);vertical-align:top}
#bw-bom-table tr[aria-selected="true"] td{background:#29475b}
#bw-bom-table tbody tr:hover td{background:#2d3e4c}
#bw-bom-table .bom-row-select{border:0;background:transparent;padding:0;min-height:20px;color:#8dc9ed;text-align:left;font-weight:600}
#bw-bom-table .bom-quantity{text-align:right;font-weight:600}
#bw-bom-table small{display:block;font-size:11px;color:var(--v3-muted,#a8b7c5);max-width:210px;overflow-wrap:anywhere}
.bom-inclusion{border-top:1px solid var(--v3-line,#485361);margin-top:18px;padding-top:10px}
.bom-inclusion h3{font-size:14px}
.bom-inclusion>select{width:100%;margin-bottom:8px}
.bom-check{display:flex;align-items:center;gap:8px;margin:8px 0}
.bom-check input{min-height:0!important}
#bw-bom-diagnostics:empty,#bw-bom-error:empty,#bw-bom-state-error:empty{display:none}
#bw-bom-diagnostics{padding:8px 12px;background:#fff4db;color:#62480b;max-height:100px;overflow:auto}
#bw-bom-error,#bw-bom-state-error{color:#ffb4bc}
.bom-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(max-width:1000px){.bom-content{grid-template-columns:minmax(0,1fr) 280px}
#bw-bom-workspace{padding:12px}
.bom-custom-row{grid-template-columns:1fr 70px 1fr 26px}
}
@media(max-width:680px){.bom-content{display:block;overflow:auto}
.bom-list{overflow:auto}.bom-properties{overflow:visible}
.bom-properties{padding-top:18px}
.bom-toolbar{align-items:stretch}
.bom-toolbar input{order:3;flex-basis:100%}
}
`;
  document.head.append(style);
  const $ = (id) => panel.querySelector('#bw-bom-' + id);
  const fields = ['name', 'partNumber', 'revision', 'material', 'manufacturerModel', 'classification'];
  let bom = null;
  let selection = null;
  let selectedRow = null;
  let baseline = '';
  let dirty = false;
  let projectId = null;
  let occurrenceChoices = [];
  const definitionKey = (kind, id) => JSON.stringify([kind, id]);
  const definition = () => (selection?.kind === 'part' ? getProject().partDefinitions : getProject().assemblyDefinitions).find((entry) => entry.id === selection?.id);
  const fingerprint = (entry) => JSON.stringify([entry?.id, entry?.name, entry?.metadata]);
  const permitDiscard = () => !dirty || window.confirm(t('discard'));
  function translated() {
    panel.querySelectorAll('[data-bom-word]').forEach((entry) => { entry.textContent = t(entry.dataset.bomWord); });
    $('search').placeholder = t('search'); $('search').setAttribute('aria-label', t('search'));
    $('occurrence').setAttribute('aria-label', t('occurrence'));
    button.title = t('title');
    for (const row of $('custom').children) {
      row.querySelector('[data-property-name]').setAttribute('aria-label', t('customName'));
      row.querySelector('[data-property-value]').setAttribute('aria-label', t('customValue'));
      row.querySelector('select').setAttribute('aria-label', t('type'));
      row.querySelector('button').setAttribute('aria-label', t('remove'));
      for (const option of row.querySelector('select').options) option.textContent = t(option.value);
    }
  }
  function addProperty(name = '', value = '') {
    const row = document.createElement('div'); row.className = 'bom-custom-row';
    const nameInput = document.createElement('input'); nameInput.dataset.propertyName = ''; nameInput.value = name; nameInput.maxLength = 120;
    const type = document.createElement('select');
    for (const key of ['text', 'number', 'boolean']) { const option = document.createElement('option'); option.value = key; option.textContent = t(key); type.append(option); }
    type.value = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'text';
    const valueInput = document.createElement('input'); valueInput.dataset.propertyValue = ''; valueInput.value = String(value); valueInput.maxLength = 1000;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.addEventListener('click', () => { row.remove(); dirty = true; });
    row.append(nameInput, type, valueInput, remove); $('custom').append(row); translated();
  }
  function loadDefinition() {
    const entry = definition();
    if (!entry) return;
    $('definition').value = definitionKey(selection.kind, selection.id);
    $('id').value = entry.id;
    for (const key of fields) $(key).value = key === 'name' ? entry.name : entry.metadata?.[key] || '';
    const linked=selection.kind==='part' && !!(entry.extensions?.datumleafMaterial||entry.bodies?.some(b=>b.materialId));
    $('material').readOnly=linked;
    if(linked)$('material').value=materialSummary(getProject(),entry);
    $('custom').replaceChildren();
    for (const [name, value] of Object.entries(entry.metadata?.properties || {})) addProperty(name, value);
    baseline = fingerprint(entry); dirty = false; $('error').textContent = '';
    $('focus').disabled = !selectedRow;
  }
  function selectDefinition(kind, id, row = null) {
    if (!permitDiscard()) return false;
    selection = { kind, id }; selectedRow = row; loadDefinition(); renderRows(); return true;
  }
  const sourceRows = () => {
    const rows=$('view').value==='hierarchy'?bom.hierarchyRows:bom.flatRows;
    return getMass?withMass(rows,getMass(),$('view').value==='bodies'):rows;
  };
  function visibleRows() {
    const query = $('search').value.trim().toLocaleLowerCase();
    return sourceRows().filter((row) => !query || [row.name, row.partNumber, row.definitionId, row.occurrenceName, row.revision, row.material, row.manufacturerModel, row.classification, JSON.stringify(row.properties)].join(' ').toLocaleLowerCase().includes(query));
  }
  function renderRows() {
    if (!bom) return;
    const rows = visibleRows(); const body = $('table').querySelector('tbody'); body.replaceChildren();
    for (const row of rows) {
      const tr = document.createElement('tr'); tr.dataset.definitionId = row.definitionId; tr.dataset.quantity = String(row.quantity); tr.dataset.kind = row.definitionKind; tr.dataset.depth = String(row.depth || 0);
      tr.setAttribute('aria-selected', String(row.definitionId === selection?.id && row.definitionKind === selection?.kind));
      const item = document.createElement('td'); item.textContent = String(row.itemNumber);
      const pn = document.createElement('td'); const choose = document.createElement('button'); choose.type = 'button'; choose.className = 'bom-row-select'; choose.textContent = row.partNumber; choose.addEventListener('click', () => selectDefinition(row.definitionKind, row.definitionId, row));
      pn.style.paddingLeft = (9 + (row.depth || 0) * 18) + 'px'; pn.append(choose);
      const id = document.createElement('small'); id.textContent = row.definitionId; pn.append(id);
      const name = document.createElement('td'); name.textContent = row.name;
      if (row.occurrenceName) { const parent = document.createElement('small'); parent.textContent = row.occurrenceName; name.append(parent); }
      tr.append(item, pn, name);
      for(const field of ['quantity','material','massG','manufacturerModel','classification']){
        const cell=document.createElement('td');
        cell.textContent=field==='massG' ? grams(row.massG)+(row.overlap?' ⚠':'') : String(row[field]??'');
        if(field==='quantity'||field==='massG')cell.className='bom-quantity';
        tr.append(cell);
      }
      body.append(tr);
    }
    $('empty').hidden = rows.length > 0;
    $('summary').textContent = t('total') + ': ' + bom.includedQuantity + ' · ' + t('omitted') + ': ' + bom.excludedRows.reduce((sum, row) => sum + row.excludedQuantity, 0) + ' · ' + t('rows') + ': ' + rows.length;
    $('summary').dataset.quantity = String(bom.includedQuantity);
    if(getMass){
      const included=rows.filter(r=>r.definitionKind==='part');
      const warning=included.some(row=>row.overlap);
      const total=included.length && !warning && included.every(r=>r.massG!=null)?included.reduce((s,r)=>s+r.massG,0):null;
      $('summary').append('　·　表內重量 '+grams(total));
      if(warning){
        const note=document.createElement('span'); note.className='dl-overlap';
        note.textContent='⚠ 零件實體重疊或檢查未完成。各實體重量僅供核對，已暫停加總。';
        $('summary').append(note);
      }
    }
    $('diagnostics').replaceChildren();
    for (const diagnostic of bom.diagnostics) { const item = document.createElement('div'); item.dataset.code = diagnostic.code; item.textContent = t('conflict') + ' ' + diagnostic.partNumber + ' — ' + diagnostic.definitionIds.join(', '); $('diagnostics').append(item); }
  }
  function renderOccurrenceState() {
    const value = $('occurrence').value;
    const reference = value ? JSON.parse(value) : null;
    const occurrence = reference && getProject().assemblyDefinitions.find((entry) => entry.id === reference[0])?.occurrences.find((entry) => entry.id === reference[1]);
    $('reference').checked = occurrence?.extensions?.bom?.exclude === true;
    $('suppressed').checked = occurrence?.suppressed === true;
    $('reference').disabled = $('suppressed').disabled = !occurrence;
  }
  function refresh() {
    if (panel.hidden) return;
    try {
      const project = getProject();
      if (projectId !== project.projectId) { projectId = project.projectId; selection = null; selectedRow = null; dirty = false; }
      bom = createStudioBom(project);
      const choices = project.assemblyDefinitions.flatMap(assembly => assembly.occurrences.map(occurrence => ({
        id: JSON.stringify([assembly.id, occurrence.id]),
        label: assembly.name + ' / ' + occurrence.name + ' [' + occurrence.id + ']',
      })));
      if (!choices.length) choices.push({ id: '', label: t('noOccurrence') });
      if (choices.length !== occurrenceChoices.length || choices.some(({ id, label }, index) =>
        occurrenceChoices[index].id !== id || occurrenceChoices[index].label !== label)) {
        const select = $('occurrence');
        const previous = select.value;
        const fragment = document.createDocumentFragment();
        for (const { id, label } of choices) fragment.append(new Option(label, id, false, id === previous));
        select.replaceChildren(fragment);
        occurrenceChoices = choices;
      }
      renderOccurrenceState();
      $('definition').replaceChildren();
      for (const kind of ['part', 'assembly']) for (const entry of kind === 'part' ? project.partDefinitions : project.assemblyDefinitions) { const option = document.createElement('option'); option.value = definitionKey(kind, entry.id); option.textContent = entry.name + ' [' + (entry.metadata?.partNumber || entry.id) + ']'; $('definition').append(option); }
      if (!definition()) { const row = bom.flatRows[0] || bom.hierarchyRows[0]; selection = row ? { kind: row.definitionKind, id: row.definitionId } : project.partDefinitions.length ? { kind: 'part', id: project.partDefinitions[0].id } : { kind: 'assembly', id: project.rootDocument.assemblyId }; selectedRow = row || null; dirty = false; }
      $('definition').value = definitionKey(selection.kind, selection.id);
      if (!dirty) loadDefinition();
      renderRows();
    } catch (error) { $('error').textContent = String(error?.message || error); }
  }
  function close() {
    if (!permitDiscard()) return;
    panel.hidden = true; dirty = false; button.classList.remove('is-active'); button.setAttribute('aria-expanded', 'false'); button.removeAttribute('aria-current'); modelTab.classList.add('is-active'); modelTab.setAttribute('aria-current', 'page'); button.focus();
  }
  button.addEventListener('click', () => beginOperation(() => { panel.hidden = false; button.classList.add('is-active'); button.setAttribute('aria-expanded', 'true'); button.setAttribute('aria-current', 'page'); modelTab.classList.remove('is-active'); modelTab.removeAttribute('aria-current'); refresh(); if (!bom) return; const preferred = selectedDefinition?.(); const row = preferred && [...bom.flatRows, ...bom.hierarchyRows].find((entry) => entry.definitionId === preferred); if (row) selectDefinition(row.definitionKind, row.definitionId, row); $('search').focus(); }));
  $('close').addEventListener('click', close);
  modelTab.setAttribute('role', 'button'); modelTab.tabIndex = 0;
  modelTab.addEventListener('click', () => { if (!panel.hidden) close(); });
  modelTab.addEventListener('keydown', (event) => { if (!panel.hidden && ['Enter', ' '].includes(event.key)) { event.preventDefault(); close(); } });
  $('view').addEventListener('change', renderRows); $('search').addEventListener('input', renderRows);
  $('properties').addEventListener('input', (event) => { if (event.target.id !== 'bw-bom-definition') dirty = true; });
  $('definition').addEventListener('change', () => { const [kind, id] = JSON.parse($('definition').value); if (!selectDefinition(kind, id, [...bom.flatRows, ...bom.hierarchyRows].find((entry) => entry.definitionId === id && entry.definitionKind === kind))) $('definition').value = definitionKey(selection.kind, selection.id); });
  $('reset').addEventListener('click', loadDefinition);
  $('add-property').addEventListener('click', () => { addProperty(); dirty = true; $('custom').lastElementChild.querySelector('input').focus(); });
  $('properties').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      if (fingerprint(definition()) !== baseline) throw new Error(t('stale'));
      const properties = {};
      for (const row of $('custom').children) {
        const name = row.querySelector('[data-property-name]').value.trim(); const value = row.querySelector('[data-property-value]').value; const type = row.querySelector('select').value;
        if (!name || Object.hasOwn(properties, name) || ['__proto__', 'prototype', 'constructor'].includes(name) || (type === 'number' && (!value.trim() || !Number.isFinite(Number(value)))) || (type === 'boolean' && !['true', 'false'].includes(value))) throw new Error(t('invalidProperty'));
        properties[name] = type === 'number' ? Number(value) : type === 'boolean' ? value === 'true' : value;
      }
      const patch = Object.fromEntries(fields.map((key) => [key, $(key).value])); patch.properties = properties;
      if($('material').readOnly)delete patch.material;
      dirty = false;
      commitProject('Edit BOM engineering properties', (project) => updateStudioBomDefinition(project, selection, patch));
      notify(t('saved'));
    } catch (error) { dirty = true; $('error').textContent = String(error?.message || error); }
  });
  $('occurrence').addEventListener('change', renderOccurrenceState);
  for (const field of ['reference', 'suppressed']) $(field).addEventListener('change', () => {
    try { const [assemblyId, occurrenceId] = JSON.parse($('occurrence').value); const checked = $(field).checked; commitProject('Edit BOM occurrence inclusion', (project) => setStudioBomOccurrenceState(project, assemblyId, occurrenceId, { [field]: checked })); refresh(); $('state-error').textContent = ''; notify(t('appliedState')); }
    catch (error) { $('state-error').textContent = String(error?.message || error); renderOccurrenceState(); }
  });
  $('focus').addEventListener('click', () => { if (!permitDiscard()) return; if (selectedRow && focusOccurrence?.(selectedRow)) { dirty = false; close(); } else $('error').textContent = t('modelMissing'); });
  $('csv').addEventListener('click', () => { const url = URL.createObjectURL(new Blob([studioBomCsv(visibleRows())], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = (getProject().name || 'project').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_') + '-bom-' + $('view').value + '.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
  new MutationObserver(() => { translated(); renderRows(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  translated();
  return { refresh };
}
