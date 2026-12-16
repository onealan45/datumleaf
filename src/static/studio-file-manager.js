import * as model from './studio-file-model.js';
import {presets} from './studio-materials.js';
import {studioV5CanonicalHash as hash,prepareStudioV5RuntimeProject as prepare,parseStudioV5RuntimeProject} from './studio-v5-runtime-document.js';
import {STUDIO_DRAWING_SHEET_TEMPLATES} from './studio-drawing-book.js';
import {studioSha256BytesHex} from './studio-sha256.js';
import {writeFolder} from './studio-linked-storage.js';
import {installVersionTools} from './studio-version-tools.js';

const {kind,root,links,labels,info,cleanName}=model;
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const option=(v,name,current)=>'<option value="'+esc(v)+'"'+(v===current?' selected':'')+'>'+esc(name)+'</option>';
const input=(key,label,value='',attributes='')=>'<label>'+label+'<input name="'+key+'" value="'+esc(value)+'" '+attributes+'></label>';
const check=(key,label,on=false)=>'<label class="df-check"><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+label+'</label>';
const select=(key,label,options)=>'<label>'+label+'<select name="'+key+'">'+options+'</select></label>';
const button=(key,text)=>'<button type="button" data-file-action="'+esc(key)+'">'+esc(text)+'</button>';
const pair=body=>'<div class="df-pair">'+body+'</div>';
const note=text=>'<p class="df-note">'+esc(text)+'</p>';
const prefs='datumleaf.preferences.v1';
const load=(id,fallback)=>{try{return JSON.parse(localStorage.getItem(id))??fallback;}catch{return fallback;}};
const store=(id,data)=>{try{localStorage.setItem(id,JSON.stringify(data));return true;}catch{return false;}};
const saveBlob=(name,data)=>{
  const anchor=document.createElement('a');
  anchor.download=name;
  anchor.href=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
  try {anchor.click();} finally {setTimeout(()=>URL.revokeObjectURL(anchor.href),1500);}
};
const materialOptions=(current='')=>option('','尚未指定',current)+presets.map(m=>option(String(m.densityKgM3),m.name,current)).join('');
const serialName=(type,n)=>labels[type]+' '+n;
const extension=d=>({part:'dpart',assembly:'dasm',drawing:'ddrw'})[kind(d)];
const rootName=doc=>cleanName(doc.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,110));
const shortDate=t=>t?new Date(t).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const issue=e=>e?.name==='AbortError'?'已取消，文件已保留。':e?.name==='NotAllowedError'?'未取得寫入權限，請改用下載。':String(e?.message||e);
const idOf=doc=>doc.projectId;
const documentType=doc=>labels[kind(doc)];

