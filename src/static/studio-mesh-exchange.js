import * as THREE from './vendor/three.module.min.js';
import { OBJLoader } from './vendor/mesh/loaders-OBJLoader.js';
import { STLLoader } from './vendor/mesh/loaders-STLLoader.js';
import { GLTFLoader } from './vendor/mesh/loaders-GLTFLoader.js';
import { OBJExporter } from './vendor/mesh/exporters-OBJExporter.js';
import { STLExporter } from './vendor/mesh/exporters-STLExporter.js';
import { GLTFExporter } from './vendor/mesh/exporters-GLTFExporter.js';
import { studioSha256BytesHex } from './studio-sha256.js';
import { REFERENCE_MESH_LIMITS, meshBase64ToBytes, validateReferenceMeshGeometry } from './studio-reference-mesh.js';

const fail = message => { throw new Error('Mesh exchange: ' + message); };
const integer = (value, min, max, name) => { if (!Number.isSafeInteger(value) || value < min || value > max) fail('invalid ' + name + '.'); return value; };
const decoder = new TextDecoder('utf-8', { fatal: true });
const scaleFor = units => ({ mm: 1, in: 25.4, m: 1000 })[units] || fail('choose mm, in or m for this unitless format.');

function dataUri(uri) {
  if (typeof uri !== 'string' || !/^data:(?:application\/(?:octet-stream|gltf-buffer));base64,/i.test(uri)) fail('glTF buffers must be embedded base64 data; external files and network URLs are unsupported.');
  return meshBase64ToBytes(uri.slice(uri.indexOf(',') + 1));
}

export function packMeshGlb(json, binary) {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4, binLength = Math.ceil(binary.length / 4) * 4;
  const bytes = new Uint8Array(12 + 8 + jsonLength + 8 + binLength), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(32, 20, 20 + jsonLength); bytes.set(text, 20);
  view.setUint32(20 + jsonLength, binLength, true); view.setUint32(24 + jsonLength, 0x004e4942, true); bytes.set(binary, 28 + jsonLength);
  return bytes.buffer;
}

function parseGlb(bytes) {
  if (bytes.length < 20) fail('truncated GLB header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length) fail('invalid GLB signature, version or byte length.');
  let json, binary;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) fail('truncated GLB chunk header.');
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true);
    if (length % 4 || offset + 8 + length > bytes.length) fail('invalid GLB chunk bounds.');
    if (type === 0x4e4f534a) {
      if (json || offset !== 12) fail('GLB requires one leading JSON chunk.');
      json = JSON.parse(decoder.decode(bytes.subarray(offset + 8, offset + 8 + length)));
    } else if (type === 0x004e4942) {
      if (binary) fail('GLB has duplicate binary chunks.');
      binary = bytes.slice(offset + 8, offset + 8 + length);
    }
    offset += 8 + length;
  }
  if (!json) fail('GLB JSON chunk is missing.');
  return { json, binary };
}

