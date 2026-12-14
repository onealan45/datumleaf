export function drillPointHeight(radius, point) {
  if (!Number.isFinite(radius) || radius <= 1e-6) throw new Error('鑽尖需要有效孔半徑。');
  if (!point || !['angle','depth'].includes(point.mode) || Object.keys(point).some(key=>!['mode','value'].includes(key))) {
    throw new Error('鑽尖必須指定頂角或深度。');
  }
  const value=point.value;
  if (!Number.isFinite(value) || value<=0 || (point.mode==='angle' && value>=180)) throw new Error('鑽尖頂角須介於 0° 和 180° 之間，深度須大於零。');
  const height=point.mode==='angle' ? radius/Math.tan(value*Math.PI/360) : value;
  if (!(height>1e-6 && height<=1e6)) throw new Error('鑽尖軸向深度超出範圍。');
  return height;
}

export function assertDrillPoint(feature) {
  const point=feature.extensions?.drillPoint;
  if (point===undefined) return;
  const shapes=feature.sketch?.shapes;
  if (feature.type!=='cut' || feature.through || feature.symmetric || feature.pattern || feature.sketchId
      || feature.extensions?.holeWizard || !shapes?.length || shapes.some(shape=>shape.kind!=='circle')) {
    throw new Error('鑽尖只適用於非陣列、非貫穿的圓形伸長除料，可在同一草圖指定多個圓。');
  }
  drillPointHeight(1,point);
}

export function drillTool(rc,circles,feature,plane,inward,depth) {
  assertDrillPoint(feature);
  const tools=[], names=[];
  let complete=false;
  let volume=0;
  try {
    for (const {id,center2,radius} of circles) {
      const tip=drillPointHeight(radius,feature.extensions.drillPoint);
      const center=plane.toWorldCoords(center2);
      let tool;
      try {
        tool=rc.draw([0,0]).lineTo([radius,0]).lineTo([radius,depth]).lineTo([0,depth+tip])
          .close().sketchOnPlane('XZ').revolve([0,0,1]);
        const axis=[-inward[1],inward[0],0];
        if (Math.hypot(...axis)>1e-10) tool=tool.rotate(Math.atan2(Math.hypot(...axis),inward[2])*180/Math.PI,[0,0,0],axis);
        else if (inward[2]<0) tool=tool.rotate(180,[0,0,0],[1,0,0]);
        tool=tool.translate(center.toTuple());
        tools.push(tool);
      } finally { center.delete(); }
      const faces=tool.faces;
      try {
        for (const [kind,role] of [['PLANE','entry'],['CYLINDRE','side'],['CONE','point']]) {
          const matches=faces.filter(face=>face.geomType===kind);
          if (matches.length!==1) throw new Error('圓孔與鑽尖未形成唯一可識別的實體。');
          names.push({name:'F'+feature.id+':'+role+':'+id,face:matches[0].clone()});
        }
      } finally { faces.forEach(face=>face.delete()); }
      volume+=Math.PI*radius*radius*(depth+tip/3);
    }
    const shape=tools.length===1?tools[0]:rc.makeCompound(tools);
    complete=true;
    return {shape,names,volume,diagnostics:[]};
  } finally {
    if (!complete) {
      names.forEach(entry=>entry.face.delete());
      tools.forEach(tool=>tool.delete());
    }
  }
}
