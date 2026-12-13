import { canonicalStudioV5Project, prepareStudioV5RuntimeProject, parseStudioV5RuntimeProject, studioV5CanonicalHash } from './studio-v5-runtime-document.js';
import { STUDIO_V5_PROJECT_LIMITS } from './studio-project-v5.js';
import { studioSha256BytesHex } from './studio-sha256.js';
import { solveStudioV5Assembly } from './studio-v5-assembly.js';

export const STUDIO_PROJECT_FILE_FORMAT = 'datumleaf.project-file/v1';
export const STUDIO_DISPLAY_PREVIEW_SCHEMA = 'datumleaf.display-preview/v1';
export const STUDIO_DISPLAY_PREVIEW_LIMITS = Object.freeze({
  decodedBytes: 96 * 1024 * 1024,
  templates: 10_000,
  bodies: 50_000,
});
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const encoder = new TextEncoder();
const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
export const studioDisplaySourceKey = body => body.renderSourceKey || body.sourceKey || body.sourceBodyId || body.bodyId;
const identifier = (value, label, maximum = 4096) => {
  if (typeof value !== 'string' || !value.length || value.length > maximum || /[\u0000-\u001f]/.test(value)) fail('INVALID_DISPLAY_PREVIEW', label + ' is invalid.');
  return value;
};
const digest = async (bytes) => globalThis.crypto?.subtle
  ? [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
  : studioSha256BytesHex(bytes);

function base64(bytes) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x6000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x6000));
  return btoa(text);
}

function decodeBase64(value, expectedBytes) {
  const padding = expectedBytes % 3 === 1 ? '==' : expectedBytes % 3 === 2 ? '=' : '';
  if (typeof value !== 'string' || value.length !== Math.ceil(expectedBytes / 3) * 4
      || /[^A-Za-z0-9+/=]/.test(value) || value.indexOf('=') !== (padding ? value.length - padding.length : -1)
      || (padding && !value.endsWith(padding))) {
    fail('INVALID_DISPLAY_PREVIEW', 'Preview binary encoding or byte count is invalid.');
  }
  const binary = atob(value);
  if (binary.length !== expectedBytes) fail('INVALID_DISPLAY_PREVIEW', 'Preview decoded byte count differs from its declaration.');
  return Uint8Array.from(binary, value => value.charCodeAt(0));
}

function typedBytes(array, type) {
  const values = type === 'float32' ? new Float32Array(array) : new Uint32Array(array);
  const bytes = new Uint8Array(values.buffer);
  if (!littleEndian) for (let index = 0; index < bytes.length; index += 4) bytes.subarray(index, index + 4).reverse();
  return bytes;
}

function typedArray(bytes, type) {
  if (!littleEndian) for (let index = 0; index < bytes.length; index += 4) bytes.subarray(index, index + 4).reverse();
  return type === 'float32' ? new Float32Array(bytes.buffer) : new Uint32Array(bytes.buffer);
}

function consumeBytes(budget, byteLength) {
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength % 4 !== 0
      || byteLength > STUDIO_DISPLAY_PREVIEW_LIMITS.decodedBytes - budget.bytes) {
    fail('DISPLAY_PREVIEW_LIMIT', 'Preview exceeds its decoded geometry budget.');
  }
  budget.bytes += byteLength;
}

function validateMesh(mesh) {
  const { vertices, normals, triangles } = mesh;
  if (!(vertices instanceof Float32Array) || !vertices.length || vertices.length % 3
      || !(normals instanceof Float32Array) || normals.length !== vertices.length
      || !(triangles instanceof Uint32Array) || !triangles.length || triangles.length % 3) {
    fail('INVALID_DISPLAY_PREVIEW', 'Preview typed mesh dimensions are invalid.');
  }
  for (const value of vertices) if (!Number.isFinite(value) || Math.abs(value) > 1e9) fail('INVALID_DISPLAY_PREVIEW', 'Preview contains an invalid vertex.');
  for (const value of normals) if (!Number.isFinite(value) || Math.abs(value) > 1.001) fail('INVALID_DISPLAY_PREVIEW', 'Preview contains an invalid normal.');
  for (const value of triangles) if (value >= vertices.length / 3) fail('INVALID_DISPLAY_PREVIEW', 'Preview triangle refers outside its vertex buffer.');
}