function selfContainedGlb(json, binary) {
  if (!json || json.asset?.version !== '2.0') fail('only glTF 2.0 is supported.');
  if ((json.extensionsRequired || []).length || (json.animations || []).length || (json.skins || []).length) fail('this importer supports static uncompressed geometry without required extensions, animation or skinning.');
  for (const image of json.images || []) if (image.uri && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(image.uri)) fail('glTF images must be embedded; external paths are not opened.');
  if (!Array.isArray(json.buffers) || !json.buffers.length || json.buffers.length > 128) fail('glTF needs 1–128 embedded buffers.');
  let totalBytes = 0;
  const buffers = json.buffers.map((buffer, index) => {
    const length = integer(buffer.byteLength, 1, REFERENCE_MESH_LIMITS.fileBytes, 'buffer length');
    const data = buffer.uri !== undefined ? dataUri(buffer.uri) : index === 0 && binary ? binary : fail('buffer is not embedded.');
    if (data.length < length || data.length > length + (buffer.uri !== undefined ? 0 : 3)) fail('buffer length does not match its bytes.');
    const result = { data: data.subarray(0, length), offset: totalBytes };
    totalBytes += Math.ceil(length / 4) * 4;
    if (totalBytes > REFERENCE_MESH_LIMITS.fileBytes) fail('combined glTF buffers exceed 40 MiB.');
    return result;
  });
  const combined = new Uint8Array(totalBytes);
  buffers.forEach(buffer => combined.set(buffer.data, buffer.offset));
  if ((json.bufferViews || []).length > 10000 || (json.accessors || []).length > 10000) fail('too many glTF buffer views or accessors.');
  for (const view of json.bufferViews || []) {
    const buffer = buffers[integer(view.buffer, 0, buffers.length - 1, 'buffer view index')];
    const offset = integer(view.byteOffset || 0, 0, buffer.data.length, 'buffer view offset');
    const length = integer(view.byteLength, 1, buffer.data.length - offset, 'buffer view length');
    if (view.extensions && Object.keys(view.extensions).length) fail('compressed or extended buffer views are unsupported.');
    if (view.byteStride !== undefined) { integer(view.byteStride, 4, 252, 'buffer view stride'); if (view.byteStride % 4) fail('buffer stride must be a multiple of four.'); }
    view.byteOffset = buffer.offset + offset; view.buffer = 0; view.byteLength = length;
  }
  const componentSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  let scalarCount = 0;
  const resolveView = index => json.bufferViews?.[integer(index, 0, (json.bufferViews || []).length - 1, 'accessor buffer view')];
  for (const accessor of json.accessors || []) {
    const count = integer(accessor.count, 1, REFERENCE_MESH_LIMITS.triangles * 3, 'accessor count');
    const size = componentSizes[accessor.componentType], items = components[accessor.type];
    if (!size || !items) fail('unsupported accessor component type.');
    scalarCount += count * items;
    if (scalarCount > 16_000_000) fail('glTF accessor allocation exceeds the supported limit.');
    if (accessor.bufferView !== undefined) {
      const view = resolveView(accessor.bufferView), offset = integer(accessor.byteOffset || 0, 0, view.byteLength, 'accessor offset');
      const stride = view.byteStride || size * items;
      if (offset % size || (view.byteOffset + offset) % size || stride < size * items || offset + (count - 1) * stride + size * items > view.byteLength) fail('accessor exceeds its buffer view or has invalid alignment.');
    } else if (!accessor.sparse) fail('accessor has no embedded storage.');
    if (accessor.sparse) {
      const sparse = accessor.sparse, n = integer(sparse.count, 1, count, 'sparse count');
      const indexSize = componentSizes[sparse.indices?.componentType];
      if (![5121, 5123, 5125].includes(sparse.indices?.componentType)) fail('invalid sparse index type.');
      const indexView = resolveView(sparse.indices.bufferView), valueView = resolveView(sparse.values?.bufferView);
      const indexOffset = integer(sparse.indices.byteOffset || 0, 0, indexView.byteLength, 'sparse index offset');
      const valueOffset = integer(sparse.values.byteOffset || 0, 0, valueView.byteLength, 'sparse value offset');
      if (indexOffset + n * indexSize > indexView.byteLength || valueOffset + n * size * items > valueView.byteLength) fail('sparse accessor exceeds its buffer view.');
      const indices = new DataView(combined.buffer, indexView.byteOffset + indexOffset, n * indexSize);
      let previous = -1;
      for (let index = 0; index < n; index++) {
        const value = indexSize === 1 ? indices.getUint8(index) : indexSize === 2 ? indices.getUint16(index * 2, true) : indices.getUint32(index * 4, true);
        if (value <= previous || value >= count) fail('sparse accessor indices must be ordered and within the accessor.');
        previous = value;
      }
    }
  }
  if (!Array.isArray(json.meshes) || !json.meshes.length || json.meshes.length > REFERENCE_MESH_LIMITS.meshes) fail('glTF needs 1–128 meshes.');
  for (const mesh of json.meshes) {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length || mesh.primitives.length > 128 || mesh.weights || mesh.extensions) fail('invalid or unsupported mesh definition.');
    for (const primitive of mesh.primitives) {
      if (![4, 5, 6].includes(primitive.mode ?? 4) || primitive.targets || primitive.extensions || primitive.attributes?.POSITION === undefined) fail('only static triangle primitives are supported.');
      const position = json.accessors?.[integer(primitive.attributes.POSITION, 0, (json.accessors || []).length - 1, 'position accessor')];
      if (position.type !== 'VEC3' || position.count > REFERENCE_MESH_LIMITS.vertices || position.componentType !== 5126) fail('positions must be finite float32 VEC3 values within the vertex limit.');
      if (primitive.indices !== undefined) {
        const accessor = json.accessors[integer(primitive.indices, 0, json.accessors.length - 1, 'index accessor')];
        if (accessor.type !== 'SCALAR' || ![5121, 5123, 5125].includes(accessor.componentType)) fail('indices require unsigned scalar values.');
      }
      primitive.attributes = { POSITION: primitive.attributes.POSITION };
      delete primitive.material;
    }
  }
  const nodes = json.nodes || [];
  if (nodes.length > 10000) fail('too many glTF nodes.');
  const parents = new Map(), visited = new Set(), active = new Set();
  const visit = (id, depth = 0) => {
    integer(id, 0, nodes.length - 1, 'scene node');
    if (active.has(id) || depth > 100) fail('glTF scene hierarchy is cyclic or too deep.');
    if (visited.has(id)) return;
    const node = nodes[id]; active.add(id);
    if (node.skin !== undefined || node.weights || node.extensions) fail('skinned, morphing or extended nodes are unsupported.');
    if (node.mesh !== undefined) integer(node.mesh, 0, json.meshes.length - 1, 'mesh index');
    for (const [key, count] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) if (node[key] && (!Array.isArray(node[key]) || node[key].length !== count || !node[key].every(Number.isFinite))) fail('invalid node transform.');
    if (node.matrix && (node.translation || node.rotation || node.scale || node.matrix[3] !== 0 || node.matrix[7] !== 0 || node.matrix[11] !== 0 || node.matrix[15] !== 1)) fail('node matrix must be affine and cannot be combined with TRS.');
    if (node.rotation && Math.abs(Math.hypot(...node.rotation) - 1) > 1e-5) fail('node quaternion must have unit length.');
    for (const child of node.children || []) {
      if (parents.has(child)) fail('a glTF node has multiple parents.');
      parents.set(child, id); visit(child, depth + 1);
    }
    active.delete(id); visited.add(id);
  };
  for (let index = 0; index < nodes.length; index++) if (!visited.has(index)) visit(index);
  for (const scene of json.scenes || []) for (const id of scene.nodes || []) { integer(id, 0, nodes.length - 1, 'scene root'); if (parents.has(id)) fail('a scene root also has a parent.'); }
  if (!json.scenes?.length) fail('glTF needs a scene with mesh nodes.');
  integer(json.scene ?? 0, 0, json.scenes.length - 1, 'default scene');
  json.buffers = [{ byteLength: combined.length }];
  for (const key of ['materials', 'textures', 'images', 'samplers', 'extensions', 'extensionsUsed']) delete json[key];
  return packMeshGlb(json, combined);
}

