import { setNamedDefault, defaultId, byId, summary } from './studio-materials.js';
import {createEmptyStudioV5RuntimePartProject, canonicalStudioV5Project, prepareStudioV5RuntimeProject, studioV5CanonicalHash, createStudioV5ComponentOccurrence, importStudioV5PartDefinition} from './studio-v5-runtime-document.js';
import {initializeStudioDrawingBook} from './studio-drawing-book.js';
import {writePart, splitAssembly, linkedTabBundle, placementMatrix} from './studio-linked-documents.js';
import {writeDrawing,restoreModel} from './studio-linked-project.js';
import {packFiles} from './studio-linked-storage.js';
import {studioSha256BytesHex,studioSha256TextHex} from './studio-sha256.js';

export const uid = () => crypto.randomUUID();
export const info = doc => doc.extensions?.datumleafFile || {};
export const kind = doc => info(doc).type === 'drawing' ? 'drawing' : doc.rootDocument.kind;
export const labels = {part:'零件',assembly:'組合件',drawing:'工程圖'};
export const root = d => d.rootDocument.kind==='part' ? d.partDefinitions.find(p=>p.id===d.rootDocument.partId) : d.assemblyDefinitions.find(a=>a.id===d.rootDocument.assemblyId);
export const links = doc => Array.isArray(info(doc).links) ? info(doc).links : [];
export const fingerprint = obj => studioSha256TextHex(JSON.stringify(obj));
export const cleanName = value => {
  const name = String(value || '').trim();
  if (!name || name.length>115 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) throw Error('請輸入有效檔名，不可包含路徑、特殊符號或系統保留名稱。');
  return name;
};
export function stamp(doc,patch) {
  doc.extensions ||= {};
  doc.extensions.datumleafFile = {...info(doc),...patch};
  return doc;
}
export function blank(type,name,units='mm') {
  const d=canonicalStudioV5Project(createEmptyStudioV5RuntimePartProject({projectId:uid(),name:cleanName(name),units}));
  if (type==='assembly') {
    const id='assembly-'+uid();
    d.rootDocument={kind:'assembly',assemblyId:id};
    d.partDefinitions=[];
    d.assemblyDefinitions=[{id,name:d.name,parameters:[],occurrences:[],mates:[],occurrencePatterns:[],explodedViews:[],sectionViews:[]}];
  }
  return prepareStudioV5RuntimeProject(stamp(d,{type,created:new Date().toISOString()}));
}
export function assignProperties(d,values) {
  const doc=canonicalStudioV5Project(d);
  const def=root(doc);
  doc.name=cleanName(values.name);
  if(kind(doc)!=='drawing') def.name=doc.name;
  const {partNumber,revision,material,finish,author,notes}=values;
  const fields={partNumber,revision,material,properties:{...def.metadata?.properties,'表面處理':finish,'設計者':author,'備註':notes}};
  if(kind(doc)!=='drawing') def.metadata={...def.metadata,...fields};
  stamp(doc,{fields,created:info(doc).created || new Date().toISOString(),modified:new Date().toISOString()});
  if (kind(doc)==='part' && values.density) {
    const densityKgM3=Number(values.density);
    if (!material || !(densityKgM3>0) || !Number.isFinite(densityKgM3)) throw Error('材料須有名稱，密度必須大於零。');
    setNamedDefault(doc,def,material,densityKgM3);
  } else if (kind(doc)==='part' && def.bodies.some(b=>b.materialId)) {
    def.metadata.material=summary(doc,def);
  }
  return prepareStudioV5RuntimeProject(doc);
}
export function independent(source,name,partNumber,keepLinks=true,keepMaterial=true) {
  const doc=canonicalStudioV5Project(source);
  doc.name=cleanName(name);
  doc.projectId=uid();
  if(doc.extensions) delete doc.extensions.pdm;
  const def=root(doc);
  if (kind(doc)!=='drawing') {
    def.name=doc.name;
    const old=def.id;
    const id=doc.rootDocument.kind+'-'+uid();
    def.id=id;
    if(doc.rootDocument.kind==='part') {
      doc.rootDocument.partId=id;
      for(const set of doc.partConfigurationSets) if(set.partId===old) set.partId=id;
      for(const a of doc.assemblyDefinitions) for(const o of a.occurrences) if(o.definition.partId===old)o.definition.partId=id;
    } else {
      doc.rootDocument.assemblyId=id;
      for(const p of doc.partDefinitions)for(const s of p.sketches) {
        const link=s.extensions?.externalProjection;
        if(link?.assemblyId===old)link.assemblyId=id;
      }
    }
    def.metadata={...def.metadata,partNumber};
  }
  stamp(doc,{created:new Date().toISOString(),fields:{...info(doc).fields,partNumber}});
  if (!keepLinks) {
    stamp(doc,{links:[]});
    for(const a of doc.assemblyDefinitions) for(const o of a.occurrences) if(o.extensions) delete o.extensions.datumleafSupport;
    for(const part of doc.partDefinitions) {
      for(const f of part.features) for(const shape of f.sketch?.shapes || []) delete shape.datumleafLink;
      for(const s of part.sketches) for(const shape of s.extensions?.datumleafProfile?.shapes || []) delete shape.datumleafLink;
    }
  }
  if(!keepMaterial && kind(doc)==='part') {
    delete info(doc).fields.material;
    delete info(doc).materialId;
    delete def.metadata.material;
    if(def.extensions) delete def.extensions.datumleafMaterial;
    for(const b of def.bodies) {
      delete b.materialId;
      if(b.extensions)delete b.extensions.materialMode;
    }
  }
  return prepareStudioV5RuntimeProject(doc);
}
export function drawing(source,name,settings,original=null) {
  if(source && (kind(source)==='drawing'||source.metadata?.editContext)) throw Error('請選擇完整零件或組合件。');
  let model=source ? restoreModel(canonicalStudioV5Project(source),original || {}) : blank('part',name);
  model.projectId=original?.projectId || uid();
  model.name=cleanName(name);
  model.extensions={...model.extensions};
  delete model.extensions.pdm;
  delete model.extensions.datumleafFile;
  if(original?.extensions?.pdm)model.extensions.pdm=original.extensions.pdm;
  const ref=source?[{source:source.projectId,name:source.name,role:'drawing',hash:studioV5CanonicalHash(source)}]:[];
  stamp(model,{...info(original||{}),type:'drawing',links:ref,blank:!source,border:settings.border ?? info(original||{}).border ?? true});
  if(!original) model=initializeStudioDrawingBook(model,{...settings,title:name,name:'圖紙 1'});
  return prepareStudioV5RuntimeProject(model);
}
export function partDefault(d) {
  return byId(d,defaultId(d,root(d)));
}
function partStamp(d,id) {
  const part=d.partDefinitions.find(p=>p.id===id);
  return fingerprint([part,d.partConfigurationSets.find(set=>set.partId===id),d.materials.filter(m=>part?.bodies.some(b=>b.materialId===m.id))]);
}
function mergeBundle(d,data,old) {
  const part=data.part;
  const index=d.partDefinitions.findIndex(p=>p.id===part.id);
  if(index<0) d.partDefinitions.push(part);
  else d.partDefinitions[index]=part;
  d.partConfigurationSets=d.partConfigurationSets.filter(s=>s.partId!==part.id);
  if(data.configurationSet)d.partConfigurationSets.push(data.configurationSet);
  for(const k of ['materials','resources']) {
    const ids=new Set(old?.[k]||[]);
    d[k]=d[k].filter(m=>!ids.has(m.id)||k==='materials' && d.partDefinitions.some(p=>p.id!==part.id && p.bodies.some(b=>b.materialId===m.id)));
    for(const entry of data[k]) {
      const prior=d[k].find(m=>m.id===entry.id);
      if(prior && fingerprint(prior)!==fingerprint(entry))throw Error('共用材料或資源衝突，已保留原組合件。');
      if(!prior)d[k].push(entry);
    }
  }
}
export function insert(source,assembly,mode,position,fixed,replace=null) {
  if(kind(assembly)!=='assembly'||kind(source)!=='part'||source.metadata?.editContext||source.assemblyDefinitions.length||source.projectId===assembly.projectId)throw Error('請選擇獨立零件及目標組合件。');
  let d=canonicalStudioV5Project(assembly);
  const references=links(d).filter(link=>link.partId!==replace);
  let ref=mode==='linked' && references.find(l=>l.source===source.projectId);
  let partId=ref?.partId;
  if(mode==='embedded' && !partId)partId=d.partDefinitions.find(p=>p.extensions?.datumleafEmbedded===source.projectId)?.id;
  if(mode==='independent'||mode==='embedded' && !partId) {
    partId='part-'+uid();
    d=canonicalStudioV5Project(importStudioV5PartDefinition(d,source,{partId,name:source.name}));
    const part=d.partDefinitions.find(p=>p.id===partId);
    if(mode==='embedded')part.extensions={...part.extensions,datumleafEmbedded:source.projectId};
    else part.metadata={...part.metadata,partNumber:'P-'+uid().slice(0,8)};
  } else if (mode==='linked' && (!ref || replace)) {
    const {bundle,ids}=linkedTabBundle(d,source,null);
    if(replace) {
      const prior=links(d).find(link=>link.partId===replace);
      if(prior?.source===source.projectId && prior.sourcePartId===root(source).id) {
        const same=linkedTabBundle(d,source,prior.ids);
        Object.assign(bundle,same.bundle);
        ids.splice(0,ids.length,...same.ids);
      }
      const from=bundle.part.id;
      const mapped=ids.map(([key,value])=>[key,value===from?replace:value]);
      const next=linkedTabBundle(d,source,mapped);
      Object.assign(bundle,next.bundle);
      ids.splice(0,ids.length,...mapped);
    }
    mergeBundle(d,bundle,replace && links(d).find(l=>l.partId===replace));
    partId=bundle.part.id;
    ref={role:'part',source:source.projectId,name:source.name,sourcePartId:root(source).id,partId,ids,
      hash:studioV5CanonicalHash(source),local:partStamp(d,partId),materials:bundle.materials.map(m=>m.id),resources:bundle.resources.map(m=>m.id)};
    references.push(ref);
    stamp(d,{links:references});
  }
  if(replace)return prepareStudioV5RuntimeProject(d);
  return createStudioV5ComponentOccurrence(d,{id:'occ-'+uid(),definition:{kind:'part',partId},name:source.name+':'+(root(d).occurrences.length+1),
    baseTransform:placementMatrix(position),fixed});
}
export function refreshLink(target,source,ref) {
  if(ref.role==='drawing')return drawing(source,target.name,{},target);
  const d=canonicalStudioV5Project(target);
  const link=links(d).find(l=>l.partId===ref.partId);
  if(!link||link.sourcePartId!==root(source).id) throw Error('來源零件識別碼不符，請重新指定。');
  if(partStamp(d,link.partId)!==link.local)throw Error('組合件內的零件也已修改。請先另存備份，再決定保留哪一版。');
  const {bundle,ids}=linkedTabBundle(d,source,link.ids);
  mergeBundle(d,bundle,link);
  Object.assign(link,{ids,name:source.name,hash:studioV5CanonicalHash(source),local:partStamp(d,link.partId),materials:bundle.materials.map(m=>m.id),resources:bundle.resources.map(m=>m.id)});
  return prepareStudioV5RuntimeProject(d);
}