function normalizeBodies(document, source, sourceKeys) {
  if (!Array.isArray(source) || !source.length || source.length > STUDIO_DISPLAY_PREVIEW_LIMITS.bodies) fail('DISPLAY_PREVIEW_LIMIT', 'Preview body count is outside its bounded range.');
  const parts = new Map(document.partDefinitions.map(part => [part.id, part]));
  const occurrences = document.rootDocument.kind === 'assembly'
    ? new Map(solveStudioV5Assembly(document, document.rootDocument.assemblyId, { enumerateOnly: true, previousByAssembly: new Map() })
      .leafOccurrences.map(leaf => [JSON.stringify(leaf.occurrencePath), leaf.definition.partId]))
    : null;
  const ids = new Set();
  return source.map(body => {
    const bodyId = identifier(body.bodyId, 'Body id');
    const sourceKey = identifier(body.sourceKey, 'Render source key');
    if (ids.has(bodyId) || !sourceKeys.has(sourceKey)) fail('INVALID_DISPLAY_PREVIEW', 'Preview body identity or render source is invalid.');
    ids.add(bodyId);
    const partId = identifier(body.partId, 'Part id', 200);
    const sourceBodyId = identifier(body.sourceBodyId, 'Source body id', 200);
    const part = parts.get(partId);
    if (!part?.bodies.some(entry => entry.id === sourceBodyId)) fail('INVALID_DISPLAY_PREVIEW', 'Preview source body is absent from the editable document.');
    const occurrencePath = body.occurrencePath || [];
    if (!Array.isArray(occurrencePath) || occurrencePath.length > STUDIO_V5_PROJECT_LIMITS.assemblyDepth) fail('INVALID_DISPLAY_PREVIEW', 'Preview occurrence path is invalid.');
    occurrencePath.forEach(id => identifier(id, 'Occurrence id', 200));
    if (occurrences ? occurrences.get(JSON.stringify(occurrencePath)) !== partId
      : (occurrencePath.length || document.rootDocument.partId !== partId)) fail('INVALID_DISPLAY_PREVIEW', 'Preview occurrence does not resolve to its part in the editable document.');
    const matrix = body.matrix;
    if (!Array.isArray(matrix) || matrix.length !== 16 || matrix.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9)
        || Math.abs(matrix[3]) > 1e-9 || Math.abs(matrix[7]) > 1e-9 || Math.abs(matrix[11]) > 1e-9 || Math.abs(matrix[15] - 1) > 1e-9) {
      fail('INVALID_DISPLAY_PREVIEW', 'Preview placement is not an affine CAD matrix.');
    }
    const dot = (a, b) => [0, 1, 2].reduce((sum, row) => sum + matrix[a * 4 + row] * matrix[b * 4 + row], 0);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (Math.abs(dot(a, b) - Number(a === b)) > 1e-5) fail('INVALID_DISPLAY_PREVIEW', 'Preview placement is not rigid.');
    const color = body.color ?? 0x93abb7;
    if (!Number.isInteger(color) || color < 0 || color > 0xffffff) fail('INVALID_DISPLAY_PREVIEW', 'Preview color is invalid.');
    return { bodyId, sourceKey, partId, sourceBodyId, occurrencePath: [...occurrencePath],
      bodyName: identifier(body.bodyName || bodyId, 'Body name', 1000), matrix: [...matrix], color,
      visible: body.visible !== false, suppressed: body.suppressed === true };
  });
}

function previewHeader(document, preview) {
  if (preview?.schema !== STUDIO_DISPLAY_PREVIEW_SCHEMA || preview.coordinateSpace !== 'cad-mm-column-major'
      || preview.documentHash !== studioV5CanonicalHash(document)) fail('STALE_DISPLAY_PREVIEW', 'The saved preview does not match this document or display format.');
  if (!Array.isArray(preview.templates) || !preview.templates.length || preview.templates.length > STUDIO_DISPLAY_PREVIEW_LIMITS.templates) fail('DISPLAY_PREVIEW_LIMIT', 'Preview template count is outside its bounded range.');
  return { schema: STUDIO_DISPLAY_PREVIEW_SCHEMA, coordinateSpace: 'cad-mm-column-major', documentHash: preview.documentHash,
    ...(typeof preview.localExactReceipt === 'string' && /^[a-f0-9]{64}$/.test(preview.localExactReceipt) ? { localExactReceipt: preview.localExactReceipt } : {}),
    producer: typeof preview.producer === 'string' ? preview.producer.slice(0, 200) : 'Datumleaf', authoritative: false };
}

export async function encodeStudioDisplayPreview(document, preview) {
  const header = previewHeader(document, preview);
  const budget = { bytes: 0 }, keys = new Set(), templates = [];
  for (const template of preview.templates) {
    const sourceKey = identifier(template.sourceKey, 'Render source key');
    if (keys.has(sourceKey)) fail('INVALID_DISPLAY_PREVIEW', 'Preview repeats a render source.');
    keys.add(sourceKey);
    validateMesh(template);
    const encoded = { sourceKey };
    for (const field of ['vertices', 'normals', 'triangles']) {
      const type = field === 'triangles' ? 'uint32' : 'float32';
      consumeBytes(budget, template[field].byteLength);
      const bytes = typedBytes(template[field], type);
      encoded[field] = { type, byteLength: bytes.byteLength, sha256: await digest(bytes), base64: base64(bytes) };
    }
    templates.push(encoded);
  }
  return { ...header, decodedBytes: budget.bytes, templates, bodies: normalizeBodies(document, preview.bodies, keys) };
}