export function meshRecordsFromObject(object, { units = 'mm', upAxis = 'z' } = {}) {
  const factor = scaleFor(units), result = [];
  const basis = new THREE.Matrix4().makeRotationX(upAxis === 'y' ? Math.PI / 2 : 0).scale(new THREE.Vector3(factor, factor, factor));
  let totalVertices = 0, totalTriangles = 0;
  object.updateMatrixWorld(true);
  object.traverse(child => {
    if (!child.isMesh) return;
    if (child.isSkinnedMesh || child.isInstancedMesh) fail('animated or instanced mesh extensions must be flattened before import.');
    const position = child.geometry.getAttribute('position');
    if (!position || position.itemSize !== 3) fail('mesh has no XYZ positions.');
    const count = position.count, index = child.geometry.index;
    totalVertices += count; totalTriangles += (index?.count ?? count) / 3;
    if (totalVertices > REFERENCE_MESH_LIMITS.vertices || totalTriangles > REFERENCE_MESH_LIMITS.triangles || result.length >= REFERENCE_MESH_LIMITS.meshes) fail('combined mesh count exceeds the supported limit.');
    const matrix = basis.clone().multiply(child.matrixWorld), point = new THREE.Vector3();
    if (!matrix.elements.every(Number.isFinite) || Math.abs(matrix.determinant()) < 1e-15) fail('mesh transform is singular or invalid.');
    const positions = new Float32Array(count * 3), indices = new Uint32Array(index?.count ?? count);
    for (let offset = 0; offset < count; offset++) { point.fromBufferAttribute(position, offset).applyMatrix4(matrix); point.toArray(positions, offset * 3); }
    for (let offset = 0; offset < indices.length; offset++) indices[offset] = index ? index.getX(offset) : offset;
    if (matrix.determinant() < 0) for (let offset = 0; offset < indices.length; offset += 3) [indices[offset + 1], indices[offset + 2]] = [indices[offset + 2], indices[offset + 1]];
    const mesh = { name: child.name || 'Mesh ' + (result.length + 1), positions, indices }; validateReferenceMeshGeometry(mesh); result.push(mesh);
  });
  if (!result.length) fail('the file contains no triangle mesh.');
  return result;
}

