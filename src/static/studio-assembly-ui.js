const controls = new Map(Object.entries({
  'Assembly structure': '組合結構',
  'Assembly constraint': '組合件配合',
  'Linked component occurrences': '連結零組件實例',
  'Exact recognized hardware stack': '扣件組規格',
  'Associative occurrence-level Boolean': '實例關聯除料',
  'Create assembly from this part': '從此零件建立組合件',
  'Insert reusable component': '插入零組件',
  'Create linked duplicate': '建立連結副本',
  'Make component independent': '將零組件設為獨立',
  'Replace component definition': '置換零組件定義',
  'Edit component variant parameters': '編輯零組件規格與變體',
  'Drag component and solve mates': '依配合拖曳零組件',
  'Edit component in assembly context': '在組合件中編輯零件',
  'Editing in assembly context': '正在組合件中編輯',
  'Return to assembly': '返回組合件',
  'Create component pattern': '建立零組件陣列',
  'Update Smart Fastener': '更新智慧扣件',
  'Insert Smart Fastener': '插入智慧扣件',
  'Smart Fastener name': '智慧扣件名稱',
  'Target occurrence ID': '目標實例識別碼',
  'Assembly Cut / Hole': '組合除料／孔',
  'Assembly name': '組合件名稱',
  'First occurrence name': '第一個實例名稱',
  'Fix first component at its current origin': '將第一個零組件固定在目前原點',
  Definition: '零件或組合件定義',
  'Occurrence name': '實例名稱',
  'Fix at base transform': '固定在指定位置',
  'Independent part name': '獨立零件名稱',
  'Replacement definition': '替換後的定義',
  'Feature name': '特徵名稱',
  Family: '類別',
  'Rectangular cut': '矩形除料',
  'Circular hole': '圓孔',
  'Exact direct occurrence bodies': '直接實例的精確實體',
  'selected. Select bodies before opening this command; semantic clients may rebind the target field while it is open.': '項已選取。請先選好目標實體再開啟此工具。',
  'Assembly-space origin (X, Y, Z)': '組合件座標原點 (X, Y, Z)',
  'Through-all direction (X, Y, Z)': '貫穿方向 (X, Y, Z)',
  'Profile X direction (X, Y, Z)': '輪廓 X 軸方向 (X, Y, Z)',
  'Width (mm)': '寬度 (mm)',
  'Height (mm)': '高度 (mm)',
  'Diameter (mm)': '直徑 (mm)',
  'Suppress this assembly feature': '抑制此組合特徵',
  'The tool is defined in assembly coordinates and extends through every selected body. Exact preview evaluates a private OCCT Boolean for each occurrence; the shared part definition and unselected linked siblings remain unchanged.': '切除會在組合件座標中貫穿所有選取的實體。預覽逐件計算，共用定義及未選取的實例維持原狀。',
  'Preview revalidates the current document hash, catalog choices, persistent topology references, and all six mates before anything is stored.': '預覽會重新核對專案版本、規格、幾何參照與六個配合。套用後才會寫入專案。',
  'Parameter overrides — one name = expression per line': '實例參數覆寫，每行輸入「名稱 = 運算式」',
  'Occurrences with the same overrides share one exact cached variant; other values remain independent.': '參數覆寫相同的實例共用同一個變體。其他變體不受影響。',
  'Handle mode': '拖曳模式',
  Translate: '平移', Rotate: '旋轉', Snap: '鎖點間距', 'Rigid 4×4 transform': '剛體變換矩陣 4 × 4',
  'Drag the handle. Every connected component previews from the simultaneous mate solution; Apply stores the settled chain atomically.': '拖曳把手可預覽相連零件的配合結果。按「套用」一次更新整組位置。',
  Open: '開啟',
  'for in-context part editing. The assembly remains the owning document.': '以便在組合件內編輯。變更會保留在原組合件中。',
  'Return from the active component edit context to the owning assembly.': '結束零件編輯並返回所屬組合件。',
  'Pattern name': '陣列名稱', Type: '類型', Circular: '圓形', Linear: '線性', 'Generated count': '新增實例數', Spacing: '間距', 'Total angle': '總角度',
  'Mate name': '配合名稱', 'Component to fix': '要固定的零組件',
  'Locks this component at its current assembly position.': '將此零組件固定在目前位置。',
  'Anchor component': '基準零組件', 'Moving component': '活動零組件', 'Anchor reference': '基準參照', 'Moving reference': '活動參照',
  Angle: '角度', 'Offset / distance': '偏移量／距離', 'Flip alignment direction': '反轉對齊方向',
  'Choose Anchor or Moving reference, then click a flat face in the viewport. The selected face is highlighted blue.': '先選「基準參照」或「活動參照」，再點模型上的平面。選取的面會顯示藍色。',
  'Width component': '槽寬零組件', 'First width reference': '第一個槽面', 'Second width reference': '第二個槽面',
  'Tab component': '凸榫零組件', 'First tab reference': '第一個凸榫面', 'Second tab reference': '第二個凸榫面',
  'Centers the two tab references between the ordered width references.': '將兩個凸榫面置中於兩個槽面之間。',
  'First symmetric component': '第一個對稱件', 'Second symmetric component': '第二個對稱件',
  'First symmetric reference': '第一個對稱參照', 'Second symmetric reference': '第二個對稱參照',
  'Symmetry-plane component': '對稱面所屬零組件', 'Symmetry-plane reference': '對稱面參照',
  'Constrains the first two references symmetrically about the third component plane.': '使前兩個參照對稱於第三個零組件的指定平面。',
  'Path component': '路徑零組件', 'Path sketch': '路徑草圖', 'Follower component': '從動零組件', 'Follower reference': '從動參照',
  'Path references are persistent sketches explicitly authored with the path role.': '請選擇建立時指定為路徑的草圖。',
  'First component': '第一個零組件', 'Second component': '第二個零組件', 'First axis reference': '第一軸參照', 'Second axis reference': '第二軸參照',
  'Motion ratio': '位移比', 'Motion offset': '位移偏移量',
  'Couples signed displacement along the two ordered axes using the authored ratio and offset.': '依位移比和偏移量連動兩軸。位移正負依各軸方向決定。',
  'Minimum distance': '最小距離', 'Maximum distance': '最大距離', 'Minimum angle': '最小角度', 'Maximum angle': '最大角度',
  'The solver keeps the measured relationship inside the inclusive authored range.': '允許範圍包含最小值與最大值。',
  'Gear ratio': '齒輪比', 'Angular offset': '角度偏移', 'Minimum angle limit': '角度下限', 'Maximum angle limit': '角度上限',
  'Couples the two ordered axis rotations so the second turns opposite the first at the authored positive ratio.': '第二軸依指定的正齒輪比，沿第一軸的反方向旋轉。',
  'Collapses the concentric axis pair to one rotational DOF. Leave both limits empty for a free hinge.': '兩軸同心後保留一個旋轉自由度。上下限均留白即可自由旋轉。',
  'Engineering appearance': '材料與外觀', 'Axial model structure': '軸向結構', 'Persistent exact measurement': '精確量測記錄',
  'Display-only assembly view': '僅變更顯示', 'Save non-destructive section': '儲存剖面檢視', 'Save exploded view step': '儲存爆炸檢視步驟',
  'Create axial stage group': '建立軸向分組', 'Save measurement': '儲存量測', 'Assign material and appearance': '指定材質與外觀',
  'Section name': '剖面名稱', Mode: '模式', 'Single plane': '單平面', 'Quarter section': '四分之一剖面', 'Three-plane box': '三平面剖切',
  Offset: '偏移量', 'Scope occurrence ID (blank = all)': '實例識別碼，留白套用全部', 'Section cap': '填滿剖切面', Reverse: '反向',
  'Hatch spacing': '剖面線間距', 'Hatch angle': '剖面線角度', 'Cap fill': '填滿顏色', 'Hatch color': '剖面線顏色',
  'View name': '檢視名稱', 'Translate X': 'X 位移', 'Translate Y': 'Y 位移', 'Translate Z': 'Z 位移',
  'Group name': '群組名稱', 'Ordered occurrence IDs': '依序輸入實例識別碼', 'Matching Distance mate IDs': '對應的距離配合識別碼',
  'First station': '起始位置', 'Stage spacing': '級距', 'Show every stage in this group': '顯示群組內所有級段',
  'Measurement name': '量測名稱', 'Measurement type': '量測類型', Reference: '參照', 'First reference': '第一個參照',
  'Second reference': '第二個參照', 'Choose a reference': '選擇參照', 'Bounding box': '包圍盒', 'Minimum clearance': '最小間隙',
  'Point coordinates': '點座標', 'Point distance': '兩點距離', 'Edge length': '邊長', Radius: '半徑', Diameter: '直徑',
  'Angle between planes': '兩平面夾角', 'Wall thickness': '壁厚',
  'Select the named geometry to measure. Saved values follow later model edits.': '請選擇要量測的幾何參照。儲存的量測會隨模型變更重新計算。',
  'Select exactly two bodies before opening this tool.': '請先在模型樹勾選兩個實體，再開啟此工具。',
  'This measurement uses one exact body.': '此量測需要一個精確實體。',
  'Generic editable material': '材質', 'Generic steel': '通用鋼材', 'Generic stainless steel': '通用不鏽鋼', 'Generic aluminum': '通用鋁材',
  'Generic titanium': '通用鈦材', 'Generic polymer': '通用高分子材料', 'Generic rubber': '通用橡膠', 'Generic glass': '通用玻璃',
  'Generic ceramic': '通用陶瓷', 'Generic carbon composite': '通用碳纖維複合材',
  'Density drives exact mass properties. Generic values remain explicitly editable placeholders.': '質量依密度和實體體積計算。通用材質的密度為參考值，請核對實際牌號。',
  'Interference results': '干涉結果', 'Clearance result': '間隙結果', 'Saved measurements': '已儲存的量測',
  'Mass & geometry health': '質量與幾何檢查', 'Revision-keyed engineering inspection': '本版模型檢查結果',
  'Close results': '關閉結果', 'Mate properties': '配合屬性', 'Edit mate': '編輯配合', 'Delete mate': '刪除配合',
  'Edit shared subassembly': '編輯共用子組合件', 'Edit containing subassembly': '編輯所屬子組合件',
  'Changes update every linked instance of this subassembly.': '所有引用此子組合件的實例都會一起更新。',
  'Edit with exact preview': '以精確預覽編輯', 'Delete feature': '刪除特徵',
  'Assembly cut properties': '組合除料屬性', 'Assembly hole properties': '組合孔屬性',
  'Exact minimum clearance calculated.': '最小間隙已計算。',
  'Select a direct component occurrence to explode.': '請先選取要移動的直接零組件。',
  'Create Distance mates before grouping axial stages.': '請先建立距離配合，再設定軸向分組。',
  'Select a body or component before saving a measurement.': '請先選取實體或零組件，再儲存量測。',
  'Select one or two bodies for a measurement.': '請選取一個或兩個實體進行量測。',
  'This component definition has no editable parameters.': '此零件定義沒有可編輯的參數。',
  'This component has a fixed placement and cannot be dragged.': '此零組件已固定，無法拖曳。',
  'Choose a current reference for this measurement.': '請選取目前模型中有效的量測參照。',
  'Choose two distinct measurement references.': '請選擇兩個不同的量測參照。',
  'This inspection view requires an assembly document.': '請開啟組合件，再使用此檢視。',
  'External mounting holes': '跨零件投影孔位', 'Source hole feature': '來源孔特徵', 'Source circles': '來源圓孔',
  'Local plane': '局部基準面', 'Plane offset (mm)': '平面偏移 (mm)', 'Create projection': '建立投影', 'Update link': '更新連結',
  'Detach link': '解除連結', Name: '名稱', 'Cut with sketch': '以草圖除料',
  'Projected holes follow their source dimensions and the current assembly pose. Select the circles to link.': '選取要連結的圓孔。孔位會依來源尺寸及目前組合件姿態更新。',
  'Enter Edit in assembly on the target component before creating an external hole projection.': '請先在目標零件選擇「組合件內編輯」，再建立外部孔位投影。',
  '允許斜面圓孔正投影為橢圓 / Project tilted circles as ellipses': '允許斜面圓孔正投影為橢圓',
}));

