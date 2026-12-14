export const FORMCAD_SURFACE_SCHEMA = 'formcad.surface/v1';
export const FORMCAD_SURFACE_OPERATIONS = Object.freeze(['plane', 'boundary', 'loft', 'sweep', 'trim', 'extend', 'sew', 'offset', 'thicken', 'solidify']);
const solidOperations = new Set(['thicken', 'solidify']);
const sourceOperations = new Set(['trim', 'extend', 'sew', 'offset', 'thicken', 'solidify']);
const fail = (message) => { const error = new Error(message); error.code = 'SURFACE_FEATURE_INVALID'; throw error; };
const record = (value, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + ' must be an object.');
};
const expression = (value, label) => {
  if (!((typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim() && value.length <= 500))) fail(label + ' must be a finite number or parameter expression.');
};
const vector = (value, label) => {
  if (!Array.isArray(value) || value.length !== 3) fail(label + ' must contain three coordinates.');
  value.forEach((entry, index) => expression(entry, label + '[' + index + ']'));
};
const keys = (value, allowed, label) => {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(label + ' contains unsupported field ' + key + '.');
};
const profile = (value, label) => {
  record(value, label);
  if (value.kind === 'rectangle') {
    keys(value, ['kind', 'width', 'height'], label);
    expression(value.width, label + '.width'); expression(value.height, label + '.height');
  } else if (value.kind === 'circle') {
    keys(value, ['kind', 'radius'], label); expression(value.radius, label + '.radius');
  } else fail(label + '.kind must be rectangle or circle.');
};
const section = (value, label) => {
  record(value, label); keys(value, ['profile', 'origin', 'normal', 'xDirection'], label);
  profile(value.profile, label + '.profile');
  vector(value.origin, label + '.origin'); vector(value.normal, label + '.normal'); vector(value.xDirection, label + '.xDirection');
};
export function formcadSurfaceSourceIds(feature) {
  return Array.isArray(feature?.surface?.sourceBodyIds) ? [...feature.surface.sourceBodyIds] : [];
}
export function assertFormcadSurfaceFeature(feature, label = 'surface feature') {
  record(feature, label);
  if (feature.type !== 'surface' || !FORMCAD_SURFACE_OPERATIONS.includes(feature.operation)) fail(label + ' has an unsupported surface operation.');
  const definition = feature.surface;
  record(definition, label + '.surface');
  if (definition.schema !== FORMCAD_SURFACE_SCHEMA) fail(label + ' has an unsupported surface schema.');
  const expectedPolicy = solidOperations.has(feature.operation) ? 'new-body' : 'surface';
  if (feature.resultPolicy?.kind !== expectedPolicy) fail(label + ' must use result policy ' + expectedPolicy + '.');
  const sources = formcadSurfaceSourceIds(feature);
  if (sourceOperations.has(feature.operation) || (feature.operation === 'boundary' && definition.continuity)) {
    if (!sources.length || sources.length > 64 || new Set(sources).size !== sources.length || sources.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(id))) fail(label + ' requires 1 to 64 distinct source-body IDs.');
    if (['trim', 'extend', 'offset', 'thicken'].includes(feature.operation) && sources.length !== 1) fail(label + ' requires exactly one source surface body.');
  } else if (definition.sourceBodyIds !== undefined) fail(label + ' cannot reference source bodies for this operation.');
  const common = ['schema', 'sourceBodyIds'];
  if (feature.operation === 'plane') {
    keys(definition, ['schema', 'section'], label); section(definition.section, label + '.section');
  } else if (feature.operation === 'boundary') {
    keys(definition, ['schema', 'points', 'tolerance','sourceBodyIds','continuity','blend'], label);
    if (definition.continuity !== undefined && !['G1','G2'].includes(definition.continuity)) fail(label + ' continuity must be G1 or G2.');
    if (definition.blend !== undefined && (definition.blend !== true || !definition.continuity ||
        definition.points?.length!==4 || sources.length>2)) fail('平行邊轉接需要四個角點、G1 或 G2，以及一至兩個共邊來源。');
    if (!Array.isArray(definition.points) || definition.points.length < 3 || definition.points.length > 32) fail(label + ' needs 3 to 32 ordered boundary points.');
    definition.points.forEach((entry, index) => vector(entry, label + '.points[' + index + ']'));
    expression(definition.tolerance, label + '.tolerance');
  } else if (['trim', 'extend'].includes(feature.operation)) {
    keys(definition, [...common, 'bounds', 'contours', 'tolerance'], label);
    if (definition.contours !== undefined) {
      if (definition.bounds !== undefined || !Array.isArray(definition.contours) || !definition.contours.length
          || definition.contours.length > 32) fail(label + ' needs 1 to 32 contours instead of rectangular bounds.');
      for (const ring of definition.contours) {
        if (!Array.isArray(ring) || ring.length < 2 || ring.length > 256) fail(label + ' needs 2 to 256 points in each contour.');
        for (const at of ring) {
          if (!Array.isArray(at) || ![2,4,6].includes(at.length)) fail('輪廓頂點需要 U、V，另可指定一個圓弧通過點或兩個貝茲控制點。');
          at.forEach(value=>expression(value,'Contour coordinate'));
        }
      }
      if (definition.contours.flat().length > 512) fail('單次修剪或延伸最多 512 個輪廓頂點。');
    } else {
      if (!Array.isArray(definition.bounds) || definition.bounds.length !== 4) fail(label + ' needs four normalized surface bounds: U start, U end, V start, V end.');
      definition.bounds.forEach((entry, index) => expression(entry, label + '.bounds[' + index + ']'));
    }
    expression(definition.tolerance, label + '.tolerance');
  } else if (feature.operation === 'loft') {
    keys(definition, ['schema', 'sections', 'ruled'], label);
    if (!Array.isArray(definition.sections) || definition.sections.length < 2 || definition.sections.length > 16) fail(label + ' needs 2 to 16 closed sections.');
    definition.sections.forEach((entry, index) => section(entry, label + '.sections[' + index + ']'));
    if (typeof definition.ruled !== 'boolean') fail(label + '.ruled must be a boolean.');
  } else if (feature.operation === 'sweep') {
    keys(definition, ['schema', 'profile', 'path', 'xDirection'], label);
    profile(definition.profile, label + '.profile');
    if (!Array.isArray(definition.path) || definition.path.length < 2 || definition.path.length > 32) fail(label + ' needs a polyline path of 2 to 32 points.');
    definition.path.forEach((point, index) => vector(point, label + '.path[' + index + ']'));
    vector(definition.xDirection, label + '.xDirection');
  } else if (feature.operation === 'offset') {
    keys(definition, [...common, 'distance', 'tolerance'], label);
    expression(definition.distance, label + '.distance'); expression(definition.tolerance, label + '.tolerance');
  } else if (feature.operation === 'thicken') {
    keys(definition, [...common, 'thickness'], label); expression(definition.thickness, label + '.thickness');
  } else {
    keys(definition, [...common, 'tolerance'], label); expression(definition.tolerance, label + '.tolerance');
  }
  return feature;
}

