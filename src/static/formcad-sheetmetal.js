import { studioSheetMetalFlatPatternSketch, studioV5RootPart } from './studio-v5-runtime-document.js';
import { createStudioSketchDxf } from './studio-drawing-dxf.js';

// The base profile is the inside tangent boundary; flangeLength is the straight
// leg after the bend. A bend center is halfway along its developed neutral arc.
export function createFlatPatternWithBendLines(project, flatFeatureId) {
  const { sketch, plan, recipe } = studioSheetMetalFlatPatternSketch(project, flatFeatureId);
  const part = studioV5RootPart(project);
  const bendLines = [];
  const bends = [];
  for (const developed of plan.developed) {
    const feature = part.features.find((entry) => entry.id === developed.featureId);
    const bend = feature?.extensions?.sheetMetal;
    if (!bend || bend.kind !== 'edge-flange' || !Number.isFinite(bend.bendAllowance) || bend.bendAllowance <= 0) {
      throw new Error('展開折彎參照已失效，請重建鈑金特徵。');
    }
    const out = plan.entities.find((entry) => entry.id === 'flat:dev:' + developed.segmentIndex + ':out');
    const back = plan.entities.find((entry) => entry.id === 'flat:dev:' + developed.segmentIndex + ':return');
    if (!out || !back) throw new Error('展開外框與折彎特徵不一致。');
    const vector = out.b2.map((value, index) => (value - out.a2[index]) / developed.developedLength);
    const shifted = (point, distance) => point.map((value, index) => value + vector[index] * distance);
    const center = {
      layer: bend.side === 'down' ? 'FC-BEND-DOWN' : 'FC-BEND-UP',
      a: shifted(out.a2, bend.bendAllowance / 2),
      b: shifted(back.b2, bend.bendAllowance / 2),
    };
    bendLines.push(center,
      { layer: 'FC-BEND-TANGENT', a: [...out.a2], b: [...back.b2] },
      { layer: 'FC-BEND-TANGENT', a: shifted(out.a2, bend.bendAllowance), b: shifted(back.b2, bend.bendAllowance) });
    bends.push({
      featureId: feature.id, side: bend.side, angleDegrees: bend.bendAngleDegrees,
      bendAllowanceMm: bend.bendAllowance, bendRadiusMm: bend.bendRadius,
      kFactor: bend.kFactor, straightLegMm: bend.flangeLength,
      developedLengthMm: developed.developedLength,
      effectiveLengthMm: developed.effectiveLength,
      centerLine: center,
    });
  }
  return {
    dxf: createStudioSketchDxf(sketch, { bendLines }),
    plan, recipe, bends, bendLines,
    schema: 'formcad.sheet-metal-flat/v1',
    convention: 'Inside base tangent; straight flange after bend; center at half neutral-axis bend allowance.',
  };
}
