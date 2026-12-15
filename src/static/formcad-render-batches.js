export function createEdgeTemplate(THREE, edges = []) {
  const vertexCount = edges.reduce((count, edge) =>
    count + 2 * Math.max(0, Math.floor((edge.points?.length || 0) / 3) - 1), 0);
  const positions = new Float32Array(vertexCount * 3);
  const entries = [];
  let offset = 0;
  for (const edge of edges) {
    const points = edge.points || [];
    const start = offset / 3;
    for (let index = 0; index + 5 < points.length; index += 3) {
      positions[offset++] = points[index];
      positions[offset++] = points[index + 1];
      positions[offset++] = points[index + 2];
      positions[offset++] = points[index + 3];
      positions[offset++] = points[index + 4];
      positions[offset++] = points[index + 5];
    }
    const count = offset / 3 - start;
    if (count) entries.push({ start, count, sig: edge.sig, name: edge.name || null, tangent: !!edge.tangent });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return { geometry, entries };
}

export function createMergedEdgeBuffers(THREE, lines, signatureKey, tangents = 'show') {
  const vertexCount = lines.reduce((count, line) => count
    + (line.userData.edgeEntries || []).reduce((total, entry) => total + entry.count, 0), 0);
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const color = new THREE.Color();
  let offset = 0;
  for (const line of lines) {
    const source = line.geometry.getAttribute('position');
    const matrix = line.matrix.elements;
    const selected = line.userData.pickedSignatures || new Set();
    for (const entry of line.userData.edgeEntries || []) {
      const picked = selected.has(signatureKey(entry.sig));
      if (entry.tangent && tangents === 'hide' && !picked) continue;
      color.set(picked ? 0xe67e22 : entry.tangent && tangents === 'fade' ? 0x8599ab : line.userData.baseColor || 0x30475c);
      for (let index = entry.start; index < entry.start + entry.count; index++) {
        const x = source.getX(index); const y = source.getY(index); const z = source.getZ(index);
        positions[offset] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
        positions[offset + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
        positions[offset + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
        colors[offset] = color.r; colors[offset + 1] = color.g; colors[offset + 2] = color.b;
        offset += 3;
      }
    }
  }
  return { positions: positions.subarray(0,offset), colors: colors.subarray(0,offset), vertexCount:offset/3 };
}

function batchAttribute(THREE, source) {
  if (source.constructor !== THREE.BufferAttribute || source.usage !== THREE.StaticDrawUsage) return source.clone();
  const attribute = new THREE.BufferAttribute(source.array, source.itemSize, source.normalized);
  attribute.gpuType = source.gpuType;
  return attribute;
}

export function createSharedEdgeBatches(THREE, lines, tangents = 'show') {
  const groups = new Map();
  const uniqueLines = [];
  const objects = [];
  for (const line of lines) {
    const entries = line.userData.edgeEntries || [];
    let end = 0;
    const complete = entries.every(entry => {
      if (entry.start !== end) return false;
      end += entry.count;
      return true;
    }) && end === line.geometry.getAttribute('position').count;
    if (!complete || !end || line.userData.pickedSignatures?.size || (tangents !== 'show' && entries.some(entry => entry.tangent))) {
      uniqueLines.push(line);
      continue;
    }
    const group = groups.get(line.geometry) || [];
    group.push(line);
    groups.set(line.geometry, group);
  }
  for (const [sourceGeometry, group] of groups) {
    if (group.length < 2) {
      uniqueLines.push(...group);
      continue;
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', batchAttribute(THREE, sourceGeometry.getAttribute('position')));
    const matrices = new Float32Array(group.length * 16);
    const colors = new Float32Array(group.length * 3);
    const color = new THREE.Color();
    for (let index = 0; index < group.length; index++) {
      matrices.set(group[index].matrix.elements, index * 16);
      color.set(group[index].userData.baseColor || 0x30475c).toArray(colors, index * 3);
    }
    const transforms = new THREE.InstancedInterleavedBuffer(matrices, 16, 1);
    for (let column = 0; column < 4; column++) {
      geometry.setAttribute('occurrenceMatrix' + column, new THREE.InterleavedBufferAttribute(transforms, 4, column * 4));
    }
    geometry.setAttribute('color', new THREE.InstancedBufferAttribute(colors, 3));
    geometry.instanceCount = group.length;
    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      clippingPlanes: group[0].material.clippingPlanes,
      clipIntersection: group[0].material.clipIntersection,
    });
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute vec4 occurrenceMatrix0;\nattribute vec4 occurrenceMatrix1;\n'
        + 'attribute vec4 occurrenceMatrix2;\nattribute vec4 occurrenceMatrix3;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        'vec3 transformed = (mat4(occurrenceMatrix0, occurrenceMatrix1, occurrenceMatrix2, occurrenceMatrix3) * vec4(position, 1.0)).xyz;');
    };
    material.customProgramCacheKey = () => 'datumleaf-occurrence-edges-v1';
    const batch = new THREE.LineSegments(geometry, material);
    batch.frustumCulled = false;
    batch.visible = false;
    batch.userData.sceneEdgeBatch = true;
    batch.userData.formcadInstanceCount = group.length;
    objects.push(batch);
  }
  return { objects, uniqueLines };
}

function solidBatchGeometry(THREE, source) {
  if (source.constructor !== THREE.BufferGeometry || Object.keys(source.morphAttributes).length) {
    return source.clone().deleteAttribute('color');
  }
  const geometry = new THREE.BufferGeometry();
  if (source.index) geometry.setIndex(batchAttribute(THREE, source.index));
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (name !== 'color') geometry.setAttribute(name, batchAttribute(THREE, attribute));
  }
  for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
  return geometry;
}

export function createSharedSolidBatches(THREE, meshes, { castShadow = false } = {}) {
  const groups = new Map();
  const uniqueMeshes = [];
  const entries = new Map();
  const objects = [];
  for (const mesh of meshes) {
    if (mesh.matrix.determinant() <= 0) {
      uniqueMeshes.push(mesh);
      continue;
    }
    const group = groups.get(mesh.geometry) || [];
    group.push(mesh);
    groups.set(mesh.geometry, group);
  }
  for (const [sourceGeometry, group] of groups) {
    if (group.length < 2) {
      uniqueMeshes.push(...group);
      continue;
    }
    const geometry = solidBatchGeometry(THREE, sourceGeometry);
    const material = group[0].material.clone();
    material.color.set(0xffffff);
    material.emissive?.setHex(0);
    material.vertexColors = false;
    const batch = new THREE.InstancedMesh(geometry, material, group.length);
    for (let index = 0; index < group.length; index++) {
      const mesh = group[index];
      batch.setMatrixAt(index, mesh.matrix);
      batch.setColorAt(index, mesh.material.color);
      entries.set(mesh.userData.bodyId, {
        batch, instanceIndex: index, colorHex: mesh.material.color.getHex(),
      });
    }
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    batch.castShadow = castShadow;
    batch.frustumCulled = false;
    batch.visible = false;
    batch.userData.sceneSolidBatch = true;
    batch.userData.formcadInstanceCount = group.length;
    objects.push(batch);
  }
  return { objects, entries, uniqueMeshes };
}
