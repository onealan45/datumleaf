// Project units are a display preference. Exact geometry, stored numeric
// dimensions and exchange coordinates use millimetres; angles use degrees.
// Explicit unit expressions (for example, 1 in) normalize at the boundary.
export const STUDIO_CANONICAL_LENGTH_UNIT = 'mm';
export const STUDIO_MILLIMETRES_PER_INCH = 25.4;

export function studioDisplayUnits(project) {
  return project?.units === 'in' ? 'in' : 'mm';
}

export function studioDisplayQuantity(value, canonicalUnit, project) {
  const units = studioDisplayUnits(project);
  const dimensions = { mm: 1, 'mm²': 2, 'mm³': 3, 'kg·mm²': 2 };
  const power = dimensions[canonicalUnit] || 0;
  const scale = units === 'in' && power ? STUDIO_MILLIMETRES_PER_INCH ** power : 1;
  const unit = scale === 1 ? canonicalUnit : canonicalUnit.replace('mm', 'in');
  const convert = item => Array.isArray(item) ? item.map(convert) : Number(item) / scale;
  return { value: convert(value), unit };
}

export function formatStudioQuantity(value, canonicalUnit, project, options = {}) {
  const quantity = studioDisplayQuantity(value, canonicalUnit, project);
  const digits = options.digits ?? (studioDisplayUnits(project) === 'in' && quantity.unit.includes('in') ? 6 : 3);
  const format = item => {
    if (Array.isArray(item)) return item.map(format).join(options.separator || ' × ');
    if (!Number.isFinite(item)) return 'unknown';
    const rounded = item.toFixed(digits);
    return Number(rounded) === 0 ? (0).toFixed(digits) : rounded;
  };
  return format(quantity.value) + (quantity.unit ? ' ' + quantity.unit : '');
}