export function appendFormcadSurfaceFeature(project, input) {
  const next = structuredClone(project);
  const part = next.partDefinitions?.find((entry) => entry.id === input.partId);
  if (!part) fail('The target part does not exist.');
  if (part.features.some((entry) => entry.id === input.featureId) || part.bodies.some((entry) => entry.id === input.bodyId)) fail('Surface feature and body IDs must be new.');
  const kind = solidOperations.has(input.operation) ? 'solid' : 'surface';
  const feature = {
    id: input.featureId, name: input.name || input.operation + ' surface', type: 'surface', operation: input.operation,
    suppressed: false, inputRefs: [], createdBodyId: input.bodyId,
    resultPolicy: { kind: kind === 'solid' ? 'new-body' : 'surface', bodyName: input.name || input.operation + ' surface' },
    surface: structuredClone(input.surface),
  };
  assertFormcadSurfaceFeature(feature);
  for (const sourceId of formcadSurfaceSourceIds(feature)) {
    if (!part.bodies.some((entry) => entry.id === sourceId && entry.kind === 'surface')) fail('Surface source ' + sourceId + ' must be an existing surface body.');
  }
  part.features.push(feature); part.featureOrder.push(feature.id);
  part.bodies.push({ id: input.bodyId, name: feature.name, kind, createdByFeatureId: feature.id, featureIds: [feature.id], visible: true, suppressed: false });
  part.metadata = { ...part.metadata, activeBodyId: input.bodyId };
  return next;
}