const mates = {
  fixed: '固定', coincident: '重合', concentric: '同心', parallel: '平行', perpendicular: '垂直', tangent: '相切',
  distance: '距離', angle: '角度', slider: '滑動', revolute: '旋轉', width: '寬度', symmetry: '對稱', path: '路徑',
  'linear-coupler': '線性耦合', 'limit-distance': '距離限制', 'limit-angle': '角度限制', gear: '齒輪', hinge: '鉸鏈',
};
const dimensions = {
  length: '長度', width: '寬度', height: '高度', thickness: '厚度', diameter: '直徑', extension: '伸出量', stroke: '行程', wall: '壁厚',
  slot_width: '槽寬', slot_depth: '槽深', cavity_width: '內槽寬', cavity_depth: '內槽深', bore_dia: '孔徑', bore_diameter: '內徑',
  outer_dia: '外徑', outside_diameter: '外徑', hole_pitch: '孔距', end_margin: '端部保留距離', hole_dia: '安裝孔徑', hole_depth: '孔深',
  counterbore_dia: '沉孔直徑', counterbore_depth: '沉孔深度', groove_depth: '導槽深度', groove_height: '導槽高度',
  cap_thickness: '端蓋厚度', tie_dia: '拉桿直徑', rod_dia: '活塞桿徑', pilot_dia: '止口直徑', pilot_height: '止口高度',
  shaft_dia: '軸徑', shaft_length: '出軸長度', mount_pitch: '安裝孔距', pitch: '導程', nut_dia: '螺帽外徑', nut_length: '螺帽長度',
  nut_position: '螺帽位置', flange_dia: '法蘭直徑', flange_height: '法蘭高度', face_height: '感測端高度', connector_dia: '接頭直徑',
  connector_length: '接頭長度', pad_dia: '腳座直徑', pad_thickness: '腳座厚度', stem_dia: '調整軸直徑', stem_length: '調整軸長度',
  nut_width: '鎖帽對邊寬', nut_height: '鎖帽高度', thread_major: '螺紋大徑', coarse_pitch: '粗牙牙距', head_across_flats: '頭部對邊寬',
  head_height: '頭部高度', across_flats: '對邊寬',
};

