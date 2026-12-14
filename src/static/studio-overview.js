import { createStudioBom } from './studio-bom.js';
import { readPart, splitAssembly } from './studio-linked-documents.js';
import { prepareStudioV5Project } from './studio-project-v5.js';
import { studioV5RootAssembly } from './studio-v5-runtime-document.js';
import { createStudioV5ExplodedView, activateStudioV5ExplodedView } from './studio-v5-inspection.js';

const tr = (zh,en) => document.documentElement.lang === 'en' ? en : zh;
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmt = value => String(Number(value.toFixed(3)));
const label = (x,y,value,size=3.4,anchor='middle',attrs='') =>
  '<text x="'+x+'" y="'+y+'" font-size="'+size+'" text-anchor="'+anchor+'" '+attrs+'>'+esc(value)+'</text>';
const line = (x1,y1,x2,y2,attrs='') => '<path d="M'+x1+' '+y1+'L'+x2+' '+y2+'" '+attrs+'/>';
const rect = (x,y,w,h,attrs='') => '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" '+attrs+'/>';
const colors = [
  ['#a3b3c2','銀灰','Silver'], ['#2175bb','工程藍','Blue'], ['#687682','石墨灰','Graphite'],
  ['#c3ccd2','淺銀','Light gray'], ['#db7c31','橘色','Orange'], ['#298377','墨綠','Teal'], ['#bf4942','紅色','Red'],
];

function save(name,data) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),30000);
}

function sheetBorder() {
  let result = rect(5,5,831,584)+rect(10,10,821,574);
  for (let i=0;i<16;i++) {
    const x=5+831*i/16;
    for (const y of [5,584]) result+=line(x,y,x,y+5)+label(x+831/32,y+3.6,i+1,2.8);
  }
  for (let i=0;i<12;i++) {
    const y=5+584*i/12;
    for (const x of [5,831]) result+=line(x,y,x+5,y)+label(x+2.5,y+584/24+1,'ABCDEFGHJKLM'[i],2.7);
  }
  return result;
}

function viewLines(view,x,y,scale,dimensionY) {
  const [left,top,width,height]=view.viewBox;
  const w=width*scale,h=height*scale;
  const paths=(data,hidden)=>data.map(d=>'<path stroke-width="'+(hidden?0.19:0.36)/scale+'" '+(hidden?'stroke="#66849a" stroke-dasharray="'+(2/scale)+' '+(1/scale)+'" ':'')+'d="'+esc(d)+'"/>').join('');
  let svg='<g transform="translate('+x+' '+y+') scale('+scale+') translate('+(-left)+' '+(-top)+')">'+paths(view.hidden,true)+paths(view.visible,false)+'</g>';
  if (w>=8) {
    svg+=line(x,y-2,x,y-9)+line(x+w,y-2,x+w,y-9)+line(x,y-6,x+w,y-6,'marker-start="url(#tip)" marker-end="url(#tip)"')
      +label(x+w/2,y-7.5,fmt(width));
  }
  if (dimensionY && h>=8) {
    svg+=line(x-9,y,x-2,y)+line(x-9,y+h,x-2,y+h)+line(x-6,y,x-6,y+h,'marker-start="url(#tip)" marker-end="url(#tip)"')
      +label(0,0,fmt(height),3.4,'middle','transform="translate('+(x-7.5)+' '+(y+h/2)+') rotate(-90)"');
  }
  return svg;
}

