import { studioCameraLens } from './studio-camera.js';
import { parseStudioV5RuntimeProject, studioV5CanonicalHash } from './studio-v5-runtime-document.js';
import { studioAssemblyEditContext } from './studio-assembly-edit-context.js';

const format = 'datumleaf.workspace/v1';
const limit = 256 * 1024 * 1024;

function cameraOf(saved) {
  if (!saved) return null;
  const { position, target, up } = saved;
  if (![position,target,up].every(v=>Array.isArray(v) && v.length===3 && v.every(t=>Number.isFinite(t) && Math.abs(t)<1e12))) return null;
  if (Math.hypot(...up)<1e-9 || Math.hypot(...position.map((v,i)=>v-target[i]))<1e-9) return null;
  return {position,target,up,...studioCameraLens(saved)};
}

export function createDocumentTabs({ read, restore, create, operate, notify, newId }) {
  const strip = document.getElementById('dl-documents');
  const list = strip.querySelector('[role="tablist"]');
  const add = document.getElementById('dl-new-document');
  const ask = document.getElementById('dl-close-document');
  const documents = [{}];
  let active = documents[0], closing = null, serial = 1;
  function draw() {
    const current = read(false);
    const focused = document.activeElement;
    const index = [...list.children].findIndex(node => node.contains(focused));
    list.replaceChildren();
    for (const item of documents) {
      const selected = item === active;
      const info = selected ? current : item.state;
      const group = document.createElement('div');
      group.className = 'dl-document';
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-selected', String(selected));
      tab.textContent = (info.dirty ? '● ' : '') + info.name;
      tab.title = info.name + (info.dirty ? ' · 尚未儲存' : '');
      tab.onclick = () => { if (!selected) operate(() => activate(item)); };
      const close = document.createElement('button');
      close.type = 'button';
      close.title = '關閉 ' + info.name;
      close.setAttribute('aria-label',close.title);
      close.textContent = '×';
      close.onclick = () => operate(() => {
        const latest = item === active ? read(false) : item.state;
        if (!latest.dirty) return remove(item);
        closing = item;
        ask.querySelector('p').textContent = '「' + latest.name + '」有未儲存的變更。仍要關閉並捨棄變更嗎？';
        ask.showModal();
        ask.querySelector('[value="cancel"]').focus();
      });
      group.append(tab, close);
      list.append(group);
    }
    if (index >= 0) list.children[index]?.firstChild.focus({preventScroll:true});
    list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function park(force = false) {
    const snapshot = read(true);
    if (!force && snapshot.empty && documents.length === 1) return;
    active.state = snapshot;
    active = {};
    documents.push(active);
  }
  function activate(item) {
    if (!documents.includes(item) || item === active) return;
    const previous = active;
    previous.state = read(true);
    active = item;
    const saved = item.state;
    try {
      restore(saved);
      delete item.state;
    } catch (error) {
      active = previous;
      throw error;
    }
    draw();
  }
  function remove(item) {
    const i = documents.indexOf(item);
    if (i < 0) return;
    if (item === active) {
      if (documents.length === 1) create(++serial);
      else activate(documents[i-1] || documents[i+1]);
    }
    if (item !== active) documents.splice(i,1);
    draw();
  }
  ask.addEventListener('close', () => {
    if (closing && ask.returnValue === 'discard') remove(closing);
    ask.returnValue = '';
    closing = null;
  });
  add.onclick = () => operate(() => {
    park(true);
    create(++serial);
    draw();
  });
  list.onwheel = event => {
    if (!event.deltaY || list.scrollWidth <= list.clientWidth) return;
    event.preventDefault();
    list.scrollLeft += event.deltaY;
  };
  window.addEventListener('beforeunload',event => {
    if (!documents.some(item => item !== active && item.state?.dirty)) return;
    event.preventDefault();
    event.returnValue = '';
  });
  function openParts() {
    return documents.filter(item => item !== active && item.state?.doc.rootDocument.kind === 'part' && !item.state.doc.metadata?.editContext)
      .map(item => item.state.doc);
  }
  function hasProject(id) {
    return documents.some(item => (item === active ? read(true) : item.state)?.doc.projectId === id);
  }
  function saveAll() {
    const tabs = documents.map(item=>{
      const {doc,camera,style,workspace} = item === active ? read(true) : item.state;
      return {doc,camera,style,workspace};
    });
    const file = new Blob([JSON.stringify({format,active:documents.indexOf(active),tabs})],{type:'application/json'});
    if (file.size > limit) return notify('工作區超過 256 MiB，請分開儲存。',true);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'Datumleaf-' + new Date().toISOString().slice(0,10) + '.dwork';
    try {
      link.click();
      notify('已建立 ' + tabs.length + ' 個分頁的工作區下載。請確認檔案已存妥，原分檔未改寫。');
    } finally { setTimeout(()=>URL.revokeObjectURL(link.href),1000); }
  }
  document.getElementById('dl-save-workspace').onclick = () => operate(saveAll);

  async function openWorkspace(file) {
    if (file.size > limit) return notify('工作區超過 256 MiB。',true);
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { return notify('工作區檔案無法讀取，現有分頁已保留。',true); }
    if (data?.format !== format || !Array.isArray(data.tabs) || !data.tabs.length ||
        !Number.isInteger(data.active) || !data.tabs[data.active]) return notify('工作區格式無效。',true);
    const allowed = new Set(Array.from(document.querySelectorAll('#bw-display-style option'),option=>option.value));
    const ids = new Set(documents.map(item=>(item===active ? read(true) : item.state).doc.projectId));
    let added;
    try {
      added = data.tabs.map(tab=>{
        const doc = parseStudioV5RuntimeProject(JSON.stringify(tab.doc));
        studioAssemblyEditContext(doc);
        if (ids.has(doc.projectId)) doc.projectId = newId();
        ids.add(doc.projectId);
        const hash = studioV5CanonicalHash(doc);
        return {state:{doc,name:doc.name,dirty:false,camera:cameraOf(tab.camera),
          style:allowed.has(tab.style) ? tab.style : 'shaded-edges',
          workspace:['home','solid','assembly','view','manage','output'].includes(tab.workspace) ? tab.workspace : 'solid',
          file:{projectId:doc.projectId,currentHash:hash,savedHash:hash,receipt:'opened'}}};
      });
    } catch (error) { return notify('有分頁無法還原，現有文件已保留。' + error.message,true); }
    operate(()=>{
      const previous = active;
      const replace = documents.length===1 && read(false).empty;
      documents.push(...added);
      try { activate(added[data.active]); }
      catch (error) {
        documents.splice(documents.length-added.length);
        throw error;
      }
      if (replace) documents.splice(documents.indexOf(previous),1);
      serial = Math.max(serial,documents.length);
      draw();
      notify('已還原 ' + added.length + ' 個分頁。工作區是獨立快照，未連接原始資料夾。');
    });
  }
  return {draw, park, openParts, hasProject, openWorkspace};
}
