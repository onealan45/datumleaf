import {presets,byId,defaultId,materialOf,modeOf,setDefault,setBody,register,bodyName,materialName,solidBodies,grams,summary} from './studio-materials.js';
import {STUDIO_V5_GENERIC_MATERIALS} from './studio-v5-inspection.js';

const $=id=>document.getElementById(id);
const finishes=['原色','陽極處理','黑色陽極','鍍鋅','鍍鎳','鍍鉻','染黑','烤漆','噴砂','拉絲','鏡面拋光','自訂'];
const fields={modulus:'楊氏模數 GPa',poisson:'蒲松比',yield:'降伏強度 MPa',tensile:'抗拉強度 MPa',expansion:'熱膨脹係數 μm/(m·K)',conductivity:'熱傳導係數 W/(m·K)',hardness:'硬度（含量表）',cost:'單價（每公斤）',currency:'幣別',source:'資料來源、牌號及熱處理'};
const fallback={baseColor:'#a7b8c9',metallic:.16,roughness:.56,opacity:1};
const bookKey='datumleaf.custom-materials.v1';
function readCustom(){
  try {return JSON.parse(localStorage.getItem(bookKey)||'[]').filter(m=>m.id && m.name && Number.isFinite(m.densityKgM3));}
  catch{return [];}
}
const registered=new Map();
function library(d) {
  return [...new Map([...presets,...STUDIO_V5_GENERIC_MATERIALS,...readCustom(),...registered.values(),...d.materials].map(m=>[m.id,m])).values()];
}
function choices(select,d,current,inherit) {
  select.replaceChildren();
  if(inherit!=null)select.add(new Option('繼承零件 · '+inherit,'inherit'));
  select.add(new Option('未指定材料','none'));
  for(const m of library(d)) select.add(new Option(materialName(m)+(m.densityKgM3?' · '+m.densityKgM3+' kg/m³':''),m.id));
  select.value=current||'none';
}
export function initBodySelect(select,doc,part,body){
  const mode=body?modeOf(doc,part,body):'inherit';
  choices(select,doc,mode==='override'?body.materialId:mode,materialName(byId(doc,defaultId(doc,part))));
}
export function applyChoice(doc,part,body,choice) {
  if(!choice || choice==='inherit' && !body.extensions?.materialMode && !body.materialId)return;
  const entry=library(doc).find(m=>m.id===choice);
  if(entry)register(doc,entry);
  setBody(doc,part,body,choice);
}
export function askUnion(doc,part,ids) {
  const bodies=ids.map(id=>part.bodies.find(b=>b.id===id)).filter(Boolean);
  const idsUsed=new Set(bodies.map(b=>materialOf(doc,part,b)?.id));
  if(idsUsed.size<2)return Promise.resolve('same');
  const dialog=$('dl-union-material');
  const list=dialog.querySelector('ul');
  list.replaceChildren();
  for(const b of bodies) {
    const li=document.createElement('li');
    li.textContent=bodyName(b.name)+' · '+materialName(materialOf(doc,part,b));
    list.append(li);
  }
  const select=dialog.querySelector('select');
  choices(select,doc,materialOf(doc,part,bodies[0])?.id,null);
  select.querySelector('[value=none]').disabled=true;
  if(select.value==='none')select.value=[...idsUsed].find(Boolean)||'';
  dialog.returnValue='';
  dialog.showModal();
  dialog.querySelector('[value=keep]').focus();
  return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='merge'?select.value:null),{once:true}));
}

