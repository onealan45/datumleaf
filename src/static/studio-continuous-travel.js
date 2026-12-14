import {
  rotateAround, studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix,
} from './studio-v5-assembly.js';
import { studioTravelDrivers, feedTravelAxes } from './studio-assembly-drag.js';

const margin = 2e-6;
const axes = [0, 1, 2];
const lerp = (a, b, t) => t === 1 ? b : a + (b - a) * t;
const at = (axis, t) => lerp(axis.start, axis.end, t);
const radians = degrees => degrees * Math.PI / 180;

export function travelDelta(axis, offset) {
  if (axis.feed) {
    const translation = studioV5TranslationMatrix(axis.direction.map(x => x * offset * axis.feed.mm));
    return studioV5MultiplyMatrices(translation, rotateAround(studioV5RotationMatrix(axis.direction, offset * axis.feed.degrees), axis.origin));
  }
  return axis.unit === 'mm' ? studioV5TranslationMatrix(axis.direction.map(x => x * offset))
    : rotateAround(studioV5RotationMatrix(axis.direction, offset), axis.origin);
}

export function continuousMotion(solution, travel) {
  const { assembly } = solution;
  const drivers = studioTravelDrivers(assembly);
  const motion = [travel, ...(travel.secondary ? [travel.secondary] : [])].flatMap(spec => {
    const driver = drivers.find(entry => entry.mateId === spec.mateId);
    if (!driver || driver.relative) throw new Error('連續檢查需要固定軸配合。 / Continuous travel requires a fixed axis.');
    if (![spec.start, spec.end, spec.end - spec.start].every(Number.isFinite) || spec.start === spec.end) throw new Error('Invalid travel range.');
    const axes = feedTravelAxes(assembly, driver, spec.start, spec.end);
    if (axes) {
      if (travel.secondary) throw new Error('同步進給會帶動整組零件，請勿另選第二軸。');
      return axes.map(axis => ({ ...axis, initial: solution.transforms.get(axis.occurrenceId) }));
    }
    const { origin, direction } = solution.motionAxes.get(driver.mateId)[driver.anchorIndex];
    return { ...driver, origin, direction, start: spec.start, end: spec.end, initial: solution.transforms.get(driver.occurrenceId) };
  });
  const driven = new Set(motion.map(axis => axis.occurrenceId));
  if (driven.size !== motion.length) throw new Error('同步軸必須驅動不同零件。 / Select distinct driven components.');
  if (solution.errors.length || solution.usedLastValid || assembly.extensions?.assemblyFeatures?.features?.some(f => !f.suppressed)) {
    throw new Error('無法證明剛體行程。 / Current geometry cannot be certified as rigid.');
  }
  const slides = new Set(motion.filter(axis => axis.unit === 'mm').map(axis => axis.occurrenceId));
  const fixed = new Set(assembly.occurrences.filter(item => item.fixed).map(item => item.id));
  for (const mate of assembly.mates) if (!mate.suppressed && mate.kind === 'fixed') fixed.add(mate.occurrenceIds[0]);
  for (const mate of assembly.mates) {
    if (mate.suppressed || !mate.occurrenceIds.some(id => driven.has(id)) || motion.some(axis => axis.mateId === mate.id)) continue;
    if (!motion.some(axis => axis.feed) && ['limit-distance', 'linear-coupler', 'distance'].includes(mate.kind)
        && mate.occurrenceIds.every(id => slides.has(id) || fixed.has(id))) continue;
    throw new Error('無法界定連動範圍，請改用抽樣。 / Unbounded linkage, use samples. · ' + mate.name);
  }
  return motion;
}

export function travelPlacements(motion, t) {
  return motion.map(axis => {
    const offset = at(axis, t);
    return { id: axis.occurrenceId, matrix: studioV5MultiplyMatrices(travelDelta(axis, offset), axis.initial),
      ...(axis.feed ? { feedStep: { mateId: axis.mateId, distance: offset * axis.feed.mm,
        angle: offset * axis.feed.degrees, rotationOnly: axis.feed.rotationOnly } } : {}) };
  });
}