function disposeObject(object) {
  object.traverse(child => { child.geometry?.dispose(); for (const material of Array.isArray(child.material) ? child.material : [child.material]) material?.dispose(); });
}

export async function importReferenceMesh(bytes, options) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > REFERENCE_MESH_LIMITS.fileBytes) fail('choose a nonempty file up to 40 MiB.');
  const format = options.format?.toLowerCase();
  if (!['stl', 'obj', 'gltf', 'glb'].includes(format)) fail('unsupported mesh format.');
  const units = ['gltf', 'glb'].includes(format) ? 'm' : options.units;
  const upAxis = ['gltf', 'glb'].includes(format) ? 'y' : options.upAxis || 'z';
  scaleFor(units); if (!['y', 'z'].includes(upAxis)) fail('choose Y-up or Z-up.');
  let object;
  try {
    if (format === 'obj') {
      const text = decoder.decode(bytes);
      if (!/^\s*v[ \t]+/m.test(text) || !/^\s*f[ \t]+/m.test(text)) fail('OBJ requires vertices and polygon faces.');
      if ((text.match(/^\s*v[ \t]+/gm) || []).length > REFERENCE_MESH_LIMITS.vertices) fail('OBJ vertex limit exceeded.');
      object = new OBJLoader().parse(text);
    } else if (format === 'stl') {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const binary = bytes.length >= 84 && 84 + view.getUint32(80, true) * 50 === bytes.length;
      if (binary) integer(view.getUint32(80, true), 1, Math.floor(REFERENCE_MESH_LIMITS.vertices / 3), 'STL triangle count');
      else {
        const text = decoder.decode(bytes);
        if (!/^\s*solid(?:\s|$)/i.test(text) || !/endsolid(?:\s|$)/i.test(text)) fail('STL needs a valid binary header or a complete ASCII solid.');
        const facets = (text.match(/\bfacet\s+normal\b/gi) || []).length;
        integer(facets, 1, Math.floor(REFERENCE_MESH_LIMITS.vertices / 3), 'STL triangle count');
        if ((text.match(/\bendfacet\b/gi) || []).length !== facets || (text.match(/\bvertex\s+/gi) || []).length !== facets * 3) fail('STL facets are incomplete.');
      }
      object = new THREE.Mesh(new STLLoader().parse(bytes.slice().buffer));
    } else {
      const input = format === 'glb' ? parseGlb(bytes) : { json: JSON.parse(decoder.decode(bytes)) };
      const glb = selfContainedGlb(input.json, input.binary);
      const manager = new THREE.LoadingManager();
      manager.setURLModifier(() => fail('external asset loading is disabled.'));
      const loaded = await new GLTFLoader(manager).parseAsync(glb, ''); object = loaded.scene;
    }
    const meshes = meshRecordsFromObject(object, { units, upAxis });
    return { format, units, upAxis, name: options.name || 'Reference mesh', meshes, sourceSha256: studioSha256BytesHex(bytes), sourceByteLength: bytes.length };
  } finally { if (object) disposeObject(object); }
}

export async function exportReferenceMeshes(meshes, format) {
  if (!meshes.length || meshes.length > REFERENCE_MESH_LIMITS.meshes) fail('choose 1–128 mesh objects to export.');
  const group = new THREE.Group();
  try {
    for (const mesh of meshes) {
      validateReferenceMeshGeometry(mesh);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3)); geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.indices), 1)); geometry.computeVertexNormals();
      const object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x80b7c9 })); object.name = String(mesh.name || 'Mesh').replace(/[\u0000-\u001f]/gu, ' '); group.add(object);
    }
    if (format === 'obj') return new Blob([new OBJExporter().parse(group)], { type: 'model/obj' });
    if (format === 'stl') return new Blob([new STLExporter().parse(group, { binary: true })], { type: 'model/stl' });
    if (!['glb', 'gltf'].includes(format)) fail('unsupported export format.');
    group.rotation.x = -Math.PI / 2; group.scale.setScalar(0.001); group.updateMatrixWorld(true);
    const output = await new GLTFExporter().parseAsync(group, { binary: format === 'glb', onlyVisible: true, maxTextureSize: 1 });
    return new Blob([format === 'glb' ? output : JSON.stringify(output)], { type: format === 'glb' ? 'model/gltf-binary' : 'model/gltf+json' });
  } finally { disposeObject(group); }
}
