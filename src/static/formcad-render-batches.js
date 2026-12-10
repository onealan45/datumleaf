// FORMCAD changes, AGPL-3.0-only. Repeated occurrences keep one GPU geometry.
// The original hidden body meshes remain the authoritative picking targets.
// The caller groups by render material first and owns all returned resources.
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