function partPanel(row,views,x,y,w,h,index) {
  const [front,top,right]=['front','top','right'].map(view=>views.find(entry=>entry.view===view));
  if (!front || !top || !right) throw new Error(row.name+' · '+tr('缺少精確視圖。','Missing exact view.'));
  const widths=[front,top,right].map(view=>view.viewBox[2]);
  const heights=[front,top,right].map(view=>view.viewBox[3]);
  const extW=Math.max(widths[0],widths[1])+widths[2];
  const extH=Math.max(heights[0],heights[2])+heights[1];
  const maxScale=Math.min((w-39)/extW,(h-54)/extH);
  const scale=[5,4,2,1,0.5,0.25,0.2,0.1,0.05,0.02,0.01].find(r=>r<=maxScale);
  if(!scale) throw new Error(tr('視圖超出紙張範圍，請減少零件數。','Reduce the number of parts on this sheet.'));
  const l=x+(w-extW*scale-17)/2+4,t=y+(h-extH*scale-20)/2;
  const mid=t+Math.max(heights[0],heights[2])*scale/2;
  const ratio=scale>=1 ? scale+':1' : '1:'+1/scale;
  const title=row.name.replace(/^\d+[. _-]+/,'').toUpperCase();
  const caption=String(index).padStart(2,'0')+'   '+title;
  return '<g data-part="'+esc(row.definitionId)+'">'+
    viewLines(front,l,mid-heights[0]*scale/2,scale,true)+
    viewLines(right,l+Math.max(widths[0],widths[1])*scale+16,mid-heights[2]*scale/2,scale,false)+
    viewLines(top,l,t+Math.max(heights[0],heights[2])*scale+20,scale,true)+
    label(x+w/2,y+h-12,caption,Math.min(4.7,(w-9)/Array.from(caption).length),'middle','style="fill:#ad392f;font-weight:bold"')+
    label(x+w/2,y+h-5.5,ratio+'     × '+row.quantity+(row.note?'     '+row.note:''),Math.min(3.2,(w-8)/(row.note.length+14)),'middle','style="fill:#435666"')+'</g>';
}

