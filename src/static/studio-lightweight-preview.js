// A fitted camera must include the fitted bounds in its depth range as well
// as its horizontal/vertical field of view. The initial 8 m far plane cannot
// display an equipment layout whose fitted camera is already 20 m away.
export function fitStudioCameraClipping(camera, center, radius) {
  const extent = Math.max(0.01, radius);
  const distance = camera.position.distanceTo(center);
  camera.near = Math.max(0.01, Math.min(extent / 1000, Math.max(0.01, distance - extent) / 10));
  camera.far = Math.max(8000, distance + extent * 4);
  camera.updateProjectionMatrix();
}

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
  function hitPoint(camera, rect, bodyId = null, accept = () => true) {
    group.updateMatrixWorld(true); camera.updateMatrixWorld(true);
    const point = new THREE.Vector3(), vertex = new THREE.Vector3(), placement = new THREE.Matrix4(), ray = new THREE.Raycaster();
    for (const mesh of meshes) {
      const candidates = bodyId ? mesh.userData.previewBodies.map((body, index) => ({ body, index })).filter(entry => entry.body.bodyId === bodyId)
        : mesh.userData.previewBodies.slice(0, 16).map((body, index) => ({ body, index }));
      const positions = mesh.geometry.getAttribute('position'), indices = mesh.geometry.index;
      for (const { body, index } of candidates) {
        mesh.getMatrixAt(index, placement); placement.premultiply(mesh.matrixWorld);
        const stride = Math.max(3, Math.floor(indices.count / 120 / 3) * 3);
        for (let triangle = 0; triangle < indices.count; triangle += stride) {
          point.set(0, 0, 0);
          for (let corner = 0; corner < 3; corner++) point.add(vertex.fromBufferAttribute(positions, indices.getX(triangle + corner)));
          point.multiplyScalar(1 / 3).applyMatrix4(placement).project(camera);
          if (Math.abs(point.x) >= .98 || Math.abs(point.y) >= .98 || point.z < -1 || point.z > 1) continue;
          ray.setFromCamera(new THREE.Vector2(point.x, point.y), camera);
          const intersection = ray.intersectObjects(meshes, false)[0];
          if (!intersection || !Number.isInteger(intersection.instanceId)) continue;
          const hit = intersection.object.userData.previewBodies[intersection.instanceId];
          if (bodyId && hit.bodyId !== body.bodyId) continue;
          point.copy(intersection.point).project(camera);
          if (point.z < -1 || point.z > 1) continue;
          const candidate = { x: rect.left + (point.x + 1) / 2 * rect.width, y: rect.top + (1 - point.y) / 2 * rect.height,
            ndc: point.toArray(), bodyId: hit.bodyId, occurrencePath: [...hit.occurrencePath], partId: hit.partId };
          if (accept(candidate)) return candidate;
        }
      }
    }
    return null;
  }
  return {
    show, clear, select, pick, hitPoint,
    bounds() { group.updateMatrixWorld(true); return new THREE.Box3().setFromObject(group); },
    body(id) { return bodies.get(id) || null; },
    stats() { return { bodies: bodies.size, templates: geometries.size, drawObjects: meshes.length, exactTopologyEntries: 0 }; },
  };
}