function motionBounds({ bounds, axis }) {
  if (bounds?.length !== 2 || bounds.some(p => p?.length !== 3 || !p.every(Number.isFinite))
      || axes.some(i => bounds[0][i] > bounds[1][i])) throw new Error('Invalid solid bounds.');
  if (!axis) return { bounds, speed: 0 };
  const span = Math.abs(axis.end - axis.start);
  if (axis.feed) {
    const radius = Math.hypot(...axes.map(i => Math.max(...bounds.map(p => Math.abs(p[i] - axis.origin[i])))));
    const distance = Math.max(Math.abs(axis.start), Math.abs(axis.end)) * Math.abs(axis.feed.mm);
    return { speed: span * (Math.abs(axis.feed.mm) + radius * radians(Math.abs(axis.feed.degrees))),
      bounds: [-1, 1].map(sign => axis.origin.map(x => x + sign * (radius + distance))) };
  }
  if (axis.unit === 'mm') {
    return { speed: span * Math.hypot(...axis.direction), bounds: bounds.map((corner, side) => corner.map((x, i) =>
      x + (side ? Math.max : Math.min)(axis.start * axis.direction[i], axis.end * axis.direction[i]))) };
  }
  const radius = Math.hypot(...axes.map(i => Math.max(...bounds.map(p => Math.abs(p[i] - axis.origin[i])))));
  return { speed: radius * radians(span), bounds: [-radius, radius].map(r => axis.origin.map(x => x + r)) };
}

export function inspectContinuousTravel({ motion, solids, inspect, maxChecks = 257, timeoutMs = 18000 }) {
  const startTime = performance.now();
  const [driver] = motion;
  const samples = new Map();
  const result = (state, range, witness, reason) => ({
    state, interval: range?.map(t => at(driver, t)), reason,
    witness: witness ? { offset: witness.offset, placements: travelPlacements(motion, witness.t) } : null,
    samples: Array.from(samples.values()).sort((a, b) => a.t - b.t),
  });
  let covered = 0;
  const collision = reason => {
    const rows = Array.from(samples.values()).filter(row => row.state !== 'clearance').sort((l, r) => l.t - r.t);
    if (!rows.length) return result('unknown', [covered, 1], null, reason);
    const state = rows.some(row => row.state === 'interference') ? 'interference' : 'contact';
    return result(state, [covered, rows[0].t], rows[0], reason);
  };
  const sample = t => {
    if (samples.has(t)) return samples.get(t);
    if (samples.size >= maxChecks || performance.now() - startTime >= timeoutMs) throw new Error('已達檢查上限。 / Inspection budget exhausted.');
    const data = inspect(t);
    if (!Number.isFinite(data.minimumClearanceMm) || data.minimumClearanceMm < 0
      || !Number.isFinite(data.interferenceVolumeMm3) || data.interferenceVolumeMm3 < 0
      || !['clearance', 'interference', 'contact'].includes(data.state)
      || (data.state === 'clearance' && (data.interferenceVolumeMm3 > 0 || data.minimumClearanceMm <= 0))) {
      throw new Error('Invalid exact pair result.');
    }
    const row = { ...data, t, offset: at(driver, t), secondaryOffset: motion[1] && at(motion[1], t) };
    samples.set(t, row);
    return row;
  };
  try {
    const [a, b] = solids.map(motionBounds);
    const speed = (a.speed + b.speed) * (1 + 1e-10);
    if (!Number.isFinite(speed) || ![...a.bounds.flat(), ...b.bounds.flat()].every(Number.isFinite)) throw new Error('Non-finite swept bounds.');
    const first = sample(0);
    if (first.state === 'interference') return result(first.state, [0, 0], first);
    const last = sample(1);
    const separated = axes.some(i => a.bounds[1][i] + margin < b.bounds[0][i] || b.bounds[1][i] + margin < a.bounds[0][i]);
    if (separated && first.state === 'clearance' && last.state === 'clearance') return result('clearance');
    const safe = (row, span) => row.state === 'clearance' && row.minimumClearanceMm > speed * span + margin;
    function visit(left, right, depth) {
      const span = right.t - left.t;
      if (left.state === 'clearance' && right.state === 'clearance' && (safe(left, span) || safe(right, span))) {
        covered = right.t;
        return;
      }
      if (span * speed <= 1e-4 && right.state !== 'clearance') return collision();
      const middle = sample((left.t + right.t) / 2);
      if (left.state === 'clearance' && right.state === 'clearance' && safe(middle, span / 2)) {
        covered = right.t;
        return;
      }
      if (left.state !== 'clearance' || span * speed <= 1e-5 || depth >= 44) {
        return collision('細分已達精度界限。 / Refinement reached its precision limit.');
      }
      return visit(left, middle, depth + 1) || visit(middle, right, depth + 1);
    }
    return visit(first, last, 0) || result('clearance');
  } catch (cause) {
    return collision(String(cause.message || cause));
  }
}
