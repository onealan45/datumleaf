// Viewport projection is display state. None of these functions changes the
// document, kernel geometry, or exact-selection authority.
const DEFAULT_FOV = 45;

function positive(value, label, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be between ${min} and ${max}.`);
  return value;
}

export function studioCameraLens(record = {}) {
  const lens = {};
  if (record.projection !== undefined) {
    if (!['perspective', 'orthographic'].includes(record.projection)) throw new Error('Unsupported camera projection.');
    lens.projection = record.projection;
  }
  if (record.zoom !== undefined) lens.zoom = positive(record.zoom, 'Camera zoom', 1e-6, 1e6);
  if (record.orthographicHeight !== undefined) {
    if (record.projection !== 'orthographic') throw new Error('Orthographic height requires an orthographic camera.');
    lens.orthographicHeight = positive(record.orthographicHeight, 'Orthographic height', 1e-9, 1e12);
  }
  return lens;
}

export function studioCameraProjection(camera) {
  return camera.isOrthographicCamera ? 'orthographic' : 'perspective';
}

export function studioCameraAspect(camera) {
  return camera.isOrthographicCamera ? (camera.right - camera.left) / (camera.top - camera.bottom) : camera.aspect;
}

export function resizeStudioCamera(camera, aspect) {
  positive(aspect, 'Viewport aspect ratio', 1e-9, 1e9);
  if (camera.isOrthographicCamera) {
    const height = camera.top - camera.bottom;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.left = -height * aspect / 2;
    camera.right = height * aspect / 2;
  } else camera.aspect = aspect;
  camera.updateProjectionMatrix();
  return camera;
}

export function studioCameraVisibleHeight(camera, target) {
  return camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom
    : 2 * camera.position.distanceTo(target) * Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
}

export function changeStudioCameraProjection(THREE, current, projection, target, aspect = studioCameraAspect(current)) {
  studioCameraLens({ projection });
  if (projection === studioCameraProjection(current)) return resizeStudioCamera(current, aspect);
  // Preserve the apparent scale at the orbit target, without using a distant
  // perspective camera as an approximation of parallel projection.
  const height = studioCameraVisibleHeight(current, target);
  positive(height, 'Visible camera height', 1e-9, 1e12);
  const next = projection === 'orthographic'
    ? new THREE.OrthographicCamera(-height * aspect / 2, height * aspect / 2, height / 2, -height / 2, current.near, current.far)
    : new THREE.PerspectiveCamera(DEFAULT_FOV, aspect, current.near, current.far);
  next.position.copy(current.position);
  next.up.copy(current.up);
  next.layers.mask = current.layers.mask;
  if (projection === 'perspective') {
    const direction = current.position.clone().sub(target).normalize();
    next.position.copy(target).addScaledVector(direction, height / (2 * Math.tan(DEFAULT_FOV * Math.PI / 360)));
  }
  next.lookAt(target);
  next.updateMatrixWorld(true);
  return next;
}

export function applyStudioCameraLens(camera, record, aspect = studioCameraAspect(camera)) {
  const lens = studioCameraLens(record);
  if (lens.projection && lens.projection !== studioCameraProjection(camera)) throw new Error('Camera type does not match its projection.');
  if (lens.orthographicHeight !== undefined) {
    camera.top = lens.orthographicHeight / 2;
    camera.bottom = -lens.orthographicHeight / 2;
  }
  if (lens.zoom !== undefined) camera.zoom = lens.zoom;
  return resizeStudioCamera(camera, aspect);
}

export function studioCameraState(camera, target) {
  return {
    position: camera.position.toArray(), target: target.toArray(), up: camera.up.toArray(),
    projection: studioCameraProjection(camera), zoom: camera.zoom,
    ...(camera.isOrthographicCamera ? { orthographicHeight: camera.top - camera.bottom } : {}),
  };
}

export function studioCameraFit(camera, radius, aspect = studioCameraAspect(camera), padding = 1.18) {
  positive(radius, 'Model radius', 1e-9, 1e12);
  positive(aspect, 'Viewport aspect ratio', 1e-9, 1e9);
  positive(padding, 'Fit padding', 1, 100);
  if (camera.isOrthographicCamera) return {
    projection: 'orthographic', distance: Math.max(4, radius * 2.8), zoom: 1,
    orthographicHeight: 2 * radius * padding / Math.min(1, aspect),
  };
  const halfVertical = camera.fov * Math.PI / 360;
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
  return { projection: 'perspective', distance: Math.max(4, radius / Math.sin(Math.min(halfVertical, halfHorizontal)) * padding), zoom: 1 };
}
