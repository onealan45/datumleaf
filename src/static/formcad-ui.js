// Datumleaf offline presentation. Geometry and commands remain in the CAD modules.
// User-authored names, parameter expressions and document values are not translated.
if (window.__FORMCAD_OFFLINE__ === true) {
  document.documentElement.lang = 'zh-Hant-TW';
  document.title = 'Datumleaf｜離線機械設計';
  document.body.classList.add('formcad-offline');
  const byId = (id) => document.getElementById(id);
  const brand = document.querySelector('.ws-brand');
  if (brand) {
    brand.href = '#';
    brand.setAttribute('aria-label', 'Datumleaf 離線說明');
    brand.querySelector('.ws-brand-mark').textContent = 'DL';
    brand.querySelector('b').textContent = 'Datumleaf';
    brand.querySelector('small').textContent = '離線機械設計 · PartMode 核心';
  }
  document.querySelector('.ws-document-kind').textContent = 'MCAD';
  byId('bw-help-title').textContent = 'Datumleaf';
  const statusBrand = document.querySelector('.ws-status-right > a');
  if (statusBrand) statusBrand.textContent = 'Datumleaf';
  const documentMenu = document.querySelector('.ws-doc-menu');
  if (documentMenu) documentMenu.setAttribute('aria-label', 'Datumleaf 離線說明');
  const aboutLink = byId('bw-help-about');
  if (aboutLink) aboutLink.textContent = 'About Datumleaf';
  byId('bw-open-file').accept = '.mcad,.json,.step,.stp,.brep,.iges,.igs,.dxf';
  byId('bw-save-copy').hidden = false;
  byId('bw-save-file').title = '儲存 .mcad 專案檔，包含設計資料與匯入的資源';
  byId('bw-open-btn').title = '開啟設備專案、STEP / BREP / IGES 精確幾何或 DXF 草圖';
  for (const selector of ['#pm-agent-access', '[data-help-audience="agent"]', '#bw-help-agent']) {
    document.querySelectorAll(selector).forEach((element) => { element.hidden = true; });
  }

  const translations = new Map(Object.entries({
    'Save a copy':'另存備份', 'File name (.mcad)':'檔名（.mcad）',
    'Only the file name changes. Project name and part numbers stay the same.':'僅變更備份檔名，專案名稱與料號維持不變。',
    'Home':'常用', 'Sketch':'草圖', '3D Tools':'實體建模', 'Assembly':'組合件',
    'View':'檢視', 'Manage':'管理', 'Output':'輸出', 'Part':'零件', 'Drawing':'工程圖',
    'Undo':'復原', 'Redo':'重做', 'Save':'儲存專案', 'Open':'開啟', 'New':'新增',
    'Help':'說明', 'Close':'關閉', 'Cancel':'取消', 'Apply':'套用', 'Confirm':'確認',
    'Cancel operation':'取消計算', 'Retry rebuild':'重新計算',
    'Done':'完成', 'Delete':'刪除', 'Remove':'移除', 'Edit':'編輯', 'Rename':'重新命名',
    'Add':'新增', 'Update':'更新', 'Reset':'重設', 'Clear':'清除', 'Search':'搜尋',
    'Search commands':'搜尋指令', 'Commands':'指令', 'Command name':'指令名稱', 'Rename project':'重新命名專案', 'Project name':'專案名稱',
    'Model':'模型', 'Refresh exact preview':'更新精確圖紙預覽',
    'Editing shared definition':'編輯共用定義', 'Return to assembly':'返回組合件',
    'Changes apply to every linked instance.':'變更會套用至所有共用此定義的實例。',
    'Readouts':'讀值單位', 'Inputs: mm · °':'輸入：mm · °',
    'Templates':'零件庫', 'Template library':'零件庫與範例', 'Open Template library':'開啟零件庫',
    'Project file':'設備專案', 'Save project':'儲存專案', 'Open project':'開啟專案',
    'Recovery':'復原記錄', 'Recover':'復原記錄', 'New part':'新建零件', 'New assembly':'新建組合件',
    'Extrude':'伸長', 'Cut':'伸長除料', 'Revolve':'旋轉', 'Sweep':'掃掠', 'Loft':'疊層',
    'Fillet':'圓角', 'Fillet edge':'邊線圓角', 'Chamfer':'倒角', 'Chamfer edge':'邊線倒角',
    'Shell':'薄殼', 'Shell body':'薄殼', 'Draft':'拔模', 'Boolean':'布林運算',
    'Mirror':'鏡射', 'Pattern':'陣列', 'Linear pattern':'線性陣列', 'Circular pattern':'環狀陣列',
    'Hole':'孔', 'Hole wizard':'異型孔', 'Thread':'螺紋', 'Press / Pull':'推拉面',
    'Move face':'移動面', 'Offset face':'偏移面', 'Delete face':'刪面修補', 'Replace face':'取代面',
    'Split body':'分割實體', 'Direct edit':'直接建模', 'Structural member':'結構構件',
    'Sheet metal':'鈑金', 'Base flange':'基板', 'Edge flange':'邊緣翻邊', 'Flat pattern':'展開',
    'Weld bead':'焊道', 'Cut list':'切割清單', 'Trim / Extend':'修剪／延伸',
    'Rectangle':'矩形', 'Rect':'矩形', 'Circle':'圓', 'Line':'直線', 'Arc':'圓弧',
    'Ellipse':'橢圓', 'Spline':'樣條', 'Polygon':'多邊形', 'Polyline':'折線', 'Point':'點',
    'Select':'選取', 'Pan':'平移', 'Trim':'修剪', 'Extend':'延伸', 'Offset':'偏移',
    'Extend · click the free endpoint of a line or arc':'延伸 · 點選直線或圓弧的自由端點',
    'Extend · click the boundary line, arc, or circle · Esc cancels':'延伸 · 點選邊界直線、圓弧或圓 · Esc 取消',
    'Extend · overlapping endpoints are ambiguous. Choose a single free line or arc endpoint.':'延伸 · 端點重疊。請改選一個未重疊的自由端點。',
    'Extend · overlapping boundaries are ambiguous. Click a single boundary away from their intersection.':'延伸 · 邊界重疊。請避開交點，點選一條邊界。',
    'Dimension':'尺寸', 'Constraint':'約束', 'Constraints':'約束', 'Construction':'建構線',
    'Finish open':'完成開放線',
    'Construction line · specify first point':'建構線 · 指定第一點',
    'Construction line · specify second point':'建構線 · 指定第二點',
    'Line · specify next point · click the first endpoint to close, or Finish open':'直線 · 指定下一點 · 點選起點閉合，或選「完成開放線」',
    'Coincident':'重合', 'Concentric':'同心', 'Parallel':'平行', 'Perpendicular':'垂直',
    'Tangent':'相切', 'Equal':'等長', 'Symmetric':'對稱', 'Horizontal':'水平', 'Vertical':'垂直',
    'Fixed':'固定', 'Distance':'距離', 'Angle':'角度', 'Radius':'半徑', 'Diameter':'直徑',
    'Width':'寬度', 'Height':'高度', 'Depth':'深度', 'Length':'長度', 'Thickness':'厚度',
    'Insert component':'插入零組件', 'Component':'零組件', 'Mate':'配合', 'Mates':'配合',
    'Add mate':'新增配合', 'Edit in context':'組合件內編輯', 'Exploded view':'爆炸圖',
    'Section view':'剖面視圖', 'Interference':'干涉檢查', 'Clearance':'間隙', 'Measure':'量測',
    'Inspect':'檢查', 'Inspection':'工程檢查', 'Fit':'縮放至適當大小', 'Fit view':'縮放至適當大小',
    'Front':'前視', 'Top':'上視', 'Right':'右視', 'Left':'左視', 'Back':'後視', 'Bottom':'下視',
    'Isometric':'等角', 'Perspective':'透視', 'Orthographic':'正交', 'Grid':'格線',
    'Hide':'隱藏', 'Show':'顯示', 'Isolate':'隔離', 'Show all':'全部顯示', 'Transparent':'透明',
    'Shaded':'著色', 'Edges':'邊線', 'Wireframe':'線架', 'Section':'剖切',
    'Parameters':'參數', 'Properties':'屬性', 'History':'特徵歷程', 'Features':'特徵',
    'Name':'名稱', 'Part number':'料號 PN', 'Material':'材質', 'Materials':'材質',
    'Quantity':'數量', 'Description':'說明', 'Configuration':'組態', 'Configurations':'組態',
    'BOM':'BOM', 'Bill of materials':'材料清單 BOM', 'Export BOM':'匯出 BOM',
    'Balloon':'件號球標', 'Note':'註記', 'Scale':'比例', 'Projection':'投影法',
    'Tolerance':'公差', 'Symmetric tolerance':'對稱公差', 'Limits':'極限尺寸',
    'Front view':'前視圖', 'Top view':'上視圖', 'Right view':'右視圖', 'Section cut':'剖視圖',
    'Export':'匯出', 'Print':'列印', 'Download':'下載', 'Load':'載入',
    'All parts':'全部零件', 'Standard parts':'標準件', 'Basics':'基本零件', 'Mounting':'固定件',
    'Mechanical':'機械', 'Enclosures':'外殼', 'Workshop':'工場', 'Equipment':'設備元件',
    'For people':'開始操作', 'Keyboard and pointer':'鍵盤與滑鼠',
    'Show guided walkthrough':'操作導覽', 'Open full Help':'離線操作說明', 'About Datumleaf':'關於 Datumleaf',
    'Reset keyboard shortcuts':'重設快捷鍵', 'Selection':'選取', 'Face':'面', 'Edge':'邊',
    'Vertex':'頂點', 'Body':'實體', 'Suppressed':'抑制', 'Suppress':'抑制', 'Unsuppress':'解除抑制',
    'Through all':'完全貫穿', 'Blind':'給定深度', 'Up to face':'到指定面',
    'Hole Wizard':'異型孔', 'Direct Push/Pull':'直接推拉', 'Change Radius':'修改孔半徑', 'Replace Face':'取代面', 'Delete Face':'刪面修補',
    'Structural treatment':'構件接合', 'Plane':'基準面', 'Coordinates':'座標系', 'Curve point':'曲線點',
    'Reference curve':'參考曲線', 'Sketch reuse':'草圖重用', 'Align':'對齊', 'Profile':'輪廓', 'Path':'路徑',
    'Partial revolve':'部分旋轉', 'Thicken':'加厚', 'Variable fillet':'變半徑圓角', 'Face fillet':'面圓角',
    'Modeling':'建模', 'Solid editing':'實體編輯', 'Advanced shape':'進階形狀', 'Reference':'基準',
    'Start':'開始', 'Filter':'過濾', 'Auto':'自動', 'Select other':'選取其他', 'Box select':'框選',
  }));
  const originalTexts = new WeakMap();
  let language = 'zh-Hant';
  const controlSelector = '.wsr-label, .wsg-title, .wsr-group-label, [data-workspace], .ws-quick-btn, .ws-v5-command footer button, #bw-help button, #bw-help a, .ws-help h3, button[data-v5-command], button[data-command-target], #bw-kernel-operation button, #bw-command-search-open, #bw-command-search header, .ws-command-search-field, #bw-project-rename-title, #bw-copy-title, #bw-copy-dialog label, #bw-copy-dialog form > p:first-of-type, .ws-project-units, #bw-project-input-units, #bw-drawing-workspace-open, .ws-drawing-workspace-tabs, #bw-drawing-preview-refresh, #bw-shared-definition-banner > span > b, #bw-shared-definition-scope, #bw-shared-definition-return';
  const documentSelector = '[data-part-id], [data-occurrence-id], [data-runtime-occurrence-id], [data-body-id], #bw-history, #bw-param-list';
  function translateControl(element) {
    if (element.closest(documentSelector)) return;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('script, style, svg, code, input, textarea')) continue;
      const current = node.nodeValue.trim();
      const old = originalTexts.get(node);
      const original = old && (current === old || current === translations.get(old)) ? old : current;
      if (!translations.has(original)) continue;
      originalTexts.set(node, original);
      const translated = language === 'en' ? original : translations.get(original);
      if (current !== translated) node.nodeValue = node.nodeValue.replace(current, translated);
    }
  }
  function translateTree(root) {
    if (!(root instanceof Element)) return;
    if (root.matches(controlSelector)) translateControl(root);
    root.querySelectorAll(controlSelector).forEach(translateControl);
  }
  const observer = new MutationObserver((records) => {
    const roots = new Set();
    for (const record of records) {
      if (record.type === 'characterData') {
        const control = record.target.parentElement?.closest(controlSelector);
        if (control) roots.add(control);
      } else for (const node of record.addedNodes) {
        if (node instanceof Element) roots.add(node);
        else if (node.parentElement?.matches(controlSelector)) roots.add(node.parentElement);
      }
    }
    for (const root of roots) translateTree(root);
  });

  const tools = document.createElement('div');
  tools.className = 'formcad-tools';
  tools.innerHTML = '<span class="formcad-offline-tag" title="程式與幾何核心可離線運作。專案單位顯示在狀態列。">● 完全離線</span><button type="button" id="formcad-language" title="Switch interface language">EN</button><button type="button" id="formcad-about-open" title="離線說明與版本狀態">說明</button>';
  document.querySelector('.ws-app-actions').appendChild(tools);
  byId('formcad-language').addEventListener('click', () => {
    language = language === 'en' ? 'zh-Hant' : 'en';
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-Hant-TW';
    byId('formcad-language').textContent = language === 'en' ? '繁中' : 'EN';
    translateTree(document.body);
  });

  const about = document.createElement('dialog');
  about.id = 'formcad-about';
  about.setAttribute('aria-labelledby', 'formcad-about-title');
  about.innerHTML = `<form method="dialog" class="formcad-about-head"><div><small>Datumleaf · OFFLINE MECHANICAL CAD</small><h2 id="formcad-about-title">離線機械設計工作區</h2></div><button value="close" aria-label="關閉說明">×</button></form>
    <div class="formcad-about-content">
      <p>Datumleaf 使用內嵌的 OpenCascade 幾何核心。設計資料留在這台電腦上。</p>
      <h3>開始設計</h3>
      <ol>
        <li>到「零件庫與範例」開啟範例，或新增空白零件。</li>
        <li>畫草圖、標註尺寸，再用伸長、除料或旋轉建立特徵。要修改尺寸，可回到特徵歷程編輯。</li>
        <li>在組合件中插入零組件，設定固定件與配合，再檢查自由度、行程、間隙及干涉。</li>
        <li>選「儲存專案」保留可編輯的設計。要匯出 STEP、網格或工程圖，請選「輸出」。</li>
      </ol>
      <h3>儲存與復原</h3>
      <p>請為每台設備保留一份 <b>.mcad</b> 專案檔，內含設計資料與匯入的資源。關閉前請確認檔案已儲存。清除瀏覽器資料會影響復原記錄，請另存專案檔備份。</p>
      <h3>大型專案的輕量開啟</h3>
      <p>重建完成後，選「儲存含預覽專案」。下次開啟時可先旋轉、縮放及選取零件。預覽過大時，程式會提示並只儲存完整設計。</p>
      <ul>
        <li>要查看單一零件的精確幾何，請選取零件，再按「載入所選零件」。</li>
        <li>要完整量測、編輯或輸出，請按「載入完整精確模型」。需要整個組合件一起求解時，程式會提示並載入完整模型。</li>
        <li>取消載入後，仍會保留專案與預覽。</li>
      </ul>
      <h3>匯入檔案</h3>
      <p>「開啟」支援 .mcad、相容的 PartMode 專案 JSON、STEP、IGES、單一實體 BREP 及部分 DXF 草圖。匯入 STEP 時不會重建來源軟體的特徵歷程。BREP 以毫米讀寫。</p>
      <p>要匯入 STL、OBJ 或自包含的 GLB／glTF，請到「輸出」選 Reference meshes。指定單位與向上軸，匯入後核對尺寸。這些檔案會保留為參考網格。</p>
      <h3>工程版限制</h3>
      <p>曲面可建立平面、邊界面、放樣與掃掠，也可縫合、偏移、加厚或封閉成實體。修剪與延伸限於平面或圓柱面的矩形參數區域。修改曲面後，若程式提示面或邊線參照失效，請重新選取。直接參照曲面本體的操作會保留參數關聯。</p>
      <p>鈑金支援基板直邊 1° 到 179° 翻邊、折彎補償與展開。連續翻邊、一般自由曲面修剪及其他專有 CAD 格式仍有限制。大型設備的效能請參閱該版本的驗收報告。</p>
      <h3>操作提示</h3>
      <p>拖曳滑鼠旋轉或平移，捲動滾輪縮放。按 <kbd>F</kbd> 顯示完整模型，按 <kbd>Esc</kbd> 取消指令，按 <kbd>Ctrl Z</kbd> 復原。選取面或邊線後按右鍵可開啟情境工具。到主說明可查看及自訂快捷鍵。</p>
      <h3>來源與授權</h3><p>以 <a href="https://github.com/BOMWiki/partmode" target="_blank" rel="noopener noreferrer">PartMode</a> 為基礎（Sphinx／BOMWiki，AGPL-3.0-only），保留原始授權。使用 OpenCascade、Replicad 與 Three.js；以下授權文字直接內嵌於 HTML。</p>
      <details><summary>第三方授權與聲明</summary><div id="formcad-licenses"></div></details>
    </div>`;
  document.body.appendChild(about);
  const openAbout = (event) => {
    event?.preventDefault();
    if (!about.open) about.showModal();
  };
  brand?.addEventListener('click', openAbout);
  byId('formcad-about-open').addEventListener('click', openAbout);
  for (const link of [statusBrand, documentMenu, byId('bw-help-full'), aboutLink]) {
    if (!link) continue;
    link.href = '#';
    link.addEventListener('click', openAbout);
  }
  const faq = document.querySelector('#bw-help .cs-faq');
  if (faq) {
    faq.replaceChildren();
    const note = document.createElement('p');
    note.textContent = 'Datumleaf 是 PartMode 的離線衍生版本。點選右上角「說明」可查看儲存方式、目前驗收範圍及完整授權。';
    faq.appendChild(note);
  }
  const licenseContainer = byId('formcad-licenses');
  try {
    for (const notice of JSON.parse(byId('formcad-license-notices')?.textContent || '[]')) {
      const section = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = notice.name;
      const text = document.createElement('pre');
      text.textContent = notice.text;
      section.append(summary, text);
      licenseContainer.appendChild(section);
    }
  } catch { licenseContainer.textContent = '授權文字無法顯示，請參閱原始碼中的 LICENSE 與 vendor 授權檔。'; }
  translateTree(document.body);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
}
