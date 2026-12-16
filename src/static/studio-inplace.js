export function frameMatrix(frame) {
  return [...frame.x,0,...frame.y,0,...frame.z,0,...frame.origin,1];
}

const near = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]) < 1e-6;
const clean = value => Number(value.toFixed(9));
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

export function faceProfiles(face) {
  const edges = face.outline.map((points,index) => ({points,...face.boundaries?.[index]}));
  const loops = [];
  const pending = [];
  for (const edge of edges) {
    const points = edge.points;
    if (edge.type === 'CIRCLE' && near(points[0],points.at(-1))) {
      const opposite = points[(points.length-1)/2];
      const x = clean((points[0][0]+opposite[0])/2), y = clean((points[0][1]+opposite[1])/2);
      const r = clean(distance(points[0],opposite)/2);
      loops.push({ area:Math.PI*r*r, keys:[edge.name], shape:{kind:'circle',x,y,r} });
    } else pending.push(edge);
  }
  while (pending.length) {
    const first = pending.shift();
    const start = first.points[0];
    const points = [start];
    const keys = [first.name];
    let linear = first.type === 'LINE';
    let end = first.points.at(-1);
    while (!near(start,end)) {
      const next = pending.findIndex(e => near(end,e.points[0]) || near(end,e.points.at(-1)));
      if (next === -1) return {outer:null,holes:[]};
      const edge = pending.splice(next,1)[0];
      points.push(end);
      keys.push(edge.name);
      if (edge.type !== 'LINE') linear = false;
      end = near(end,edge.points[0]) ? edge.points.at(-1) : edge.points[0];
    }
    const area = Math.abs(points.reduce((sum,p,i) => {
      const q = points[(i+1)%points.length];
      return sum+p[0]*q[1]-q[0]*p[1];
    },0))/2;
    if (!linear || points.length < 3) {
      loops.push({area:Math.max(area,1e-9),keys,shape:null});
      continue;
    }
    loops.push({area,keys,shape:{kind:'poly',closed:true,pts:points.map(p=>p.map(clean))}});
  }
  loops.sort((a,b) => b.area-a.area);
  const mark = (loop,role) => {
    if (!loop?.shape || loop.keys.some(key=>!key)) return null;
    return {...loop.shape,datumleafLink:{role,edges:loop.keys}};
  };
  return {outer:mark(loops[0],'outer'),holes:loops.slice(1).filter(loop=>loop.shape?.kind === 'circle')
    .map(loop=>mark(loop,'hole')).filter(Boolean)};
}

function resolveShape(shape, profiles) {
  const link = shape.datumleafLink;
  if (!link) return shape;
  const matches = (link.role === 'outer' ? [profiles.outer] : profiles.holes).filter(candidate => {
    const ids = candidate?.datumleafLink.edges;
    return ids && ids.length === link.edges.length && link.edges.every(key=>ids.includes(key));
  });
  if (matches.length !== 1 || matches[0].kind !== shape.kind) throw new Error('來源邊線或孔位已改變，無法唯一辨識。請還原原始輪廓或解除參照。');
  const current = matches[0];
  if (shape.kind === 'circle') return {...shape,x:current.x,y:current.y,r:current.r};
  const ids = current.datumleafLink.edges;
  const pts = link.edges.map((key,i) => {
    const k = ids.indexOf(key);
    const prior = link.edges[(i+ids.length-1)%ids.length];
    return current.pts[ids[(k+ids.length-1)%ids.length] === prior ? k : (k+1)%ids.length];
  });
  return {...shape,pts};
}

export function refreshProfiles(part, profiles) {
  let changed = false;
  function update(sketch) {
    if (!sketch?.shapes?.some(item=>item.datumleafLink)) return;
    const shapes = sketch.shapes.map(shape=>resolveShape(shape,profiles));
    if (JSON.stringify(shapes) !== JSON.stringify(sketch.shapes)) {
      sketch.shapes = shapes;
      changed = true;
    }
  }
  for (const feature of part.features) update(feature.sketch);
  for (const sketch of part.sketches) update(sketch.extensions?.datumleafProfile);
  return changed;
}

export function supportPath(ref) {
  return ref.occurrencePath || [ref.occurrenceId];
}

export function mountGroups(document) {
  const result = [];
  const visited = new Set();
  const definitions = new Map(document.assemblyDefinitions.map(a=>[a.id,a]));
  function visit(id,prefix) {
    if (visited.has(id)) return;
    visited.add(id);
    const assembly = definitions.get(id);
    if (!assembly) return;
    for (const item of assembly.occurrences) {
      if (item.suppressed) continue;
      if (item.definition.kind === 'assembly') visit(item.definition.assemblyId,[...prefix,item.id]);
      else if (item.extensions?.datumleafSupport) result.push({ assemblyId:id, prefix, mount:item });
    }
  }
  visit(document.rootDocument.assemblyId,[]);
  return result;
}

export function resolveMounts(document, built, resolveFace, multiply, inverse) {
  const groups = mountGroups(document);
  if (!groups.length) return null;
  const project = structuredClone(document);
  const frames = {};
  let changed = false;
  for (const {assemblyId,prefix,mount} of groups) {
    const ref = mount.extensions.datumleafSupport;
    const path = [...prefix,...supportPath(ref)];
    const owner = built.runtimeBodies.find(body=>body.occurrenceInstance.occurrencePath.length === path.length &&
      path.every((id,i)=>body.occurrenceInstance.occurrencePath[i]===id) && body.occurrenceInstance.definition.partId === ref.partId &&
      body.sourceBodyId === ref.bodyId);
    if (!owner?.exactShape || owner.suppressed || owner.error || owner.lastValid) throw new Error('「'+mount.name+'」的支撐零件無法使用，請檢查來源零件與抑制狀態。');
    const face = resolveFace(owner,ref);
    const current = project.assemblyDefinitions.find(a=>a.id===assemblyId);
    const target = current.occurrences.find(item=>item.id===mount.id);
    let solution = built.solution, parent = null;
    for (const id of prefix) {
      const local = solution.transforms.get(id);
      parent = parent ? multiply(parent,local) : local;
      solution = solution.subassemblies.get(id);
    }
    const world = multiply(owner.exactPlacement,frameMatrix(face.frame));
    const transform = parent ? multiply(inverse(parent),world) : world;
    frames[mount.id] = {frame:face.frame,baseTransform:transform,prefix};
    if (target.baseTransform.some((v,i)=>Math.abs(v-transform[i])>1e-8)) {
      target.baseTransform = transform;
      changed = true;
    }
    const part = project.partDefinitions.find(item=>item.id===mount.definition.partId);
    if (!part || part.id===ref.partId) throw new Error('零件不可參照自身的支撐面。');
    if (refreshProfiles(part,faceProfiles(face))) changed = true;
  }
  built.trace.mountFrames = frames;
  return changed ? project : null;
}
