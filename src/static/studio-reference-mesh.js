import { studioSha256BytesHex } from './studio-sha256.js';

export const REFERENCE_MESH_MIME = 'application/vnd.datumleaf.mesh';
export const REFERENCE_MESH_LIMITS = Object.freeze({ fileBytes: 40 * 1024 * 1024, meshes: 128, vertices: 1_000_000, triangles: 1_000_000 });
const SCHEMA = 'datumleaf.reference-mesh/v1';
const token = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const formats = new Set(['stl', 'obj', 'gltf', 'glb']);
const units = new Set(['mm', 'in', 'm']);
const digest = /^[0-9a-f]{64}$/;
const assert = (condition, message) => { if (!condition) throw new Error('Reference mesh: ' + message); };

export function meshBytesToBase64(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 16384) binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
  return btoa(binary);
}

export function meshBase64ToBytes(text) {
  assert(typeof text === 'string' && text.length <= Math.ceil(REFERENCE_MESH_LIMITS.fileBytes / 3) * 4, 'embedded data exceeds the 40 MiB limit.');
  assert(text.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(text) && !/=./.test(text.replace(/={1,2}$/, '')), 'invalid base64 data.');
  const binary = atob(text);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export function validateReferenceMeshGeometry(mesh) {
  const positions = mesh.positions;
  const indices = mesh.indices;
  assert((Array.isArray(positions) || ArrayBuffer.isView(positions)) && positions.length % 3 === 0, 'positions must be XYZ triples.');
  assert((Array.isArray(indices) || ArrayBuffer.isView(indices)) && indices.length % 3 === 0, 'indices must describe triangles.');
  const vertices = positions.length / 3, triangles = indices.length / 3;
  assert(vertices >= 3 && vertices <= REFERENCE_MESH_LIMITS.vertices && triangles >= 1 && triangles <= REFERENCE_MESH_LIMITS.triangles, 'vertex or triangle count is outside the supported limits.');
  for (const value of positions) assert(Number.isFinite(value) && Math.abs(value) <= 1e9, 'coordinates must be finite and within ±1,000,000,000 mm.');
  for (const index of indices) assert(Number.isSafeInteger(index) && index >= 0 && index < vertices, 'triangle index is outside the vertex array.');
  return { vertices, triangles };
}

export function encodeReferenceMesh(mesh) {
  const { vertices, triangles } = validateReferenceMeshGeometry(mesh);
  const bytes = new Uint8Array(16 + vertices * 12 + triangles * 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x4853454d, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, vertices, true);
  view.setUint32(12, triangles, true);
  mesh.positions.forEach((value, index) => view.setFloat32(16 + index * 4, value, true));
  mesh.indices.forEach((value, index) => view.setUint32(16 + vertices * 12 + index * 4, value, true));
  return bytes;
}

export function decodeReferenceMesh(bytes) {
  assert(bytes instanceof Uint8Array && bytes.byteLength >= 16 && bytes.byteLength <= REFERENCE_MESH_LIMITS.fileBytes, 'invalid embedded mesh size.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert(view.getUint32(0, true) === 0x4853454d && view.getUint32(4, true) === 1, 'unknown embedded mesh format or version.');
  const vertices = view.getUint32(8, true), triangles = view.getUint32(12, true);
  assert(vertices >= 3 && vertices <= REFERENCE_MESH_LIMITS.vertices && triangles >= 1 && triangles <= REFERENCE_MESH_LIMITS.triangles, 'invalid embedded mesh counts.');
  assert(bytes.byteLength === 16 + vertices * 12 + triangles * 12, 'embedded mesh length does not match its counts.');
  const positions = new Float32Array(vertices * 3), indices = new Uint32Array(triangles * 3);
  for (let index = 0; index < positions.length; index++) positions[index] = view.getFloat32(16 + index * 4, true);
  for (let index = 0; index < indices.length; index++) indices[index] = view.getUint32(16 + vertices * 12 + index * 4, true);
  validateReferenceMeshGeometry({ positions, indices });
  return { positions, indices };
}

export function validateProjectReferenceMeshes(project) {
  const references = project.extensions?.meshReferences;
  if (references === undefined) return;
  assert(Array.isArray(references) && references.length <= REFERENCE_MESH_LIMITS.meshes, 'at most 128 references are supported.');
  const ids = new Set(), resourceIds = new Set();
  let vertices = 0, triangles = 0;
  const resources = new Map(project.resources.map(resource => [resource.id, resource]));
  for (const reference of references) {
    assert(reference && reference.schema === SCHEMA && typeof reference.id === 'string' && token.test(reference.id) && !ids.has(reference.id), 'invalid or duplicate reference identity.');
    ids.add(reference.id);
    assert(typeof reference.name === 'string' && reference.name.trim() && reference.name.length <= 180 && !/[\u0000-\u001f]/u.test(reference.name), 'invalid name.');
    assert(typeof reference.visible === 'boolean' && reference.geometryKind === 'reference-mesh', 'reference geometry must remain explicitly approximate.');
    assert(formats.has(reference.sourceFormat) && units.has(reference.sourceUnits) && ['y', 'z'].includes(reference.sourceUpAxis), 'source format, units or axis is missing.');
    if (['glb', 'gltf'].includes(reference.sourceFormat)) assert(reference.sourceUnits === 'm' && reference.sourceUpAxis === 'y', 'glTF uses metres and Y-up.');
    assert(digest.test(reference.sourceSha256) && digest.test(reference.sha256), 'source and embedded geometry hashes are required.');
    assert(Number.isInteger(reference.sourceByteLength) && reference.sourceByteLength > 0 && reference.sourceByteLength <= REFERENCE_MESH_LIMITS.fileBytes, 'invalid source size.');
    const resource = resources.get(reference.resourceId);
    assert(resource && resource.mimeType === REFERENCE_MESH_MIME && resource.encoding === 'base64' && typeof resource.data === 'string', 'mesh geometry must be embedded in this project.');
    assert(!resourceIds.has(resource.id), 'each mesh resource must have a unique owner.');
    resourceIds.add(resource.id);
    const bytes = meshBase64ToBytes(resource.data);
    assert(bytes.byteLength === resource.byteLength && studioSha256BytesHex(bytes) === reference.sha256, 'embedded geometry checksum mismatch.');
    const mesh = decodeReferenceMesh(bytes);
    vertices += mesh.positions.length / 3; triangles += mesh.indices.length / 3;
    assert(vertices <= REFERENCE_MESH_LIMITS.vertices && triangles <= REFERENCE_MESH_LIMITS.triangles, 'combined reference geometry exceeds one million vertices or triangles.');
  }
}

export function appendProjectReferenceMeshes(project, imported, newId) {
  const candidate = structuredClone(project);
  candidate.extensions ||= {};
  candidate.extensions.meshReferences ||= [];
  for (const mesh of imported.meshes) {
    const bytes = encodeReferenceMesh(mesh), resourceId = newId('mesh-resource');
    const name = (mesh.name || imported.name || 'Reference mesh').replace(/[\u0000-\u001f]/gu, ' ').trim().slice(0, 180) || 'Reference mesh';
    candidate.resources.push({ id: resourceId, name: name + '.mesh', mimeType: REFERENCE_MESH_MIME, byteLength: bytes.byteLength, encoding: 'base64', data: meshBytesToBase64(bytes) });
    candidate.extensions.meshReferences.push({ schema: SCHEMA, id: newId('mesh-reference'), name, resourceId, visible: true, geometryKind: 'reference-mesh', sha256: studioSha256BytesHex(bytes), sourceFormat: imported.format, sourceUnits: imported.units, sourceUpAxis: imported.upAxis, sourceByteLength: imported.sourceByteLength, sourceSha256: imported.sourceSha256 });
  }
  validateProjectReferenceMeshes(candidate);
  return candidate;
}

export function updateProjectReferenceMesh(project, id, patch) {
  assert(Object.keys(patch).every(key => ['visible', 'remove'].includes(key)) && Object.values(patch).every(value => typeof value === 'boolean'), 'invalid mesh edit.');
  const candidate = structuredClone(project);
  const references = candidate.extensions?.meshReferences || [];
  const reference = references.find(entry => entry.id === id);
  assert(reference, 'the selected reference no longer exists.');
  if (patch.remove) {
    candidate.extensions.meshReferences = references.filter(entry => entry.id !== id);
    candidate.resources = candidate.resources.filter(resource => resource.id !== reference.resourceId);
  } else if ('visible' in patch) reference.visible = patch.visible;
  return candidate;
}
