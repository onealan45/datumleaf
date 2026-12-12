import { createStudioDrawingBookPages, studioDrawingPageVectors } from './studio-drawing-pdf.js';

export const STUDIO_DRAWING_SHEET_DXF_SCHEMA = 'datumleaf.drawing-sheet-dxf/v1';
const PT_TO_MM = 25.4 / 72;
const MAX_ENTITIES = 100000;
const MAX_BYTES = 16 * 1024 * 1024;
const LINEWEIGHTS = [0,5,9,13,15,18,20,25,30,35,40,50,53,60,70,80,90,100,106,120,140,158,200,211];
const identityKnots = [0,0,0,0,1,1,1,1];
const PAGE_VECTOR_TOLERANCE_MM = 0.001;

function fail(message) {
  const error = new Error(message);
  error.code = 'DRAWING_SHEET_DXF_INVALID';
  throw error;
}
function number(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1e9) fail('The sheet contains an invalid DXF coordinate.');
  return String(Math.round(value * 1e9) / 1e9);
}
function same(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8; }
function loopsFrom(commands) {
  const tokens = commands.join(' ').split(/\s+/u).filter(Boolean);
  const loops = [];
  let loop, current, index = 0;
  const point = () => [Number(tokens[index++]) * PT_TO_MM, Number(tokens[index++]) * PT_TO_MM];
  const line = end => { if (!same(current, end)) loop.edges.push({ kind: 'line', points: [current, end] }); current = end; };
  while (index < tokens.length) {
    const command = tokens[index++];
    if (command === 'M') {
      current = point(); loop = { start: current, edges: [], closed: false }; loops.push(loop);
    } else {
      if (!loop) fail('A drawing path has no starting point.');
      if (command === 'L') line(point());
      else if (command === 'C') {
        const first = point(), second = point(), end = point();
        loop.edges.push({ kind: 'cubic', points: [current, first, second, end] }); current = end;
      } else if (command === 'h') line([current[0] + Number(tokens[index++]) * PT_TO_MM, current[1]]);
      else if (command === 'v') line([current[0], current[1] + Number(tokens[index++]) * PT_TO_MM]);
      else if (command === 'Z') { line(loop.start); loop.closed = true; }
      else fail('A drawing path uses an unsupported DXF vector command.');
    }
  }
  for (const entry of loops) for (const edge of entry.edges) for (const p of edge.points) p.forEach(number);
  return loops.filter(entry => entry.edges.length);
}
function closedLoops(commands) {
  const loops = loopsFrom(commands);
  for (const loop of loops) {
    const end = loop.edges.at(-1).points.at(-1);
    if (!same(end, loop.start)) loop.edges.push({ kind: 'line', points: [end, loop.start] });
    loop.closed = true;
  }
  return loops;
}
function color(value) {
  const rgb = /^rgb\(([\d.]+),([\d.]+),([\d.]+)\)$/u.exec(value);
  if (!rgb) fail('The sheet contains an unsupported DXF colour.');
  const channels = rgb.slice(1).map(value => Math.round(Number(value)));
  if (channels.some(value => value < 0 || value > 255)) fail('The sheet colour is outside RGB.');
  return channels[0] * 65536 + channels[1] * 256 + channels[2];
}
function textValue(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value)) fail('DXF text must be a printable single line.');
  return value.replace(/\\/gu, '\\U+005C').replace(/%/gu, '%%%');
}