function snapshots(THREE, entries, offsets) {
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  const scene=new THREE.Scene();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0.01,1e6);
  camera.up.set(0,0,1);
  const lights=[new THREE.HemisphereLight(0xffffff,0xa6b6ce,1.6),new THREE.DirectionalLight(0xffffff,1.7),new THREE.DirectionalLight(0xf6fbff,0.65)];
  lights[1].position.set(-2,-4,8);
  lights[2].position.set(4,1,2);
  scene.add(...lights);
  const silhouettes=[];
  const meshes=entries.map(({mesh,matrix,color})=>{
    const material=new THREE.MeshPhongMaterial({color,specular:0x252525,shininess:18,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,side:THREE.DoubleSide});
    const object=new THREE.Mesh(mesh.geometry,material);
    object.matrixAutoUpdate=false;
    object.matrix.fromArray(matrix);
    const wire=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry,18),new THREE.LineBasicMaterial({color:0x142433}));
    object.add(wire);
    silhouettes.push(wire);
    scene.add(object);
    return object;
  });
  function render(explode,width,height) {
    const bounds=new THREE.Box3();
    const boxes=meshes.map((mesh,i)=>{
      mesh.matrix.fromArray(entries[i].matrix);
      if (explode) {
        const [dx,dy,dz]=offsets.get(entries[i].occurrence) || [0,0,0];
        mesh.matrix.premultiply(new THREE.Matrix4().makeTranslation(dx,dy,dz));
      }
      mesh.matrixWorldNeedsUpdate=true;
      mesh.updateMatrixWorld(true);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const box=mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      bounds.union(box);
      return box;
    });
    const c=bounds.getCenter(new THREE.Vector3()),r=Math.max(1,bounds.getSize(new THREE.Vector3()).length());
    camera.position.copy(c).addScaledVector(new THREE.Vector3(1,-1,0.92).normalize(),r*2);
    camera.lookAt(c); camera.updateMatrixWorld(true);
    const plane=new THREE.Box3();
    for(const box of boxes) plane.union(box.clone().applyMatrix4(camera.matrixWorldInverse));
    const centre=plane.getCenter(new THREE.Vector3()),size=plane.getSize(new THREE.Vector3());
    const perMm=Math.max(size.x/width,size.y/height)*1.04;
    camera.left=centre.x-width*perMm/2; camera.right=centre.x+width*perMm/2;
    camera.bottom=centre.y-height*perMm/2; camera.top=centre.y+height*perMm/2;
    camera.far=r*4+1;
    camera.updateProjectionMatrix();
    renderer.setSize(Math.round(width*7),Math.round(height*7),false);
    renderer.render(scene,camera);
    const centres=boxes.map(box=>{
      const p=box.getCenter(new THREE.Vector3()).project(camera);
      return [(p.x+1)*width/2,(1-p.y)*height/2];
    });
    return {image:renderer.domElement.toDataURL('image/png'),centres};
  }
  try {return [render(false,337,157),render(true,302,244)];}
  finally {
    for(const object of meshes) object.material.dispose();
    for(const edge of silhouettes){edge.geometry.dispose();edge.material.dispose();}
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function illustration(pictures,entries,rows) {
  const image=(src,x,y,w,h)=>'<image x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" href="'+src+'"/>';
  let output=image(pictures[0].image,482,23,337,157)+image(pictures[1].image,499,206,302,244);
  output+=label(650,187,tr('組立圖','ASSEMBLED'),4)+label(650,457,tr('爆炸圖','EXPLODED'),4);
  const targets=rows.map((row,i)=>{
    const candidates=entries.map((entry,index)=>entry.partId===row.definitionId ? pictures[1].centres[index]:null).filter(Boolean);
    if(!candidates.length) throw new Error(row.name+' · '+tr('組合件沒有可見的實體。','No visible body in assembly.'));
    const [x,y]=candidates.sort((a,b)=>Math.abs(b[0]-151)-Math.abs(a[0]-151))[0];
    return {x:x+499,y:y+206,i:i+1};
  });
  for (const left of [true,false]) {
    const edge=left?482:818;
    const group=targets.filter(p=>(p.x<650)===left).sort((a,b)=>a.y-b.y);
    group.forEach((item,i)=>{
      const y=206+244*(i+0.5)/group.length;
      const knee=edge+(left?13:-13);
      output+='<path d="M'+edge+' '+y+' H'+knee+' L'+item.x+' '+item.y+'" stroke="#152d40" stroke-width="0.4"/>'
        +'<circle cx="'+item.x+'" cy="'+item.y+'" r="0.9" fill="#142733"/>'
        +'<circle cx="'+edge+'" cy="'+y+'" r="6.3" fill="white" stroke-width="0.4"/>'+label(edge,y+1.5,item.i,4.4);
    });
  }
  return output;
}

function table(rows,title) {
  const x=488,w=328,dy=Math.min(8,82/rows.length);
  let y=549-dy*rows.length-8;
  let svg=rect(x,y,w,8,'fill="#dbe9f3"');
  const lines=[['NO.',tr('零件名稱','PART NAME'),tr('數量','QTY')],...rows.map((row,i)=>[i+1,row.name,row.quantity])];
  for(const [i,row] of lines.entries()){
    const height=i===0?8:dy;
    svg+=rect(x,y,w,height)+line(x+20,y,x+20,y+height)+line(x+w-26,y,x+w-26,y+height);
    const size=Math.min(3.6,height*0.55,270/String(row[1]).length);
    svg+=label(x+10,y+height/2+size/3,row[0],size)+label(x+24,y+height/2+size/3,row[1],size,'start')
      +label(x+w-13,y+height/2+size/3,row[2],size);
    y+=height;
  }
  svg+=rect(x,555,w,23)+line(x+63,555,x+63,578)+line(x+w-58,555,x+w-58,578);
  return svg+label(x+31.5,569,'DATUMLEAF',6,'middle','font-weight="bold"')
    +label(x+166,569,title,Math.min(7,202/title.length),'middle','font-weight="bold"')
    +label(x+w-29,565,'A1   /   MM',4)+label(x+w-29,572,'1   /   1',3.5);
}

function sheet(rows,projected,entries,pictures,title) {
  const cols=Math.min(4,Math.ceil(Math.sqrt(rows.length*0.75)));
  const lines=Math.ceil(rows.length/cols);
  let spare=cols*lines-rows.length;
  const width=453/cols,height=554/lines;
  const wide = new Set(rows.map((row,index)=>({index,size:Math.max(...projected[index].map(view=>view.viewBox[2]))}))
    .sort((a,b)=>b.size-a.size).slice(0,spare).map(row=>row.index));
  let slot=0;
  const panels=rows.map((row,index)=>{
    const span=wide.has(index) && slot%cols<cols-1?2:1;
    const panel=partPanel(row,projected[index],13+(slot%cols)*width,18+Math.floor(slot/cols)*height,width*span,height,index+1);
    slot+=span;
    return panel;
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" width="841mm" height="594mm" viewBox="0 0 841 594">'+
    '<defs><marker id="tip" orient="auto-start-reverse" markerUnits="userSpaceOnUse" markerWidth="4" markerHeight="2" refX="4" refY="1"><path d="M4 1L0 0.28L0 1.72Z" fill="#172c3b"/></marker></defs>'+
    '<style>text{stroke:none;fill:#162e42;font-family:Arial,"Microsoft JhengHei",sans-serif}</style>'+
    '<rect width="841" height="594" fill="white"/><g stroke="#172c3b" fill="none" stroke-width=".24">'+sheetBorder()+line(469,10,469,584)
    +panels.join('')+illustration(pictures,entries,rows)+table(rows,title)+'</g></svg>';
}

async function raster(svg) {
  const image = new Image();
  const src = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try {
    image.src=src;
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=5046; canvas.height=3564;
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(src); }
}

async function presentationPdf(canvas) {
  const data = await new Promise(done=>canvas.toBlob(done,'image/jpeg',0.98));
  if(!data) throw new Error('Image encoding failed.');
  const parts=[], offsets=[0];
  let offset=0;
  function append(value) {
    if(typeof value==='string') value=new TextEncoder().encode(value);
    parts.push(value);
    offset+=value.size ?? value.byteLength;
  }
  function object(id,value) {
    offsets.push(offset);
    append(id+' 0 obj\n'+value+'\nendobj\n');
  }
  const width=841*72/25.4,height=594*72/25.4;
  append('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  object(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+width+' '+height+'] /Resources << /XObject << /Sheet 4 0 R >> >> /Contents 5 0 R >>');
  offsets.push(offset);
  append('4 0 obj\n<< /Type /XObject /Subtype /Image /Width '+canvas.width+' /Height '+canvas.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+data.size+' >>\nstream\n');
  append(data);
  append('\nendstream\nendobj\n');
  const stream='q '+width+' 0 0 '+height+' 0 0 cm /Sheet Do Q\n';
  object(5,'<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
  const xref=offset;
  append('xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(i=>String(i).padStart(10,'0')+' 00000 n \n').join(''));
  append('trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+xref+'\n%%EOF');
  return new Blob(parts,{type:'application/pdf'});
}

function control(tag,content,className) {
  const el=document.createElement(tag);
  if(content!=null) el.textContent=content;
  if(className) el.className=className;
  return el;
}

export function openOverview({THREE,project,meshes,results,projectPart,update,check}) {
  const root=studioV5RootAssembly(project);
  const options=project.extensions?.drawingOverview || {};
  const rows=createStudioBom(project).flatRows.map(row=>({...row,note:''})).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
  const index = new Map(rows.map(row=>[row.definitionId,row]));
  if(!rows.length || rows.length>16 || index.size!==rows.length || rows.some(row=>Object.keys(row.configuration || {}).length)) {
    throw new Error(tr('總覽支援 1 至 16 種零件，每種限單一預設組態。','Select one to sixteen parts in their default configurations.'));
  }
  const display = new Map();
  const entries=[];
  for(const body of results) {
    const local=body.occurrenceInstance;
    const mesh=meshes.get(body.bodyId);
    if(!mesh || !local || !index.has(local.definition.partId) || body.suppressed || body.consumed || body.visible===false || !mesh.visible) continue;
    const occurrence=local.occurrencePath[0];
    const partId=local.definition.partId;
    const slot=root.occurrences.find(item=>item.id===occurrence);
    if(!slot || slot.definition.kind!=='part') throw new Error(tr('總覽請在單層組合件內使用。','Use the overview on a single-level assembly.'));
    if (!display.has(occurrence)) display.set(occurrence,slot);
    entries.push({mesh,occurrence,partId,matrix:mesh.userData.solvedMatrix});
  }
  if(!entries.length || entries.length>160) throw new Error(tr('總覽最多顯示 160 個實體。','The overview supports up to 160 bodies.'));
  const dialog=control('dialog',null,'dl-overview');
  dialog.setAttribute('aria-labelledby','dl-overview-title');
  const header=control('header'), title=control('input'), body=control('div',null,'dl-overview-body');
  const heading=control('h2',tr('裝配總圖','Assembly sheet'));
  heading.id='dl-overview-title';
  title.value=options.title || project.name;
  title.setAttribute('aria-label',tr('圖名','Title'));
  title.maxLength=100;
  const close=control('button','×');
  close.setAttribute('aria-label',tr('關閉','Close'));
  close.onclick=()=>dialog.close();
  header.append(heading, title, control('strong','A1 · mm'),close);
  const partList=control('div',null,'dl-overview-settings');
  const image=control('img');
  image.alt=tr('矢量三視圖與組裝示意','Projected part views and assembly illustrations');
  image.hidden=true;
  const hint=control('div',tr('設定每件的爆炸位移後按「預覽」。三視圖來自零件模型，等角圖用於辨識裝配關係。','Set the offsets, then select Preview. Part views use exact geometry. Isometric pictures are illustrations.'),'dl-overview-hint');
  const viewer=control('div',null,'dl-overview-pane');
  viewer.append(hint,image);
  image.onclick=()=>image.classList.toggle('enlarged');
  const status=control('span');
  status.setAttribute('role','status');
  const footer=control('footer');
  const preview=control('button',tr('預覽','Preview'),'ws-primary');
  const saveSettings=control('button',tr('套用至組合件','Apply to assembly'));
  const actions=['SVG','PNG','PDF'].map(name=>control('button',name));
  footer.append(status,preview,...actions,saveSettings);
  body.append(partList,viewer);
  dialog.append(header,body,footer);
  document.body.append(dialog);
  let svg=null,url=null,iteration=0;
  const invalidate=()=>{
    iteration++;
    if (url) URL.revokeObjectURL(url);
    url=null;
    svg=null;
    hint.hidden=false;image.hidden=true;
    actions.forEach(action=>action.disabled=true);
  };
  dialog.onclose=()=>{invalidate();dialog.remove();};
  dialog.oninput=()=>{invalidate();status.textContent=tr('尚未更新預覽','Refresh preview');};
  dialog.onkeydown=event=>event.stopPropagation();
  invalidate();
  const prior = root.explodedViews.find(entry=>entry.id===options.viewId);
  const steps = new Map();
  for(const step of prior?.steps || []) for(const id of step.occurrenceIds) steps.set(id,step.deltaTransform.slice(12,15));
  const offsets=new Map();
  partList.append(control('p',tr('爆炸位移 · 相對組裝位置，單位 mm','Offsets relative to the assembled position · mm')));
  for(const [i,row] of rows.entries()){
    const section=control('fieldset');
    const legend=control('legend', (i+1)+'. '+row.name+'  × '+row.quantity);
    const color=control('select');
    color.setAttribute('aria-label',row.name+' '+tr('外觀','Appearance'));
    color.add(new Option(tr('模型原色','As modeled'),''));
    for(const [value,zh,en] of colors) color.add(new Option(tr(zh,en),value));
    color.value=options.parts?.[row.partId]?.color || '';
    const note=control('input');
    note.type='text';
    note.placeholder=tr('圖面備註','Part note');
    note.setAttribute('aria-label',row.name+' '+note.placeholder);
    note.maxLength=65;
    note.value=options.parts?.[row.partId]?.note || '';
    row.controls={color,note};
    const settings=control('div');
    settings.append(color,note);
    section.append(legend,settings);
    let count=0;
    for(const [id,occ] of display){
      if(occ.definition.partId!==row.partId) continue;
      count++;
      const group=control('div');
      group.append(control('strong',String(count)));
      const inputs=[];
      for(const [axis,key] of ['X','Y','Z'].entries()){
        const label=control('label',key);
        const field=control('input');
        field.type='number';field.step='any';
        field.setAttribute('aria-label',row.name+' '+count+' '+key);
        field.value=String(steps.get(id)?.[axis] || 0);
        label.append(field);
        group.append(label);
        inputs.push(field);
      }
      offsets.set(id,inputs);
      section.append(group);
    }
    partList.append(section);
  }
  const read = ()=>{
    if(!title.value.trim()) throw new Error(tr('請輸入圖名。','Enter a title.'));
    const placements=new Map();
    for(const [id,fields] of offsets) {
      const position=fields.map(field=>field.valueAsNumber);
      if(position.some(n=>!Number.isFinite(n)||Math.abs(n)>1e6)) throw new Error(tr('請確認所有位移數值。','Check all offsets.'));
      placements.set(id,position);
    }
    for (const row of rows) row.note=row.controls.note.value.trim();
    return placements;
  };
  const projections=new Map();
  preview.onclick=async()=>{
    invalidate();
    const current=iteration;
    preview.disabled=saveSettings.disabled=true;
    try {
      const placements=read();
      if(!await check()) throw new Error(tr('來源已變更，請先核對連結。','Refresh linked sources before exporting.'));
      const parts=splitAssembly(project).parts;
      const projected=[];
      for (const [i,row] of rows.entries()) {
        if(!dialog.open || current!==iteration) return;
        status.textContent=tr('精確投影 ','Projecting ')+(i+1)+' / '+rows.length;
        if (!projections.has(row.partId)) {
          const part=readPart(parts.find(entry=>entry.partId===row.partId).bytes).document;
          const output=await projectPart(part);
          if (output.errors?.length || !output.views?.length) throw new Error(row.name+' · '+(output.errors?.[0]?.message || 'No views'));
          projections.set(row.partId,output.views);
        }
        projected.push(projections.get(row.partId));
      }
      if(!dialog.open || current!==iteration) return;
      for(const entry of entries) entry.color=index.get(entry.partId).controls.color.value || entry.mesh.userData.unselectedColor || 0xa4b1bd;
      const pictures=snapshots(THREE,entries,placements);
      svg=sheet(rows,projected,entries,pictures,title.value.trim());
      url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
      image.src=url;
      await image.decode();
      if(current!==iteration) return;
      image.hidden=false;hint.hidden=true;
      actions.forEach(btn=>btn.disabled=false);
      status.textContent=tr('點圖放大 · PDF 為展示圖','Click to zoom · PDF is a presentation copy');
    } catch(error){status.textContent=error.message;}
    finally {preview.disabled=saveSettings.disabled=false;}
  };
  actions.forEach((action,i)=>{
    action.onclick=async()=>{
      const source=svg;
      try {
        if (!await check()) throw new Error(tr('設計已變更，請重新預覽。','Design changed. Refresh preview.'));
        const blob=i===0 ? new Blob([source],{type:'image/svg+xml'}) : i===1
          ? await new Promise((done,reject)=>raster(source).then(canvas=>canvas.toBlob(done,'image/png'),reject))
          : await presentationPdf(await raster(source));
        if(!blob || source!==svg) throw new Error(tr('請重新產生總圖。','Recreate the sheet.'));
        save(title.value.trim().replace(/[<>:"/\\|?*]/g,'_')+'-A1.'+action.textContent.toLowerCase(),blob);
      } catch(error){status.textContent=error.message;}
    };
  });
  saveSettings.onclick=()=>{
    try {
      const offsets=read();
      const next=prepareStudioV5Project(project);
      const assembly=studioV5RootAssembly(next);
      const parts=Object.fromEntries(rows.map(row=>[row.partId,{note:row.note,color:row.controls.color.value}]));
      for(const occ of assembly.occurrences){
        if(!display.has(occ.id)) continue;
        const color=parts[occ.definition.partId].color;
        if(!color){
          if (occ.appearanceOverrideId?.startsWith('appearance-overview-')) delete occ.appearanceOverrideId;
          continue;
        }
        const suffix=color.slice(1);
        const appearanceId='appearance-overview-'+suffix;
        if(!next.materials.some(entry=>entry.appearanceId===appearanceId)){
          next.materials.push({id:'overview-color-'+suffix,appearanceId,name:'Display '+color,source:'Presentation',
            extensions:{studioAppearance:{baseColor:color,metallic:0.22,roughness:0.56,opacity:1,edgeColor:'#1c3044'}}});
        }
        occ.appearanceOverrideId=appearanceId;
      }
      const steps=[...offsets].filter(([,d])=>d.some(n=>n!==0)).map(([id,translation])=>({occurrenceIds:[id],translation}));
      if (prior) {
        assembly.explodedViews=assembly.explodedViews.filter(item=>item.id!==prior.id);
        if (assembly.metadata?.activeExplodedViewId===prior.id) delete assembly.metadata.activeExplodedViewId;
      }
      const viewId=steps.length ? prior?.id || 'overview-'+crypto.randomUUID() : null;
      next.extensions={...next.extensions,drawingOverview:{title:title.value.trim(),parts,viewId}};
      const result=steps.length ? activateStudioV5ExplodedView(createStudioV5ExplodedView(next,{
        id:viewId,name:title.value.trim().slice(0,80)+' · '+tr('爆炸圖','Exploded'),steps,
      }),null) : prepareStudioV5Project(next);
      update(result);
      dialog.close();
    } catch(error){status.textContent=error.message;}
  };
  dialog.showModal();
}
