export function createSketchPlane(THREE, stage, canvas, camera, orbit, redraw, invalidate) {
  const paper = document.createElement('canvas');
  paper.className = 'dl-sketch-plane';
  canvas.before(paper);
  const frame = new THREE.Matrix4();
  const inverse = new THREE.Matrix4();
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane();
  const v = new THREE.Vector3();
  const world = (x, y, z = 0) => new THREE.Vector3(x, y, z).applyMatrix4(frame);
  let bounds, view, active = false;
  function setFrame(basis, placement) {
    const vector = xyz => new THREE.Vector3(...xyz);
    frame.makeBasis(vector(basis.x), vector(basis.y), vector(basis.z)).setPosition(...basis.origin);
    if (placement) frame.premultiply(placement);
    frame.premultiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
    inverse.copy(frame).invert();
    plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).transformDirection(frame), world(0, 0));
  }
  function point(x, y) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const eye = camera();
    eye.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height), eye);
    if (Math.abs(ray.ray.direction.dot(plane.normal)) < 0.015 || !ray.ray.intersectPlane(plane, v)) return null;
    v.applyMatrix4(inverse);
    if (!Number.isFinite(v.x + v.y) || Math.max(Math.abs(v.x), Math.abs(v.y)) > 1e7) return null;
    return [v.x, v.y];
  }
  function screen(x, y, z = 0) {
    const p = world(x, y, z).project(camera());
    return [(1 + p.x) * stage.clientWidth / 2, (1 - p.y) * stage.clientHeight / 2, p.z];
  }
  function update() {
    if (!active || !canvas.clientWidth || !canvas.clientHeight) return;
    const eye = camera();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const rect = canvas.getBoundingClientRect();
    eye.updateMatrixWorld();
    const focus = point(rect.left + w / 2, rect.top + h / 2);
    const scale = h * eye.projectionMatrix.elements[5] / (2 * (eye.isPerspectiveCamera ? eye.position.distanceTo(orbit().target) : 1));
    const density = Math.min(800, Math.max(0.04, scale));
    const next = focus && Math.hypot(focus[0] - bounds.x, focus[1] - bounds.y) < 3 * Math.max(w,h) / density ? focus : [bounds.x, bounds.y];
    const shifted = Math.hypot(view.cx - next[0], view.cy - next[1]) * density > 12;
    const changed = Math.abs(view.pxPerMm / density - 1) > 0.04;
    if (shifted || changed) {
      view.cx = next[0];
      view.cy = next[1];
      view.pxPerMm = density;
      redraw();
    }
    const pw = paper.clientWidth, ph = paper.clientHeight;
    const local = new THREE.Matrix4().makeScale(1 / view.pxPerMm, -1 / view.pxPerMm, 1)
      .setPosition(view.cx - pw / 2 / view.pxPerMm, view.cy + ph / 2 / view.pxPerMm, 0);
    const transform = new THREE.Matrix4().makeScale(w / 2, -h / 2, 0).setPosition(w / 2, h / 2, 0)
      .multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse).multiply(frame).multiply(local);
    transform.elements[10] = 1;
    paper.style.transform = 'matrix3d(' + transform.elements.join(',') + ')';
  }
  function begin(basis, placement, state, size) {
    setFrame(basis, placement);
    bounds = size;
    view = state;
    active = true;
    update();
    invalidate();
  }
  function end() {
    active = false;
    invalidate();
  }
  function normalView() {
    return { center: world(bounds.x, bounds.y), normal: plane.normal.clone(), up: new THREE.Vector3(0,1,0).transformDirection(frame), radius: bounds.radius };
  }
  return { paper, begin, end, point, screen, normalView, update, world, frame, setFrame };
}

