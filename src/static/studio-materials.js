const stock = [
  ['al6061','鋁合金 6061',2700,'#b6c6d1',.72,.4],
  ['carbon-steel','碳鋼',7850,'#738899',.75,.38],
  ['sus304','不鏽鋼 304',7930,'#c7d2da',.83,.28],
  ['copper','銅',8960,'#d88d60',.72,.32],
  ['abs','ABS',1050,'#47789a',.06,.58]
];
export const presets=stock.map(([key,name,densityKgM3,baseColor,metallic,roughness])=>({
  id:'dl-material-'+key,name,densityKgM3,appearanceId:'dl-appearance-'+key,
  source:'內建參考值，請核對實際牌號及供應商資料',
  extensions:{studioAppearance:{baseColor,metallic,roughness,opacity:1,edgeColor:'#263746'}}
}));
const names={'Generic steel':'通用鋼材','Generic stainless steel':'通用不鏽鋼','Generic aluminum':'通用鋁材',
  'Generic titanium':'通用鈦材','Generic polymer':'通用塑膠','Generic rubber':'通用橡膠',
  'Generic glass':'通用玻璃','Generic ceramic':'通用陶瓷','Generic carbon composite':'通用碳纖維複合材料'};
export const materialName=m=>m ? names[m.name] || m.name : '未指定';
export const bodyName=value=>String(value||'').replace(/\bBody (\d+)$/,'實體 $1');
export const defaultId=(d,p)=>p?.extensions?.datumleafMaterial ? p.extensions.datumleafMaterial.materialId :
  (!d?.metadata?.editContext && d?.rootDocument?.partId===p?.id ? d?.extensions?.datumleafFile?.materialId : null);