function serialize(page, items, manifest) {
  const entities = [], patterns = new Map(), clipped = new Map();
  const pushEntity = entry => { entities.push(entry); if (entities.length > MAX_ENTITIES) fail('DXF sheet exceeds the 100,000 entity limit.'); };
  const patternName = item => {
    if (item.phase !== 0) fail('The sheet uses a nonzero dash phase that cannot be transferred faithfully.');
    if (!item.dash.length) return 'CONTINUOUS';
    const key = JSON.stringify(item.dash);
    if (!patterns.has(key)) patterns.set(key, { name: 'DL-DASH-' + (patterns.size + 1),
      values: (item.dash.length % 2 ? [...item.dash,...item.dash] : item.dash).map((length, index) => length * PT_TO_MM * (index % 2 ? -1 : 1)) });
    return patterns.get(key).name;
  };
  for (const item of items) {
    if (item.clips.length) {
      if (item.kind !== 'path' || item.clips.length !== 1 || item.clips[0].rule !== 'evenodd' || item.fill || !item.stroke) {
        fail('The sheet has unsupported nested or text clipping; DXF export was stopped.');
      }
      const loop = loopsFrom(item.commands);
      if (loop.length !== 1 || loop[0].edges.length !== 1 || loop[0].edges[0].kind !== 'line') fail('Clipped sheet vectors must be section hatch lines.');
      const key = item.clips[0].id;
      let hatch = clipped.get(key);
      const style = JSON.stringify([item.stroke,item.width,item.dash,item.phase]);
      if (!hatch) {
        hatch = { kind: 'hatch', loops: closedLoops(item.clips[0].commands), lines: [], item, style, pattern: patternName(item) };
        clipped.set(key, hatch); pushEntity(hatch);
      }
      if (hatch.style !== style) fail('A section hatch changes style inside one clipping region.');
      hatch.lines.push(loop[0].edges[0].points);
    } else if (item.kind === 'text') {
      pushEntity({ kind: 'text', item });
    } else {
      const loops = loopsFrom(item.commands);
      if (item.fill) {
        if (!item.evenOdd && loops.length > 1) fail('DXF cannot reinterpret a compound nonzero-winding fill.');
        pushEntity({ kind: 'fill', loops: closedLoops(item.commands), item });
      }
      if (item.stroke) for (const loop of loops) pushEntity({ kind: 'curve', loop, item, pattern: patternName(item) });
    }
  }
  if (!entities.length) fail('DXF sheet contains no drawable entities.');
  let serial = 256;
  const handle = () => (++serial).toString(16).toUpperCase();
  const tableIds = { line: handle(), layer: handle(), style: handle(), blocks: handle() };
  const modelId = handle(), paperId = handle();
  const tables = [], blocks = [], body = [];
  const put = (target, code, value) => target.push(String(code), typeof value === 'number' ? number(value) : String(value));
  const table = (name, id, count, entries) => {
    put(tables,0,'TABLE'); put(tables,2,name); put(tables,5,id); put(tables,330,'0'); put(tables,100,'AcDbSymbolTable'); put(tables,70,count);
    entries(); put(tables,0,'ENDTAB');
  };
  table('LTYPE', tableIds.line, patterns.size + 3, () => {
    for (const entry of [{ name:'ByBlock',values:[] }, { name:'ByLayer',values:[] }, { name:'CONTINUOUS',values:[] }, ...patterns.values()]) {
      put(tables,0,'LTYPE'); put(tables,5,handle()); put(tables,330,tableIds.line); put(tables,100,'AcDbSymbolTableRecord'); put(tables,100,'AcDbLinetypeTableRecord');
      put(tables,2,entry.name); put(tables,70,0); put(tables,3,entry.name); put(tables,72,65); put(tables,73,entry.values.length);
      put(tables,40,entry.values.reduce((total,value) => total + Math.abs(value),0));
      for (const value of entry.values) { put(tables,49,value); put(tables,74,0); }
    }
  });
  table('LAYER', tableIds.layer, 2, () => {
    for (const name of ['0','DRAWING']) {
      put(tables,0,'LAYER'); put(tables,5,handle()); put(tables,330,tableIds.layer); put(tables,100,'AcDbSymbolTableRecord'); put(tables,100,'AcDbLayerTableRecord');
      put(tables,2,name); put(tables,70,0); put(tables,62,7); put(tables,6,'CONTINUOUS'); put(tables,370,-3);
    }
  });
  table('STYLE', tableIds.style, 1, () => {
    put(tables,0,'STYLE'); put(tables,5,handle()); put(tables,330,tableIds.style); put(tables,100,'AcDbSymbolTableRecord'); put(tables,100,'AcDbTextStyleTableRecord');
    put(tables,2,'DATUMLEAF'); put(tables,70,0); put(tables,40,0); put(tables,41,1); put(tables,50,0); put(tables,71,0); put(tables,42,2.5); put(tables,3,'Arial.ttf'); put(tables,4,'');
  });
  table('BLOCK_RECORD', tableIds.blocks, 2, () => {
    for (const [name,id] of [['*Model_Space',modelId],['*Paper_Space',paperId]]) {
      put(tables,0,'BLOCK_RECORD'); put(tables,5,id); put(tables,330,tableIds.blocks); put(tables,100,'AcDbSymbolTableRecord'); put(tables,100,'AcDbBlockTableRecord');
      put(tables,2,name); put(tables,70,0); put(tables,280,1); put(tables,281,0);
      put(blocks,0,'BLOCK'); put(blocks,5,handle()); put(blocks,330,id); put(blocks,100,'AcDbEntity'); put(blocks,8,'0'); put(blocks,100,'AcDbBlockBegin');
      put(blocks,2,name); put(blocks,70,0); put(blocks,10,0); put(blocks,20,0); put(blocks,30,0); put(blocks,3,name); put(blocks,1,'');
      put(blocks,0,'ENDBLK'); put(blocks,5,handle()); put(blocks,330,id); put(blocks,100,'AcDbEntity'); put(blocks,8,'0'); put(blocks,100,'AcDbBlockEnd');
    }
  });
  const add = (code, value) => put(body,code,value);
  const point = (code, values) => { add(code,values[0]); add(code+10,values[1]); };
  const begin = (type, item, fill = false, pattern = 'CONTINUOUS') => {
    add(0,type); add(5,handle()); add(330,modelId); add(100,'AcDbEntity'); add(8,'DRAWING');
    const rgb = color(fill ? item.fill : item.stroke);
    if (rgb === 0) add(62,7); else add(420,rgb);
    add(6,pattern);
    const width = (item.width ?? 0.5) * PT_TO_MM * 100;
    add(370,LINEWEIGHTS.reduce((best,value) => Math.abs(value-width)<Math.abs(best-width) ? value : best, LINEWEIGHTS[0]));
  };
  const spline = (points, closed) => {
    add(100,'AcDbSpline'); add(210,0); add(220,0); add(230,1); add(70,8 + (closed ? 1 : 0)); add(71,3);
    const count = (points.length - 1) / 3;
    const knots = [0,0,0,0]; for (let i=1;i<count;i++) knots.push(i,i,i); knots.push(count,count,count,count);
    add(72,knots.length); add(73,points.length); add(74,0);
    for (const knot of knots) add(40,knot);
    for (const p of points) { point(10,p); add(30,0); }
  };
  const hatch = entry => {
    begin('HATCH',entry.item,entry.kind === 'fill'); add(100,'AcDbHatch'); point(10,[0,0]); add(30,0); add(210,0); add(220,0); add(230,1);
    add(2,entry.kind === 'fill' ? 'SOLID' : 'DATUMLEAF'); add(70,entry.kind === 'fill' ? 1 : 0); add(71,0); add(91,entry.loops.length);
    for (const loop of entry.loops) {
      add(92,0); add(93,loop.edges.length);
      for (const edge of loop.edges) {
        add(72,edge.kind === 'line' ? 1 : 4);
        if (edge.kind === 'line') { point(10,edge.points[0]); point(11,edge.points[1]); }
        else {
          add(94,3); add(73,0); add(74,0); add(95,8); add(96,4);
          for (const knot of identityKnots) add(40,knot);
          for (const p of edge.points) point(10,p);
          add(97,0);
        }
      }
      add(97,0);
    }
    add(75,0); add(76,entry.kind === 'fill' ? 1 : 2);
    if (entry.kind === 'hatch') {
      if (entry.lines.length < 2) fail('Section hatching must define a complete repeated line pattern.');
      const [a,b] = entry.lines[0], last = entry.lines.at(-1);
      const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
      if (!(length>0)) fail('A section hatch line has zero length.');
      const offset = last[0].map((value,index) => (value-a[index])/(entry.lines.length-1));
      const spacing = (dx*offset[1]-dy*offset[0])/length;
      if (Math.abs(spacing) < PAGE_VECTOR_TOLERANCE_MM) fail('Section hatch spacing is invalid.');
      // PDF serializes points to 0.001 pt. Recover the authored periodic family
      // from its endpoints and require every emitted line to agree within that
      // rounding. One normal CAD hatch family preserves holes and avoids huge
      // artificial repeat periods in receiving CAD renderers.
      entry.lines.forEach((line,index) => line.forEach((p,end) => {
        const expected = [a,b][end].map((value,axis) => value + offset[axis]*index);
        if (Math.hypot(p[0]-expected[0],p[1]-expected[1]) > PAGE_VECTOR_TOLERANCE_MM) fail('Section hatch lines do not form one consistent pattern.');
      }));
      for (const loop of entry.loops) for (const edge of loop.edges) for (const p of edge.points) {
        const along=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length;
        const row=(dx*(p[1]-a[1])-dy*(p[0]-a[0]))/length/spacing;
        if (along < -PAGE_VECTOR_TOLERANCE_MM || along > length+PAGE_VECTOR_TOLERANCE_MM
          || row < -0.001 || row > entry.lines.length-1+0.001) fail('Section hatch lines do not cover their complete clipping region.');
      }
      add(52,0); add(41,1); add(77,0); add(78,1);
      add(53,Math.atan2(dy,dx)*180/Math.PI); add(43,a[0]); add(44,a[1]); add(45,offset[0]); add(46,offset[1]);
      const dash = (entry.item.dash.length % 2 ? [...entry.item.dash,...entry.item.dash] : entry.item.dash);
      add(79,dash.length); dash.forEach((value,index) => add(49,value * PT_TO_MM * (index%2 ? -1 : 1)));
    }
    add(98,0);
  };
  for (const entry of entities) {
    const item = entry.item;
    if (entry.kind === 'hatch' || entry.kind === 'fill') hatch(entry);
    else if (entry.kind === 'text') {
      begin('TEXT',item,true); add(100,'AcDbText'); point(10,[item.x*PT_TO_MM,item.y*PT_TO_MM]); add(30,0);
      add(40,item.fontSize*PT_TO_MM*0.718); add(1,textValue(item.text)); add(50,0); add(41,1); add(51,0); add(7,'DATUMLEAF'); add(71,0); add(72,0); add(100,'AcDbText'); add(73,0);
    } else {
      const loop = entry.loop;
      if (loop.edges.length === 1 && loop.edges[0].kind === 'line') {
        begin('LINE',item,false,entry.pattern); add(100,'AcDbLine'); point(10,loop.edges[0].points[0]); add(30,0); point(11,loop.edges[0].points[1]); add(31,0);
      } else if (loop.edges.every(edge => edge.kind === 'line')) {
        const points = [loop.start,...loop.edges.map(edge => edge.points[1])]; if (loop.closed) points.pop();
        begin('LWPOLYLINE',item,false,entry.pattern); add(100,'AcDbPolyline'); add(90,points.length); add(70,128+(loop.closed?1:0)); points.forEach(p=>point(10,p));
      } else {
        const controls = [loop.start];
        for (const edge of loop.edges) {
          if (edge.kind === 'cubic') controls.push(...edge.points.slice(1));
          else { const [a,b]=edge.points; controls.push([a[0]+(b[0]-a[0])/3,a[1]+(b[1]-a[1])/3],[a[0]+2*(b[0]-a[0])/3,a[1]+2*(b[1]-a[1])/3],b); }
        }
        begin('SPLINE',item,false,entry.pattern); spline(controls,loop.closed);
      }
    }
  }
  const lines = [], header = [];
  const variable = (name, code, value) => { put(header,9,name); put(header,code,value); };
  variable('$ACADVER',1,'AC1027'); variable('$DWGCODEPAGE',3,'ANSI_1252'); variable('$HANDSEED',5,handle());
  variable('$INSUNITS',70,4); variable('$MEASUREMENT',70,1); variable('$LUNITS',70,2); variable('$LTSCALE',40,1); variable('$TEXTSTYLE',7,'DATUMLEAF');
  for (const [name,p] of [['$INSBASE',[0,0]],['$EXTMIN',[0,0]],['$EXTMAX',[page.widthMm,page.heightMm]]]) { put(header,9,name); put(header,10,p[0]); put(header,20,p[1]); put(header,30,0); }
  for (const text of [STUDIO_DRAWING_SHEET_DXF_SCHEMA,'UTF-8; units=paper millimetres; model scale='+manifest.sheet.scaleLabel,
    'active-sheet='+manifest.sheet.sheetId,'Editable CAD associations remain in the .mcad project.']) put(lines,999,text);
  for (const [name,content] of [['HEADER',header],['TABLES',tables],['BLOCKS',blocks],['ENTITIES',body]]) {
    put(lines,0,'SECTION'); put(lines,2,name);
    for (const value of content) lines.push(value);
    put(lines,0,'ENDSEC');
  }
  put(lines,0,'EOF');
  const dxf = lines.join('\n')+'\n';
  if (new TextEncoder().encode(dxf).byteLength > MAX_BYTES) fail('DXF sheet exceeds the 16 MiB output limit.');
  return { dxf, counts: { entities: entities.length, sectionHatches: clipped.size, linePatterns: patterns.size } };
}

export function createStudioDrawingBookDxf(response, partName, book, standards = null, annotations = null, tables = null, project = null, options = {}) {
  const result = createStudioDrawingBookPages(response,partName,book,standards,annotations,tables,project);
  const sheetId = options.sheetId ?? book.activeSheetId;
  const index = result.manifest.pages.findIndex(page => page.sheetId === sheetId);
  if (index < 0) fail('The requested DXF sheet is not present in the drawing set.');
  const manifest = { schema:STUDIO_DRAWING_SHEET_DXF_SCHEMA,version:'AC1027',encoding:'UTF-8',coordinateUnits:'paper-mm',
    sheet:result.manifest.pages[index],bookPageCount:result.pages.length,exactProjectionEvidence:result.manifest.exactProjectionEvidence,drawingPose:result.manifest.drawingPose };
  const output = serialize(result.pages[index],studioDrawingPageVectors(result.pages[index],index),manifest);
  return { dxf:output.dxf,mediaType:'image/vnd.dxf',manifest:{...manifest,counts:output.counts} };
}
