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
    brand.querySelector('small').textContent = '離線機械設計';
  }
  document.querySelector('.ws-document-kind').textContent = 'MCAD';
  byId('bw-help-title').textContent = 'Datumleaf';
  const statusBrand = document.querySelector('.ws-status-right > a');
  if (statusBrand) statusBrand.textContent = 'Datumleaf';
  const focus = document.createElement('button');
  focus.id = 'dl-focus';
  focus.type = 'button';
  focus.title = 'Toggle the model tree and inspector (F8)';
  focus.setAttribute('aria-pressed', 'false');
  focus.setAttribute('aria-controls', 'bw-tree bw-side');
  focus.setAttribute('aria-keyshortcuts', 'F8');
  focus.innerHTML = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.5" y="3" width="17" height="14" rx="1"/><path d="M6 3v14m8-14v14"/></svg> Focus <kbd>F8</kbd>';
  document.querySelector('.ws-doc-menu').replaceWith(focus);
  focus.addEventListener('click', () => focus.setAttribute('aria-pressed', String(focus.getAttribute('aria-pressed') !== 'true')));
  window.addEventListener('keydown', event => {
    if (event.key !== 'F8' || event.repeat || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !focus.offsetWidth ||
        document.querySelector('dialog[open]') || document.activeElement.isContentEditable || document.activeElement.matches('input,textarea,select')) return;
    event.preventDefault();
    focus.click();
  });
  byId('bw-command-search-open').before(document.querySelector('.ws-selection-tools'));
  byId('bw-cmd-mode').after(byId('bw-studio-msg'));
  document.querySelector('.ws-cmd').append(byId('bw-transition-toast'));
  const aboutLink = byId('bw-help-about');
  if (aboutLink) aboutLink.textContent = 'About Datumleaf';
  byId('bw-save-copy').hidden = false;
  for (const selector of ['#pm-agent-access', '[data-help-audience="agent"]', '#bw-help-agent']) {
    document.querySelectorAll(selector).forEach((element) => { element.hidden = true; });
  }

  const translations = new Map(Object.entries({
    'Profile points':'輪廓座標',
    'Assembly sheet':'裝配總圖',
    'Synchronized feed':'同步進給',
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
    'Hole':'孔', 'Hole wizard':'異型孔', 'Thread':'螺紋', 'Press / Pull':'推拉面', 'Press / Pull ↕':'拖曳伸長 ↕',
    'Move face':'移動面', 'Offset face':'偏移面', 'Delete face':'刪面修補', 'Replace face':'取代面',
    'Split body':'分割實體', 'Direct edit':'直接建模', 'Structural member':'結構構件',
    'Sheet metal':'鈑金', 'Base flange':'基板', 'Edge flange':'邊緣翻邊', 'Flat pattern':'展開',
    'Flat / relief':'展開／避讓', 'Surfaces':'曲面',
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
    'Section view':'剖面視圖', 'Interference':'干涉檢查', 'Travel check':'行程檢查', 'Clearance':'間隙', 'Measure':'量測',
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
    'Start':'開始', 'Filter':'篩選', 'Auto':'自動', 'Select other':'選取其他', 'Box select':'框選',
    'TOP':'上視', 'FRONT':'前視', 'RIGHT':'右視', 'ISO':'等角', 'Quick reference':'操作要點',
    'Project':'專案', 'Create':'建立', 'Modify':'修改', 'Transform':'變換', 'Move':'移動', 'Copy':'複製', 'Rotate':'旋轉',
    'Navigation':'視角', 'Fit model':'顯示全圖', 'PDF / Print':'PDF／列印', 'Save measure':'儲存量測', 'Measurements':'量測記錄',
    'Mass & health':'質量與幾何檢查', 'Draw and constrain':'繪製與約束', 'Structure':'組合結構', 'Create assembly':'建立組合件',
    'Smart Fastener':'智慧扣件', 'Assembly Cut / Hole':'組合除料／孔', 'Linked duplicate':'連結複製', 'Make independent':'設為獨立',
    'Replace':'置換', 'Component variant':'零組件變體', 'Drag with mates':'依配合拖曳', 'Rigid mates':'基本配合',
    'Revolute':'旋轉接頭', 'Slider':'滑動接頭', 'Advanced mates':'進階配合', 'Symmetry':'對稱', 'Linear coupler':'線性耦合',
    'Limit distance':'距離限制', 'Limit angle':'角度限制', 'Mechanical mates':'機械配合', 'Gear':'齒輪', 'Hinge':'鉸鏈',
    'Context':'關聯編輯', 'Edit component':'編輯零組件', 'Component pattern':'零組件陣列', 'Explode':'爆炸檢視',
    'Axial stages':'軸向分組', 'Shaded + edges':'著色與邊線', 'Hidden line':'隱藏線', 'Ghost':'半透明',
    'Fit assembly':'顯示完整組合件', 'Assembly STEP':'組合件 STEP', 'Named views':'標準視角', 'Saved view state':'儲存檢視',
    'Save orientation':'儲存視角', 'Save display':'儲存顯示狀態', 'Orientations':'視角', 'Display states':'顯示狀態',
    'Scene and lighting':'場景與光源', 'Preset':'預設', 'Exposure':'曝光', 'RealView-style':'擬真材質', 'Contact shadows':'接觸陰影',
    'Apply scene':'套用場景', 'CAD studio':'工作室', 'Softbox':'柔光', 'Daylight':'日光', 'Dark room':'暗房',
    'Viewport':'視窗', 'Full screen':'全螢幕', 'Exit full screen':'離開全螢幕', 'Navigation help':'操作說明',
    'Add-ins':'增益集', 'Design check':'設計檢查', 'Export model':'匯出模型',
    '— Part Design':'零件設計', '— Assembly Design':'組合件設計', '— In-context Part Design':'組合件內編輯',
    'PART DESIGN':'零件設計', 'ASSEMBLY DESIGN':'組合件設計', '3D modeling':'實體建模',
    'Common modeling and project commands':'常用建模與檔案工具', 'Draw and edit a closed profile':'繪製或修改封閉輪廓',
    'Create and refine solid bodies':'建立實體、編輯特徵與設定基準', 'Insert reusable components and solve explicit mates':'插入零組件，設定配合並檢查干涉',
    'Orient, frame, and inspect the part':'調整視角、顯示方式與光源', 'Project files, recovery, and history':'管理專案檔、復原記錄與組態',
    'Export manufacturing and project files':'匯出模型、網格與工程圖',
    'Search model tree':'搜尋模型樹', 'MODEL':'模型樹', 'Parametric body':'參數化零件', 'Solved component structure':'組合結構',
    'Parametric body · assembly context':'組合件內的參數化零件', 'Origin':'原點', 'Reference geometry':'參考幾何', 'Base plane':'基準面',
    'Datums':'基準', 'Sketches':'草圖', 'Body patterns':'實體陣列', 'Components':'零組件', 'Views & stages':'檢視與分組',
    'Bodies':'實體', 'No active body':'尚無作用中實體', 'Feature history':'特徵歷程', 'Current document state · current':'目前版本',
    'The first solid feature creates a body.':'用「伸長」從草圖建立實體。', 'No features yet. Start with Extrude.':'用「伸長」建立第一個特徵。',
    'INSPECTOR':'屬性', 'Selection properties':'目前選取項目', 'No feature or body selected':'尚未選取物件',
    'Choose a body or feature in the model tree to inspect ownership, dimensions, and rebuild state.':'在模型樹選取實體或特徵，就能查看屬性與編輯選項。',
    'Feature properties':'特徵屬性', 'Body properties':'實體屬性', 'Reusable dimensions':'可重複使用的尺寸',
    'LIVE':'即時', 'EXACT':'精確', 'solid body':'實體', 'surface body':'曲面', 'Make active':'設為作用中',
    'Restore':'還原', 'Delete body':'刪除實體', 'Subtract from active':'自作用中實體減去', 'Intersect with active':'取交集', 'Union with active':'取聯集',
    'Ready':'就緒', 'Ready — pick a feature to start':'選取模型或使用上方工具開始建模', 'Rebuilding…':'正在重建…',
    'Ready — select a component or mate, or insert a component':'選取零組件或配合，也可以插入零組件',
    'A feature is failing — edit or delete it in History':'特徵重建失敗，請在特徵歷程中修改或移除該特徵。',
    'Assembly needs repair — inspect its component definitions and mate diagnostics':'組合件需要修復，請檢查零組件定義與配合診斷。',
    'Enter to apply · Esc to cancel':'Enter 套用 · Esc 取消', 'Select a component or mate · Enter to apply · Esc to cancel':'選取零組件或配合 · Enter 套用 · Esc 取消',
    'Grid 1 mm · Angle 15°':'格線 1 mm · 角度 15°', 'Local kernel':'本機核心', 'Faces':'面', 'Vertices':'頂點', 'Orbit':'環繞',
    'Next face':'下一面', '✓ Use this face':'✓ 使用此面', 'Use the base plane':'使用基準面', 'Click a flat face of the part, or step through them':'點選零件的平面，或逐面選取',
    'Click the faces to open up (or step through them)':'點選要移除的面，或逐面選取', 'Toggle this face':'切換此面', 'Walls':'壁厚', '✓ Apply':'✓ 套用',
    'Click edges on the part to pick them':'點選零件邊線', 'Propagate exact tangent chain':'延伸至相切邊線', 'through all':'完全貫穿',
    'More options':'更多選項', 'Fewer options':'收合選項', 'none':'無', 'linear':'線性', 'circular':'環狀', 'new body':'新實體',
    'add':'合併', 'subtract':'相減', 'intersect':'相交', 'Result':'結果', 'Target':'目標', 'Closed profile recognised':'已辨識封閉輪廓',
    'Finish solid':'完成實體', 'Back to sketch':'返回草圖', 'Undo (Ctrl+Z)':'復原 (Ctrl+Z)', 'Redo (Ctrl+Shift+Z)':'重做 (Ctrl+Shift+Z)',
    'Open the Template library':'開啟零件庫與範例', 'Manage part configurations and design table':'管理零件組態與設計表',
    'Download project file':'儲存專案 (Ctrl+S)', 'Open project file':'開啟 .mcad、.dpart、.dasm、.ddrw、分檔 ZIP、相容 JSON、STEP、BREP、IGES 或 DXF 草圖',
    'Save the editable project with a lightweight display preview':'儲存含輕量預覽的專案，方便下次快速檢視',
    'Recover a local project state':'從本機記錄復原專案', 'Clear part':'清空零件', 'Save with preview':'儲存含預覽專案',
    'Search commands (Ctrl+K)':'搜尋指令 (Ctrl+K)', 'Look normal to the base plane':'正視基準面', 'Create a body with Extrude':'用伸長建立實體',
    'Orbit with left drag':'按住左鍵拖曳以旋轉視角', 'Pan with left drag':'按住左鍵拖曳以平移', 'Fit part (F)':'顯示完整模型 (F)',
    'Selection filter (F6)':'選取篩選條件 (F6)', 'Add parameter':'新增參數', 'Open Drawing workspace':'開啟工程圖工作區',
    'Extrude a closed profile':'將封閉草圖沿垂直方向伸長，建立實體', 'Remove material with a profile':'以草圖輪廓和指定深度移除材料',
    'Revolve a profile around its axis':'將草圖輪廓繞軸旋轉，建立迴轉體', 'Create or cut an exact parametric ellipse':'用橢圓建立實體或除料',
    'Create a standards-aware clearance, tapped, counterbore, or countersink hole':'依規格建立間隙孔、螺紋孔、沉頭孔或埋頭孔',
    'Create an internal or external cosmetic or exact modeled metric reference thread':'建立公制內外螺紋，可選用註記或實體建模',
    'Sweep a catalog structural profile along one exact straight Path segment':'沿直線路徑掃掠型材斷面', 'Trim, join, reinforce, or cap catalog structural members':'修整、接合或補強構件，也可加入端蓋',
    'Model an exact continuous fillet weld on two structural-member supports':'在兩個支撐構件之間建立連續角焊道',
    'Create a sheet-metal base flange or a 1–179-degree edge flange with K-factor bend allowance':'建立鈑金基板或 1° 到 179° 翻邊，以 K 因子計算折彎裕量',
    'Move one persistent planar face by an exact signed distance':'輸入正負距離以移動平面', 'Change the exact radius of a complete cylindrical hole between planar ends':'修改完整圓柱孔的半徑',
    'Replace one persistent planar face with a parallel face from another body':'用另一個實體的平行面取代所選面', 'Delete one persistent planar face and patch to a parallel face on the same body':'移除平面並修補至同一實體的平行面',
    'Promote, reuse, and derive constraint-native sketches':'建立可重複使用的草圖、圖塊與衍生草圖',
    'Sketch tools':'草圖工具', 'Start a sketch on the base plane':'在基準面繪製草圖', 'Open or create a part document before starting a sketch.':'請先開啟或建立零件，才能繪製草圖。',
    'Undo changes':'復原變更', 'Clear this part?':'清空這個零件？', 'The feature history and parameters will be removed. Undo can restore the cleared part.':'即將移除特徵歷程與參數。清空後可按「復原」還原零件。',
    'Unfinished edit':'編輯尚未完成', 'Finish this edit?':'要完成這次編輯嗎？', 'Apply the unfinished edit before continuing, discard only the draft, or keep editing.':'可選擇套用目前變更、捨棄這份草稿，或繼續編輯。',
    'Keep editing':'繼續編輯', 'Discard draft':'捨棄草稿', 'Apply and continue':'套用並繼續', 'Ready to edit.':'現在可以編輯模型。',
    'Your previous part was saved to Recover.':'前一份零件已存入復原記錄。', 'Local recovery is unavailable — use Undo now.':'本機復原功能無法使用，請立即按「復原」。',
    'Start designing':'開始設計', 'Sketch and extrude':'草圖伸長', 'Draw a profile, then drag or enter height':'繪製輪廓，再拖曳或輸入高度',
    'Open a file':'開啟檔案', 'Ctrl+O or drop files here':'按 Ctrl+O 或拖入檔案',
    'Focus':'專注模式', 'Toggle the model tree and inspector (F8)':'收合或顯示模型樹與屬性欄 (F8)',
    'Dismiss notification':'關閉通知', 'Previous part restored':'已還原先前的零件',
    'Click overlapping geometry before using Select other':'先點選重疊的幾何物件，再按「選取其他」',
    'No other selectable item is under the last click':'上次點選的位置沒有其他可選物件',
    'Box select: drag left-to-right for Window, or right-to-left for Crossing.':'框選時，向右拖曳選取完全框住的物件，向左拖曳也會選取與框線相交的物件。',
    'Component occurrence':'零組件實例', 'Generated occurrence':'產生的實例', 'Delete component':'刪除零組件',
    'Check for clearance or export':'勾選以比對間隙或匯出', 'Solver: fully constrained':'求解結果 · 完全約束',
    'Corner relief':'角落避讓', 'Exact K-factor sheet metal':'鈑金 · K 係數法', 'Sheet metal flange':'建立鈑金翻邊',
    'Edit sheet metal flange':'編輯鈑金翻邊', 'Create flange':'建立翻邊', 'Update flange':'更新翻邊', 'Update name':'更新名稱',
    'Derived geometry. Only the feature name is editable.':'幾何形狀由鈑金特徵推導，這裡只能修改名稱。',
    'Flange kind':'特徵類型', 'Flat sheet from one closed profile':'由封閉輪廓建立基板', 'Closed profile sketch':'封閉輪廓草圖',
    'Thickness (mm)':'板厚 (mm)', 'Default bend radius (mm)':'預設折彎半徑 (mm)', 'K-factor':'K 係數',
    'Bend along one full base edge':'沿基板整條邊折彎', 'Profile segment':'輪廓線段', 'Bend side':'折彎方向',
    'Up (top face)':'向上（頂面）', 'Down (bottom face)':'向下（底面）', 'Bend angle (degrees)':'折彎角度 (°)',
    'Bend radius (mm)':'折彎半徑 (mm)', 'Flange length (mm)':'翻邊直段長度 (mm)',
    'Standards-aware cut':'依規格建立孔', 'Hole type':'孔型', 'Metric size':'公制規格', 'Tapped':'攻牙孔',
    'Counterbore':'柱形沉頭孔', 'Countersink':'錐形沉頭孔', 'Center X (mm)':'圓心 X (mm)', 'Center Y (mm)':'圓心 Y (mm)',
    'Support plane Z (mm)':'支撐面 Z (mm)', 'Create hole':'建立孔', 'Update hole':'更新孔',
    'Nominal reference content only. Verify dimensions, fits, tolerances, and process requirements against licensed standards before manufacturing.':'此處為公稱參考值。製造前請依授權標準核對尺寸、配合、公差與製程要求。',
    'Persistent topology direct edit':'直接編輯幾何', 'Feature name':'特徵名稱', 'Target body':'目標實體',
    'Target planar face':'目標平面', 'Target cylindrical hole face':'目標圓柱孔面', 'Signed distance (mm)':'移動距離，含正負號 (mm)',
    'Apply direct edit':'套用直接編輯', 'Update direct edit':'更新直接編輯',
    'Move the target planar face along its outward normal. Distance is signed, finite, nonzero, and bounded to ±1,000,000 mm.':'沿平面外法線移動，正值向外、負值向內。距離不可為零，最大移動量為 1,000,000 mm。',
    'Change a complete cylindrical hole between two perpendicular planar ends. Neighbouring faces and hole axis are preserved; intersecting, split, and partially trimmed holes are refused.':'選擇兩端面均垂直於孔軸的完整圓柱孔。保留相鄰面和孔軸，不支援相交、分割或部分裁切的孔。',
    'Replace the target with a persistent parallel planar face from a distinct body.':'用另一個實體的平行基準面取代目標面。',
    'Delete the target and patch the solid to a distinct persistent parallel planar face on the same body.':'刪除目標面，將同一實體修補到另一個平行面。',
    'Hole radius (mm)':'孔半徑 (mm)', 'Replacement body':'替代實體', 'Replacement planar face':'替代平面', 'Patch-to planar face':'修補至平面',
    'Initialize drawing set':'建立圖紙集', 'Add table':'加入表格',
    'Parts and assemblies':'零件與組合件', 'Link part files to an assembly':'將獨立零件檔連結至組合件',
    'Editable examples':'可編輯範例', 'All templates':'全部範例', 'Help and shortcuts':'說明與快捷鍵',
    'Exploded turbofan':'渦扇引擎爆炸圖', 'Mounting plate':'四孔安裝板', '6 mated modules · 394 exact bodies':'6 個模組 · 394 個實體',
    'Preparing Studio tools…':'正在準備建模工具…', 'PARTS CABINET':'範例分類', 'Editable by design':'修改尺寸',
    'Each part opens with named dimensions and a normal feature history.':'開啟零件後，可在右側參數欄或特徵歷程調整尺寸。',
    'Search components':'搜尋範例', 'Click a card to inspect its recipe':'點選預覽，按兩下開啟', 'Envelope':'外形尺寸', 'Level':'難易度',
    'FEATURE RECIPE':'設計步驟', 'Open editable template':'開啟範例', 'Beginner':'入門', 'Intermediate':'進階', 'Advanced':'高階',
    'Base sketch':'繪製基板草圖', 'Cut 4 holes through':'切出 4 個通孔', 'Outer block':'建立外部方塊', 'Pocket 11 deep':'挖深 11 mm',
    'A dimension-driven square plate with a through hole. The clearest place to learn the feature tree.':'方板中央有一個通孔。可在特徵歷程中分別修改板厚和孔徑。',
    'A rectangular mounting plate with four corner holes controlled by spacing parameters.':'矩形板四角各有一個安裝孔。可修改長、寬、厚度與孔徑。',
    'Open-top rectangular tray made from an outer solid and one pocket cut.':'先建立長方體，再從上方挖除內部，留下底板與側壁。',
    'Previous tools':'顯示前面的工具', 'More tools':'顯示後面的工具', 'Offline':'離線', 'Guide':'說明', 'Template':'範例',
    'Active body':'作用中實體', 'Activate body':'設為作用中實體', 'Hide body':'隱藏實體', 'Show body':'顯示實體',
    'Restore all bodies':'顯示所有實體', 'Isolate body':'只顯示此實體', 'Rename body':'重新命名實體', 'Restore body':'解除抑制', 'Suppress body':'抑制實體',
    'Delete body and dependent features':'刪除實體與相依特徵', 'Project parameter':'專案參數', 'Part parameter':'零件參數',
    'Starter plate':'單孔方板', 'Flat washer':'平墊圈', 'Round spacer':'圓形間隔套', 'Plain shim':'平墊片', 'Shaft collar blank':'軸環毛坯',
    'Machine knob blank':'旋鈕毛坯', 'Four-hole mounting plate':'四孔安裝板', 'Motor flange':'馬達法蘭', 'Camera mounting plate':'相機安裝板',
    'Cable-tie base':'束帶底座', 'Servo horn disk':'伺服機圓盤搖臂', 'Wall bracket foot':'壁掛支架底座', 'Pulley blank':'皮帶輪毛坯',
    'Plain bushing':'軸套', 'Wheel hub':'輪轂', 'Bearing seat plate':'軸承座板', 'Stepped pin':'階梯銷', 'Drill guide':'鑽孔導板',
    'Electronics tray':'電子元件托盤', 'Project-box lid':'外殼上蓋', 'Sensor case':'感測器外殼', 'Battery tray':'電池托盤',
    'Panel nameplate':'面板銘牌', 'Phone stand profile':'手機架側板', 'Utility hook':'掛鉤', 'Router drilling template':'鑽孔樣板',
    'Cable comb blank':'理線梳毛坯', 'Bench-dog plate':'工作臺定位板', 'Exploded turbofan assembly':'渦扇引擎爆炸組合圖',
    'ISO 4017 hexagon head screw':'ISO 4017 六角頭螺絲', 'ISO 4032 hexagon regular nut':'ISO 4032 六角螺帽', 'ISO 7089 plain washer':'ISO 7089 平墊圈',
    'plate, mount, enclosure…':'輸入四孔、滑軌、plate 等名稱', 'Command name / 指令名稱':'輸入工具名稱，例如基準面、圓角',
    'Use + to add a parameter. Enter its name in a dimension to reuse it.':'選「＋零件」建立可用於尺寸組態的參數。「＋全域」供整份專案使用。',
    'No saved orientations':'尚未儲存視角', 'No saved display states':'尚未儲存顯示狀態', 'Nothing selected.':'尚未選取圖形。', 'Delete shape':'刪除圖形',
    'Draw on the top plane, millimetres. Click-click to place; type exact numbers below.':'基準面草圖 · 依序點選定位，也可在下方輸入尺寸（mm）。',
    'Profile sketch':'輪廓草圖',
    'Sketching on the picked face — its outline is dashed. Extrude grows out of the face; Cut digs into it.':'虛線表示所選平面的輪廓。「伸長」向外增加材料，「伸長除料」向內移除材料。',
    'Lathe profile: x is radius from the axis (keep shapes at x ≥ 0), y is height. It spins around the left edge.':'以左側邊線為旋轉軸。X 為半徑，須大於或等於 0。Y 為高度。',
    'Draw and constrain reusable members on the exact sketch plane. Apply commits through the typed document transaction; Cancel leaves the project unchanged.':'在草圖平面繪製並約束可重用的圖形，按「套用」儲存變更。',
    'Drag on the shaded solid, or type an exact distance.':'拖曳著色實體或輸入距離。', 'Height (mm)':'高度（mm）', 'Depth (mm)':'深度（mm）',
    'Project edges':'投影邊線', 'Radius (mm)':'半徑（mm）', 'Walls (mm)':'壁厚（mm）', 'Uses parameters':'引用參數', 'Shapes':'圖形',
    'Delete feature':'刪除特徵', 'Move earlier':'向前移動', 'Move later':'向後移動', 'Roll back after this feature':'回溯至此特徵', 'Clear rollback marker':'清除回溯標記',
    'Cancel the current operation':'取消目前操作', 'Apply the current operation':'套用目前操作', 'Fit the part to the view':'顯示完整零件',
    'Cycle component, body, face, edge, and vertex selection filters':'切換零組件、實體、面、邊線與頂點篩選條件', 'Arm Window or Crossing box selection':'啟用視窗框選或交叉框選',
    'Delete the selected feature':'刪除選取的特徵', 'Right-click a selection for its context toolbar. Right-drag to choose Isolate, Edit, Suppress, or Hide with a four-way mouse gesture.':'選取後按右鍵開啟工具列。按住右鍵往四個方向拖曳，可隔離、編輯、抑制或隱藏。',
    'This part has no local parameters. Feature suppression configurations are still available.':'這個零件尚未設定參數，仍可用組態控制特徵抑制。',
    'Configurations are available only for a part document, not an assembly root.':'組態僅適用於零件。請先開啟零件再設定組態。',
    'Sketching':'繪製草圖', 'Your files':'專案檔案', 'Configurations and drawings':'組態與工程圖', 'Start a sketch.':'新增草圖。', 'Choose':'選取', 'for the base plane, or choose':'可直接使用基準面，也能按',
    'to select a supported flat face.':'選擇零件上的平面。', 'Draw a closed profile.':'繪製封閉輪廓。', 'Place a rectangle, circle, or polygon. Select it to type exact dimensions.':'畫出矩形、圓或多邊形，再選取圖形輸入精確尺寸。',
    'Make it solid.':'建立實體。', 'Enter the height and choose':'輸入高度，按', '. Every later feature appears in History.':'。之後新增的特徵會列在特徵歷程中。',
    'Configure it.':'設定組態。', 'Use':'按', 'when a design table defines named part variants.':'，用設計表管理不同規格的零件。',
    'Export it.':'輸出設計。', 'for STEP, STL, AMF, 3MF, project, or SVG drawing output from the active settled configuration.':'，依目前組態產生 STEP、STL、AMF、3MF、專案檔或 SVG 工程圖。',
    'Insert a component.':'插入零組件。', 'Choose an embedded definition or another part saved in this browser. The new occurrence becomes selected.':'選取內嵌定義或瀏覽器已儲存的零件。插入後會自動選取新的實例。',
    'Place the component.':'放置零組件。', 'Use its starting X, Y, and Z values for a rough position; mates own the final exact placement.':'先輸入 X、Y、Z 初始位置，再透過配合決定最終位置。',
    'Add a mate.':'新增配合。', 'Choose Anchor or Moving reference, then click the intended flat face in the viewport. The active face highlights blue.':'選擇固定或移動參考，再點選視窗中的平面。作用中的面會顯示藍色。',
    'Check freedom.':'檢查自由度。', "The component tree reports each occurrence's remaining degrees of freedom and the Mates group reports solver state.":'零組件樹列出各實例的剩餘自由度，配合區列出求解狀態。',
    'Inspect and export.':'檢查並輸出。', 'Use exact interference, clearance, section, exploded-view, STEP, and drawing outputs only after the assembly has settled.':'等組合件重建完成，再檢查干涉、間隙、剖面或爆炸圖，並匯出 STEP 或工程圖。',
  }));
  let language = 'zh-Hant';
  globalThis.__datumleafTemplateName = name => translations.get(name) || name;
  const commandNames = new Map();
  for (const [en, zh] of translations) {
    if (en === zh) continue;
    commandNames.set(en, [zh]);
    commandNames.set(zh, [...(commandNames.get(zh) || []), en]);
  }
  globalThis.__datumleafCommandNames = label => commandNames.get(label) || [];

  byId('bw-sk-project').querySelector('.wsr-label').textContent = 'Project edges';
  document.querySelector('#bw-help .cs-help h3').textContent = 'Quick reference';
  const start = document.querySelector('.ws-doc-start');
  start.href = '#';
  start.textContent = 'Templates';
  start.addEventListener('click', event => {
    event.preventDefault();
    byId('bw-templates-open').click();
  });
  const card = document.querySelector('.ws-welcome-card');
  const heading = card.querySelector('.ws-welcome-heading');
  const actions = card.querySelector('.ws-welcome-actions');
  const examples = card.querySelector('.ws-welcome-popular');
  const help = byId('bw-welcome-help');
  const templates = byId('bw-welcome-templates');
  const title = byId('bw-welcome-title');
  title.textContent = 'Start designing';
  help.textContent = 'Help and shortcuts';
  heading.replaceChildren(title, help);
  templates.classList.remove('ws-primary');
  templates.innerHTML = 'All templates <span aria-hidden="true">→</span>';
  const examplesHead = card.querySelector('.ws-welcome-lede');
  examplesHead.textContent = 'Editable examples';
  examplesHead.appendChild(templates);
  heading.after(actions);
  const files = document.createElement('button');
  files.id = 'dl-welcome-files';
  files.type = 'button';
  if (byId('bw-welcome-start').disabled) {
    files.disabled = true;
    files.setAttribute('data-welcome-boot-disabled', '');
  }
  files.addEventListener('click', () => byId('dl-files')?.click());
  actions.append(files);
  const paths = {
    sketch: '<path d="M11 4H4v16h16v-7"/><path d="m8 16 1-4L19 2l3 3-10 10zM16 5l3 3"/>',
    open: '<path d="M3 18V5h7l2 3h8v3"/><path d="M3 19h16l3-8H6z"/>',
    parts: '<path d="m3 7 5-3 5 3v6l-5 3-5-3zM3 7l5 3 5-3m-5 3v6M16 9l5 3v6l-5 3-5-3v-1m3-3 2 1 5-3m-5 3v6"/>',
  };
  for (const [button, icon, name, detail] of [
    [byId('bw-welcome-start'), 'sketch', 'Sketch and extrude', 'Draw a profile, then drag or enter height'],
    [byId('bw-welcome-open'), 'open', 'Open a file', 'Ctrl+O or drop files here'],
    [files, 'parts', 'Parts and assemblies', 'Link part files to an assembly'],
  ]) {
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">' +
      paths[icon] + '</svg><b>' + name + '</b><small>' + detail + '</small>';
  }

  const square = '<path d="m23 39 55 23 58-24v8L78 70 23 47z" fill="#447184"/><path d="m23 39 58-24 55 23-58 24z" fill="#7da7b8"/><ellipse cx="80" cy="38.5" rx="9" ry="4" fill="#19394b"/>';
  const plate = '<path d="m14 42 51 22 81-30v7L65 71 14 49z" fill="#447184"/><path d="m14 42 81-30 51 22-81 30z" fill="#80acbc"/>' +
    [[35,42],[95,20],[65,56],[125,34]].map(([x,y]) => '<ellipse fill="#163549" cx="' + x + '" cy="' + y + '" rx="4.5" ry="2.3"/>').join('');
  const tray = '<path d="m16 38 75-28 53 22-75 28z" fill="#a3cbd1"/><path d="m23 38 68-25 46 19-68 25z" fill="#487387"/><path d="m23 38 68-25v11L37 44zm68-25 46 19-14 6-32-14z" fill="#2d5167"/><path d="m16 38 53 22 75-28v13L69 73 16 51z" fill="#608ba2"/><path d="M69 60v13"/>';
  const engine = '<path d="M10 44h141" stroke-dasharray="5 4"/>' +
    [[132,14,10],[113,18,14],[94,14,14],[72,21,16],[49,23,16],[18,30,19]].map(([x,r,w]) =>
      '<g transform="translate(' + x + ' 44) scale(' + r / 20 + ')"><path fill="#4d788d" d="M0-20h' + w + 'a9 20 0 0 1 0 40H0z"/><ellipse rx="9" ry="20" fill="#244357"/><ellipse rx="5" ry="11" fill="#548597"/></g>'
    ).join('') + '<g transform="translate(18 44) scale(.43 1)" fill="#a5d7d8">' +
    Array.from({length: 16}, (_,i) => '<path transform="rotate(' + i * 22.5 + ')" d="M0 0 0-27 4-26z"/>').join('') + '<circle r="6" fill="#132435"/></g>';
  for (const [shape, drawing, size] of [
    ['plate', square, '40 × 40 × 5 mm'], ['mount', plate, '80 × 50 × 6 mm'],
    ['tray', tray, '100 × 70 × 14 mm'], ['engine', engine, '6 mated modules · 394 exact bodies'],
  ]) {
    const mini = examples.querySelector('[data-shape="' + shape + '"]');
    mini.innerHTML = '<svg viewBox="0 0 160 84" fill="none" stroke="#b8deed" stroke-width="1.15" stroke-linejoin="round">' + drawing + '</svg>';
    const button = mini.closest('button');
    button.querySelector('small').textContent = size;
    examples.append(button);
  }
  const emptyParams = document.createElement('p');
  emptyParams.className = 'dl-empty-params';
  emptyParams.textContent = 'Use + to add a parameter. Enter its name in a dimension to reuse it.';
  byId('bw-params').after(emptyParams);

  const ribbon = document.querySelector('.ws-ribbon');
  const paging = document.createElement('div');
  paging.className = 'dl-ribbon-paging';
  paging.innerHTML = '<button type="button" id="dl-ribbon-left" title="Previous tools" aria-label="Previous tools">‹</button><button type="button" id="dl-ribbon-right" title="More tools" aria-label="More tools">›</button>';
  ribbon.querySelector('.ws-workspace-bar').append(paging);
  const panel = () => ribbon.querySelector('[data-workspace-panel]:not([hidden])');
  function refreshPaging() {
    const current = panel();
    if (!current) return;
    const end = current.scrollWidth - current.clientWidth;
    paging.hidden = end < 2;
    current.classList.toggle('dl-overflow-left', current.scrollLeft > 0);
    current.classList.toggle('dl-overflow-right', current.scrollLeft < end - 1);
    byId('dl-ribbon-left').disabled = current.scrollLeft < 1;
    byId('dl-ribbon-right').disabled = current.scrollLeft >= end - 1;
  }
  paging.addEventListener('click', event => {
    const current = panel();
    if (!current || !event.target.matches('button')) return;
    const step = Math.max(current.clientWidth / 2, current.clientWidth - 144);
    current.scrollLeft += event.target.id === 'dl-ribbon-left' ? -step : step;
  });
  const ribbonSize = new ResizeObserver(refreshPaging);
  for (const row of ribbon.querySelectorAll('[data-workspace-panel]')) {
    ribbonSize.observe(row);
    row.addEventListener('scroll', refreshPaging, { passive: true });
  }

  const tools = document.createElement('div');
  tools.className = 'formcad-tools';
  tools.innerHTML = '<span class="formcad-offline-tag">Offline</span><button type="button" id="formcad-language" title="Switch to English">EN</button><button type="button" id="formcad-about-open">Guide</button>';
  document.querySelector('.ws-app-actions').appendChild(tools);

  const countLabels = {feature:'個特徵', reference:'個參考', sketch:'張草圖', block:'個圖塊', pattern:'個陣列', component:'個零組件', occurrence:'個實例', mate:'個配合', saved:'個已儲存', parameter:'個參數', template:'個範例', opening:'處開口', picked:'個已選取', 'assembly feature':'個組合特徵'};
  function translatedText(text) {
    if (translations.has(text)) return translations.get(text);
    const shape = text.match(/^(through|.+ mm) · (\d+) shapes?( · on face)?$/);
    if (shape) return (shape[1] === 'through' ? '貫穿' : shape[1]) + ' · ' + shape[2] + ' 個圖形' + (shape[3] ? ' · 面上草圖' : '');
    const operation = text.match(/^([0-9]+\. )(.+)$/);
    if (operation && translations.has(operation[2])) return operation[1] + translations.get(operation[2]);
    if (/^\d/.test(text)) {
      return text.replace(/(\d+) (assembly feature|feature|reference|sketch|block|pattern|component|occurrence|mate|saved|parameter|template|opening|picked)(?:es|s)?\b/g, (_, n, label) => n + ' ' + countLabels[label])
        .replace(/ · under-constrained$/, ' · 未完全約束').replace(/ · fully-constrained$/, ' · 完全約束')
        .replace(/^(\d+) exact solid · /, '$1 個實體 · ');
    }
    return text
      .replace(/^Selected feature: (.*) · (.+)\.$/, (_, name, kind) => '已選取特徵「' + name + '」 · ' + (translations.get(kind) || kind))
      .replace(/^Selected body: (.*)\.$/, '已選取實體「$1」')
      .replace(/^Selected component occurrence: (.*) · exact body\.$/, '已選取零組件「$1」 · 精確實體')
      .replace(/^Selection filter: (\w+)\.$/, (_, kind) => '選取篩選 · ' + (translations.get(kind) || kind))
      .replace(/^Select other (\d+) of (\d+)\.$/, '已選取第 $1 個重疊物件，共 $2 個')
      .replace(/^Occurrence path: /, '實例路徑 · ').replace(/^Solver: (\d+) DOF$/, '求解結果 · $1 自由度')
      .replace(/^Exact bodies: /, '精確實體 · ').replace(/^Delete affects: (\d+) mate\(s\), (\d+) pattern\(s\)$/, '刪除將影響 $1 個配合、$2 個陣列')
      .replace(/^Sketch · ([a-z]+) — click to place, type exact numbers below$/, (_, tool) => {
        const name = tool === 'poly' ? 'Polygon' : tool[0].toUpperCase() + tool.slice(1);
        return '草圖 · ' + (translations.get(name) || name) + ' · 點選定位，或輸入精確尺寸';
      })
      .replace(/^([A-Za-z ]+) properties$/, (value, op) => translations.has(op) ? translations.get(op) + '屬性' : value)
      .replace(/^feature (\d+) of (\d+)$/, '第 $1 個特徵，共 $2 個')
      .replace(/^(Shapes|Uses parameters|Profile sketch|Faces|Edges): /, (value, name) => (translations.get(name) || name) + ' · ')
      .replace(/^Active: /, '作用中 · ')
      .replace(/^Project revision (\d+)$/, '專案版本 $1')
      .replace(/^(Basics|Mounting|Mechanical|Equipment|Standard parts|Enclosures|Workshop) · (\d+) features?$/, (_, category, n) => translations.get(category) + ' · ' + n + ' 個特徵')
      .replace(/^(Extrude|Circle|Sketch) ([Ø\d].*)$/, (_, op, value) => translations.get(op) + ' ' + value)
      .replace(/^Cut (Ø\d+) through$/, '切出 $1 通孔')
      .replace(/^(Extrude|Cut|Revolve) · click a flat face, or use the base plane$/, (_, op) => translations.get(op) + ' · 選取平面或使用基準面')
      .replace(/^(New|Edit) (extrude|cut|revolve|shell)$/, (_, verb, op) => (verb === 'New' ? '新增' : '編輯') + translations.get(op[0].toUpperCase() + op.slice(1)))
      .replace(/^Body (\d+)$/, '實體 $1')
      .replace(/^Opened “(.+)”$/, (_, name) => '已開啟「' + name + '」')
      .replace(/^“(.+)” remains available in Recover\.$/, '仍可在復原記錄開啟「$1」。')
      .replace(/^Created by: /, '建立特徵 · ').replace(/^Owned features: /, '所屬特徵 · ').replace(/^Exact solids: /, '精確實體 · ')
      .replace(/^State: (visible|hidden|suppressed)( · active)?$/, (_, status, active) => '狀態 · ' + ({visible:'顯示',hidden:'隱藏',suppressed:'抑制'})[status] + (active ? ' · 作用中' : ''));
  }
  const originals = new WeakMap();
  function localize(node) {
    const current = node.nodeValue.trim();
    if (!current) return;
    const known = originals.get(node);
    let original = known && current === known.zh ? known.en : current;
    if (node.parentElement.matches('.wsr-label') && !translations.has(original)) original = commandNames.get(original)?.[0] || original;
    const zh = translatedText(original);
    if (zh === original) return;
    originals.set(node, {en:original, zh});
    const value = language === 'en' ? original : zh;
    if (current !== value) node.nodeValue = node.nodeValue.replace(current, () => value);
  }
  function translateControl(element) {
    if (element.closest('#dl-files-dialog')) return;
    for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) localize(node);
    for (const key of ['title','aria-label','placeholder']) {
      const current = element.getAttribute(key);
      if (!current) continue;
      const attr = element.getAttributeNode(key);
      const original = originals.get(attr);
      const en = original && current === original.zh ? original.en : current;
      const zh = translations.get(en);
      if (!zh) continue;
      originals.set(attr,{en,zh});
      const value = language === 'en' ? en : zh;
      if (current !== value) element.setAttribute(key, value);
    }
  }
  const controls = [
    '#bw-sheet-metal :is(header > *,legend,label,#bw-sheet-metal-kind option,select[name="side"] option,#bw-sheet-metal-summary)',
    '#bw-hole-wizard :is(header > *,label,#bw-hole-wizard-kind option,p:last-child)', '#bw-direct-edit :is(header > *,label,label > span)',
    '#bw-drawing-book-initialize,#bw-drawing-table-add',
    '.wsr-label', '.wsg-title', '.wsr-group-label', '[data-workspace]', '.ws-quick-btn', '.ws-quick-btn > span', '.wsr-btn',
    '.ws-v5-command footer button', '#bw-help button', '#bw-help a', '.ws-help h3', '#bw-kernel-operation button',
    '#bw-command-search-open', '#bw-command-search header > *', '.ws-command-search-field span', '#bw-command-search-input',
    '#bw-project-rename header > *', '#bw-project-rename label', '#bw-copy-title', '#bw-copy-dialog label', '#bw-copy-dialog form > p:first-of-type',
    '.ws-project-units', '#bw-project-input-units', '#bw-drawing-workspace-open', '.ws-drawing-workspace-tabs button', '#bw-drawing-preview-refresh',
    '#bw-shared-definition-banner > span > b', '#bw-shared-definition-scope', '#bw-shared-definition-return', '#bw-edit-context-banner button',
    '#dl-focus', '.ws-doc-start', '.ws-doc-new', '.ws-projection-control span', '.ws-projection-control option', '.ws-mtabs button', '.ws-panel-cap > *',
    '.ws-origin > summary > *', '#bw-tree-base', '#bw-tree-base span', '#bw-tree-search', '.wsp-head b', '.wsp-head small', '.wsp-head button',
    '#bw-hist-empty', '#bw-inspector-empty > *', '.dl-empty-params', '.ws-selection-live', '.ws-selection-tools :is(button,label,option,select)',
    '.ws-nav-rail :is(button,span)', '.ws-viewcube button', '.ws-status > span', '.ws-status-right > *', '.ws-cmd-actions button', '.ws-welcome :is(h1,b,p,button,small)',
    '.ws-templates :is(h2,h3,b,p,button,span,dt,dd,li,small,input)', '.formcad-offline-tag', '#formcad-about-open', '.dl-ribbon-paging button',
    '.ws-scene-controls :is(label,option,button)', '.ws-view-state-create :is(label,button)', '.ws-view-state-lists section > b',
    '.ws-decision :is(span,h2,p,button)', '.ws-transition-toast button', '.pick-bar :is(label,span,button)', '.sk-top :is(label,button)',
    '#bw-sk-result option', '#bw-sk-pat option', '.pp-card :is(p,b,button,label,span)', '.ws-help-head span', '.cs-steps :is(li,b,i)', '.cs-cols b', '.cs-shortcuts dd', '.cs-shortcuts p',
  ].join(',');
  const liveLabels = [
    'bw-sheet-metal-title','bw-sheet-metal-apply','bw-sheet-metal-summary','bw-hole-wizard-title','bw-hole-wizard-apply','bw-direct-edit-title','bw-direct-edit-target-face-label',
    'bw-direct-edit-description','bw-direct-edit-apply',
    'bw-sk-hint','bw-configurations-reason','bw-document-suffix','bw-workspace-name','bw-workspace-hint','bw-tree-summary','bw-tree-document-kind','bw-datum-summary',
    'bw-pattern-summary','bw-sketch-summary','bw-assembly-summary','bw-mate-summary','bw-inspection-summary','bw-active-body-label',
    'bw-bodies-empty','bw-status-mode','bw-status-feat','bw-command-help','bw-mode','bw-cmd-mode','bw-studio-msg','bw-face-title','bw-sk-title',
    'bw-shell-count','bw-pick-count','bw-inspector-kind','bw-transition-title','bw-transition-detail','bw-sk-options',
    'bw-template-category','bw-template-name','bw-template-description','bw-template-level','bw-template-size','bw-template-count',
  ].map(byId);
  const lists = new Map([
    ['bw-sk-dims','.sk-note,button'],['bw-orientation-list','li:only-child'],['bw-display-state-list','li:only-child'],
    ['bw-template-recipe','li'],['bw-template-list','b,small'],['bw-template-categories','b'],
    ['bw-v6-revision-history','.hi-n,[aria-current] small'],['bw-bodies','.body-select,.body-select small,.body-actions button'],
    ['bw-context','.ctx-body-actions button,.ctx-actions button,.ctx-body-name,.ctx-body-name ~ .ctx-stat,.ctx-sub:has(+ .ctx-body-name),label:has([data-cx]),.ctx-check:has([data-cxthrough])'],
    ['bw-command-search-results','button > span,button > small'],
    ['bw-history','.hi-a button,.hist-item:not([data-feature=thread],[data-feature=weld-bead],[data-feature=direct-edit]) .hi-n,.hist-item:is([data-feature=extrude],[data-feature=cut]) .hi-d'],
  ]);
  const bodyIcons = {
    'Active body':'M5 12l5 5L20 6',
    'Activate body':'M12 3v18M3 12h18M5 12a7 7 0 1 1 14 0 7 7 0 1 1-14 0',
    'Hide body':'M2 12q10-15 20 0-10 15-20 0M9 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
    'Show body':'m3 3 18 18M8 6q7-3 14 6l-3 4M5 8l-3 4q7 10 14 6',
    'Isolate body':'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M9 9h6v6H9z',
    'Restore all bodies':'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    'Rename body':'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4',
    'Suppress body':'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M7 17 17 7',
    'Restore body':'M4 5v6h6M4 11a8 8 0 1 1 2 7',
    'Delete body and dependent features':'M6 6l12 12M6 18 18 6',
  };
  function updateList(element) {
    element.querySelectorAll(lists.get(element.id)).forEach(translateControl);
    if (element.id === 'bw-context' && element.querySelector('[data-cx],[data-cxthrough]')) {
      element.querySelectorAll('.ctx-t,.ctx-sub,.ctx-stat').forEach(translateControl);
    }
    if (element.id === 'bw-context' && element.querySelector('[data-occurrence-context]')) {
      element.querySelectorAll('.ctx-stat').forEach(translateControl);
    }
    if (element.id === 'bw-bodies') {
      for (const button of element.querySelectorAll('.body-actions button')) {
        const name = button.closest('.body-row').querySelector('.body-select').firstChild?.nodeValue;
        if (name) button.setAttribute('aria-label', button.title + ' ' + name);
        const path = bodyIcons[originals.get(button.getAttributeNode('title'))?.en];
        if (path && !button.firstElementChild) {
          button.innerHTML = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' + path + '"/></svg>';
        }
      }
    }
  }
  const observer = new MutationObserver(records => {
    for (const element of new Set(records.map(record => record.target))) {
      if (element.id === 'bw-tab-project-name') element.title = element.textContent;
      else if (lists.has(element.id)) updateList(element);
      else translateControl(element);
    }
  });
  for (const label of liveLabels) observer.observe(label, {childList:true});
  observer.observe(byId('bw-tab-project-name'), {childList:true});
  for (const id of lists.keys()) observer.observe(byId(id), {childList:true});
  for (const button of document.querySelectorAll('[data-workspace="sketch"],#bw-configurations-open,[data-command-target="bw-configurations-open"],#bw-fullscreen,#bw-select-other')) {
    observer.observe(button, {attributes:true, attributeFilter:['title']});
  }
  const guides = [...document.querySelectorAll('#bw-help .cs-cols p')];
  const englishGuides = guides.map(p => [...p.childNodes]);
  const chineseGuides = [
    '點兩個對角畫矩形，或點圓心與圓周畫圓。多邊形逐點繪製，按兩下閉合。選取圖形後，可直接輸入座標、寬高或直徑。',
    '「伸長」增加厚度，「伸長除料」移除材料。勾選「完全貫穿」可切穿零件。尺寸欄也能引用參數，例如設定 wall = 2.5，再以 wall*2 設定厚度。',
    '在「分檔」儲存零件 .dpart、組合件 .dasm 或獨立工程圖 .ddrw。保留連結請下載 ZIP，保留完整設計快照可選「下載單檔備份 .mcad」。',
    '切換組態後，請先確認模型已重建。工程圖會依目前組態產生視圖、尺寸與註記，交付前請核對比例與標示。',
  ];
  function updateLanguage() {
    guides.forEach((p,index) => {
      if (language === 'en') p.replaceChildren(...englishGuides[index]);
      else p.textContent = chineseGuides[index];
    });
    document.querySelectorAll(controls).forEach(translateControl);
    liveLabels.forEach(translateControl);
    for (const id of lists.keys()) updateList(byId(id));
    byId('formcad-language').textContent = language === 'en' ? '繁中' : 'EN';
    byId('formcad-language').title = language === 'en' ? '切換至繁體中文' : 'Switch to English';
    refreshPaging();
  }
  byId('formcad-language').addEventListener('click', () => {
    language = language === 'en' ? 'zh-Hant' : 'en';
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-Hant-TW';
    updateLanguage();
  });

  const about = document.createElement('dialog');
  about.id = 'formcad-about';
  about.setAttribute('aria-labelledby', 'formcad-about-title');
  about.innerHTML = `<form method="dialog" class="formcad-about-head"><div><small>Datumleaf</small><h2 id="formcad-about-title">離線機械設計工作區</h2></div><button value="close" aria-label="關閉說明">×</button></form>
    <div class="formcad-about-content">
      <p>Datumleaf 使用內嵌的 OpenCascade 幾何核心。設計資料留在這台電腦上。</p>
      <h3>開始設計</h3>
      <ol>
        <li>選「草圖伸長」建立零件，或從「零件庫」開啟可編輯的範例。</li>
        <li>已有檔案時，按 <kbd>Ctrl+O</kbd> 或拖入檔案。可開啟 .mcad、分檔專案、STEP、IGES、BREP 或 DXF。</li>
        <li>畫草圖、標註尺寸，再用伸長、除料或旋轉建立特徵。要修改尺寸，可回到特徵歷程編輯。</li>
        <li>在組合件中插入零組件，設定固定件與配合，再檢查自由度、行程、間隙及干涉。</li>
        <li>按 <kbd>Ctrl+K</kbd> 搜尋指令。要匯出 STEP、網格或工程圖，請選「輸出」。</li>
      </ol>
      <h3>分開管理零件與組合件</h3>
      <p>在首頁選「零件與組合件」，或按上方的資料夾按鈕「分檔」。每種零件存成一份 <b>.dpart</b>，可單獨開啟編輯。<b>.dasm</b> 記錄組合件與零件檔的連結。重複插入同一個零件檔會共用設計。</p>
      <ul>
        <li>要開啟多層組合件，請選整套專案的根資料夾，或直接開啟 ZIP。可在「子組合件與資料夾」編輯相對路徑或下載一套模組。</li>
        <li>新增圖紙集後用「獨立工程圖」儲存 .ddrw。開啟圖紙時要能讀到來源模型，變更後請先核對，再確認套用。</li>
        <li>修改並儲存來源零件後，在組合件按「更新連結」。如果沒有連結資料夾，請選取更新後的零件檔。檔案移動時可用「重新指定」找回來源。</li>
        <li>要攜帶整組檔案，請選「下載分檔包 .zip」。可以直接開啟這份 ZIP，也可以解壓縮後逐件編輯。</li>
      </ul>
      <h3>儲存與備份</h3>
      <p>回到模型後，按 <kbd>Ctrl+S</kbd> 或「儲存專案」。已連結資料夾的分檔會寫回資料夾。其他分檔會下載零件檔或組合件 ZIP。一般專案則會下載 .mcad。</p>
      <p>要保留含設計資料與匯入資源的完整副本，請在「零件與組合件」選「下載單檔備份 <b>.mcad</b>」。關閉前請確認檔案已儲存。清除瀏覽器資料會影響復原記錄。</p>
      <h3>大型專案的輕量開啟</h3>
      <p>重建完成後，選「儲存含預覽專案」。下次開啟時可先旋轉、縮放及選取零件。預覽過大時，程式會提示並只儲存完整設計。</p>
      <ul>
        <li>要查看單一零件的精確幾何，請選取零件，再按「載入所選零件」。</li>
        <li>要完整量測、編輯或輸出，請按「載入完整精確模型」。需要整個組合件一起求解時，程式會提示並載入完整模型。</li>
        <li>取消載入後，仍會保留專案與預覽。</li>
      </ul>
      <h3>匯入檔案</h3>
      <p>「開啟」也支援相容的專案 JSON、STEP、IGES、單一實體 BREP 及部分 DXF 草圖。匯入 STEP 時不會重建來源軟體的特徵歷程。BREP 以毫米讀寫。</p>
      <p>要匯入 STL、OBJ 或自包含的 GLB／glTF，請到「輸出」選「網格交換」。指定單位與向上軸，匯入後核對尺寸。這些檔案會保留為參考網格。</p>
      <h3>建模範圍</h3>
      <p>曲面可建立平面、邊界面、放樣與掃掠，也可縫合、偏移、加厚或封閉成實體。修剪與延伸限於平面或圓柱面的矩形參數區域。修改曲面後，若程式提示面或邊線參照失效，請重新選取。直接參照曲面本體的操作會保留參數關聯。</p>
      <p>鈑金支援基板直邊 1° 到 179° 翻邊、折彎補償與展開。連續翻邊、一般自由曲面修剪及其他專有 CAD 格式仍有限制。</p>
      <h3>操作提示</h3>
      <p>拖曳滑鼠旋轉或平移，捲動滾輪縮放。按 <kbd>F</kbd> 顯示完整模型。桌面版可按 <kbd>F8</kbd> 收合兩側面板，再按一次顯示。按 <kbd>Esc</kbd> 取消指令，按 <kbd>Ctrl+Z</kbd> 復原。選取面或邊線後按右鍵可開啟情境工具。到主說明可查看及自訂快捷鍵。</p>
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
  for (const link of [statusBrand, byId('bw-help-full'), aboutLink]) {
    if (!link) continue;
    link.href = '#';
    link.addEventListener('click', openAbout);
  }
  const faq = document.querySelector('#bw-help .cs-faq');
  if (faq) {
    faq.replaceChildren();
    const note = document.createElement('p');
    note.textContent = '開啟「離線操作說明」可查閱儲存與復原方式、匯入格式及授權資訊。';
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
  updateLanguage();
  import('./studio-assembly-ui.js').then(({installAssemblyControls}) => installAssemblyControls());
}
