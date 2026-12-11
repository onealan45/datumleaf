// Display-only instancing. None of these objects enter the exact body's
// topology, edge-picking, measurement or export registries.
export function createStudioLightweightPreview(THREE, parent) {
  const group = new THREE.Group();
  group.userData.lightweightPreview = true;
  const geometries = new Set(), materials = new Set(), meshes = [], bodies = new Map();
  let highlight = null;
  function clear() {
    parent.remove(group);
    if (highlight) { highlight.geometry.dispose(); highlight.material.dispose(); }
    for (const mesh of meshes) mesh.dispose?.();
    group.clear();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    geometries.clear(); materials.clear(); meshes.length = 0; bodies.clear();
    highlight = null;
  }
  function show(preview) {
    clear();
    const templates = new Map();
    for (const template of preview.templates) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(template.vertices, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(template.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(template.triangles, 1));
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      geometries.add(geometry);
      templates.set(template.sourceKey, geometry);
    }
    const buckets = new Map();
    for (const body of preview.bodies) {
      bodies.set(body.bodyId, body);
      if (!body.visible || body.suppressed) continue;
      const key = JSON.stringify([body.sourceKey, body.color]);
      const bucket = buckets.get(key) || [];
      bucket.push(body); buckets.set(key, bucket);
    }
    const matrix = new THREE.Matrix4();
    for (const bucket of buckets.values()) {
      const material = new THREE.MeshStandardMaterial({ color: bucket[0].color, metalness: 0.15, roughness: 0.7, side: THREE.DoubleSide });
      materials.add(material);
      const mesh = new THREE.InstancedMesh(templates.get(bucket[0].sourceKey), material, bucket.length);
      for (let index = 0; index < bucket.length; index++) mesh.setMatrixAt(index, matrix.fromArray(bucket[index].matrix));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.userData.previewBodies = bucket;
      mesh.computeBoundingBox(); mesh.computeBoundingSphere();
      meshes.push(mesh); group.add(mesh);
    }
    parent.add(group);
    group.updateMatrixWorld(true);
  }
  function select(bodyId) {
    if (highlight) { group.remove(highlight); highlight.geometry.dispose(); highlight.material.dispose(); highlight = null; }
    const body = bodies.get(bodyId);
    if (!body || !body.visible || body.suppressed) return null;
    const mesh = meshes.find(entry => entry.userData.previewBodies.some(item => item.bodyId === bodyId));
    if (!mesh) return null;
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().fromArray(body.matrix));
    highlight = new THREE.Box3Helper(box, 0xe67e22);
    group.add(highlight);
    return body;
  }
  function pick(raycaster) {
    group.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    return hit && Number.isInteger(hit.instanceId) ? hit.object.userData.previewBodies[hit.instanceId] : null;
  }
  return {
    show, clear, select, pick,
    bounds() { group.updateMatrixWorld(true); return new THREE.Box3().setFromObject(group); },
    body(id) { return bodies.get(id) || null; },
    stats() { return { bodies: bodies.size, templates: geometries.size, drawObjects: meshes.length, exactTopologyEntries: 0 }; },
  };
}
