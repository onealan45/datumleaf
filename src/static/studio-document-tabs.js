import { kind, labels, links } from './studio-file-model.js';
import { createStudioDocumentHistoryEntry, recordStudioDocumentCommit } from './studio-document-history.js';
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

export function createDocumentTabs({ read, restore, create, operate, notify, newId, commit, receipt, welcome }) {
  const strip = document.getElementById('dl-documents');
  const list = strip.querySelector('[role="tablist"]');
  const add = document.getElementById('dl-new-document');
  let manager, dragging;
  const documents = [{}];
  let active = documents[0], serial = 1;
  const data = item => item===active ? read(true) : item.state;
  const find = id => documents.find(item=>data(item).doc.projectId===id);
  function attach(controller) {
    manager = controller;
    draw();
  }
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
      const type = selected ? current.kind : kind(info.doc);
      group.dataset.type = type;
      group.draggable = true;
      group.ondragstart = e => {
        dragging = item;
        e.dataTransfer.setData('text/plain',info.name);
        e.dataTransfer.effectAllowed='move';
      };
      group.ondragend = () => { dragging = null; };
      group.ondragover = e=>{ if(dragging)e.preventDefault(); };
      group.ondrop = e=>{
        if(!dragging || item===dragging)return;
        e.preventDefault();
        const dest=documents.indexOf(item);
        documents.splice(documents.indexOf(dragging),1);
        documents.splice(dest,0,dragging);
        dragging=null;
        draw();
        manager.trackSession();
      };
      group.oncontextmenu=e=>{
        e.preventDefault();
        operate(()=>manager.menu(item,e.clientX,e.clientY));
      };
      group.onauxclick=e=>{if(e.button===1)operate(()=>manager.close([item]));};
      group.onmousedown=e=>{if(e.button===1)e.preventDefault();};
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-selected', String(selected));
      const issue=item.saveError || item.issue || info.failure;
      tab.textContent = (issue?'⚠ ':item.readonly?'🔒 ':'') + ({part:'◇ ',assembly:'◈ ',drawing:'▤ '}[type]||'') + (info.dirty?'● ':'') + info.name;
      tab.title = labels[type]+' · '+info.name + (info.dirty ? ' · 尚未儲存' : '') + (issue?' · '+issue:'');
      tab.setAttribute('aria-label',tab.title);
      tab.onclick = () => {
        if (!selected) operate(() => activate(item));
        else if(type==='drawing') manager?.openSheet();
      };
      const close = document.createElement('button');
      close.type = 'button';
      close.title = '關閉 ' + info.name;
      close.setAttribute('aria-label',close.title);
      close.textContent = '×';
      close.onclick = () => operate(()=>manager.close([item]));
      group.append(tab, close);
      list.append(group);
    }
    if (index >= 0) list.children[index]?.firstChild.focus({preventScroll:true});
    list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function park(force = false) {
    const snapshot = read(true);
    if (!force && snapshot.empty && documents.length === 1) {
      active = {};
      documents[0]=active;
      return;
    }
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
  function removeMany(items) {
    const rest=documents.filter(item=>!items.includes(item));
    if(!rest.length) {
      active={};
      documents.splice(0,documents.length,active);
      create(++serial);
      welcome();
    } else {
      if(items.includes(active))activate(rest.at(-1));
      documents.splice(0,documents.length,...rest);
    }
    draw();
  }
  function addTab(doc, options={}) {
    const state = {doc,dirty:true,name:doc.name,revision:0,...options};
    park();
    restore(state);
    draw();
    return active;
  }
  function update(item,next,label) {
    if (item===active) {
      const result=commit(label,next);
      if (!result?.target) throw Error('目前文件無法修改，請先完成編輯。');
      return result;
    }
    const state=data(item);
    state.undo ||= [];
    state.redo ||= [];
    recordStudioDocumentCommit(state.undo,state.redo,createStudioDocumentHistoryEntry(label,state.doc));
    state.doc=next;
    state.name=next.name;
    state.revision=(state.revision||0)+1;
    state.file={...state.file,projectId:next.projectId,currentHash:studioV5CanonicalHash(next)};
    state.dirty=state.file.currentHash!==state.file.savedHash;
    draw();
    manager?.changed(item);
  }
  function saved(item,hash,status) {
    if(item===active)receipt(hash,status);
    else {
      const s=item.state;
      s.file={...s.file,projectId:s.doc.projectId,savedHash:hash,receipt:status};
      s.dirty=hash!==studioV5CanonicalHash(s.doc);
      draw();
    }
  }
  add.onclick = () => operate(()=>manager.newFile());
  list.onwheel = event => {
    if (!event.deltaY || list.scrollWidth <= list.clientWidth) return;
    event.preventDefault();
    list.scrollLeft += event.deltaY;
  };
  window.addEventListener('beforeunload',event => {
    if (!documents.some(item=>data(item).dirty)) return;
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
  function saveWorkspace() {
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
  document.getElementById('dl-save-workspace').onclick = () => operate(async()=>{await manager.settleLinks();saveWorkspace();});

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
    const remapped=new Map();
    try {
      added = data.tabs.map(tab=>{
        const doc = parseStudioV5RuntimeProject(JSON.stringify(tab.doc));
        studioAssemblyEditContext(doc);
        if (remapped.has(doc.projectId)) throw Error('工作區含重複的文件識別碼。');
        const original=doc.projectId;
        if (ids.has(original)) doc.projectId = newId();
        remapped.set(original,doc.projectId);
        ids.add(doc.projectId);
        const hash = studioV5CanonicalHash(doc);
        return {state:{doc,undo:[],redo:[],revision:0,name:doc.name==='Untitled part'?'未命名零件':doc.name,dirty:false,camera:cameraOf(tab.camera),
          style:allowed.has(tab.style) ? tab.style : 'shaded-edges',
          workspace:['home','solid','assembly','view','manage','output'].includes(tab.workspace) ? tab.workspace : 'solid',
          file:{projectId:doc.projectId,currentHash:hash,savedHash:hash,receipt:'opened'}}};
      });
      for(const item of added) {
        const state=item.state;
        for(const link of links(state.doc)) if(remapped.has(link.source))link.source=remapped.get(link.source);
        state.file.currentHash=state.file.savedHash=studioV5CanonicalHash(state.doc);
      }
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
      for(const item of added)if(item!==active)manager.cache(item.state);
      serial = Math.max(serial,documents.length);
      draw();
      notify('已還原 ' + added.length + ' 個分頁。工作區是獨立快照，未連接原始資料夾。');
    });
  }
  return {draw, park, openParts, hasProject, openWorkspace,saveWorkspace,attach,data,find,activate,update,saved,removeMany,addTab,
    get items(){return [...documents];},get active(){return active;}, operate};
}
