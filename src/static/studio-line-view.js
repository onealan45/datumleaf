function outsideMask(pixels, mask, width, height, stack) {
  mask.fill(255);
  let size = 0;
  const seed = index => {
    if (mask[index] === 255 && pixels[index * 4] < 128) {
      mask[index] = 0;
      stack[size++] = index;
    }
  };
  for (let x = 0; x < width; x++) {
    seed(x);
    seed(x + width * (height - 1));
  }
  for (let y = 1; y < height - 1; y++) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (size) {
    const index = stack[--size];
    const left = index - index % width;
    const right = left + width;
    let start = index, end = index + 1;
    while (start > left && mask[start - 1] && pixels[4 * (start - 1)] < 128) mask[--start] = 0;
    while (end < right && mask[end] && pixels[4 * end] < 128) mask[end++] = 0;
    for (let offset = -width; offset <= width; offset += 2 * width) {
      if (index + offset < 0 || index + offset >= mask.length) continue;
      let adjacent = false;
      for (let next = start + offset; next < end + offset; next++) {
        const empty = mask[next] !== 0 && pixels[next * 4] < 128;
        if (empty && !adjacent) seed(next);
        adjacent = empty;
      }
    }
  }
  for (let i = 0; i < mask.length; i++) {
    const value = pixels[i * 4];
    if (mask[i] && value > 0 && value < 255 && (mask[i - 1] === 0 || mask[i + 1] === 0 || mask[i - width] === 0 || mask[i + width] === 0)) mask[i] = value;
  }
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) mask[i] = pixels[i * 4];
  }
}

