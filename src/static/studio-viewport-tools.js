export function createViewportTools({ THREE, stage, scene, camera, orbit, state, restore, frame, selection, sketch, selectedBodies, bounds, datums, redraw, refresh, say, normal, updateSlice, viewportRay }) {
  const $ = id => document.getElementById(id);
  const history = [];
  const transparent = new Set();
  let pivot = null;
  const correction = new THREE.Vector3();

  function clearPivot() {
    pivot = null;
  }

  function surfaceAt(clientX, clientY) {
    const eye = camera();
    eye.updateMatrixWorld();
    const ray = viewportRay(clientX,clientY);
    const models = [];
    scene.updateMatrixWorld();
    scene.traverseVisible(object => {
      if (!object.isMesh || !object.material?.visible || !object.layers.test(eye.layers)) return;
      const data = object.userData;
      if (data.modelSolid || data.previewBodies || data.referenceMesh || data.v8PassivePreview || object.parent?.userData.pressPullPreview) models.push(object);
    });
    let fallback = null;
    for (const hit of ray.intersectObjects(models,false)) {
      const {material,userData} = hit.object;
      const planes = material.clippingPlanes;
      const clipped = plane => plane.distanceToPoint(hit.point) < -1e-6;
      if (planes?.length && (material.clipIntersection ? planes.every(clipped) : planes.some(clipped))) continue;
      const depth = hit.point.clone().applyMatrix4(eye.matrixWorldInverse).z;
      if (-depth < eye.near || -depth > eye.far) continue;
      if (transparent.has(userData.bodyId) || userData.editContextRole === 'surrounding' || userData.ghost) {
        fallback ??= hit.point;
        continue;
      }
      return hit.point;
    }
    return fallback;
  }

  stage.addEventListener('pointerdown', event => {
    clearPivot();
    const controls = orbit();
    if (event.target !== controls.domElement || event.pointerType === 'touch' || !controls.enabled ||
        !controls.enableRotate || stage.classList.contains('dl-zooming')) return;
    const button = event.button === 1 ? controls.mouseButtons.MIDDLE : event.button === 0 ? controls.mouseButtons.LEFT : null;
    const action = event.ctrlKey || event.metaKey || event.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    if (button !== action) return;
    const point = surfaceAt(event.clientX,event.clientY);
    if (!point) return;
    const eye = controls.object;
    pivot = {
      point, pointerId:event.pointerId, dragging:false,
      target:controls.target.clone(),
      offset:point.clone().sub(controls.target).applyQuaternion(eye.quaternion.clone().invert())
    };
  },true);
  stage.addEventListener('pointermove', event => {
    if (pivot?.pointerId === event.pointerId && event.buttons) pivot.dragging = true;
  },true);
  stage.addEventListener('wheel',clearPivot,{capture:true,passive:true});
  stage.addEventListener('pointercancel',clearPivot,true);
  window.addEventListener('pointerup',event => {
    if (pivot?.pointerId === event.pointerId) pivot.released = true;
  },true);

  function settlePivot() {
    if (pivot?.released) clearPivot();
  }

  function followPivot(controls) {
    if (!pivot?.dragging || controls !== orbit()) return;
    if (controls.target.distanceToSquared(pivot.target) > 1e-18 * Math.max(1,pivot.target.lengthSq())) return clearPivot();
    const eye = controls.object;
    correction.copy(pivot.offset).applyQuaternion(eye.quaternion).negate().add(pivot.point).sub(controls.target);
    eye.position.add(correction);
    controls.target.add(correction);
    pivot.target.copy(controls.target);
    eye.updateMatrixWorld();
  }

  const guides = { grid: false, planes: false, axes: false, origin: false, sketches: null };
  const overlay = new THREE.Group();
  overlay.rotation.x = -Math.PI / 2;
  scene.add(overlay);
  const bar = $('dl-section-bar');
  const slider = $('dl-section-slide');
  const offset = $('dl-section-mm');
  const axis = $('dl-section-axis');
  const flip = $('dl-section-flip');
  const zoomBox = $('dl-zoom-box');
  let drag, section = null, reversed = false, previousWheel = 0;
  const button = name => $('dl-view-' + name);
  const pressed = (element, on) => element.setAttribute('aria-pressed', String(on));
  const match = (a,b) => a && b && a.projection === b.projection &&
    ['position','target','up','zoom','orthographicHeight'].every(key => {
      const left = [a[key] ?? 0].flat(), right = [b[key] ?? 0].flat();
      return left.every((value,i) => Math.abs(value - right[i]) < 1e-7);
    });
  function remember(current = state()) {
    if (!match(history.at(-1), current)) history.push(current);
    if (history.length > 48) history.shift();
    button('previous').disabled = false;
  }
  function previous() {
    const current = state();
    while (match(history.at(-1), current)) history.pop();
    const saved = history.pop();
    if (saved) restore(saved);
    button('previous').disabled = !history.length;
  }
  button('previous').disabled = true;
  stage.addEventListener('wheel', event => {
    if (!event.target.matches('canvas')) return;
    const now = performance.now();
    if (!previousWheel || now - previousWheel > 340) remember();
    previousWheel = now;
  }, { capture:true, passive:true });
  stage.addEventListener('pointerdown', event => {
    if (stage.classList.contains('dl-zooming') || !event.target.matches('canvas') || event.button !== 1 && (event.button !== 0 || orbit().mouseButtons.LEFT == null)) return;
    const start = state();
    window.addEventListener('pointerup', () => {
      if (!match(start,state())) remember(start);
    }, {once:true,capture:true});
  }, true);
  function roll(sign) {
    remember();
    const eye = camera();
    const up = new THREE.Vector3(0,1,0).applyQuaternion(eye.quaternion);
    up.applyAxisAngle(eye.getWorldDirection(new THREE.Vector3()), sign * Math.PI / 2);
    restore({ ...state(), up: up.toArray() });
  }
  function focus(pivot) {
    const box = selection();
    if (!box || box.isEmpty()) return say('請先選取點、邊線、面或零件。');
    const center = box.getCenter(new THREE.Vector3());
    remember();
    if (pivot) {
      const delta = center.clone().sub(orbit().target);
      restore({ ...state(), position: camera().position.clone().add(delta).toArray(), target: center.toArray() });
      say('已將選取中心設為旋轉中心。');
    } else frame(center, Math.max(.5, box.getSize(new THREE.Vector3()).length() / 2));
  }
  function cancelBox() {
    if (stage.classList.contains('dl-zooming')) say('');
    drag = null;
    zoomBox.hidden = true;
    pressed(button('window'), false);
    stage.classList.remove('dl-zooming');
  }
  function toggleZoom() {
    if (stage.classList.contains('dl-zooming')) return cancelBox();
    pressed(button('window'), true);
    stage.classList.add('dl-zooming');
    say('拖曳框選要放大的範圍，按 Esc 取消。');
  }
  stage.addEventListener('pointerdown', event => {
    if (!stage.classList.contains('dl-zooming') || event.button !== 0 || !event.target.matches('canvas')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stage.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, x:event.clientX, y:event.clientY, rect:stage.getBoundingClientRect() };
  }, true);
  function rectangle(event) {
    const {rect,x,y} = drag;
    const ex = Math.max(rect.left, Math.min(rect.right, event.clientX));
    const ey = Math.max(rect.top, Math.min(rect.bottom, event.clientY));
    return { x: Math.min(x,ex)-rect.left, y: Math.min(y,ey)-rect.top, w:Math.abs(ex-x), h:Math.abs(ey-y) };
  }
  stage.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    event.stopImmediatePropagation();
    const {x,y,w,h} = rectangle(event);
    zoomBox.hidden = false;
    Object.assign(zoomBox.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  }, true);
  stage.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return;
    event.stopImmediatePropagation();
    const {x,y,w,h} = rectangle(event);
    const {width,height} = drag.rect;
    cancelBox();
    if (w < 5 || h < 5) return;
    const eye = camera();
    const target = orbit().target;
    const z = target.clone().project(eye).z;
    const center = new THREE.Vector3((2*x+w)/width-1,1-(2*y+h)/height,z).unproject(eye);
    const zoom = Math.min(1e6, eye.zoom * .96 * Math.min(width/w,height/h));
    remember();
    restore({ ...state(), zoom, target:center.toArray(), position:eye.position.clone().add(center).sub(target).toArray() });
  }, true);
  stage.addEventListener('lostpointercapture', event => { if (event.pointerId === drag?.id) cancelBox(); });
  function transparency(clear) {
    if (clear) transparent.clear();
    else {
      const ids = selectedBodies();
      if (!ids.size) return say('請先選取實體或零組件。');
      const remove = [...ids].every(id => transparent.has(id));
      for (const id of ids) remove ? transparent.delete(id) : transparent.add(id);
    }
    button('opaque').disabled = !transparent.size;
    refresh();
    say(transparent.size ? '已透明顯示 ' + transparent.size + ' 個實體，可點選後方物件。' : '已還原外觀。');
  }
  button('opaque').disabled = true;
  function adjustSection(reset = false) {
    const index = 'XYZ'.indexOf(axis.value);
    if (reset) {
      const box = bounds();
      if (box.isEmpty()) return say('請先建立或開啟實體。');
      slider.min = box.min.getComponent(index);
      slider.max = box.max.getComponent(index);
      slider.value = (Number(slider.min) + Number(slider.max)) / 2;
    }
    const value = Number(slider.value);
    offset.value = Number(value.toFixed(5));
    const normal = [0,0,0];
    normal[index] = 1;
    const move = section && !reset && reversed === section.definition.reverse;
    section = { kind:'plane', definition:{ planes:[{normal,offset:value}], reverse:reversed, cap:true } };
    bar.hidden = false;
    pressed(button('section'),true);
    if (!move || !updateSlice(value, reversed)) refresh();
  }
  function stopSection(update = true) {
    section = null;
    bar.hidden = true;
    reversed = false;
    pressed(flip,false);
    pressed(button('section'),false);
    if (update) refresh();
  }
  function toggleSection() { section ? stopSection() : adjustSection(true); }
  axis.onchange = () => adjustSection(true);
  slider.oninput = () => adjustSection();
  offset.onchange = () => { if (offset.value !== '') slider.value = offset.value; adjustSection(); };
  flip.onclick = () => { reversed = !reversed; pressed(flip,reversed); adjustSection(); };
  $('dl-section-close').onclick = () => stopSection();
  const actions = {
    previous, normal, focus: () => focus(false), pivot: () => focus(true), window: toggleZoom,
    cw: () => roll(-1), ccw: () => roll(1), section: toggleSection,
    transparent: () => transparency(false), opaque: () => transparency(true),
  };
  for (const [key,run] of Object.entries(actions)) button(key).onclick = run;
  for (const input of document.querySelectorAll('[data-guide]')) input.onchange = () => {
    if (input.dataset.guide === 'grid' && sketch()) {
      guides.sketchGrid = input.checked;
      sketch().draw2d();
    } else guides[input.dataset.guide] = input.checked;
    refresh();
  };
  for (const trigger of document.querySelectorAll('[popovertarget].wsr-btn,#dl-cube-menu')) {
    trigger.addEventListener('click', () => {
      const popup = trigger.popoverTargetElement;
      const rect = trigger.getBoundingClientRect();
      requestAnimationFrame(() => {
        if (!popup?.matches(':popover-open')) return;
        popup.style.left = Math.max(8,Math.min(rect.left,innerWidth-popup.offsetWidth-10))+'px';
        popup.style.top = Math.max(8,Math.min(rect.bottom+6,innerHeight-popup.offsetHeight-10))+'px';
      });
    });
  }
  window.addEventListener('keydown',event => {
    if (event.key !== 'Escape') return;
    if (stage.classList.contains('dl-zooming')) cancelBox();
    else if (document.querySelector('.dl-view-popup:popover-open')) document.querySelector('.dl-view-popup:popover-open').hidePopover();
    else if (section && !document.querySelector('dialog[open]') && !stage.closest('[data-mode]:not([data-mode=idle])')) stopSection();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  function updateGuides() {
    for (const object of [...overlay.children]) {
      overlay.remove(object);
      object.geometry.dispose();
      object.material.dispose();
    }
    if (!guides.origin && !guides.axes && !guides.planes) return;
    const box = bounds();
    const span = Math.max(20,box.getSize(new THREE.Vector3()).length()*.7);
    const directions = [[1,0,0],[0,1,0],[0,0,1]];
    const colors = [0xf05f61,0x41c388,0x5c9eff];
    function line(points,color) {
      const material = new THREE.LineBasicMaterial({color,transparent:true,opacity:.85,depthTest:false,depthWrite:false});
      const object = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),material);
      object.renderOrder = 8;
      overlay.add(object);
    }
    function add(ref,color) {
      const origin = new THREE.Vector3(...ref.origin);
      const move = (v,d) => origin.clone().addScaledVector(new THREE.Vector3(...v),d);
      if (ref.kind === 'axis' && guides.axes) line([move(ref.direction,-span),move(ref.direction,span)], color);
      if (ref.kind === 'plane' && guides.planes) {
        const corners = [[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]];
        line(corners.map(([x,y]) => move(ref.xDirection,x*span*.75).addScaledVector(new THREE.Vector3(...ref.yDirection),y*span*.75)),color);
      }
    }
    directions.forEach((dir,i) => {
      if (guides.origin) line([new THREE.Vector3(),new THREE.Vector3(...dir).multiplyScalar(span*.18)],colors[i]);
      add({kind:'axis',origin:[0,0,0],direction:dir},colors[i]);
      add({kind:'plane',origin:[0,0,0],xDirection:directions[(i+1)%3],yDirection:directions[(i+2)%3]},colors[i]);
    });
    if (guides.axes || guides.planes) for (const ref of datums()) add(ref,0xe4ae53);
  }
  function reset() {
    clearPivot();
    history.length = 0;
    button('previous').disabled = true;
    transparent.clear();
    button('opaque').disabled = true;
    cancelBox();
    stopSection(false);
    redraw();
  }
  return { actions, guides, remember, reset, clearPivot, followPivot, settlePivot, surfaceAt, transparent, updateGuides, toggleSection, get section(){return section;} };
}