function controlText(value) {
  if (controls.has(value)) return controls.get(value);
  return value
    .replace(/^(Edit )?([a-z -]+) mate$/i, (all, edit, label) => {
      const kind = label.toLowerCase().replaceAll(' ', '-');
      return Object.hasOwn(mates, kind) ? (edit ? '編輯' : '') + mates[kind] + '配合' : all;
    })
    .replace(/^(First|Second) (gear|hinge) (component|axis reference)$/, (_, order, kind, role) =>
      (order === 'First' ? '第一' : '第二') + mates[kind] + (role === 'component' ? '零組件' : '軸參照'))
    .replace(/^(\d+) components? following active mates\.$/, '$1 個零組件依配合連動。')
    .replace(/^Mass and health updated for (\d+) bod(?:y|ies)\.$/, '已更新 $1 個實體的質量與幾何檢查。')
    .replace(/^(\d+) interfering, (\d+) touching\.$/, '干涉 $1 組，接觸 $2 組。')
    .replace(/^(\d+) saved measurements? evaluated\.$/, '已重算 $1 筆量測。')
    .replace(/^The mate graph cannot satisfy the requested component drag\./, '目前的配合無法滿足指定的拖曳位置。')
    .replace(/^Select a direct component occurrence to (replace|duplicate|pattern|make independent|transform)\.$/, '請先在模型樹選取一個直接零組件。')
    .replace(/^Select a direct part occurrence to configure as a variant\.$/, '請先選取直接零件實例，再修改規格。')
    .replace(/^Editing the shared (assembly|part) definition\. Changes apply to every linked instance; use Return to assembly when finished\.$/, '正在編輯共用定義，所有連結實例都會一起更新。完成後請按「返回組合件」。');
}