const subtract = (left, right) => left.map((value, index) => value - right[index]);
const dot = (left, right) => left.reduce((sum, value, index) => sum + value * right[index], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const normalized = (value, label) => {
  const length = Math.hypot(...value);
  if (!(length > 1e-10)) fail(label + ' must have a nonzero direction.');
  return value.map((entry) => entry / length);
};
const dispose = (value) => { if (value) value.delete(); };

function checkContourRings(rings) {
  const cross2 = (a,b,c) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
  const contains = (ring, [x,y]) => {
    let inside = false;
    for (let i=0;i<ring.length;i++) {
      const [u,v] = ring[i], [s,t] = ring[(i+1)%ring.length];
      if ((v>y)!==(t>y) && x < (s-u)*(y-v)/(t-v)+u) inside=!inside;
    }
    return inside;
  };
  const edges = [];
  rings.forEach((ring,r)=>{
    if (r && (!contains(rings[0],ring[0]) || rings.slice(1,r).some(other=>contains(other,ring[0]) || contains(ring,other[0])))) {
      fail('各內孔必須位於外框內，不能互相包含。');
    }
    ring.forEach((a,i)=>{
      const b = ring[(i+1)%ring.length];
      if (Math.hypot(...subtract(a,b))<1e-8) fail('請移除重複頂點，最後一點會自動接回起點。');
      for(const {c,d,index,owner} of edges) {
        if (r===owner && (i===index+1 || (index===0 && i===ring.length-1))) continue;
        if ([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k]) || Math.max(c[k],d[k])<Math.min(a[k],b[k]))) continue;
        if (cross2(a,b,c)*cross2(a,b,d)<=0 && cross2(c,d,a)*cross2(c,d,b)<=0) fail('曲面輪廓不能交叉或相切。');
      }
      edges.push({c:a,d:b,index:i,owner:r});
    });
  });
}

function contourWire(rc, source, ring, keep) {
  const sketcher = new rc.FaceSketcher(source,ring[0].slice(0,2));
  keep(sketcher.face);
  const polygon = [];
  try {
    for (let i=1;i<=ring.length;i++) {
      const row=ring[i%ring.length], from=ring[i-1].slice(0,2), to=row.slice(0,2);
      if (Math.hypot(...subtract(to,from))<1e-8) fail('輪廓頂點重複，請勿重複輸入起點。');
      polygon.push(from);
      if (row.length===2) sketcher.lineTo(to);
      else {
        if (row.length===4) {
          const mid=row.slice(2,4);
          if (Math.abs((mid[0]-from[0])*(to[1]-from[1]) - (mid[1]-from[1])*(to[0]-from[0]))<1e-12) fail('圓弧通過點不可落在兩個端點的連線上。');
          sketcher.threePointsArcTo(to,mid);
        } else sketcher.cubicBezierCurveTo(to,row.slice(2,4),row.slice(4,6));
        const curve=sketcher.pendingCurves.at(-1);
        const {uMin,uMax,vMin,vMax}=source.UVBounds;
        for(let n=1;n<16;n++) {
          const [u,v]=curve.value(curve.firstParameter+(curve.lastParameter-curve.firstParameter)*n/16);
          polygon.push([(u-uMin)/(uMax-uMin),(v-vMin)/(vMax-vMin)]);
        }
      }
    }
    if (polygon.length<3) fail('封閉輪廓至少需要三條線段或兩條曲線。');
    return {wire:keep(sketcher.buildWire()),polygon};
  } finally { sketcher.pendingCurves.forEach(dispose); }
}

