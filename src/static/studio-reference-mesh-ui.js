import * as THREE from './vendor/three.module.min.js';
import { importReferenceMesh, exportReferenceMeshes } from './studio-mesh-exchange.js';
import { appendProjectReferenceMeshes, updateProjectReferenceMesh, decodeReferenceMesh, meshBase64ToBytes, REFERENCE_MESH_LIMITS } from './studio-reference-mesh.js';

export function mountReferenceMeshTools({ getProject, getRevision, commitProject, beginOperation, notify, newId, scene, fitBounds, modelMeshes }) {
  const button = document.getElementById('bw-reference-mesh-open');
  if (!button) return null;
  const dialog = document.createElement('dialog'); dialog.id = 'bw-reference-mesh'; dialog.className = 'ws-v5-command'; dialog.setAttribute('aria-labelledby', 'bw-mesh-title');
  dialog.innerHTML = `<header><h2 id="bw-mesh-title">參考網格與網格交換</h2></header><p>匯入靜態三角網格，作為外形參考。網格不納入精確體積、布林、工程圖或 BOM；材質貼圖與動畫不保留。</p>
    <div class="ws-v5-command-fields"><label>STL / OBJ 單位<select id="bw-mesh-units"><option value="mm">毫米 mm</option><option value="in">英吋 in</option><option value="m">公尺 m</option></select></label><label>STL / OBJ 向上軸<select id="bw-mesh-axis"><option value="z">Z 軸向上</option><option value="y">Y 軸向上</option></select></label><label class="is-wide">匯入檔案<input id="bw-mesh-file" type="file" accept=".stl,.obj,.glb,.gltf"></label></div>
    <p>GLB / glTF 依格式使用公尺與 Y 軸向上，自動轉為 CAD 座標。檔案須自包含；上限 40 MiB、128 網格、合計 100 萬頂點或三角形。</p>
    <h3>專案內的參考網格</h3><div id="bw-mesh-list"></div>
    <div class="ws-v5-command-fields"><label>匯出內容<select id="bw-mesh-export-scope"><option value="references">可見參考網格</option><option value="model">可見模型與參考網格</option></select></label><label>匯出格式<select id="bw-mesh-export-format"><option value="obj">OBJ（mm / Z-up）</option><option value="stl">STL（二進位，mm / Z-up）</option><option value="glb">GLB（自包含，m / Y-up）</option><option value="gltf">glTF（自包含，m / Y-up）</option></select></label></div>
    <p>模型匯出採目前顯示的三角網格近似精度。需精確幾何時，使用 STEP 或 BREP 匯出。</p><p id="bw-mesh-status" role="status"></p><p id="bw-mesh-error" class="ws-v5-command-error" role="alert"></p><footer><button id="bw-mesh-export" type="button">下載網格</button><button id="bw-mesh-close" type="button">完成／取消匯入</button></footer>`;
  document.querySelector('.cadstudio-app').append(dialog);
  const style = document.createElement('style'); style.textContent = `
    #bw-reference-mesh{max-width:720px;width:calc(100vw - 48px)}
    #bw-reference-mesh>header{padding:12px 16px}#bw-reference-mesh>h3{margin:12px 16px}
    #bw-reference-mesh>p{margin:12px 16px;font-size:12px;line-height:1.6;color:var(--v3-muted,#abb8c7)}
    #bw-mesh-list{max-height:230px;overflow:auto;display:grid;gap:6px;margin:8px 16px 16px}
    .mesh-reference-row{display:flex;align-items:center;gap:8px;padding:6px;border-bottom:1px solid var(--v3-line-soft,#35404d)}
    .mesh-reference-row span{flex:1;overflow-wrap:anywhere}
    .mesh-reference-row button{font:inherit;padding:6px 9px;border:1px solid var(--v3-line,#455869);border-radius:3px;background:var(--v3-rail,#253542);color:inherit;cursor:pointer}
    .mesh-reference-row button:hover{border-color:#70c5c2}.mesh-reference-row button:focus-visible{outline:2px solid #70c5c2;outline-offset:2px}
    .mesh-reference-row small{display:block;font-size:11px;color:var(--v3-muted,#abb8c7)}
  `; document.head.append(style);
  const $ = id => document.getElementById('bw-mesh-' + id);
  const group = new THREE.Group(); group.name = 'Reference meshes (approximate)'; group.rotation.x = -Math.PI / 2; scene.add(group);
  const rendered = new Map(); let generation = 0;
  const records = () => getProject().extensions?.meshReferences || [];
  function readMesh(reference) {
    const resource = getProject().resources.find(entry => entry.id === reference.resourceId);
    return { name: reference.name, ...decodeReferenceMesh(meshBase64ToBytes(resource.data)) };
  }
  function dispose(entry) { group.remove(entry.object); entry.object.geometry.dispose(); entry.object.material.dispose(); }
  function refresh() {
    const references = records(), ids = new Set(references.map(reference => reference.id));
    for (const [id, entry] of rendered) if (!ids.has(id)) { dispose(entry); rendered.delete(id); }
    for (const reference of references) {
      let entry = rendered.get(reference.id);
      if (entry && entry.sha256 !== reference.sha256) { dispose(entry); rendered.delete(reference.id); entry = null; }
      if (!entry) {
        const mesh = readMesh(reference), geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3)); geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1)); geometry.computeVertexNormals();
        const object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x70c5c2, roughness: 0.7, side: THREE.DoubleSide })); object.userData.referenceMesh = true;
        group.add(object); entry = { object, sha256: reference.sha256, vertices: mesh.positions.length / 3, triangles: mesh.indices.length / 3 }; rendered.set(reference.id, entry);
      }
      entry.object.visible = reference.visible; entry.object.name = reference.name;
    }
    group.updateMatrixWorld(true);
    if (!dialog.open) return;
    $('list').replaceChildren();
    if (!references.length) $('list').textContent = '尚未匯入參考網格。';
    for (const reference of references) {
      const entry = rendered.get(reference.id), row = document.createElement('div'); row.className = 'mesh-reference-row'; row.dataset.meshId = reference.id;
      const visible = document.createElement('input'); visible.type = 'checkbox'; visible.checked = reference.visible; visible.setAttribute('aria-label', '顯示 ' + reference.name);
      visible.addEventListener('change', () => commitProject('Set reference mesh visibility', project => updateProjectReferenceMesh(project, reference.id, { visible: visible.checked })));
      const label = document.createElement('span'); label.textContent = reference.name; const detail = document.createElement('small'); detail.textContent = reference.sourceFormat.toUpperCase() + ' · ' + entry.vertices + ' 頂點 · ' + entry.triangles + ' 三角形 · 近似參考'; label.append(detail);
      const fit = document.createElement('button'); fit.type = 'button'; fit.textContent = '定位'; fit.dataset.meshAction = 'fit'; fit.addEventListener('click', () => { dialog.close(); fitBounds(new THREE.Box3().setFromObject(entry.object)); });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '移除'; remove.dataset.meshAction = 'remove'; remove.addEventListener('click', () => commitProject('Remove reference mesh', project => updateProjectReferenceMesh(project, reference.id, { remove: true })));
      row.append(visible, label, fit, remove); $('list').append(row);
    }
  }
  function busy(value) { for (const id of ['file', 'export', 'units', 'axis']) $(id).disabled = value; dialog.setAttribute('aria-busy', String(value)); }
  const close = () => { generation++; busy(false); dialog.close(); };
  $('close').addEventListener('click', close);
  dialog.addEventListener('cancel', () => { generation++; busy(false); });
  dialog.addEventListener('close', () => { generation++; busy(false); });
  button.addEventListener('click', () => beginOperation(() => { $('error').textContent = ''; $('status').textContent = ''; dialog.showModal(); refresh(); }));
  $('file').addEventListener('change', async event => {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    const current = ++generation, revision = getRevision(), unit = $('units').value, axis = $('axis').value;
    $('error').textContent = ''; $('status').textContent = '正在解析與驗證網格…'; busy(true);
    const isCurrent = () => current === generation && dialog.open && revision === getRevision();
    try {
      if (file.size > REFERENCE_MESH_LIMITS.fileBytes) throw new Error('檔案超過 40 MiB，尚未讀入。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isCurrent()) throw new Error('專案已變更或匯入已取消，未加入網格。');
      const imported = await importReferenceMesh(bytes, { format: file.name.split('.').pop(), name: file.name, units: unit, upAxis: axis });
      if (!isCurrent()) throw new Error('專案已變更或匯入已取消，未加入網格。');
      commitProject('Import reference mesh', project => appendProjectReferenceMeshes(project, imported, newId));
      refresh(); $('status').textContent = '已加入 ' + imported.meshes.length + ' 個參考網格；請儲存專案以保留。'; notify($('status').textContent);
    } catch (error) { if (current === generation) { $('status').textContent = ''; $('error').textContent = error.message; } }
    finally { if (current === generation) busy(false); }
  });
  $('export').addEventListener('click', async () => {
    const current = ++generation; busy(true); $('error').textContent = ''; $('status').textContent = '正在產生網格檔案…';
    try {
      const format = $('export-format').value, name = getProject().name;
      const meshes = records().filter(reference => reference.visible).map(readMesh);
      if ($('export-scope').value === 'model') meshes.unshift(...modelMeshes());
      const blob = await exportReferenceMeshes(meshes, format);
      if (current !== generation || !dialog.open) return;
      const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_') + '-mesh.' + format; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('status').textContent = '已下載 ' + format.toUpperCase() + ' 網格。';
    } catch (error) { if (current === generation) { $('status').textContent = ''; $('error').textContent = error.message; } }
    finally { if (current === generation) busy(false); }
  });
  return { refresh, visibleMeshes: () => records().filter(reference => reference.visible).map(readMesh) };
}