export function mountMaterials({project,revision,openPanel,commit,preview,report,notify,faceRef,openOperation,selected}) {
  const panel=$('dl-material-panel');
  const form=panel.querySelector('form');
  const controls=form.elements;
  const scope=controls.scope, material=controls.material;
  let record, pending, partId, initialRevision, face, feature, occurrence, clipboard;
  const part=()=>record.partDefinitions.find(p=>p.id===partId);
  const body=()=>part().bodies.find(b=>b.id===scope.value);
  const all=()=>library(record);
  const base=()=>byId(record,defaultId(record,part()));
  const active=()=>material.value==='inherit'?base():all().find(m=>m.id===material.value);
  const error=message=>{ $('dl-material-error').textContent=message; };
  function style(){
    return {baseColor:controls.color.value,metallic:+controls.metallic.value,roughness:+controls.roughness.value,
      opacity:+controls.opacity.value,finish:controls.finish.value==='自訂'?controls.finishName.value:controls.finish.value};
  }
  function setStyle(a) {
    const value={...fallback,...a};
    controls.color.value=value.baseColor;
    for(const key of ['metallic','roughness','opacity'])controls[key].value=value[key];
    controls.finish.value=finishes.includes(value.finish)?value.finish:value.finish?'自訂':'原色';
    controls.finishName.value=value.finish||'';
  }
  function surfaceTarget(d) {
    const p=d.partDefinitions.find(item=>item.id===partId);
    const b=p.bodies.find(item=>item.id===scope.value);
    if(scope.value==='@occurrence')return d.assemblyDefinitions.flatMap(a=>a.occurrences).find(o=>o.id===occurrence.id);
    if(scope.value==='@feature')return p.features.find(f=>f.id===feature.id);
    if(scope.value==='@face')return p.bodies.find(entry=>entry.id===face.bodyId);
    return b||p;
  }
  function override(d) {
    const target=surfaceTarget(d);
    return scope.value==='@face'?target.extensions?.faceFinishes?.find(item=>item.face===face.name)?.style:target.extensions?.datumleafAppearance;
  }
  function draft(){
    if(initialRevision!==revision())throw Error('模型已變更，請重新開啟材質。');
    const d=structuredClone(record), p=d.partDefinitions.find(item=>item.id===partId);
    const b=p.bodies.find(item=>item.id===scope.value);
    if(b || scope.value==='@part'){
      const m=active();
      if(m)register(d,m);
      if(b)setBody(d,p,b,material.value);
      else setDefault(d,p,m?.id);
    }
    const target=surfaceTarget(d);
    target.extensions ||= {};
    const appearance=controls.custom.checked?style():null;
    if(scope.value==='@face'){
      const list=(target.extensions.faceFinishes||[]).filter(item=>item.face!==face.name);
      if(appearance)list.push({face:face.name,style:appearance});
      target.extensions.faceFinishes=list;
    }else{
      if(appearance)target.extensions.datumleafAppearance=appearance;
      else delete target.extensions.datumleafAppearance;
      if(scope.value==='@occurrence')delete target.appearanceOverrideId;
    }
    return d;
  }
  function redraw(changed=true){
    error('');
    try {
      const d=draft();
      const r=report(d);
      const entry=active();
      const rows=r.rows.filter(row=>row.part.id===partId && (body()?row.source===scope.value:row.material?.id===entry?.id));
      const mass=rows.length && rows.every(row=>row.mass!=null)?rows.reduce((sum,row)=>sum+row.mass,0):null;
      $('dl-material-value').textContent=entry?.densityKgM3?entry.densityKgM3+' kg/m³ · '+(entry.source && !entry.id.startsWith('material-generic-')?entry.source:'參考密度，請核對實際規格'):'未設定密度';
      const props=entry?.extensions?.properties;
      const extra=Object.entries(props||{}).filter(([key,v])=>fields[key] && v).map(([key,v])=>fields[key]+' '+v);
      if(props?.cost && mass!=null && !r.overlaps.length)extra.push('預估材料費 '+Number((mass*props.cost/1000).toFixed(2))+' '+(props.currency||''));
      $('dl-material-extra').textContent=extra.join(' · ');
      $('dl-material-weight').textContent=r.issue?'總重未列入 · '+r.issue:'總重 '+grams(r.total);
      $('dl-material-center').textContent=r.center?'重心 XYZ · '+r.center.map(x=>Number(x.toFixed(3))).join('，')+' mm':'';
      if(r.overlaps.length)$('dl-material-center').textContent=conflictText(r);
      $('dl-material-selected').textContent=body()?'此實體 '+grams(mass):'';
      controls.finishName.hidden=controls.finish.value!=='自訂';
      $('dl-style-fields').hidden=!controls.custom.checked;
      for(const key of ['metallic','roughness','opacity'])controls[key].nextElementSibling.textContent=Math.round(controls[key].value*100)+'%';
      $('dl-material-chip').style.background=controls.color.value;
      if(changed)pending=d;
      preview(d);
    }catch(e){error(e.message);}
  }
  function sync(){
    const b=body();
    const isPart=scope.value==='@part';
    const m=b?materialOf(record,part(),b):base();
    const mode=b?modeOf(record,part(),b):'override';
    choices(material,record,mode==='override'?m?.id:mode,b?materialName(base()):null);
    $('dl-material-engineering').hidden=!(b||isPart);
    $('dl-material-scope-note').textContent=isPart?'變更零件預設只會更新繼承的實體。':b?'只改此實體。共用同一零件的實例會同步更新。':'只調整外觀，不改工程材料、重量或重心。';
    const a=override(record);
    controls.custom.checked=!!a || !(b||isPart);
    setStyle(a||m?.extensions?.studioAppearance);
    redraw(false);
  }
  function open(id,bodyId,appearance=false){
    if(project().extensions?.datumleafFile?.type==='drawing')return notify('請切換至來源模型指定材質。');
    const target=selected();
    record=project();
    pending=null;
    initialRevision=revision();
    partId=id||target?.occurrenceInstance?.definition.partId||record.rootDocument.partId;
    if(!part())return notify('請先選取一個零件實體。');
    const requested=bodyId===undefined?target?.sourceBodyId:bodyId;
    const bodies=solidBodies(part());
    face=faceRef();
    if(face && !bodies.some(item=>item.id===face.bodyId))face=null;
    feature=face && part().features.find(f=>face.name.startsWith('F'+f.id+':'));
    occurrence=target?.occurrenceInstance;
    if(occurrence?.occurrencePath.length!==1 || occurrence.definition.partId!==partId)occurrence=null;
    scope.replaceChildren(new Option('零件預設 · '+part().name,'@part'));
    for(const b of bodies)scope.add(new Option(bodyName(b.name),b.id));
    if(face)scope.add(new Option('選取的面 · 僅外觀','@face'));
    if(feature)scope.add(new Option('特徵 · '+feature.name+'（僅外觀）','@feature'));
    if(occurrence)scope.add(new Option('此組合件實例 · 僅外觀','@occurrence'));
    scope.value=appearance && face?'@face':appearance && occurrence?'@occurrence':bodies.some(b=>b.id===requested)?requested:'@part';
    $('dl-style-paste').disabled=!clipboard;
    $('dl-material-library').open=false;
    openPanel(panel);
    sync();
  }
  function conflictText(r) {
    const c=r.overlaps[0];
    const name=id=>r.rows.find(row=>row.bodyId===id)?.name||id;
    return name(c.left)+' 與 '+name(c.right)+(c.volume==null?' 無法核對重疊':' 重疊 '+Number(c.volume.toFixed(6))+' mm³')+(r.overlaps.length>1?' 等 '+r.overlaps.length+' 組':'')+'。請檢查或扣除重疊體積。';
  }
  function tree(){
    const box=$('dl-material-tree');
    const d=project();
    const p=d.partDefinitions.find(item=>item.id===d.rootDocument.partId);
    box.hidden=!p || d.extensions?.datumleafFile?.type==='drawing';
    if(box.hidden)return;
    const r=report(d);
    $('dl-material-default').textContent='材料 · '+summary(d,p);
    $('dl-material-default').title='編輯零件預設材料 · '+materialName(byId(d,defaultId(d,p)));
    $('dl-material-total').textContent=r.rows.length?r.issue||grams(r.total):'';
    $('dl-material-total').title=r.center?'重心 XYZ '+r.center.map(x=>Number(x.toFixed(3))).join(', ')+' mm':'';
    $('dl-material-warning').textContent=r.overlaps.length?conflictText(r):'';
  }
  $('dl-material-default').onclick=()=>openOperation(()=>open(project().rootDocument.partId,null));
  controls.finish.replaceChildren(...finishes.map(name=>new Option(name,name)));
  const holder=$('dl-material-data');
  for(const [key,label] of Object.entries(fields)){
    const node=document.createElement('label');
    node.textContent=label;
    const input=document.createElement('input');
    input.name='prop-'+key;
    input.maxLength=140;
    if(!['source','currency','hardness'].includes(key)){input.type='number';input.step='any';}
    node.append(input);holder.append(node);
  }
  function customMaterial(){
    const name=controls.grade.value.trim(),densityKgM3=Number(controls.density.value);
    if(!name || !Number.isFinite(densityKgM3) || densityKgM3<=0)throw Error('請輸入材料名稱和大於零的密度。');
    const properties={};
    for(const key of Object.keys(fields)){
      const value=controls['prop-'+key].value.trim();
      if(value)properties[key]=value;
    }
    if(properties.cost && +properties.cost<0)throw Error('材料單價不可為負數。');
    const id='custom-'+crypto.randomUUID();
    return {id,name,densityKgM3,appearanceId:'finish-'+id,source:properties.source||'使用者自訂',extensions:{studioAppearance:style(),properties}};
  }
  $('dl-material-create').onclick=()=>{
    try {
      const m=customMaterial();
      const saved=[...readCustom(),m];
      registered.set(m.id,m);
      try{localStorage.setItem(bookKey,JSON.stringify(saved));}catch{}
      choices(material,{materials:[...record.materials,m]},m.id,body()?materialName(base()):null);
      $('dl-material-library').open=false;
      redraw();
    } catch(e){error(e.message);}
  };
  $('dl-material-export').onclick=()=>{
    const current=active();
    if(!current)return error('請先選取一種材料。');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:'application/json'}));
    a.download='Datumleaf-material.json';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  $('dl-material-import').onchange=async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if(!file)return;
    try{
      if(file.size>65536)throw Error();
      const m=JSON.parse(await file.text());
      if(!m.name?.trim() || m.name.length>140 || !(m.densityKgM3>0) || !Number.isFinite(m.densityKgM3))throw Error();
      controls.grade.value=m.name;
      controls.density.value=m.densityKgM3;
      for(const key of Object.keys(fields))controls['prop-'+key].value=String(m.extensions?.properties?.[key]??'').slice(0,140);
      setStyle(m.extensions?.studioAppearance);
      error('請核對資料，再按「加入材料」。');
    }catch{error('無法讀取材料檔，請選擇有效的材料 JSON。');}
  };
  $('dl-style-copy').onclick=()=>{clipboard=style();$('dl-style-paste').disabled=false;};
  $('dl-style-paste').onclick=()=>{if(clipboard){controls.custom.checked=true;setStyle(clipboard);redraw();}};
  $('dl-style-remove').onclick=()=>{controls.custom.checked=false;setStyle(active()?.extensions?.studioAppearance);redraw();};
  form.oninput=e=>{
    if(e.target===scope){
      if(pending)record=pending;
      return sync();
    }
    if(e.target===material && !controls.custom.checked)setStyle(active()?.extensions?.studioAppearance);
    if(e.target===controls.finish){
      const finish=controls.finish.value;
      const values={'黑色陽極':['#272e35',.65,.4],'鍍鋅':['#c0cbd2',.7,.5],'鍍鎳':['#d6d6c9',.85,.21],'鍍鉻':['#e1edf2',.95,.09],'染黑':['#30353c',.6,.46],'噴砂':['#abb4ba',.3,.94],'鏡面拋光':['#e2e8ee',.92,.06],'拉絲':['#a7b1b9',.83,.46]}[finish];
      if(values)[controls.color.value,controls.metallic.value,controls.roughness.value]=values;
    }
    if(!e.target.closest('#dl-material-library'))redraw();
  };
  $('dl-material-cancel').onclick=()=>panel.close();
  panel.onclose=()=>{if(!panel.open)preview(null);};
  form.onsubmit=e=>{
    e.preventDefault();
    try{
      const d=pending||draft();
      if(initialRevision!==revision())throw Error('模型已變更，請重新開啟材質。');
      const result=commit('修改材料與外觀',d);
      if(result?.blocked)throw Error(result.message);
      panel.close();
      notify('已更新材料與外觀。');
    }catch(e){error(e.message);}
  };
  return {open,tree,conflictText};
}
