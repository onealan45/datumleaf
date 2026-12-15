import { studioV5RootAssembly } from './studio-v5-runtime-document.js';
import { prepareStudioV5Project } from './studio-project-v5.js';
import { solveStudioV5Assembly, studioV5MultiplyMatrices as multiply, studioV5RigidInverse as inverse, studioV5RotationMatrix, studioV5TranslationMatrix, rotateAround } from './studio-v5-assembly.js';

const tr = (zh,en) => document.documentElement.lang === 'en' ? en : zh;
const axes = [[1,0,0],[0,1,0],[0,0,1]];
const axisNames = ['X','Y','Z'];
const uid = () => 'feed-' + crypto.randomUUID();

function node(tag, label) {
  const el = document.createElement(tag);
  if (label) el.textContent = label;
  return el;
}

function configure(project, settings) {
  const candidate = prepareStudioV5Project(project);
  const root = studioV5RootAssembly(candidate);
  const { anchorId, axis, centre, origin, position, minimum, maximum, lead, rotation, members } = settings;
  const anchor = root.occurrences.find(item=>item.id===anchorId);
  if (!anchor?.fixed) throw new Error(tr('請先固定基準件。','Fix a reference component first.'));
  if (![origin,minimum,maximum,position,rotation,lead,...centre].every(Number.isFinite) || maximum <= minimum
      || position < minimum || position > maximum || origin < minimum || origin > maximum) {
    throw new Error(tr('請確認數值及行程範圍，原點與目前位置都要在範圍內。','Check the travel interval, starting position and target.'));
  }
  const direction = axes[axis];
  const displacement = position - origin;
  const angle = rotation + (lead ? 360 * displacement/lead : 0);
  if (!Number.isFinite(angle)) throw new Error(tr('導程無效。','Invalid lead.'));
  const advance = studioV5TranslationMatrix(direction.map(n=>n*displacement));
  const spin = rotateAround(studioV5RotationMatrix(direction,angle%360),centre);
  const old = root.extensions?.feed;
  const managed = new Set(old?.members.map(item=>item.mateId) || []);
  root.mates = root.mates.filter(item=>!managed.has(item.id) || !item.extensions?.feedJoint);
  for (const member of members) {
    const occ = root.occurrences.find(item=>item.id===member.id);
    if (!occ || occ.id===anchorId || occ.suppressed || occ.fixed) throw new Error(tr('配合對象已更換，請重新設定。','A component is unavailable. Reconfigure the feed.'));
    const role = member.role;
    const home = member.home;
    if (role==='free') continue;
    const rotating = role==='spindle';
    const delta = rotating ? multiply(advance,spin) : advance;
    occ.baseTransform = role==='fixed' ? home.slice() : multiply(delta,home);
    const frame = {origin:centre, direction, xDirection:axes[(axis+1)%3],geometryKind:'axis'};
    const ids = role==='fixed' ? [occ.id] : [anchorId,occ.id];
    const kind = role==='fixed' ? 'fixed' : rotating ? 'revolute' : 'slider';
    root.mates.push({
      id:member.mateId, name:axisNames[axis]+' · '+kind+' · '+occ.name.slice(0,120), kind, occurrenceIds:ids,
      references:role==='fixed' ? [] : ids.map((id,i)=>({
        ownerKind:'occurrence',ownerId:id,occurrencePath:[id],
        semanticPath:{role:i?'moving':'anchor'},signature:{role:i?'moving':'anchor'},
      })),suppressed:false,...(rotating?{value:displacement}:{}),
      extensions:{feedJoint:role==='fixed'?{role}:{role,frame,
        inverses:[inverse(anchor.baseTransform),inverse(home)],drive:rotating?(angle%360)*Math.PI/180:displacement}},
    });
  }
  root.extensions={...root.extensions,feed:settings};
  const document=prepareStudioV5Project(candidate);
  const solved=solveStudioV5Assembly(document,root.id);
  if(solved.errors.length || solved.usedLastValid) throw new Error(solved.errors[0]?.message || tr('進給與現有配合衝突。','Conflicting constraints.'));
  return document;
}