export async function decodeStudioDisplayPreview(document, preview) {
  const header = previewHeader(document, preview);
  const budget = { bytes: 0 }, keys = new Set(), templates = [];
  for (const template of preview.templates) for (const field of ['vertices', 'normals', 'triangles']) consumeBytes(budget, template?.[field]?.byteLength);
  if (preview.decodedBytes !== budget.bytes) fail('INVALID_DISPLAY_PREVIEW', 'Preview total byte count is invalid.');
  for (const template of preview.templates) {
    const sourceKey = identifier(template.sourceKey, 'Render source key');
    if (keys.has(sourceKey)) fail('INVALID_DISPLAY_PREVIEW', 'Preview repeats a render source.');
    keys.add(sourceKey);
    const decoded = { sourceKey };
    for (const field of ['vertices', 'normals', 'triangles']) {
      const entry = template[field], type = field === 'triangles' ? 'uint32' : 'float32';
      if (entry.type !== type || !/^[a-f0-9]{64}$/.test(entry.sha256)) fail('INVALID_DISPLAY_PREVIEW', 'Preview binary type or digest is invalid.');
      const bytes = decodeBase64(entry.base64, entry.byteLength);
      if (await digest(bytes) !== entry.sha256) fail('DISPLAY_PREVIEW_INTEGRITY', 'Preview geometry failed its SHA-256 integrity check.');
      decoded[field] = typedArray(bytes, type);
    }
    validateMesh(decoded);
    templates.push(decoded);
  }
  return { ...header, decodedBytes: budget.bytes, templates, bodies: normalizeBodies(document, preview.bodies, keys) };
}

export async function encodeStudioProjectFile(project, { preview = null, saveLocalExact = null } = {}) {
  const document = canonicalStudioV5Project(project);
  const warnings = [];
  let encoded = null;
  if (preview) {
    try { encoded = await encodeStudioDisplayPreview(document, preview); }
    catch (error) { warnings.push({ code: error.code || 'INVALID_DISPLAY_PREVIEW', message: String(error.message || error) }); }
  }
  const serialize = () => encoder.encode(JSON.stringify(encoded ? { format: STUDIO_PROJECT_FILE_FORMAT, document, preview: encoded } : document));
  let bytes = serialize();
  if (bytes.byteLength > STUDIO_V5_PROJECT_LIMITS.fileBytes && encoded) {
    warnings.push({ code: 'DISPLAY_PREVIEW_LIMIT', message: 'The project was saved without its optional preview to keep the file within the 160 MiB limit.' });
    encoded = null;
    bytes = encoder.encode(JSON.stringify(document));
  }
  if (bytes.byteLength > STUDIO_V5_PROJECT_LIMITS.fileBytes) fail('LIMIT_FILE_BYTES', 'Project file exceeds the 160 MiB limit.');
  if (encoded && saveLocalExact) {
    const receiptBytes = ',"localExactReceipt":""'.length + 64;
    if (bytes.byteLength + receiptBytes <= STUDIO_V5_PROJECT_LIMITS.fileBytes) {
      const receipt = await saveLocalExact();
      if (typeof receipt === 'string' && /^[a-f0-9]{64}$/.test(receipt)) {
        encoded.localExactReceipt = receipt;
        bytes = serialize();
      }
    }
  }
  return { bytes, previewIncluded: Boolean(encoded), documentHash: studioV5CanonicalHash(document), warnings };
}

export async function decodeStudioProjectFile(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > STUDIO_V5_PROJECT_LIMITS.fileBytes) fail('LIMIT_FILE_BYTES', 'Project file is empty or exceeds the 160 MiB limit.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let candidate;
  try { candidate = JSON.parse(text); } catch { fail('INVALID_JSON', 'Project file is not valid JSON.'); }
  if (candidate?.format !== STUDIO_PROJECT_FILE_FORMAT) return { document: parseStudioV5RuntimeProject(text), preview: null, warnings: [] };
  const document = prepareStudioV5RuntimeProject(candidate.document);
  const warnings = [];
  let preview = null;
  if (candidate.preview != null) {
    try { preview = await decodeStudioDisplayPreview(document, candidate.preview); }
    catch (error) { warnings.push({ code: error.code || 'INVALID_DISPLAY_PREVIEW', message: String(error.message || error) }); }
  }
  return { document, preview, warnings };
}
