import {initializeStudioPdm,createStudioPdmVersion,inspectStudioPdm} from './studio-pdm.js';
import {root,kind,info} from './studio-file-model.js';

function fields(doc) {
  const result=new Map();
  function put(name,value){result.set(name,typeof value==='object'?JSON.stringify(value):String(value??''));}
  put('文件名稱',doc.name);
  put('單位',doc.units);
  const metadata=kind(doc)==='drawing'?info(doc).fields:root(doc).metadata;
  for(const [k,label] of Object.entries({partNumber:'料號',revision:'版次',material:'材料'}))put(label,metadata?.[k]);
  for(const [k,v] of Object.entries(metadata?.properties||{}))put(k,v);
  for(const p of doc.parameters)put('全域參數 · '+p.name,p.value);
  for(const part of doc.partDefinitions){
    const prefix=doc.partDefinitions.length>1?part.name+' / ':'';
    for(const p of part.parameters)put(prefix+'參數 · '+p.name,p.value);
    for(const [i,f] of part.features.entries()){
      const name=f.name.replace(/^(Extrude|Cut|Revolve|Fillet|Chamfer|Shell) (\d+)$/,(_,key,n)=>({Extrude:'伸長',Cut:'伸長除料',Revolve:'旋轉',Fillet:'圓角',Chamfer:'倒角',Shell:'薄殼'})[key]+' '+n);
      const key=prefix+(i+1)+' · '+name;
      put(key,f.suppressed?'已抑制':'啟用');
      const params={h:'深度',r:'半徑',angle:'角度',through:'貫穿',thickness:'厚度'};
      for(const [k,label] of Object.entries(params))if(k in f)put(key+' / '+label,f[k]);
      for(const [j,shape] of (f.sketch?.shapes||[]).entries()){
        for(const [k,label] of Object.entries({x:'X',y:'Y',r:'半徑',w:'寬',h:'高',pts:'頂點'}))if(k in shape)put(key+' / 草圖 '+(j+1)+' '+label,shape[k]);
      }
      const {sketch,...rest}=f;
      for(const k of [...Object.keys(params),'id','name','suppressed','inputRefs'])delete rest[k];
      put(key+' / 其他設定',rest);
      if(sketch?.constrained)put(key+' / 約束',sketch.constrained);
    }
  }
  for(const assembly of doc.assemblyDefinitions){
    for(const o of assembly.occurrences)put(assembly.name+' / '+o.name,[o.definition,o.baseTransform,o.fixed,o.suppressed,o.parameterOverrides]);
    for(const mate of assembly.mates)put(assembly.name+' / 配合 '+mate.name,mate);
  }
  for(const sheet of doc.extensions?.drawingBook?.sheets||[])put('圖紙 · '+sheet.name,sheet);
  return result;
}
function renderGeometry(THREE,OrbitControls,host,meshes) {
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  const scene=new THREE.Scene();
  const eye=new THREE.PerspectiveCamera(38,1,.01,1000000);
  const group=new THREE.Group();
  group.rotation.x=-Math.PI/2;
  scene.add(group);
  scene.add(new THREE.HemisphereLight(0xffffff,0xb8c6db,1.9));
  const light=new THREE.DirectionalLight(0xffffff,2);
  light.position.set(1,3,2);
  scene.add(light);
  for(const mesh of meshes){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(mesh.vertices,3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.triangles,1));
    geometry.computeVertexNormals();
    const material=new THREE.MeshStandardMaterial({color:{kept:0x91a0af,added:0x26d48c,removed:0xff5c60}[mesh.role],
      side:THREE.DoubleSide,transparent:mesh.role==='kept',opacity:mesh.role==='kept'?.42:1,depthWrite:mesh.role!=='kept'});
    const object=new THREE.Mesh(geometry,material);
    object.name=mesh.role;
    group.add(object);
  }
  const bounds=new THREE.Box3().setFromObject(group);
  const size=Math.max(.1,bounds.getSize(new THREE.Vector3()).length());
  const center=bounds.getCenter(new THREE.Vector3());
  const controls=new OrbitControls(eye,renderer.domElement);
  controls.target.copy(center);
  eye.position.copy(center).addScaledVector(new THREE.Vector3(1,.8,1),size);
  eye.near=size/1000;eye.far=size*100;
  controls.update();
  host.append(renderer.domElement);
  const draw=()=>renderer.render(scene,eye);
  const observer=new ResizeObserver(()=>{
    eye.aspect=host.clientWidth/host.clientHeight;
    eye.updateProjectionMatrix();
    renderer.setSize(host.clientWidth,host.clientHeight);
    draw();
  });
  observer.observe(host);
  controls.addEventListener('change',draw);
  host.parentElement.querySelectorAll('input[data-role]').forEach(box=>box.onchange=()=>{
    for(const o of group.children)if(o.name===box.dataset.role)o.visible=box.checked;
    draw();
  });
  return ()=>{
    controls.dispose();observer.disconnect();
    for(const o of group.children){o.geometry.dispose();o.material.dispose();}
    renderer.dispose();renderer.domElement.remove();
  };
}
export function installVersionTools({ui,tabs,doc,update,compare:geometry,THREE,OrbitControls,notify}) {
  const {form,note,select,input,button,esc,option,pair}=ui;
  function records(){
    return doc().extensions?.pdm ? inspectStudioPdm(doc()).versions : [];
  }
  const label=v=>v.id.slice(-4)+' · '+v.message;
  function show() {
    const versions=records();
    const list=versions.slice().reverse().map(v=>'<li><span>'+esc(label(v))+'<small>'+esc(new Date(v.createdAt).toLocaleString('zh-TW'))+'</small></span>'+button('diff-'+v.id,'比較')+button('restore-'+v.id,'還原')+'</li>').join('');
    form('版本管理',input('message','版本名稱或修改摘要','','required maxlength="180"')+
      note('版本會保存在專案內。還原會保留版本紀錄，並可用復原回到目前設計。')+'<ol class="df-list">'+list+'</ol>',
      '建立版本',v=>{
        const d=doc(),settings={actor:'local.author',at:new Date().toISOString(),message:v.message};
        let next;
        if(!versions.length)next=initializeStudioPdm(d,settings);
        else {
          const g=inspectStudioPdm(d);
          const branch=g.branches.find(b=>b.id===g.activeBranchId);
          try { next=createStudioPdmVersion(d,{...settings,expectedHeadVersionId:branch.headVersionId}); }
          catch(e){if(e.code==='PDM_NO_CHANGES')throw Error('目前內容和上一版本相同。');throw e;}
        }
        update(tabs.active,next,'建立版本 '+v.message);
        notify('已建立版本，請儲存文件。');
      },(f,a,close)=>{
        for(const v of versions){
          a['diff-'+v.id]=()=>compare(v.id);
          a['restore-'+v.id]=()=>form('還原版本',note('回到「'+label(v)+'」的模型與設定？其他分頁的相依文件也會更新。'),'還原',()=>{
            const next=structuredClone(v.snapshot);
            next.projectId=doc().projectId;
            next.extensions={...next.extensions,pdm:doc().extensions.pdm};
            update(tabs.active,next,'還原版本 '+v.message);
          });
        }
      });
  }
  function compare(from) {
    const versions=records();
    const choices=[...versions.map(v=>({id:v.id,name:label(v),doc:v.snapshot})),
      ...tabs.items.filter(t=>t!==tabs.active).map(t=>({id:'tab-'+doc(t).projectId,name:'分頁 · '+doc(t).name,doc:doc(t)})),
      {id:'current',name:'目前文件',doc:doc()}];
    if(choices.length<2)return form('版本比較',note('請先建立版本，或再開啟一份文件。')+button('create','版本管理'),null,null,(f,a)=>{a.create=show;});
    const options=id=>choices.map(c=>option(c.id,c.name,id)).join('');
    form('版本比較',pair(select('from','原始設計',options(from||versions.at(-1)?.id||choices[0].id))+select('to','比較設計',options('current')))+
      '<div class="df-diff"></div>'+button('geometry','計算精確實體差異')+'<div class="df-report"></div>',null,null,(f,a,close,fail)=>{
        let dispose,token=0;
        const report=f.querySelector('.df-report');
        const get=k=>choices.find(c=>c.id===f.elements[k].value).doc;
        function reset(){
          token++;dispose?.();dispose=null;report.replaceChildren();
          const left=fields(get('from')),right=fields(get('to'));
          const keys=[...new Set([...left.keys(),...right.keys()])].filter(k=>left.get(k)!==right.get(k));
          f.querySelector('.df-diff').innerHTML=keys.length?'<table><thead><tr><th>項目</th><th>原始值</th><th>比較值</th></tr></thead><tbody>'+keys.map(k=>'<tr><td>'+esc(k)+'</td><td>'+esc(left.get(k)??'—')+'</td><td>'+esc(right.get(k)??'—')+'</td></tr>').join('')+'</tbody></table>':note('未發現可列出的尺寸、特徵或屬性差異。');
        }
        f.elements.from.onchange=reset;f.elements.to.onchange=reset;reset();
        f.closest('dialog').addEventListener('close',()=>{token++;dispose?.();},{once:true});
        a.geometry=async()=>{
          reset();const generation=token;
          report.textContent='正在重建兩份模型並計算差集…';
          try{
            const result=await geometry(get('from'),get('to'));
            if(token!==generation || !f.isConnected)return;
            report.innerHTML='<div class="df-legend">'+[['added','新增','#52e8a1'],['removed','移除','#ff8487'],['kept','共同','#aec3d2']].map(([key,text,color])=>'<label style="color:'+color+'"><input type="checkbox" data-role="'+key+'" checked> '+text+' '+Number(result.volumes[key].toFixed(3))+' mm³</label>').join('')+'</div><div class="df-model"></div>';
            dispose=renderGeometry(THREE,OrbitControls,report.querySelector('.df-model'),result.meshes);
          } catch(e){if(token===generation){report.textContent='精確比較未完成，請檢查實體是否有效。';fail(e);}}
        };
      },true);
  }
  return {show,compare};
}