export function createLineView(THREE, renderer) {
  const white = new THREE.Color(0xffffff);
  const black = new THREE.Color(0);
  const ink = new THREE.Color(0x1b3041);
  const screen = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = { coverage: { value: null }, stepSize: { value: new THREE.Vector2() }, ink: { value: ink } };
  const stroke = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 sampleUv;
      void main() {
        sampleUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: `
      uniform sampler2D coverage;
      uniform vec2 stepSize;
      uniform vec3 ink;
      varying vec2 sampleUv;
      void main() {
        float low = 1., high = 0.;
        for (int i = -1; i <= 1; i++) {
          for (int j = -1; j <= 1; j++) {
            vec2 offset = vec2(float(i), float(j));
            float v = texture2D(coverage, sampleUv + offset * stepSize * (i*j == 0 ? 1. : .7071)).r;
            low = min(low, v);
            high = max(high, v);
          }
        }
        gl_FragColor = vec4(ink, smoothstep(.02, .88, high - low));
        #include <colorspace_fragment>
      }`,
  });
  screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), stroke));
  const surfaces = new WeakMap();
  function paperMaterial(original, line) {
    let material = surfaces.get(original);
    if (!material) {
      material = line
        ? new THREE.LineBasicMaterial({ color: ink, toneMapped: false })
        : new THREE.MeshBasicMaterial({ color: white, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      surfaces.set(original, material);
      original.addEventListener('dispose', () => material.dispose());
    }
    material.side = original.side;
    material.clippingPlanes = original.clippingPlanes;
    material.clipIntersection = original.clipIntersection;
    return material;
  }
  const dashedMaterials = new WeakMap();
  function dashed(object, original, scale) {
    let material = dashedMaterials.get(original);
    if (!material) {
      material = new THREE.LineDashedMaterial({
        color: 0x748699, dashSize: 5, gapSize: 4, depthFunc: THREE.GreaterDepth,
        depthWrite: false, transparent: true, toneMapped: false
      });
      if (object.geometry.isInstancedBufferGeometry) {
        material.onBeforeCompile = original.onBeforeCompile;
        material.customProgramCacheKey = original.customProgramCacheKey;
      }
      dashedMaterials.set(original, material);
      original.addEventListener('dispose', () => material.dispose());
    }
    if (!object.geometry.getAttribute('lineDistance')) object.computeLineDistances();
    material.clippingPlanes = original.clippingPlanes;
    material.clipIntersection = original.clipIntersection;
    material.scale = scale;
    return material;
  }
  let target, exterior, pixels, stack;
  function release() {
    target?.dispose();
    exterior?.dispose();
    target = exterior = pixels = stack = uniforms.coverage.value = null;
  }
  function render(scene, eye, mode) {
    if (mode !== 'outline' && mode !== 'hidden-line' && mode !== 'hidden-visible' && mode !== 'wireframe') {
      if (target) release();
      renderer.render(scene, eye);
      return;
    }
    const output = renderer.getRenderTarget();
    const w = output?.width || renderer.domElement.width;
    const h = output?.height || renderer.domElement.height;
    if (!w || !h) return;
    const scale = Math.min(1, Math.sqrt(3000000 / (w * h)));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    if (!target || target.width !== width || target.height !== height) {
      release();
      target = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
    }
    const background = scene.background;
    const autoClear = renderer.autoClear;
    const shadows = renderer.shadowMap.enabled;
    const other = [], changed = [], helpers = [];
    try {
      scene.traverseVisible(object => {
        if (!object.material) return;
        const data = object.userData;
        const solid = object.isMesh && (data.modelSolid || data.previewBodies || data.sceneSolidBatch || data.sceneInteractiveSolidBatch);
        const line = object.isLine && (data.edgeEntries || data.sceneEdgeBatch);
        if (solid || line) {
          changed.push([object, object.material]);
          object.material = paperMaterial(object.material, line);
          if (line) {
            const source = changed.at(-1)[1];
            if (object.geometry.isInstancedBufferGeometry) {
              object.material.onBeforeCompile = source.onBeforeCompile;
              object.material.customProgramCacheKey = source.customProgramCacheKey;
            }
            object.material.vertexColors = !!data.fadedEdges;
            object.material.color.set(data.fadedEdges ? 0xffffff : ink);
            object.material.depthTest = mode !== 'wireframe';
            object.material.transparent = mode === 'wireframe';
          }
        }
        if (!solid) {
          other.push([object, object.layers.mask]);
          object.layers.mask = 0;
        }
        if (data.constructionGrid || data.sceneShadowReceiver || data.sectionCapStencil || data.sectionCapPlane || (line && mode === 'outline')) helpers.push(object);
      });
      renderer.shadowMap.enabled = false;
      scene.background = black;
      renderer.setRenderTarget(target);
      renderer.render(scene, eye);
      renderer.setRenderTarget(output);
      for (const [object, mask] of other) object.layers.mask = mask;
      if (mode === 'outline') {
        if (!exterior) {
          pixels = new Uint8Array(width * height * 4);
          stack = new Uint32Array(width * height);
          exterior = new THREE.DataTexture(new Uint8Array(width * height), width, height, THREE.RedFormat);
          exterior.minFilter = exterior.magFilter = THREE.LinearFilter;
        }
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
        outsideMask(pixels, exterior.image.data, width, height, stack);
        exterior.needsUpdate = true;
        uniforms.coverage.value = exterior;
      } else {
        uniforms.coverage.value = target.texture;
      }
      const radius = Math.max(.65, (output ? 1 : renderer.getPixelRatio()) * (mode === 'outline' ? 1.05 : .72));
      uniforms.stepSize.value.set(radius / w, radius / h);
      for (const object of helpers) object.visible = false;
      scene.background = white;
      renderer.render(scene, eye);
      renderer.autoClear = false;
      if (mode === 'hidden-visible') {
        const span = eye.isPerspectiveCamera ? Math.max(1,eye.position.distanceTo(scene.position)) : 1;
        const pixelsPerUnit = h * eye.projectionMatrix.elements[5] / (2 * span * (output ? 1 : renderer.getPixelRatio()));
        const layers = eye.layers.mask;
        const lines = [];
        try {
          for (const [object,original] of changed) {
            if (!object.isLine) continue;
            lines.push([object,object.layers.mask]);
            object.layers.set(30);
            object.material = dashed(object, original, pixelsPerUnit);
          }
          eye.layers.set(30);
          scene.background = null;
          renderer.render(scene,eye);
        } finally {
          for (const [object,mask] of lines) object.layers.mask = mask;
          eye.layers.mask = layers;
        }
      }
      renderer.render(screen, camera);
    } finally {
      for (const [object, material] of changed) object.material = material;
      for (const [object, mask] of other) object.layers.mask = mask;
      for (const object of helpers) object.visible = true;
      renderer.autoClear = autoClear;
      renderer.shadowMap.enabled = shadows;
      renderer.setRenderTarget(output);
      scene.background = background;
    }
  }
  return render;
}
