// FORMCAD changes, AGPL-3.0-only. Repeated occurrences keep one GPU geometry.
// The original hidden body meshes remain the authoritative picking targets.
// The caller groups by render material first and owns all returned resources.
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
    if (count) entries.push({ start, count, sig: edge.sig, name: edge.name || null });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return { geometry, entries };
}

// Count the actual edge-entry ranges before allocating. This preserves every
// occurrence and its exact ordering without retaining double-precision JS
// number arrays beside their final Float32 GPU buffers.
export function createMergedEdgeBuffers(THREE, lines, signatureKey) {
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
      color.set(selected.has(signatureKey(entry.sig)) ? 0xe67e22 : line.userData.baseColor || 0x30475c);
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
  return { positions, colors, vertexCount };
}

export function createSharedSolidBatches(THREE, meshes, { castShadow = false } = {}) {
  const groups = new Map();
  const uniqueMeshes = [];
  const entries = new Map();
  const objects = [];
  for (const mesh of meshes) {
    // Three.js does not support negatively scaled instance transforms.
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
    const geometry = sourceGeometry.clone();
    geometry.deleteAttribute('color');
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