export const byId=(d,id)=>d.materials.find(m=>m.id===id);
export function modeOf(d,p,b) {
  return b.extensions?.materialMode || (b.materialId && b.materialId!==defaultId(d,p)?'override':'inherit');
}
export function materialOf(d,p,b) {
  if(!b)return null;
  const mode=modeOf(d,p,b);
  return byId(d,mode==='inherit'?defaultId(d,p):mode==='none'?null:b.materialId);
}
export function solidBodies(p) {
  const consumed=new Set();
  for(const f of p.features||[]){
    if(!f.suppressed && f.type==='boolean' && f.resultPolicy?.keepTools===false)for(const id of f.toolBodyIds||[])consumed.add(id);
    if(f.id===p.metadata?.rollbackFeatureId)break;
  }
  return p.bodies.filter(b=>b.kind!=='surface' && !b.suppressed && !consumed.has(b.id) && !b.extensions?.consumedByFeatureId);
}
export function summary(d,p) {
  const bodies=solidBodies(p);
  const materials=bodies.map(b=>materialOf(d,p,b));
  const assigned=materials.filter(Boolean);
  const distinct=new Set(assigned.map(m=>m.name+'|'+m.densityKgM3));
  if(!assigned.length)return bodies.length?'未指定':materialName(byId(d,defaultId(d,p)));
  if(assigned.length<bodies.length)return '部分未指定';
  return distinct.size>1?'混合材質':materialName(assigned[0]);
}
export function syncMaterialLabel(d,p) {
  p.metadata ||= {};
  p.metadata.material=summary(d,p);
}
function assignId(d,b,id) {
  const old=byId(d,b.materialId);
  if(old?.appearanceId && b.appearanceId===old.appearanceId) delete b.appearanceId;
  if(id)b.materialId=id;
  else delete b.materialId;
}
export function setDefault(d,p,id) {
  if(id && !byId(d,id))throw Error('找不到零件預設材料。');
  const modes=p.bodies.map(b=>modeOf(d,p,b));
  p.extensions={...p.extensions,datumleafMaterial:{materialId:id||null}};
  const file=d.extensions?.datumleafFile;
  if(file && d.rootDocument.partId===p.id && !d.metadata?.editContext) {
    if(id)file.materialId=id;
    else delete file.materialId;
    if(file.fields)file.fields.material=byId(d,id)?.name||'';
  }
  p.bodies.forEach((b,i)=>{
    if(b.kind==='surface')return;
    b.extensions={...b.extensions,materialMode:modes[i]};
    if(modes[i]==='inherit')assignId(d,b,id);
  });
  syncMaterialLabel(d,p);
}
export function setBody(d,p,b,choice) {
  if(!b || b.kind==='surface')throw Error('請選擇封閉實體。');
  const mode=choice==='inherit'?'inherit':choice==='none'?'none':'override';
  const id=mode==='inherit'?defaultId(d,p):mode==='none'?null:choice;
  if(id && !byId(d,id))throw Error('找不到指定材料。');
  b.extensions={...b.extensions,materialMode:mode};
  assignId(d,b,id);
  syncMaterialLabel(d,p);
}
export function register(d,material) {
  if(!byId(d,material.id))d.materials.push(structuredClone(material));
  return material.id;
}
export function setNamedDefault(d,p,name,densityKgM3) {
  const material=[...d.materials,...presets].find(m=>m.name===name && m.densityKgM3===densityKgM3);
  const id=register(d,material||{id:'mat-'+crypto.randomUUID(),name,densityKgM3});
  setDefault(d,p,id);
}
export function applyInheritance(d) {
  for(const p of d.partDefinitions) {
    const id=defaultId(d,p);
    if(!id && !p.extensions?.datumleafMaterial && !p.bodies.some(b=>b.extensions?.materialMode))continue;
    if(id && !byId(d,id))throw Error('零件「'+p.name+'」的預設材料遺失。');
    for(const b of p.bodies) {
      if(b.kind==='surface')continue;
      const mode=modeOf(d,p,b);
      if(mode==='inherit' && (b.materialId||null)!==(id||null))assignId(d,b,id);
      if(mode==='none')delete b.materialId;
    }
    if(p.extensions?.datumleafMaterial || p.bodies.some(b=>b.extensions?.materialMode))syncMaterialLabel(d,p);
  }
  return d;
}
export const grams=g=>Number.isFinite(g)?Number(g.toPrecision(6)).toLocaleString('zh-TW',{maximumFractionDigits:6})+' g':'—';
export function massReport(d,results,conflicts=[],ready=true) {
  const parts=new Map(d.partDefinitions.map(p=>[p.id,p]));
  const materials=new Map(d.materials.map(m=>[m.id,m]));
  const rows=[];
  const owners=new Map();
  const ctx=d.metadata?.editContext?.occurrencePath.join('/');
  for(const r of results) {
    if(r.suppressed || r.geometry?.kind==='surface'||r.consumed)continue;
    const instance=r.occurrenceInstance;
    if(ctx && instance?.occurrenceId!==ctx)continue;
    const part=parts.get(instance?.definition.partId || d.rootDocument.partId);
    if(!part)continue;
    if(!owners.has(part))owners.set(part,new Map(part.bodies.map(b=>[b.id,b])));
    const body=owners.get(part).get(r.sourceBodyId||r.bodyId);
    if(!body||body.kind==='surface')continue;
    const mat=materials.get(body.materialId);
    const volume=r.geometry?.volume;
    const valid=ready && volume>0 && r.geometry.valid && !r.error && !r.lastValid;
    const mass=valid && mat?.densityKgM3>0?volume*mat.densityKgM3*1e-6:null;
    rows.push({body,part,material:mat,bodyId:r.bodyId,name:bodyName(r.bodyName),source:body.id,
      path:ctx?'':instance?.occurrenceId||'',volume,mass,center:r.geometry?.centerOfMass,valid});
  }
  const ids=new Set(rows.map(r=>r.bodyId));
  const overlaps=conflicts.filter(c=>ids.has(c.left)&&ids.has(c.right));
  const issue=!ready?'等待重建':overlaps.length?(overlaps.some(c=>c.volume==null)?'重疊檢查未完成':'實體重疊'):rows.some(r=>!r.valid)?'幾何無效':rows.some(r=>r.mass==null)?'缺少材料密度':'';
  const total=issue||!rows.length?null:rows.reduce((sum,r)=>sum+r.mass,0);
  const center=total && rows.every(r=>r.center?.every(Number.isFinite))?
    [0,1,2].map(i=>rows.reduce((n,r)=>n+r.mass*r.center[i],0)/total):null;
  return {rows,overlaps,total,center,issue,ready};
}
export function withMass(bomRows,report,expand=false) {
  const groups=new Map();
  for(const row of report.rows){
    if(!groups.has(row.path))groups.set(row.path,[]);
    groups.get(row.path).push(row);
  }
  return bomRows.flatMap(item=>{
    if(item.definitionKind!=='part')return [{...item,massG:null}];
    const bodies=item.occurrencePaths.flatMap(path=>groups.get(path.join('/'))||[]).filter(b=>b.part.id===item.definitionId);
    const ids=new Set(bodies.map(b=>b.bodyId));
    const invalid=report.overlaps.some(c=>ids.has(c.left)||ids.has(c.right));
    const sum=list=>list.length && list.every(b=>Number.isFinite(b.mass)) ? list.reduce((s,b)=>s+b.mass,0) : null;
    const names=new Set(bodies.map(b=>materialName(b.material)));
    const material=names.size===1?[...names][0]:names.size>1?(names.has('未指定')?'部分未指定':'混合材質'):item.material;
    if(!expand || !bodies.length)return [{...item,material,massG:invalid?null:sum(bodies),overlap:invalid}];
    const bySource=new Map();
    for(const body of bodies){
      if(!bySource.has(body.source))bySource.set(body.source,[]);
      bySource.get(body.source).push(body);
    }
    return [...bySource.values()].map((list,i)=>({...item,itemNumber:item.itemNumber+'.'+(i+1),name:bodyName(list[0].body.name),
      occurrenceName:item.name,quantity:list.length,material:materialName(list[0].material),bodyId:list[0].source,
      massG:sum(list),overlap:invalid,occurrencePaths:list.map(r=>r.path?r.path.split('/'):[])}));
  });
}