function readout(value) {
  return value.replace(/^Revision-keyed engineering inspection$/, '本版模型檢查結果')
    .replace(/^([a-f0-9]{64}) · (\d+) exact bodies$/, '$1 · $2 個精確實體')
    .replace(/^Volume: /, '體積 · ').replace(/^Surface area: /, '表面積 · ').replace(/^Mass: /, '質量 · ')
    .replace(/^Center of mass: /, '重心 · ').replace(/^Principal inertia: /, '主慣量 · ')
    .replace('unknown · center of volume ', '未知，體積中心為 ').replace('unknown · assign material to every body', '未知，請先為每個實體指定材質')
    .replace(/unknown · (.+) kg known · (\d+) missing material$/, '未知，已知部分為 $1 kg，$2 個實體缺少材質')
    .replace(/^B-rep health: valid$/, '幾何有效性 · 有效').replace(/^B-rep health: review required$/, '幾何有效性 · 需要檢查');
}

export function installAssemblyControls() {
  const originals = new WeakMap();
  const zh = () => document.documentElement.lang !== 'en';
  function translate(element, convert = controlText) {
    if (!element) return;
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue.trim()) continue;
      const value = node.nodeValue.trim();
      const known = originals.get(node);
      const en = known?.zh === value ? known.en : value;
      const translated = convert(en);
      if (translated === en) continue;
      originals.set(node, { en, zh: translated });
      const next = zh() ? translated : en;
      if (next !== value) node.nodeValue = node.nodeValue.replace(value, () => next);
    }
  }
  const dialog = document.getElementById('bw-v5-command');
  function form() {
    if (!/^(assembly|inspection)-/.test(dialog.dataset.command || '')) return;
    for (const element of dialog.querySelectorAll('header > *, label, #bw-v5-command-error, [data-assembly-drag-status], [data-measurement-references] p, #bw-v5-command-fields > p > b')) {
      if (element.matches('label') && element.querySelector('input[name^="equipment-"]')) {
        translate(element, key => Object.hasOwn(dimensions, key) ? dimensions[key] : key);
      } else translate(element);
    }
    for (const p of dialog.querySelectorAll('#bw-v5-command-fields > p')) {
      if (dialog.dataset.command !== 'inspection-measure') translate(p);
    }
    for (const option of dialog.querySelectorAll('select:is([name="measurementKind"],[name="patternKind"],[name="gizmoMode"],[name="kind"],[name="sectionKind"]) option[value],select[name="materialId"] option[value^="material-generic-"],[data-measurement-references] option[value=""]')) translate(option);
    for (const option of dialog.querySelectorAll('select[name="definition"] option[value^="part:"], select[name="definition"] option[value^="assembly:"]')) {
      translate(option, value => value.replace(/^Part · /, '零件 · ').replace(/^Subassembly · /, '子組合件 · '));
    }
  }
  function context(panel) {
    for (const button of panel.querySelectorAll('[data-occurrence-context],[data-inspection-context],[data-mate-context],[data-assembly-feature-context]')) translate(button);
    if (panel.querySelector('[data-occurrence-context="open-assembly"]')) translate(panel.querySelector('.ctx-body-actions + .ctx-sub'));
    if (panel.querySelector('[data-mate-context]')) {
      translate(panel.querySelector('.ctx-sub'));
      for (const stat of panel.querySelectorAll('.ctx-stat')) translate(stat, value => value.replace(/^Occurrences: /, '實例 · ').replace(/^References: /, '參照 · ').replace(/^Removes DOF: /, '減少自由度 · '));
    }
    if (panel.querySelector('[data-inspection-quantity]')) {
      for (const element of panel.querySelectorAll(':scope > :is(.ctx-t,.ctx-sub,.ctx-stat)')) translate(element, readout);
      for (const element of panel.querySelectorAll('[data-pair-inspection] p')) {
        translate(element, value => value.replace(/ interference$/, ' 干涉').replace(/ clearance$/, ' 間隙'));
      }
    }
  }
  function tree(root) {
    for (const small of root.querySelectorAll('[data-occurrence-action="select"] small')) {
      translate(small, value => value.replace(/ · fully constrained$/, ' · 完全約束').replace(/ · (\d+) DOF$/, ' · $1 自由度'));
    }
    for (const small of root.querySelectorAll('[data-mate-action="select"] small')) {
      translate(small, value => value.replace(/^[a-z-]+/, key => Object.hasOwn(mates, key) ? mates[key] : key));
    }
    for (const small of root.querySelectorAll('[data-inspection-action="toggle"] small, [data-occurrence-pattern-id] > small')) {
      translate(small, value => value.replace(/^plane section/, '單平面剖面').replace(/^quarter section/, '四分之一剖面')
        .replace(/^box section/, '三平面剖切').replace(/^exploded view/, '爆炸檢視').replace(/ · active$/, ' · 使用中')
        .replace(/^circular · (\d+) generated$/, '圓形 · 新增 $1 件').replace(/^linear · (\d+) generated$/, '線性 · 新增 $1 件'));
    }
  }
  function external() {
    const panel = document.getElementById('bw-sketch-external-source')?.closest('fieldset');
    if (panel) for (const item of panel.querySelectorAll('legend,label,button,#bw-sketch-external-help')) translate(item);
    translate(document.getElementById('bw-sketch-reuse-cut'));
  }
  const roots = new Map();
  for (const [id, render] of [
    ['bw-v5-command', form], ['bw-context', context], ['bw-inspector-kind', translate], ['bw-edit-context-banner', node => translate(node.querySelector('b'))],
    ['bw-studio-msg', translate], ['bw-assembly-tree', tree], ['bw-mate-tree', tree], ['bw-inspection-tree', tree], ['bw-sketch-external-help', external],
  ]) {
    const root = document.getElementById(id);
    if (root) roots.set(root, render);
  }
  for (const [root, render] of roots) {
    render(root);
    new MutationObserver(() => render(root)).observe(root, { childList: true, subtree: true });
  }
  new MutationObserver(() => {
    for (const [root, render] of roots) render(root);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
}