function clippedPatch(rc, source, candidate, keep) {
  const oc = rc.getOC();
  const progress = keep(new oc.Message_ProgressRange_1());
  const common = keep(new oc.BRepAlgoAPI_Common_3(source.wrapped,candidate.wrapped,progress));
  if (!common.IsDone()) fail('曲面交集運算未完成。');
  const intersection = keep(rc.cast(common.Shape()));
  const faces = intersection.faces.map(keep);
  if (faces.length !== 1) fail('修剪後須保留一片相連的曲面，請檢查輪廓與孔洞的位置。');
  return faces[0];
}

function boundaryJet(oc, face, at, tangent) {
  const adaptor = new oc.BRepAdaptor_Surface_2(face.wrapped,false);
  const point = new oc.gp_Pnt_1();
  const vectors = Array.from({length:5},()=>new oc.gp_Vec_1());
  const tuple = v => [v.X(),v.Y(),v.Z()];
  try {
    const uv = face.uvCoordinates(at);
    if (!uv.every(Number.isFinite)) fail('接縫投影失敗。');
    adaptor.D2(uv[0],uv[1],point,...vectors);
    const [u,v,uu,vv,uv2] = vectors.map(tuple);
    const normal = normalized(cross(u,v),'Boundary normal');
    const transverse = normalized(cross(normal,tangent),'Boundary section');
    const a=dot(u,u), b=dot(u,v), c=dot(v,v), det=a*c-b*b;
    if (!(det>1e-20)) fail('接縫位置的曲面參數退化。');
    const du=(dot(u,transverse)*c-dot(v,transverse)*b)/det;
    const dv=(dot(v,transverse)*a-dot(u,transverse)*b)/det;
    const curvature=dot(normal,uu)*du*du + 2*dot(normal,uv2)*du*dv + dot(normal,vv)*dv*dv;
    return {point:tuple(point),normal,curvature,transverse};
  } finally {
    vectors.forEach(dispose);
    point.delete();
    adaptor.delete();
  }
}

export function measureSurfaceSeam(rc, left, right, start, end) {
  const tangent = normalized(subtract(end,start),'Seam');
  const samples = [];
  for (let i=1;i<10;i++) {
    const at = start.map((x,j)=>x+(end[j]-x)*i/10);
    const a=boundaryJet(rc.getOC(),left,at,tangent);
    const b=boundaryJet(rc.getOC(),right,at,tangent);
    const alignment = dot(a.normal,b.normal);
    const distance = Math.max(Math.hypot(...subtract(at,a.point)),Math.hypot(...subtract(at,b.point)));
    const normalAngle = Math.acos(Math.min(1,Math.abs(alignment)));
    const curvatureError = Math.abs(a.curvature-Math.sign(alignment)*b.curvature);
    if (![distance,normalAngle,curvatureError].every(Number.isFinite)) fail('接縫量測不是有限數值。');
    samples.push({at,distance,normalAngle,curvatureError});
  }
  return samples;
}

function parallelBlend(rc,points,seams,continuity,tolerance,keep) {
  const [first,second] = seams;
  const i = first.index;
  const p = first.start, q = points[(i+3)%4];
  const span = subtract(first.end,p);
  const opposite = subtract(points[(i+2)%4],q);
  if (Math.hypot(...subtract(span,opposite))>tolerance || (second && second.index !== (i+2)%4)) {
    fail('兩個轉接邊須等長、平行，且來源面分別位在相對邊。');
  }
  const direction = normalized(span,'Seam');
  const chord = subtract(q,p);
  if (Math.abs(dot(chord,direction))>tolerance || Math.hypot(...chord)<tolerance*10) {
    fail('轉接截面必須垂直於共用直邊，且兩邊不能重合。');
  }
  const section = (face,origin) => boundaryJet(rc.getOC(),face,origin.map((x,j)=>x+span[j]/2),direction);
  const left = section(first.face,p);
  const right = second ? section(second.face,q) : {...left,curvature:0};
  const degree = continuity==='G2'?5:3;
  const controls = (origin,jet,sign)=>{
    const projected = dot(jet.transverse,chord);
    if (Math.abs(projected)<tolerance*10) fail('轉接截面在共邊處無法建立穩定切向。');
    const increment = jet.transverse.map(x=>sign*x*projected/degree);
    const side = [origin,origin.map((x,j)=>x+increment[j])];
    if (degree===5) side.push(origin.map((x,j)=>x+2*increment[j]+jet.normal[j]*jet.curvature*projected**2/20));
    return side;
  };
  const curve = keep(rc.makeBezierCurve([...controls(p,left,1),...controls(q,right,-1).reverse()]));
  const vector = keep(new rc.Vector(span));
  const oc = rc.getOC();
  const prism = keep(new oc.BRepPrimAPI_MakePrism_1(curve.wrapped,vector.wrapped,false,true));
  if (!prism.IsDone()) fail('轉接面建構失敗。');
  return rc.cast(prism.Shape());
}