export function openFeed(project,apply,showPanel = panel => panel.show()) {
  const root=studioV5RootAssembly(project);
  const anchor=root.occurrences.find(item=>item.fixed&&!item.suppressed);
  if (!anchor) throw new Error(tr('需要一個固定的基準零件。','Fix one component first.'));
  const data=root.extensions?.feed;
  const previous=new Map(data?.members.map(item=>[item.id,item]));
  const dialog=node('dialog');
  dialog.className='ws-v5-command dl-feed';
  dialog.setAttribute('aria-label',tr('同步進給','Synchronized feed'));
  const header=node('header'),fields=node('div'),footer=node('footer'),message=node('p');
  header.append(node('h2',tr('同步進給','Synchronized feed')),node('span',tr('固定基準 · ','Anchor · ')+anchor.name));
  fields.className='dl-feed-controls';
  const select=(owner,label,values,value)=>{
    const el=node('select');
    el.setAttribute('aria-label',label);
    for(const [key,text] of values) el.add(new Option(text,key));
    el.value=String(value);
    const field=node('label',label);
    field.append(el);owner.append(field);
    return el;
  };
  const axis=select(fields,tr('進給軸','Feed axis'),axisNames.map((text,index)=>[index,text]),data?.axis??0);
  const number=(label,value)=>{
    const input=node('input'),field=node('label',label);
    input.type='number';input.step='any';input.value=value;
    field.append(input);fields.append(field);
    return input;
  };
  const centre=axisNames.map((key,i)=>number(tr('軸心 ','Centre ')+key,data?.centre[i]??0));
  const origin=number(tr('起始位置 mm','Initial mm'),data?.origin??0);
  const position=number(tr('目前位置 mm','Position mm'),data?.position??0);
  const minimum=number(tr('下限 mm','Min mm'),data?.minimum??0);
  const maximum=number(tr('上限 mm','Max mm'),data?.maximum??100);
  const lead=number(tr('導程 mm/轉','Lead mm/rev'),data?.lead??0);
  const rotation=number(tr('角度偏移 °','Rotation °'),data?.rotation??0);
  const back=node('button',tr('退一轉','−1 turn')),next=node('button',tr('進一轉','+1 turn'));
  back.onclick=()=>{position.value=position.valueAsNumber-lead.valueAsNumber;};
  next.onclick=()=>{position.value=position.valueAsNumber+lead.valueAsNumber;};
  fields.append(back,next);
  const help=node('p',tr('以目前組裝位置為初始姿態。導程設為 0 時可分開調整平移與轉角。移動後請重新檢查干涉。','Initial pose is the assembled position. A zero lead decouples rotation. Check interference after moving.'));
  const list=node('div');
  list.className='dl-feed-list';
  const roles=[['free',tr('維持原狀','Unchanged')],['fixed',tr('固定','Fixed')],['slide',tr('同步滑移','Slide')],['spindle',tr('隨軸進給、旋轉','Advance and turn')]];
  const rows=root.occurrences.filter(o=>!o.fixed&&!o.suppressed).map((item,i)=>{
    const before=previous.get(item.id);
    return {id:item.id,home:before?.home??item.baseTransform,mateId:before?.mateId??uid(),
      input:select(list,String(i+1)+' · '+item.name,roles,before?.role??'free')};
  });
  const cancel=node('button',tr('取消','Cancel')),accept=node('button',tr('套用進給','Apply feed'));
  accept.className='ws-primary';
  cancel.onclick=()=>dialog.close();
  accept.onclick=()=>{
    try {
      const candidate=configure(project,{anchorId:anchor.id,axis:Number(axis.value),centre:centre.map(el=>el.valueAsNumber),
        origin:origin.valueAsNumber,position:position.valueAsNumber,minimum:minimum.valueAsNumber,maximum:maximum.valueAsNumber,
        lead:lead.valueAsNumber,rotation:rotation.valueAsNumber,members:rows.map(({input,...item})=>({...item,role:input.value}))});
      apply(candidate);
      dialog.close();
    }catch(error){message.textContent=error.message;}
  };
  message.setAttribute('role','alert');
  footer.append(cancel,accept);dialog.append(header,fields,help,list,message,footer);
  dialog.onkeydown=event=>event.stopPropagation();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);showPanel(dialog);
}