export function createViewportDock(stage, side, cancel) {
  const dock = document.createElement('div');
  dock.className = 'dl-model-dock';
  dock.hidden = true;
  side.prepend(dock);
  const host = side.closest('.cadstudio-app');
  const returns = new Map();
  let dialog;
  const active = () => dialog?.open ? dialog : null;
  function layout() {
    const rect = stage.getBoundingClientRect();
    const right = side.getBoundingClientRect();
    const hasSide = right.width > 150 && right.left >= rect.right - 3;
    const width = hasSide ? right.width : Math.min(310, rect.width * 0.45);
    const target = active();
    if (target) Object.assign(target.style, {
      top: rect.top + 'px', left: (hasSide ? right.left : rect.right - width) + 'px',
      width: width + 'px', maxHeight: rect.height + 'px', height: rect.height + 'px'
    });
    if (!dock.hidden) {
      dock.classList.toggle('is-floating', !hasSide);
      if (!hasSide) {
        document.body.append(dock);
        Object.assign(dock.style, { top: rect.top + 'px', right: '0px', width: width + 'px', maxHeight: rect.height + 'px' });
      } else if (dock.parentElement !== side) {
        side.prepend(dock);
        dock.removeAttribute('style');
      }
    }
  }
  function restore() {
    for (const [node, anchor] of returns) anchor.replaceWith(node);
    returns.clear();
    dock.hidden = true;
    host.classList.remove('dl-editing');
    if (dock.parentElement !== side) side.prepend(dock);
    dock.removeAttribute('style');
  }
  function place(...nodes) {
    if (nodes.length === returns.size && nodes.every(node => returns.has(node))) return;
    restore();
    if (!nodes.length) return;
    host.classList.add('dl-editing');
    dock.hidden = false;
    for (const node of nodes) {
      const anchor = document.createTextNode('');
      node.before(anchor);
      returns.set(node, anchor);
      dock.append(node);
    }
    layout();
  }
  function show(node) {
    if (active() && active() !== node) cancel(dialog);
    dialog = node;
    node.classList.add('dl-model-panel');
    if (!node.open) node.show();
    layout();
  }
  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  observer.observe(side);
  window.addEventListener('resize', layout);
  return { place, restore, show, active, layout, dock };
}


export function createModelPreview({ THREE, scene, partGroup, request, revision, invalidate, report }) {
  const group = new THREE.Group();
  group.quaternion.copy(partGroup.quaternion);
  scene.add(group);
  let generation = 0, timer, owner, pending, running = false;
  function dispose() {
    if (!group.children.length) return;
    for (const mesh of group.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    group.clear();
    partGroup.visible = true;
    invalidate();
  }
  function clear(source) {
    if (source && owner !== source) return;
    generation++;
    clearTimeout(timer);
    pending = null;
    owner = null;
    dispose();
  }
  function display(meshes) {
    dispose();
    for (const data of meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(data.vertices, 3));
      geometry.setIndex(new THREE.BufferAttribute(data.triangles, 1));
      if (data.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      else geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: data.changed ? 0x62cbbb : 0x96abbe, roughness: 0.56, metalness: 0.15, side: THREE.DoubleSide
      });
      const solid = new THREE.Mesh(geometry, material);
      if (data.placement) {
        solid.matrix.fromArray(data.placement);
        solid.matrixAutoUpdate = false;
      }
      if (data.ghost) {
        material.transparent = true;
        material.opacity = .16;
        material.depthWrite = false;
      }
      solid.userData.modelSolid = true;
      solid.userData.ghost = !!data.ghost;
      group.add(solid);
    }
    partGroup.visible = !group.children.length;
    invalidate();
  }
  async function run() {
    if (!pending || running) return;
    const { source, build, message, token, rev } = pending;
    pending = null;
    running = true;
    try {
      if (source.hidden || (source.tagName === 'DIALOG' && !source.open)) return;
      const candidate = build();
      if (!candidate) return;
      message('計算預覽…');
      const reply = await request(candidate);
      if (token !== generation || rev !== revision() || source.hidden || (source.tagName === 'DIALOG' && !source.open)) return;
      if (reply.errors?.length) throw new Error(report(reply.errors[0]));
      if (!reply.previewBodies?.length) throw new Error('沒有可預覽的實體。');
      display(reply.previewBodies);
      message('預覽就緒');
    } catch (error) {
      if (token === generation) {
        dispose();
        message('未套用 · ' + report(error));
      }
    } finally {
      running = false;
      if (pending && pending.ready) run();
    }
  }
  function schedule(source, build, message, wait = 260) {
    clear();
    owner = source;
    pending = { source, build, message, token: generation, rev: revision() };
    timer = setTimeout(() => {
      if (pending) pending.ready = true;
      run();
    }, wait);
  }
  return { clear, schedule, active: () => group.children.length > 0 };
}