export function filesFor(doc,stem,format) {
  const files=new Map();
  if(format==='mcad') {
    files.set(stem+'.mcad',new TextEncoder().encode(JSON.stringify(doc,null,1)));
    return files;
  }
  const sheet=kind(doc)==='drawing';
  const model=sheet?restoreModel(canonicalStudioV5Project(doc),{}):canonicalStudioV5Project(doc);
  const fileId=sheet ? links(doc)[0]?.source || 'model-'+fingerprint(model.projectId).slice(0,32) : model.projectId;
  if(sheet) {
    model.name=links(doc)[0]?.name || stem+' 模型';
    delete model.extensions?.datumleafFile;
    delete model.extensions?.pdm;
    model.projectId=fileId;
  }
  const part=model.rootDocument.kind==='part';
  const name=(sheet ? stem+'-model' : stem)+(part?'.dpart':'.dasm');
  if(part) files.set(name,writePart(model,fileId).bytes);
  else {
    const split=splitAssembly(model,null,model.projectId);
    for(const p of split.parts) {
      const path=stem+'-零件/'+p.fileName;
      files.set(path,p.bytes);
      split.manifest.links.find(link=>link.partId===p.partId).fileName=path;
    }
    files.set(name,new TextEncoder().encode(JSON.stringify(split.manifest)));
  }
  if(sheet) files.set(stem+'.ddrw',writeDrawing(doc,{fileId,fileName:name,hash:studioSha256BytesHex(files.get(name))},doc.projectId));
  return files;
}
export function portable(files,stem) {
  const [fileName,bytes]=[...files].at(-1);
  if(files.size===1)return {name:fileName,bytes};
  return {name:stem+'.zip',bytes:packFiles(files,fileName)};
}