export function formcadSurfaceGeometry(rc, shape) {
  const oc = rc.getOC();
  const count = (kind) => {
    let count = 0;
    for (const element of rc.iterTopo(shape.wrapped, kind)) { count++; element.delete(); }
    return count;
  };
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
  let brepValid;
  try { brepValid = analyzer.IsValid_2(); } finally { analyzer.delete(); }
  const surfaceArea = rc.measureArea(shape);
  const solidCount = count('solid');
  const bounds = shape.boundingBox;
  const properties = new oc.GProp_GProps_1();
  let centerOfArea;
  try {
    oc.BRepGProp.SurfaceProperties_2(shape.wrapped, properties, 1e-7, true);
    const point = properties.CentreOfMass();
    try { centerOfArea = [point.X(), point.Y(), point.Z()]; } finally { point.delete(); }
  } finally { properties.delete(); }
  try {
    return {
      kind: 'surface', solidCount, volume: null, surfaceArea, centerOfMass: null, centerOfArea,
      shellCount: count('shell'), faceCount: count('face'), edgeCount: count('edge'), vertexCount: count('vertex'),
      bounds: bounds.bounds, brepValid, closed: oc.BRep_Tool.IsClosed_1(shape.wrapped),
      valid: brepValid && solidCount === 0 && surfaceArea > 1e-8 && (shape instanceof rc.Face || shape instanceof rc.Shell),
    };
  } finally { bounds.delete(); }
}