export function installFileManager(api) {
  const {tabs,notify,operate,validate,openSheet}=api;
  const dialog=$('dl-manager'),popup=$('dl-file-menu');
  const data=item=>tabs.data(item||tabs.active);
  const doc=item=>data(item).doc;
  const config=load(prefs,{minutes:5});
  let pending=Promise.resolve(), saving=false, request=0;
  const update=(item,d,label)=>{
    if(item.readonly)throw Error('文件為唯讀，請先解除唯讀或另存新檔。');
    return tabs.update(item,prepare(d),label);
  };
  const run=fn=>Promise.resolve().then(fn).catch(e=>notify(issue(e),true));
  function form(title,body,accept,submit,setup,wide=false) {
    const ticket=++request;
    dialog.classList.toggle('df-wide',wide);
    dialog.innerHTML='<form><header><h2 id="dl-manager-title">'+esc(title)+'</h2><button type="button" data-cancel aria-label="關閉">×</button></header><div class="df-content">'+body+'</div><p role="alert" hidden></p><footer><button type="button" data-cancel>'+(accept?'取消':'關閉')+'</button>'+(accept?'<button type="submit" class="df-primary">'+esc(accept)+'</button>':'')+'</footer></form>';
    const f=dialog.querySelector('form');
    const error=f.querySelector('[role=alert]');
    const fail=err=>{
      const text=issue(err);
      error.hidden=false;
      error.textContent=/[一-龥]/.test(text)?text:'無法完成操作，請核對輸入值、模型和來源檔案。';
      if(error.textContent!==text) {
        const details=document.createElement('details');
        const title=document.createElement('summary');
        title.textContent='技術資訊';
        details.append(title,document.createTextNode(text));
        error.append(details);
      }
    };
    const close=()=>{if(ticket===request)dialog.close();};
    const actions={};
    f.onclick=e=>{
      const trigger=e.target.closest('button');
      if(!trigger)return;
      if(trigger.hasAttribute('data-cancel'))return close();
      const key=trigger.dataset.fileAction;
      if(key && actions[key])Promise.resolve().then(()=>actions[key](trigger)).catch(fail);
    };
    f.onsubmit=async e=>{
      e.preventDefault();
      if(!submit || f.dataset.busy)return;
      f.dataset.busy='1';
      const controls=[...f.querySelectorAll('button:enabled')];
      controls.forEach(b=>b.disabled=true);
      dialog.oncancel=event=>event.preventDefault();
      try {
        const done=await submit(Object.fromEntries(new FormData(f)),f);
        if(done!==false && ticket===request)close();
      }catch(err){fail(err);}
      finally{
        if(ticket===request)dialog.oncancel=null;
        delete f.dataset.busy;
        controls.forEach(b=>b.disabled=false);
      }
    };
    dialog.oncancel=null;
    if(!dialog.open)dialog.showModal();
    setup?.(f,actions,close,fail);
    f.querySelector('input:not([type=checkbox]):not([type=radio])')?.select();
    return f;
  }
  function menuAt(x,y,items) {
    if(popup.matches(':popover-open'))popup.hidePopover();
    popup.replaceChildren();
    for(const entry of items.filter(Boolean)) {
      if(entry==='-'){popup.append(document.createElement('hr'));continue;}
      const [label,fn]=entry;
      const b=document.createElement('button');
      b.type='button';b.textContent=label;
      b.onclick=()=>{popup.hidePopover();run(fn);};
      popup.append(b);
    }
    popup.showPopover();
    popup.style.left=Math.max(5,Math.min(x,innerWidth-popup.offsetWidth-6))+'px';
    popup.style.top=Math.max(5,Math.min(y,innerHeight-popup.offsetHeight-6))+'px';
  }
  const ui={form,button,note,input,select,option,pair,check,esc};
  const versions=installVersionTools({...api,ui,doc,update});
  function choices(type,selected,skip) {
    return tabs.items.filter(item=>item!==skip && !doc(item).metadata?.editContext &&
      (type?kind(doc(item))===type:kind(doc(item))!=='drawing')).map(item=>option(idOf(doc(item)),documentType(doc(item))+' · '+doc(item).name,selected)).join('');
  }
  function nextName(type) {
    let i=1;
    while(tabs.items.some(t=>doc(t).name===serialName(type,i)))i++;
    return serialName(type,i);
  }
  function newFile(type=config.type||'part',source=null) {
    if (!Object.hasOwn(labels,type))type='part';
    const start=source||(!data().empty?tabs.active:null);
    const initial=start && kind(doc(start))!=='drawing' && !doc(start).metadata?.editContext?doc(start):null;
    const sourceId=initial?.projectId;
    const name=initial && type!=='part'?initial.name+' '+labels[type]:nextName(type);
    const body='<div class="df-choices">'+[['part','◇','零件','dpart'],['assembly','◈','組合件','dasm'],['drawing','▤','工程圖','ddrw']].map(([k,icon,label,ext])=>
      '<label><input type="radio" name="type" value="'+k+'" '+(k===type?'checked':'')+'><strong>'+icon+'</strong>'+label+'<small>.'+ext+'</small></label>').join('')+'</div>'+
      input('name','文件名稱',name,'required maxlength="115"')+
      '<div data-for="part assembly">'+pair(select('units','顯示單位',option('mm','毫米 mm',config.units)+option('in','英吋 in',config.units))+
      '<div data-for="part">'+select('material','材料',materialOptions(config.material))+'</div>')+'</div>'+
      '<div data-for="assembly">'+select('first','第一個零件',option('','空白組合件')+choices('part',source?sourceId:null))+
      check('fixed','第一件固定於原點',true)+'</div>'+
      '<div data-for="drawing">'+select('source','來源模型',option('','空白圖紙，稍後指定模型')+choices(null,sourceId))+
      button('browse','從磁碟開啟來源…')+
      pair(select('templateId','圖紙尺寸',STUDIO_DRAWING_SHEET_TEMPLATES.map(t=>option(t.id,t.name.replace('landscape','橫向').replace('portrait','直向'),config.templateId||'iso-a3-landscape')).join('')+option('custom','自訂尺寸',config.templateId))+
      select('projection','投影方式',option('third-angle','第三角法',config.projection)+option('first-angle','第一角法',config.projection)))+
      '<div data-custom hidden>'+pair(input('width','寬 mm',420,'type="number" min="100" max="2000"')+input('height','高 mm',297,'type="number" min="100" max="2000"'))+'</div>'+
      select('scale','比例',['fit',.1,.2,.5,1,2,5].map(v=>option(v,v==='fit'?'自動':v<1?'1 ∶ '+1/v:v+' ∶ 1')).join(''))+
      check('border','圖框與標題欄',true)+check('three','標準三視圖',true)+check('iso','等角視圖',true)+'</div>'+check('remember','記住文件類型、單位與圖紙設定',!!config.type);
    form('新增文件',body,'建立',async(v,f)=>{
      const name=cleanName(v.name);
      let next;
      if(v.type==='drawing') {
        const views=[...(v.three?['front','top','right']:[]),...(v.iso?['iso']:[])];
        const settings={projection:v.projection,scale:v.scale,views:views.length?views:['front'],border:!!v.border};
        if(v.templateId==='custom')Object.assign(settings,{widthMm:+v.width,heightMm:+v.height});
        else settings.templateId=v.templateId;
        next=model.drawing(v.source?doc(tabs.find(v.source)):null,name,settings);
        if(!views.length)model.stamp(next,{noViews:true});
      } else {
        next=model.blank(v.type,name,v.units);
        if(v.type==='part' && v.material)next=model.assignProperties(next,{name,material:f.elements.material.selectedOptions[0].textContent,density:v.material});
        if(v.type==='assembly' && v.first) {
          next=model.insert(doc(tabs.find(v.first)),next,'linked',[0,0,0],!!v.fixed);
          await validate(next);
        }
      }
      if(v.remember)Object.assign(config,{type:v.type,units:v.units,material:v.material,templateId:v.templateId,projection:v.projection});
      else for(const k of ['type','units','material','templateId','projection'])delete config[k];
      store(prefs,config);
      tabs.addTab(next);
    },(f,actions,close)=>{
      let prev=name;
      function sync(){
        const value=f.elements.type.value;
        for(const node of f.querySelectorAll('[data-for]'))node.hidden=!node.dataset.for.split(' ').includes(value);
        const custom=value==='drawing' && f.elements.templateId.value==='custom';
        f.querySelector('[data-custom]').hidden=!custom;
        f.elements.width.disabled=f.elements.height.disabled=!custom;
        if(f.elements.name.value===prev) {
          prev=initial && value!=='part'?initial.name+' '+labels[value]:nextName(value);
          f.elements.name.value=prev;
        }
      }
      f.onchange=sync;
      sync();
      actions.browse=()=>{close();api.browse('drawing');};
    });
  }

  function insertPart(source=null,dest=tabs.active) {
    const candidates=choices('part',source && idOf(doc(source)),dest);
    if(!candidates)return form('插入分頁零件',note('請先開啟一份獨立零件，或在組合件建立新零件。')+button('open','開啟零件')+button('create','建立零件'),null,null,(f,a,close)=>{a.open=()=>{close();$('bw-open-btn').click();};a.create=newComponent;});
    const target=doc(dest);
    const first=!root(target).occurrences.length;
    form('插入已開啟的零件',select('source','來源零件',candidates)+select('target','目標組合件',choices('assembly',idOf(target)))+
      select('mode','插入方式',option('linked','連結插入 · 跟隨來源分頁更新')+option('independent','獨立插入 · 新定義與料號')+option('embedded','內嵌插入 · 僅在此組合件共用'))+
      '<div class="df-xyz">'+['X','Y','Z'].map(k=>input(k,k+' mm',0,'type="number" step="any" required')).join('')+'</div>'+
      check('fixed','固定於此位置',first)+note('連結插入會保留一份幾何副本。來源關閉時，組合件可繼續開啟。'),'插入',async v=>{
        const target=tabs.find(v.target),source=tabs.find(v.source);
        if(!target || !source)throw Error('請先開啟零件和組合件。');
        const base=doc(target);
        const result=model.insert(doc(source),base,v.mode,[+v.X,+v.Y,+v.Z],!!v.fixed);
        await validate(result);
        if(doc(target)!==base)throw Error('文件已變更，請重新插入。');
        update(target,result,'插入零件');
        if(tabs.active!==target)tabs.activate(target);
        api.fit();
      });
  }

  function newComponent() {
    if(kind(doc())!=='assembly')return newFile('assembly',tabs.active);
    const name=nextName('part');
    form('在組合件建立零件',input('name','零件名稱',name,'required')+input('number','料號','')+
      select('storage','儲存方式',option('embedded','內嵌零件')+option('linked','獨立零件分頁 · 連結至組合件'))+
      select('plane','建立位置',option('XY','上視基準面 XY')+option('YZ','右視基準面 YZ')+option('ZX','前視基準面 ZX'))+
      check('fixed','固定於原點',true)+check('back','完成後返回組合件',true)+note('若要參照現有零件的面，先點選平面或曲面，再按「在面上新增零件」。'),'建立',async v=>{
        const source=model.assignProperties(model.blank('part',cleanName(v.name),doc().units),{name:v.name,partNumber:v.number});
        const matrix={XY: [0,0,0],YZ:[0,90,0],ZX:[90,0,0]}[v.plane];
        if(v.storage==='embedded')return api.createComponent(source,matrix,!!v.fixed,!!v.back);
        const target=tabs.active;
        const next=model.insert(source,doc(),'linked',[0,0,0],!!v.fixed);
        root(next).occurrences.at(-1).baseTransform=api.placement(matrix);
        update(target,next,'建立外部零件');
        tabs.addTab(source);
        if(v.back)tabs.active.returnTo=target;
        api.sketch();
      });
  }

  function standalone(item) {
    const d=doc(item);
    return !(d.metadata?.editContext || data(item).shared || d.rootDocument.kind==='part' && (d.assemblyDefinitions.length || d.partDefinitions.length!==1));
  }
  function nativeFormat(d){return info(d).type && !d.metadata?.editContext ? 'native':'mcad';}
  function saveOptions(d) {
    return select('format','檔案格式',option('native','.'+extension(d)+(kind(d)==='part'?' 零件檔':' 與相依檔案'),nativeFormat(d))+option('mcad','.mcad 完整專案',nativeFormat(d)))+
      select('place','儲存位置',option('download','下載至瀏覽器（多檔以 ZIP 封裝）')+(window.showDirectoryPicker?option('folder','選擇資料夾並驗證寫入'):''));
  }
  async function write(item,d,name,format,place,directory=null,reuse=false) {
    const files=model.filesFor(d,cleanName(name),format);
    const existing=reuse?item.destination:null;
    if(place==='folder') {
      directory ||= existing?.directory || await window.showDirectoryPicker({mode:'readwrite'});
      if(directory.requestPermission && await directory.requestPermission({mode:'readwrite'})!=='granted')throw Error('未取得資料夾寫入權限。');
      const expected=existing?.directory===directory?existing.expected:new Map();
      if(format==='mcad') {
        const [[path,bytes]]=files;
        let handle;
        try{handle=await directory.getFileHandle(path);}
        catch(error){if(error.name!=='NotFoundError')throw error;}
        if(handle){
          const actual=studioSha256BytesHex(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
          if(actual!==expected.get(path) && actual!==studioSha256BytesHex(bytes))throw Error('磁碟檔案已修改或同名檔案已存在。請另存新檔。');
        }else if(expected.has(path))throw Error('原始檔案已移動。請重新指定位置。');
        handle ||= await directory.getFileHandle(path,{create:true});
        const stream=await handle.createWritable();
        try{await stream.write(bytes);await stream.close();}catch(e){await stream.abort().catch(()=>{});throw e;}
        if(studioSha256BytesHex(new Uint8Array(await(await handle.getFile()).arrayBuffer()))!==studioSha256BytesHex(bytes))throw Error('檔案寫入驗證失敗。');
      }else{
        await writeFolder(directory,files,expected);
      }
    }else{
      const blob=model.portable(files,name);
      saveBlob(blob.name,blob.bytes);
    }
    return {name,format,place,directory,expected:new Map([...files].map(([path,bytes])=>[path,studioSha256BytesHex(bytes)]))};
  }
  async function persist(item,options=null) {
    if(item.readonly)throw Error('此文件為唯讀，請另存新檔。');
    const d=doc(item),h=hash(d);
    if(d.metadata?.editContext || data(item).shared)throw Error('請先返回組合件再儲存，或用另存備份保留完整專案。');
    if(item.blocked || data(item).failure)throw Error(item.issue || '目前重建失敗，請先修復，或用另存備份保留設計。');
    const target=options || item.destination || {name:rootName(d),format:nativeFormat(d),place:'download'};
    if(!options && !item.destination && data(item).binding?.active) {
      if(item!==tabs.active)tabs.activate(item);
      await api.settle();
      await api.saveLinked();
      if(data(item).file.savedHash!==h)throw Error('分檔尚未儲存，請確認儲存位置及連結。');
      return data(item).file.receipt;
    }
    let saved;
    try{saved=await write(item,d,target.name,target.format,target.place,target.directory,!options);}
    catch(error){
      if(error.name!=='AbortError'){item.saveError='儲存失敗 · '+issue(error);tabs.draw();}
      throw error;
    }
    item.saveError='';
    item.destination=saved;
    const receipt=saved.directory?'persisted':'downloaded';
    tabs.saved(item,h,receipt);
    if(hash(doc(item))!==h)throw Error('儲存期間模型已改變，請再儲存一次。');
    return receipt;
  }
  function save(item=tabs.active) {
    if(item.readonly)return saveAs(item);
    if(item.destination || data(item).binding?.active || !info(doc(item)).type) {
      return run(async()=>{
        await settleLinks();
        try {
          const status=await persist(item);
          notify(status==='persisted'?'已驗證寫入「'+doc(item).name+'」。':'已建立下載，請確認瀏覽器已儲存「'+doc(item).name+'」。');
        }catch(error){
          if(error.name==='AbortError')return notify(issue(error));
          form('尚未儲存',note(issue(error))+note('已保留編輯內容。可另存新檔，或檢查來源和磁碟檔案。')+button('copy','另存新檔')+button('check','查看參照'),null,null,(f,a)=>{
            a.copy=()=>saveAs(item);a.check=()=>linkDialog(item);
          });
        }
      });
    }
    form('儲存'+documentType(doc(item)),input('name','檔案名稱',rootName(doc(item)),'required')+saveOptions(doc(item))+
      note('下載模式只會建立下載請求。若要驗證寫入及追蹤磁碟變更，請使用資料夾。'),'儲存',async v=>{
        await settleLinks();
        const status=await persist(item,v);
        notify(status==='persisted'?'已寫入並驗證檔案。':'已建立下載，請確認瀏覽器已儲存檔案。');
      });
  }
  function saveAs(item=tabs.active,choice='switch') {
    const d=doc(item);
    const replaceable=tabs.items.filter(t=>kind(doc(t))==='assembly' && links(doc(t)).some(l=>l.source===d.projectId));
    const pn='P-'+model.uid().slice(0,8).toUpperCase();
    const suffix=choice==='backup'?'_'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-'):'-副本';
    form('另存新檔',select('mode','另存方式',option('switch','另存新檔 · 開啟新文件',choice)+option('copy','另存副本 · 繼續編輯原文件',choice)+option('backup','另存備份 · 保留原識別碼與料號',choice))+
      input('name','新檔名',rootName(d).slice(0,92)+suffix,'required maxlength="115"')+
      '<section data-independent>'+input('number','新料號',pn,'maxlength="100"')+check('material','保留材料',true)+check('links','保留外部連結',true)+
      (replaceable.length?select('replace','替換組合件內引用',option('','不替換')+replaceable.map(t=>option(doc(t).projectId,doc(t).name)).join('')):'')+'</section>'+
      saveOptions(d)+note('備份只改檔名，使用 .mcad。新檔及副本使用獨立識別碼，原文件和原檔都會保留。'),'另存',async v=>{
        const backup=v.mode==='backup';
        if(!backup && !standalone(item))throw Error('請返回組合件後再建立獨立文件。');
        if(!backup && v.number && v.number===root(d).metadata?.partNumber)throw Error('獨立文件請使用不同料號。');
        const next=backup?d:model.independent(d,v.name,v.number,!!v.links,!!v.material);
        const dest=!backup && v.replace && tabs.find(v.replace);
        const partId=dest && links(doc(dest)).find(l=>l.source===d.projectId).partId;
        const swapped=dest && model.insert(next,doc(dest),'linked',[0,0,0],false,partId);
        if(swapped)await validate(swapped);
        const saved=await write(item,next,v.name,backup?'mcad':v.format,v.place);
        if(swapped)update(dest,swapped,'替換零件來源');
        if(v.mode==='switch') {
          const opened=tabs.addTab(next);
          opened.destination=saved;
          tabs.saved(opened,hash(next),saved.directory?'persisted':'downloaded');
        }
        notify((saved.directory?'已驗證寫入':'已建立下載')+'「'+v.name+'」。');
      },f=>{
        const sync=()=>{
          const backup=f.elements.mode.value==='backup';
          f.querySelector('[data-independent]').hidden=backup;
          f.elements.format.parentElement.hidden=backup;
        };
        f.onchange=sync;sync();
      });
  }

  function sorted(items) {
    const seen=new Set(),visiting=new Set(),out=[];
    function visit(t){
      if(seen.has(t))return;
      if(visiting.has(t))throw Error('文件之間存在循環參照。');
      visiting.add(t);
      for(const l of links(doc(t))) {
        const source=tabs.find(l.source);
        if(source && items.includes(source))visit(source);
      }
      visiting.delete(t);seen.add(t);out.push(t);
    }
    for(const t of items)visit(t);
    return out;
  }
  function saveMany(items,after=null) {
    const tasks=sorted(items);
    if(!tasks.length){notify('所有分頁均已儲存。');after?.();return;}
    const body=note('先儲存來源，再處理組合件與工程圖。下載模式請核對檔案是否都已下載。')+
      '<ol class="df-list">'+tasks.map((t,i)=>'<li>'+esc(doc(t).name)+'<small id="df-result-'+i+'">等待儲存</small></li>').join('')+'</ol>'+
      select('place','尚未指定位置的文件',option('download','逐份下載')+(window.showDirectoryPicker?option('folder','選擇共同資料夾'):''));
    form('儲存全部 · '+tasks.length+' 份文件',body,'開始儲存',async(v,f)=>{
      if(saving)return false;
      saving=true;
      try {
        const dir=v.place==='folder'?await window.showDirectoryPicker({mode:'readwrite'}):null;
        await settleLinks();
        const failed=new Set();
        const original=tabs.active;
        for(const [i,t] of tasks.entries()) {
          const result=$('df-result-'+i);
          if(result.dataset.done && !data(t).dirty)continue;
          try {
            result.textContent='儲存中…';
            if(links(doc(t)).some(l=>failed.has(l.source)))throw Error('請先完成來源檔案的儲存。');
            const status=await persist(t,t.destination || data(t).binding?.active?null:{name:rootName(doc(t)),format:nativeFormat(doc(t)),place:v.place,directory:dir});
            result.textContent=status==='persisted'?'已驗證寫入':'已建立下載';
            result.dataset.done='1';
          }catch(error){result.textContent=issue(error);failed.add(doc(t).projectId);}
        }
        if(original!==tabs.active && tabs.items.includes(original))tabs.activate(original);
        if(failed.size){f.querySelector('[type=submit]').textContent='重試失敗項目';throw Error(failed.size+' 份尚未儲存，已保留變更。');}
        if(after){
          f.querySelector('[type=submit]').textContent='已確認儲存，關閉分頁';
          const confirm=document.createElement('button');confirm.type='button';confirm.textContent='已確認儲存，關閉分頁';
          confirm.onclick=()=>{dialog.close();after();};
          f.querySelector('[type=submit]').replaceWith(confirm);
        }else f.querySelector('[type=submit]').hidden=true;
        return false;
      }finally{saving=false;}
    });
  }
  async function close(items) {
    await settleLinks();
    const changed=items.filter(t=>data(t).dirty);
    const remove=()=>{tabs.removeMany(items);trackSession();};
    if(!changed.length)return remove();
    form('是否儲存變更？',note('下列文件仍有未儲存的內容。')+'<ol class="df-list">'+changed.map(t=>'<li>'+esc(doc(t).name)+'</li>').join('')+'</ol>'+
      button('discard','不儲存，關閉所選分頁'),'儲存後關閉',()=>{saveMany(changed,remove);return false;},(f,a,done)=>{
        a.discard=()=>{done();remove();};
      });
  }

  function properties(item=tabs.active,rename=false) {
    const d=doc(item),def=root(d),meta=kind(d)==='drawing'?info(d).fields||{}:def.metadata||{};
    const props=meta.properties||{},mat=model.partDefault(d);
    const fields=input('name','文件名稱',d.name,'required maxlength="115"')+
      pair(input('partNumber','料號',meta.partNumber)+input('revision','版次',meta.revision))+
      (kind(d)==='part'?pair(input('material','零件預設材料',mat?.name||(!def.bodies.some(b=>b.materialId)?meta.material:''))+input('density','密度 kg/m³',mat?.densityKgM3,'type="number" step="any" min="0.01"'))+
      note('預設值只套用到繼承的實體。請從模型樹指定各實體材料。'):input('material','材料標記',meta.material))+
      pair(input('finish','表面處理',props['表面處理'])+input('author','設計者',props['設計者']))+
      input('notes','備註',props['備註'])+
      note('建立 '+(shortDate(info(d).created)||'無記錄')+'　修改 '+(shortDate(info(d).modified)||'無記錄')+'　重量 '+api.mass(item));
    form(rename?'重新命名':'文件屬性',fields,'套用',v=>update(item,model.assignProperties(d,v),'修改文件屬性'));
  }

  function linkDialog(item=tabs.active) {
    const target=doc(item);
    const list=links(target);
    const drawing=kind(target)==='drawing';
    const rows=list.length?list.map((l,i)=>{
      const source=tabs.find(l.source);
      const status=!source?'來源未開啟，保留上次幾何':l.hash===hash(doc(source))?'同步':'等待更新';
      return '<section class="df-ref"><b>'+esc(l.name)+'</b><small>'+esc(status)+'</small>'+select('link'+i,'來源',choices(drawing?null:'part',l.source,item))+
        button('change'+i,'重新指定')+button('detach'+i,'解除連結')+'</section>';
    }).join(''):drawing?select('link0','選擇來源模型',choices(null,null,item))+button('change0','插入模型'):note('目前沒有工作區連結。從已開啟的零件分頁以連結方式插入，即可自動更新。');
    form('外部參照管理',rows+note(item.issue||'選擇來源後可重新指定。解除後保留目前版本。')+
      button('browse','開啟來源檔…')+button('manage','磁碟連結與缺檔修復'),null,null,(f,a,done)=>{
        a.manage=()=>{done();$('dl-files').click();};
        a.browse=()=>{done();$('bw-open-btn').click();};
        (list.length?list:[null]).forEach((l,i)=>{
          a['detach'+i]=()=>{
            const d=structuredClone(target);
            model.stamp(d,{links:links(d).filter(r=>r.source!==l.source || r.partId!==l.partId)});
            item.issue='';
            update(item,d,'解除文件連結');done();
          };
          a['change'+i]=async()=>{
            const source=tabs.find(f.elements['link'+i]?.value);
            if(!source || source===item)throw Error('請先開啟來源文件。');
            const next=drawing?model.drawing(doc(source),target.name,{},target):model.insert(doc(source),target,'linked',[0,0,0],false,l.partId);
            await validate(next);
            if(doc(item)!==target)throw Error('文件已改變，請重新操作。');
            item.issue='';
            update(item,next,'重新指定來源');
            done();
            if(item===tabs.active)notify('已重新指定來源。');
          };
        });
      });
  }
  async function syncAll() {
    const ordered=sorted(tabs.items);
    for(const item of ordered) {
      if(!tabs.items.includes(item))continue;
      const base=doc(item);
      if(!links(base).length || base.metadata?.editContext)continue;
      let candidate=base;
      let warning='';
      try {
        for(const l of links(base)){
          const src=tabs.find(l.source);
          if(!src){warning='來源「'+l.name+'」未開啟，使用保留的幾何。';continue;}
          if(src.blocked || data(src).failure)throw Error('來源「'+l.name+'」有錯誤，仍顯示上次有效幾何。');
          const source=doc(src);
          if(source.metadata?.editContext || hash(source)===l.hash)continue;
          if(l.role==='part' && kind(source)!=='part')throw Error('來源類型已變更，請重新指定零件。');
          candidate=model.refreshLink(candidate,source,l);
        }
        if(candidate!==base){
          await validate(candidate);
          if(!tabs.items.includes(item)||doc(item)!==base)continue;
          if(item.readonly)throw Error('此文件為唯讀，解除後可更新連結。');
          if(links(candidate).some(l=>tabs.find(l.source)&&hash(doc(tabs.find(l.source)))!==l.hash))continue;
          if(item===tabs.active && !api.idle()){item.issue='有來源更新，請完成編輯後重新整理。';continue;}
          item.issue='';
          update(item,candidate,'更新相依文件');
          if(item===tabs.active)notify('已更新相依文件。');
        }
        item.issue=warning;
        item.blocked=false;
      } catch(error) {
        item.blocked=true;
        item.issue='更新失敗，已保留原設計。'+issue(error);
        notify(item.issue,true);
      }
    }
    tabs.draw();
  }
  let timer;
  function settleLinks() {
    clearTimeout(timer);
    pending=pending.catch(()=>{}).then(syncAll);
    return pending;
  }
  function changed(item=tabs.active) {
    if(item!==tabs.active)api.cache(item.state);
    clearTimeout(timer);
    if(tabs.items.some(t=>links(doc(t)).length))timer=setTimeout(()=>run(settleLinks),160);
    remember(item);
    refresh();trackSession();
  }
  function openPartInAssembly(item) {
    const assembly=tabs.items.find(t=>kind(doc(t))==='assembly');
    return assembly?insertPart(item,assembly):newFile('assembly',item);
  }
  function menu(item,x,y) {
    const type=kind(doc(item));
    const items=tabs.items;
    menuAt(x,y,[
      ['儲存',()=>save(item)],['另存新檔',()=>saveAs(item)],['重新命名',()=>properties(item,true)],
      [item.readonly?'解除唯讀':'設為唯讀',()=>{item.readonly=!item.readonly;tabs.draw();run(settleLinks);}],'-',
      type==='part' && ['建立組合件',()=>newFile('assembly',item)],
      type!=='drawing' && ['建立工程圖',()=>newFile('drawing',item)],
      type==='part' && ['插入至組合件',()=>openPartInAssembly(item)],
      type==='assembly' && ['插入已開啟的零件',()=>insertPart(null,item)],
      ['外部參照管理',()=>linkDialog(item)],'-',
      ['關閉',()=>close([item])],items.length>1&&['關閉其他分頁',()=>close(items.filter(t=>t!==item))],
      item!==items.at(-1)&&['關閉右側分頁',()=>close(items.slice(items.indexOf(item)+1))],['全部關閉',()=>close(items)]
    ]);
  }

  const recentKey='datumleaf.recent.v1';
  const opened=new Set();
  function remember(item) {
    if(!item || !tabs.items.includes(item))return;
    const state=data(item);
    if(state.empty || state.doc.metadata?.editContext)return;
    const d=state.doc;
    const records=load(recentKey,[]);
    const old=records.find(r=>r.id===d.projectId);
    if(!old && opened.has(d.projectId))return;
    opened.add(d.projectId);
    const entry={id:d.projectId,name:state.name||d.name,type:documentType(d),time:Date.now(),pin:!!old?.pin};
    store(recentKey,[entry,...records.filter(r=>r.id!==entry.id)].sort((a,b)=>Number(b.pin)-Number(a.pin)).slice(0,20));
  }
  async function recover(id) {
    const item=tabs.find(id);
    if(item){tabs.activate(item);api.hideWelcome();return;}
    const state=await api.recover(id);
    if(!state)throw Error('此瀏覽器找不到復原副本，請重新選取磁碟原檔。');
    tabs.addTab(state.doc,{...state,dirty:true,name:state.doc.name});
    notify('已開啟本機復原副本。請確認版本後存檔。');
  }
  function recent() {
    const area=$('dl-recent');
    if(!area)return;
    const rows=load(recentKey,[]);
    area.innerHTML='<header><b>最近使用</b>'+(!data().empty?button('resume','返回目前設計'):'')+button('all','還原上次分頁')+button('recover','復原記錄')+button('clear','清空紀錄')+'</header>'+
      (rows.length?rows.map((r,i)=>'<div>'+button('open'+i,r.name)+'<small>'+esc(r.type)+' · '+esc(shortDate(r.time))+'</small>'+button('pin'+i,r.pin?'取消釘選':'釘選')+button('remove'+i,'移除')+'</div>').join(''):note('使用過的文件會顯示在這裡。'));
    area.onclick=e=>run(async()=>{
      const key=e.target.dataset.fileAction;
      if(!key)return;
      if(key==='resume')return api.hideWelcome();
      if(key==='recover')return $('bw-recover-open').click();
      if(key==='all')return restoreSession();
      const index=Number(key.match(/\d+$/)?.[0]);
      if(key.startsWith('open'))return recover(rows[index].id);
      if(key.startsWith('pin'))rows[index].pin=!rows[index].pin;
      if(key.startsWith('remove'))rows.splice(index,1);
      if(key==='clear')rows.length=0;
      store(recentKey,rows.sort((a,b)=>Number(b.pin)-Number(a.pin)));
      recent();
    });
  }
  const lastSession=load('datumleaf.session.v1',null);
  let previousSession=lastSession;
  window.addEventListener('pagehide',()=>{
    if(!tabs.items.length)return;
    trackSession(true);
  });
  function trackSession(clean=false) {
    const ids=tabs.items.filter(t=>!data(t).empty).map(t=>doc(t).projectId);
    if(ids.length)store('datumleaf.session.v1',{ids,active:doc().projectId,clean});
    else if(clean)store('datumleaf.session.v1',null);
  }
  async function restoreSession() {
    if(!previousSession?.ids?.length)throw Error('沒有可還原的分頁，請查看復原記錄。');
    const missing=[];
    const from=previousSession;
    for (const id of from.ids) {
      if(tabs.find(id))continue;
      try {await recover(id);await api.settle();} catch {missing.push(id);}
    }
    const prior=tabs.find(from.active);
    if(prior)tabs.activate(prior);
    if(!missing.length) {
      previousSession=null;
      $('dl-resume-session')?.remove();
    }
    api.hideWelcome();
    notify(missing.length?'有 '+missing.length+' 份副本無法還原，請查看復原記錄。':'已還原上次分頁。',!!missing.length);
  }
  let interval;
  function scheduleRecovery() {
    clearInterval(interval);
    if(config.minutes>0)interval=setInterval(()=>{if(api.idle() && data().dirty)run(api.checkpoint);},config.minutes*60000);
  }
  const shortcuts={new:'ctrl+n',open:'ctrl+o',save:'ctrl+s',as:'ctrl+shift+s',all:'ctrl+alt+s',undo:'ctrl+z',redo:'ctrl+y'};
  const commands={new:()=>newFile(),open:()=>$('bw-open-btn').click(),save:()=>save(),as:()=>saveAs(),all:async()=>{await settleLinks();return saveMany(tabs.items.filter(t=>data(t).dirty));},undo:()=>$('bw-undo').click(),redo:()=>$('bw-redo').click()};
  function settings() {
    form('系統設定',select('minutes','定時復原快照',[0,1,5,10,15,30].map(n=>option(n,n?n+' 分鐘':'關閉定時快照',Number(config.minutes))).join(''))+
      note('部分瀏覽器會保留 Ctrl+N 等快捷鍵，可改用其他組合鍵或工具列。')+
      Object.keys(shortcuts).map((k,i)=>input(k,['新增文件','開啟','儲存','另存新檔','儲存全部','復原','重做'][i],config.keys?.[k]||shortcuts[k])).join('')+button('reset','還原預設'),'套用',v=>{
        const keys={};
        for(const k of Object.keys(shortcuts)){
          const key=v[k].toLowerCase().replaceAll(' ','');
          if(!/^ctrl\+(alt\+)?(shift\+)?[a-z0-9]$/.test(key)||Object.values(keys).includes(key)||key==='ctrl+k')throw Error('請使用不重複的 Ctrl 組合鍵，保留 Ctrl+K 給搜尋。');
          keys[k]=key;
        }
        Object.assign(config,{keys,minutes:+v.minutes});
        if(!store(prefs,config))throw Error('無法儲存瀏覽器偏好設定。');
        scheduleRecovery();
      },(f,a)=>{a.reset=()=>{for(const k of Object.keys(shortcuts))f.elements[k].value=shortcuts[k];};});
  }
  window.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||e.isComposing||e.repeat||document.querySelector('dialog:modal'))return;
    const key='ctrl+'+(e.altKey?'alt+':'')+(e.shiftKey?'shift+':'')+e.key.toLowerCase();
    const cmd=Object.keys(shortcuts).find(k=>(config.keys?.[k]||shortcuts[k])===key);
    if(!cmd) {
      if(config.keys && Object.values(shortcuts).includes(key) && !e.target.closest?.('input,textarea,[contenteditable=true]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }
    if(['undo','redo'].includes(cmd)&&e.target.closest?.('input,textarea,[contenteditable=true]'))return;
    e.preventDefault();e.stopImmediatePropagation();
    operate(commands[cmd]);
  },true);
  function advanced() {
    const rect=$('dl-advanced').getBoundingClientRect();
    menuAt(rect.left,rect.bottom+5,[
      ['文件屬性',()=>properties()],['組態管理',()=>$('bw-configurations-open').click()],['復原記錄',()=>$('bw-recover-open').click()],['最近使用',()=>{recent();api.welcome();}],['還原上次分頁',restoreSession],
      ['另存備份',()=>saveAs(tabs.active,'backup')],['版本管理',()=>versions.show()],['版本比較',()=>versions.compare()],
      ['外部參照管理',()=>linkDialog()],['專案封裝與分檔',()=>$('dl-files')?.click()],['增益集',()=>$('bw-addins-open').click()],
      ['PDM · 審核與發行',()=>$('bw-pdm-open').click()],['系統設定',settings]
    ]);
  }
  function refresh() {
    const d=doc();
    $('dl-documents').dataset.current=kind(d);
    if(kind(d)==='drawing')$('bw-document-suffix').textContent='工程圖';
    const assembly=kind(d)==='assembly';
    const start=$('dl-assembly-start');
    start.hidden=!assembly || !!root(d).occurrences.length || data().shared || !api.idle();
    $('dl-insert-tab').disabled=!assembly;
    $('dl-create-part').disabled=!assembly;
    $('dl-source-drawing').hidden=kind(d)!=='drawing';
    if(!start.hidden && !start.children.length) {
      start.innerHTML='<b>空白組合件</b>'+button('file','插入現有零件')+button('tab','插入已開啟的零件')+button('part','建立新零件')+button('module','插入子組合件');
      start.onclick=e=>run(()=>{
        const key=e.target.dataset.fileAction;
        if(key==='part')return newComponent();
        if(key==='tab')return insertPart();
        if(key){$('dl-files').click();$(key==='file'?'dl-add':'dl-add-module')?.click();}
      });
    }
    if (kind(d)==='drawing') {
      for(const panel of document.querySelectorAll('[data-workspace-panel]'))panel.inert=!['manage','output'].includes(panel.dataset.workspacePanel);
    } else for(const panel of document.querySelectorAll('[data-workspace-panel][inert]'))panel.inert=false;
    if(tabs.active.returnTo && d.partDefinitions.some(p=>p.bodies.length) && tabs.items.includes(tabs.active.returnTo) && api.idle()){
      const back=tabs.active.returnTo;
      delete tabs.active.returnTo;
      run(async()=>{await settleLinks();if(tabs.items.includes(back))tabs.activate(back);});
    }
  }
  const actions={'dl-new-file':commands.new,'dl-save-as':commands.as,'dl-save-all':commands.all,'dl-advanced':advanced,
    'dl-insert-tab':()=>insertPart(),'dl-create-part':newComponent,'dl-source-drawing':()=>linkDialog()};
  for(const [id,fn] of Object.entries(actions))$(id).onclick=()=>operate(fn);
  $('bw-welcome-start').onclick=()=>newFile('part');
  for(const [id,text,act] of [['df-new-assembly','新增組合件',()=>newFile('assembly')],['df-new-drawing','新增工程圖',()=>newFile('drawing')]]) {
    const node=document.createElement('button');node.type='button';node.id=id;
    node.innerHTML='<strong>'+(id.endsWith('assembly')?'◈':'▤')+'</strong><b>'+text+'</b><small>'+(id.endsWith('assembly')?'組裝零件或從原點建件':'選取模型或建立空白圖紙')+'</small>';
    node.onclick=act;
    $('bw-welcome-open').before(node);
  }
  const tools=document.createElement('div');
  tools.id='dl-welcome-tools';
  tools.append($('bw-welcome-open'),$('dl-welcome-files'));
  tools.insertAdjacentHTML('beforeend',button('folder','開啟資料夾')+button('workspace','還原工作區'));
  tools.onclick=e=>{
    if(e.target.dataset.fileAction==='folder'){$('dl-files')?.click();$('dl-folder-open')?.click();}
    if(e.target.dataset.fileAction==='workspace')$('bw-open-btn').click();
  };
  const recents=document.createElement('section');
  recents.id='dl-recent';
  document.querySelector('.ws-welcome-actions').after(tools,recents);
  recent();scheduleRecovery();
  $('dl-new-file').setAttribute('aria-label','新增文件');
  if(!window.showDirectoryPicker)tools.querySelector('[data-file-action=folder]').hidden=true;
  if(lastSession?.ids?.length>1 || lastSession?.ids?.length && lastSession.clean===false){
    const resume=document.createElement('button');
    resume.id='dl-resume-session';
    resume.type='button';
    resume.textContent=(lastSession.clean===false?'上次未正常結束 · ':'')+'還原 '+lastSession.ids.length+' 份文件';
    resume.onclick=()=>run(async()=>{await restoreSession();if(!previousSession)resume.remove();});
    document.querySelector('.ws-document-tabs').insertBefore(resume,$('dl-documents'));
  }
  return {menu,close,newFile,save,changed,refresh,openSheet,linkDialog,properties,recent,trackSession,restoreSession,cache:api.cache,
    insertPart,settleLinks,hasProject:tabs.hasProject,session:()=>lastSession};
}