export function buildFormcadSurface(rc, feature, { evaluate = Number, getSource } = {}) {
  assertFormcadSurfaceFeature(feature);
  const oc = rc.getOC();
  const data = feature.surface;
  const number = (value, label, min = -1e6, max = 1e6) => {
    const result = evaluate(value);
    if (!Number.isFinite(result) || result < min || result > max) fail(label + ' must be within [' + min + ', ' + max + '].');
    return result;
  };
  const point = (value, label) => value.map((entry, index) => number(entry, label + '[' + index + ']'));
  const dimension = (value, label) => number(value, label, 1e-5, 1e5);
  const temporary = [];
  const keep = (value) => { temporary.push(value); return value; };
  const profileWire = (shape, origin, normal, xDirection) => {
    const z = normalized(normal, 'Section normal');
    const x = normalized(subtract(xDirection, z.map((entry) => entry * dot(xDirection, z))), 'Section X direction');
    const y = cross(z, x);
    if (shape.kind === 'circle') {
      const edge = keep(rc.makeCircle(dimension(shape.radius, 'Circle radius'), origin, z));
      return keep(rc.assembleWire([edge]));
    }
    const w = dimension(shape.width, 'Rectangle width') / 2;
    const h = dimension(shape.height, 'Rectangle height') / 2;
    const points = [[-w,-h],[w,-h],[w,h],[-w,h]].map(([u,v]) => origin.map((entry,i) => entry + u*x[i] + v*y[i]));
    const edges = points.map((entry,index) => keep(rc.makeLine(entry, points[(index+1)%4])));
    return keep(rc.assembleWire(edges));
  };
  const sectionWire = (entry) => profileWire(entry.profile, point(entry.origin, 'Origin'), point(entry.normal, 'Normal'), point(entry.xDirection, 'X direction'));
  const sources = () => formcadSurfaceSourceIds(feature).map((id) => {
    const source = getSource?.(id);
    if (!source?.shape || source.error || source.body?.kind !== 'surface') fail('Source body ' + id + ' is not a current valid surface.');
    return keep(rc.deserializeShape(source.shape.serialize()));
  });
  const sewn = (inputs, tolerance) => {
    const builder = keep(new oc.BRepBuilderAPI_Sewing(tolerance, true, true, true, false));
    inputs.forEach((shape) => builder.Add(shape.wrapped));
    const progress = keep(new oc.Message_ProgressRange_1());
    builder.Perform(progress);
    const shape = rc.cast(builder.SewedShape());
    if (!(shape instanceof rc.Face || shape instanceof rc.Shell)) { shape.delete(); fail('Sewing requires one connected surface; disconnected or non-manifold results are rejected.'); }
    return shape;
  };
  let result;
  try {
    if (feature.operation === 'plane') {
      result = rc.makeFace(sectionWire(data.section));
    } else if (feature.operation === 'boundary') {
      const points = data.points.map((entry) => point(entry, 'Boundary point'));
      const tolerance = number(data.tolerance, 'Boundary tolerance', 1e-7, 1e-2);
      const edges = points.map((entry, index) => {
        const end = points[(index + 1) % points.length];
        if (Math.hypot(...subtract(entry, end)) <= tolerance * 10) fail('Adjacent boundary points must be distinct and farther apart than the geometric tolerance.');
        return keep(rc.makeLine(entry, end));
      });
      const wire = keep(rc.assembleWire(edges));
      const checker = keep(new oc.BRepCheck_Analyzer(wire.wrapped, true, false));
      if (!checker.IsValid_2()) fail('Boundary edges must form one valid closed wire.');
      const degree = data.continuity === 'G2' ? 4 : 3;
      const builder = keep(new oc.BRepOffsetAPI_MakeFilling(degree, 20, 3, false, tolerance, tolerance, 0.01, 0.1, 8, 12));
      const seams = [];
      if (data.continuity) {
        for (const shape of sources()) {
          const supports = shape instanceof rc.Face ? [shape] : shape.faces.map(keep);
          const candidates = [];
          for (const face of supports) {
            for (const edge of face.edges.map(keep)) {
              if (edge.geomType !== 'LINE') continue;
              const a = keep(edge.startPoint).toTuple(), b = keep(edge.endPoint).toTuple();
              const near = (p,q)=>Math.hypot(...subtract(p,q))<=tolerance;
              points.forEach((start,index)=>{
                const end = points[(index+1)%points.length];
                if ((near(a,start) && near(b,end)) || (near(a,end) && near(b,start))) candidates.push({face,edge,index,start,end});
              });
            }
          }
          if (candidates.length!==1 || seams.some(seam=>seam.index===candidates[0].index)) fail('每個連續性來源必須唯一對應一條完整的直線邊。');
          seams.push(candidates[0]);
        }
      }
      if (data.blend) result = parallelBlend(rc,points,seams,data.continuity,tolerance,keep);
      else {
        edges.forEach((edge,index)=>{
          const seam=seams.find(s=>s.index===index);
          if (seam) builder.Add_2(seam.edge.wrapped,seam.face.wrapped,oc.GeomAbs_Shape.GeomAbs_C1,true);
          else builder.Add_1(edge.wrapped,oc.GeomAbs_Shape.GeomAbs_C0,true);
        });
        builder.Build(keep(new oc.Message_ProgressRange_1()));
        if (!builder.IsDone() || !Number.isFinite(builder.G0Error_1()) || builder.G0Error_1() > tolerance) fail('The boundary surface could not meet the requested positional tolerance.');
        result = rc.cast(builder.Shape());
      }
      for (const seam of seams) {
        const samples = measureSurfaceSeam(rc,seam.face,result,seam.start,seam.end);
        if (samples.some(sample=>sample.distance>tolerance || sample.normalAngle>0.01
            || (data.continuity==='G2' && sample.curvatureError>1e-4))) fail('接縫位置、法向或曲率未達所選連續性容差。');
      }
    } else if (['trim', 'extend'].includes(feature.operation)) {
      const [input] = sources();
      const faces = input instanceof rc.Face ? [input] : input.faces.map(keep);
      if (faces.length !== 1) fail('Trim and extend require a single surface face, not a multi-face shell.');
      const [source] = faces;
      const tolerance = number(data.tolerance, 'Surface tolerance', 1e-9, 1e-2);
      const contours = data.contours?.map(ring=>contourWire(rc,source,ring.map(at=>at.map(v=>number(v,'UV',-100,101))),keep));
      if (contours) checkContourRings(contours.map(item=>item.polygon));
      const us = contours?.[0].polygon.map(at=>at[0]), vs = contours?.[0].polygon.map(at=>at[1]);
      const bounds = contours ? [Math.min(...us),Math.max(...us),Math.min(...vs),Math.max(...vs)]
        : data.bounds.map((entry) => number(entry, 'Normalized surface bound', -100, 101));
      const [u0, u1, v0, v1] = bounds;
      if (!(u1 - u0 > 1e-6 && v1 - v0 > 1e-6)) fail('Surface bounds must increase in both directions.');
      const trimming = feature.operation === 'trim';
      if (trimming && !(u0 >= 0 && u1 <= 1 && v0 >= 0 && v1 <= 1 && (contours || u0 > 0 || u1 < 1 || v0 > 0 || v1 < 1))) fail('Trim bounds must reduce the current surface within 0 to 1.');
      if (!trimming && !(u0 <= 0 && u1 >= 1 && v0 <= 0 && v1 >= 1 && (u0 < 0 || u1 > 1 || v0 < 0 || v1 > 1))) fail('Extend bounds must contain and enlarge the current surface.');
      const adaptor = keep(new oc.BRepAdaptor_Surface_2(source.wrapped, true));
      const type = adaptor.GetType();
      if (!trimming && ![oc.GeomAbs_SurfaceType.GeomAbs_Plane, oc.GeomAbs_SurfaceType.GeomAbs_Cylinder].includes(type)) fail('延伸須使用平面或圓柱面。');
      const original = source.UVBounds;
      const support = keep(oc.BRep_Tool.Surface_2(source.wrapped));
      const patch = (limits) => {
        const builder = keep(new oc.BRepBuilderAPI_MakeFace_14(support, ...limits, tolerance));
        if (!builder.IsDone()) fail('The surface bounds are outside the supported geometric domain.');
        return rc.cast(builder.Face());
      };
      const area = rc.measureArea(source);
      const uSpan = original.uMax - original.uMin;
      const vSpan = original.vMax - original.vMin;
      const next = [original.uMin + u0 * uSpan, original.uMin + u1 * uSpan, original.vMin + v0 * vSpan, original.vMin + v1 * vSpan];
      if (adaptor.IsUPeriodic() && next[1] - next[0] > adaptor.UPeriod() + 1e-9) fail('A periodic surface cannot be extended past one full period.');
      if (adaptor.IsVPeriodic() && next[3] - next[2] > adaptor.VPeriod() + 1e-9) fail('A periodic surface cannot be extended past one full period.');
      const outer = contours ? keep(rc.makeNewFaceWithinFace(source,contours[0].wire)) : keep(patch(next));
      const holes = (contours?.slice(1) || []).map(item=>item.wire);
      if (!trimming) holes.push(...source.clone().innerWires().map(keep));
      const candidate = holes.length ? keep(rc.addHolesInFace(outer,holes)) : outer;
      const valid = keep(new oc.BRepCheck_Analyzer(candidate.wrapped,true,false));
      if (!valid.IsValid_2()) fail('輪廓不能自交，內孔必須各自位於外框內。');
      const common = clippedPatch(rc,source,candidate,keep);
      const epsilon = Math.max(1e-6,area*1e-8);
      if (trimming && rc.measureArea(common) >= area-epsilon) fail('修剪必須減少原曲面面積。');
      if (!trimming && (Math.abs(rc.measureArea(common)-area)>epsilon || rc.measureArea(candidate)<=area+epsilon)) fail('延伸後必須包含完整原曲面並增加面積。');
      result = (trimming ? common : candidate).clone();
      if (source.wrapped.Orientation_1().value !== result.wrapped.Orientation_1().value) result.wrapped.Reverse();
    } else if (feature.operation === 'loft') {
      const wires = data.sections.map(sectionWire);
      result = rc.loft(wires, { ruled: data.ruled }, true);
    } else if (feature.operation === 'sweep') {
      const path = data.path.map((entry) => point(entry, 'Sweep path'));
      const edges = path.slice(1).map((entry,index) => {
        if (Math.hypot(...subtract(entry,path[index])) < 1e-5) fail('Consecutive sweep path points must be distinct.');
        return keep(rc.makeLine(path[index],entry));
      });
      const spine = keep(rc.assembleWire(edges));
      const wire = profileWire(data.profile,path[0],subtract(path[1],path[0]),point(data.xDirection,'Sweep X direction'));
      const builder = keep(new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped));
      builder.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner);
      builder.Add_1(wire.wrapped,false,true);
      builder.Build(keep(new oc.Message_ProgressRange_1()));
      if (!builder.IsDone()) fail('OCCT could not build this surface sweep.');
      result = rc.cast(builder.Shape());
    } else if (feature.operation === 'offset') {
      const [source] = sources();
      const distance = number(data.distance,'Offset distance');
      if (Math.abs(distance) < 1e-5) fail('Offset distance must be nonzero.');
      const tolerance = number(data.tolerance,'Offset tolerance',1e-9,1e-2);
      const builder = keep(new oc.BRepOffsetAPI_MakeOffsetShape());
      builder.PerformByJoin(source.wrapped,distance,tolerance,oc.BRepOffset_Mode.BRepOffset_Skin,false,false,oc.GeomAbs_JoinType.GeomAbs_Arc,false,keep(new oc.Message_ProgressRange_1()));
      if (!builder.IsDone()) fail('OCCT rejected this surface offset.');
      result = rc.cast(builder.Shape());
    } else if (feature.operation === 'thicken') {
      const [source] = sources();
      const thickness = number(data.thickness,'Signed thickness',-1e5,1e5);
      if (Math.abs(thickness) < 1e-5) fail('Thickness must be nonzero.');
      const builder = keep(new oc.BRepOffsetAPI_MakeThickSolid());
      builder.MakeThickSolidBySimple(source.wrapped,thickness);
      if (!builder.IsDone()) fail('OCCT rejected this surface thickening.');
      result = rc.cast(builder.Shape());
    } else {
      const shell = sewn(sources(),number(data.tolerance,'Sewing tolerance',1e-9,1e-2));
      if (feature.operation === 'sew') result = shell;
      else {
        keep(shell);
        if (!(shell instanceof rc.Shell) || !oc.BRep_Tool.IsClosed_1(shell.wrapped)) fail('Solidify requires a closed sewn shell; open boundary edges remain.');
        result = rc.makeSolid([shell]);
      }
    }
    if (solidOperations.has(feature.operation)) {
      if (!(result instanceof rc.Solid) || !oc.BRepLib.OrientClosedSolid(result.wrapped)) fail('The operation did not produce one orientable closed solid.');
      const analyzer = new oc.BRepCheck_Analyzer(result.wrapped,true,false);
      let valid;
      try { valid = analyzer.IsValid_2(); } finally { analyzer.delete(); }
      if (!valid || !(rc.measureVolume(result) > 1e-8)) fail('The operation did not produce one valid positive-volume solid.');
    } else if (!formcadSurfaceGeometry(rc,result).valid) fail('The operation did not produce a valid connected surface.');
    const outcome = result; result = null; return outcome;
  } finally {
    dispose(result);
    for (const entry of temporary.reverse()) dispose(entry);
  }
}
