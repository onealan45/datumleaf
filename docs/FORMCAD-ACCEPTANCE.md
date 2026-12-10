# Datumleaf 驗收與測試

原始目標仍是機械零件、自動化設備及大型製程設備用的完整工程 CAD：Windows、單一 HTML、首次啟動完全離線、每台設備獨立專案、Hybrid 設計、1,000～10,000 個實例。本次引入的實作基礎為 [PartMode](https://github.com/BOMWiki/partmode) `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f`，採 AGPL-3.0-only；原始授權與著作權聲明須保留。

**目前相對完整 PRD 的狀態是 `partial`。** 測試通過代表那些案例中的斷言通過。它不會自動補足曲面修剪／延伸、完整鈑金、逐格式交換、完整裝配回讀或萬件設備的缺口。可執行的真實 B-rep 建模、未覆蓋需求與尚未取得的平台證據分開記錄。

機器可讀契約是 [formcad-acceptance.json](../tests/formcad-acceptance.json)。對應原始 `MCAD-PRD-v1.0.md` 的 SHA-256 為 `19604268ed2a04c5dcb25de7e250ca721870c11465845388098e449a193c17d8`。矩陣保留原始 F01–F15 與 T01–T16，沒有以實作現況改寫需求。

## 本次已取得的證據（2026-12-10）

- 來源 commit `7d70752acef3b12183f9c1c4a16e0235422a0766` 的完整回歸為 **107／107 通過**：52 kernel、29 document、26 browser，`inputsStable=true`、0 blocked、0 timed-out。原始結果位於 `reports/final-regression-optimized/2026-12-09T19-34-24-584Z-2/report.json`。
- 該輪 `artifactAtStart`／`artifactAtEnd` 為 `null`，因為 clean build 已清掉 HTML；這是 compiled/server sources 的回歸證據。來源凍結後重新 bundle，沒有修改原始報告。
- 最終 `CAD.html` 為 18,807,809 bytes，SHA256 `dc2f7c4b65766a9ce4f1685e47bc37ee2fc328bf809b5e601ad11d0df50e2784`。下列六組 Linux `file://` 報告均記錄此 hash、`ok=true`、零 HTTP(S) 請求：

| 驗證範圍 | 本次原始報告 |
| --- | --- |
| 首次離線建模、參數修改、專案與 STEP round trip | `reports/delivery-offline-browser/report.json` |
| 曲面精確核心、參數依存與存讀 | `reports/delivery-offline-surfaces/report.json` |
| 曲面 UI 建立、編輯厚度、undo／redo、參數與進階模式 | `reports/delivery-offline-surface-ui/report.json` |
| 單一實體 BREP、組裝位置及非法輸入拒絕 | `reports/delivery-offline-brep/report.json` |
| PDF／SVG／BOM／多頁／中文與符號列印回讀 | `reports/delivery-offline-output/report.json` |
| 非對稱三軸位置、旋轉、精確 bounds 與實際 pointer 選取 | `reports/delivery-coordinates/report.json` |

T01、T06、T07、T11 的指定有界情境覆蓋為 `complete`，其斷言在本次已通過；**F01–F15 的整體功能狀態仍全部是 `partial`**。上述為原 FORMCAD 驗收時的狀態；Datumleaf 品牌版的 Windows Chrome 離線測試見 [本版驗證](../verification/2026-12-10-datumleaf-brand/README.md)，完整 CI 與原生列印仍待確認。本次大型組裝瀏覽器量測由 [驗證總表](FORMCAD-VERIFICATION-2026-12-10.md) 另列，本文件不預先宣告其結果。

## 1. 狀態與證據

| 狀態 | 定義 |
| --- | --- |
| `complete` | 該範圍有直接實作及可執行的驗收 oracle；仍需當次執行證據，不能把先前通過當成本次通過。 |
| `partial` | 有受限實作或測試，但至少一個原始完成條件尚未實作或未驗證。 |
| `blocked` | 所需實作或獨立驗證路徑缺少。 |

`implementationStatus` 描述功能範圍，`coverageStatus` 描述原始案例的測試覆蓋；當次執行結果另在報告中的 `results[].status`。不存在將一個 upstream 測試的 `passed` 自動改成整個模組 `complete` 的規則。矩陣中的 `requires-current-run` 也不是通過標籤。

幾何證據必須來自目前文件版本的有效 OpenCascade B-rep。選單名稱、schema 欄位、頁面截圖、網格三角形或 FPS 動畫都不能替代。對匯入／匯出，必須分清幾何、單位、名稱、階層、特徵歷史及 PMI 各自保留多少。

## 2. 本地重現

使用 Node.js 22.13 以上，在 repository 根目錄執行：

```sh
npm ci
npm run build
npm run check:integrity
node scripts/build-offline.mjs
node scripts/formcad-ci.mjs --suite document,kernel --require-stable
```

`npm run build` 編譯 TypeScript 並產生原始應用。`build-offline.mjs` 產生 `dist/Datumleaf.html`。runner 不重建或清除 `.build`，避免把正在執行的編譯輸出刪掉。程式來源修改後應重新編譯再測。

需要瀏覽器回歸時：

```sh
node scripts/formcad-ci.mjs --suite browser --require-stable
```

瀏覽器測試預設使用 Puppeteer 管理的瀏覽器，也可設定 `PUPPETEER_EXECUTABLE_PATH` 指向實際已安裝的瀏覽器。這些 upstream 測試多以本機 HTTP 服務執行，證明相關 CAD 互動的回歸情況；它們本身不構成單一 HTML 離線啟動證據。

只列出範圍或重跑指定失敗案例：

```sh
node scripts/formcad-ci.mjs --list
node scripts/formcad-ci.mjs --test formcad-prd-geometry
node scripts/formcad-ci.mjs --test studio-direct-editing-smoke
```

Linux 軟體繪圖環境的輸出不能拿來宣稱 Windows 實體工作站的互動效能。

## 3. 真實數值 oracle

[formcad-prd-geometry.mjs](../tests/formcad-prd-geometry.mjs) 在 production worker 上執行，使用獨立的解析數值作為預期值。每個結果必須是目前文件 hash 對應的有效 B-rep、單一實體，且不能是錯誤後保留的舊結果。專案另經過 canonical save／reopen。

| PRD | 測試輸入 | 預期值與涵蓋範圍 |
| --- | --- | --- |
| T01 | 100 × 60 × 8 mm 板；四個 Ø6 mm 通孔；寬度參數改為 150 | 體積依序為 48,000、47,095.22131576614、71,095.22131576614 mm³；檢查實際寬度及精確重心，並從返回的 B-rep 讀取四孔的解析圓柱軸心，驗證兩種板寬下的半徑及 x／y 距邊皆為 10 mm。 |
| T07 | R = 2 mm、厚 1 mm、K = 0.4、90°；100 × 60 基板加 20 mm 翻邊 | BA = 3.7699111843077517 mm；折彎體積 8,392.699081698724 mm³；展開體積 8,376.991118430776 mm³。此測試本身不證明新增折彎線 UI 或通用展開／折回。 |
| T11 | 兩個 10 mm 立方體，位移 8、10、12 mm | 交集 200 mm³、接觸且交集為零、間隙 2 mm；同時驗證最小間隙及 broad-phase 後的 exact interference 路徑。 |

預設體積／距離絕對容差為 `2e-5`；鈑金體積為 `2e-4`；BA 為 `1e-10`。預期值在比較前已固定，沒有從畫面文字或受測函式回填答案。

另有 upstream 的草圖約束、拓樸持續識別、直接編輯、組合件、鈑金、結構、標準件、工程圖等有界回歸。每項的實際斷言以測試 source 與當次 log 為準。部分名稱含 `ui` 的 upstream 測試只檢查控制元件或 source contract；矩陣將真正啟動瀏覽器的測試放在 `browser` suite，不能因為名稱含 UI 就視為人工操作證據。

新增 [曲面核心測試](../scripts/formcad-surfaces-test.mjs) 驗證平面、掃掠、疊層、偏移、縫合、加厚與封閉成實體的解析面積／體積，並明確核對開放平面的四條邊界、正負 2 mm 厚度的實際 bounds，以及開放殼體封閉、斷開縫合及零厚度等非法輸入拒絕。[離線曲面測試](../scripts/offline-surfaces-smoke.mjs) 把 9-body fixture 送進 HTML 中的 production worker，核對參數重算、exact B-rep 不變重建，並經真實檔案輸入、渲染與保存。指定 T06 已完整覆蓋且本次通過；邊界曲面、修剪與延伸屬仍未完成的 F06 功能範圍。

[鈑金補充測試](../scripts/formcad-sheetmetal-test.mjs) 另以四邊 20 mm 直腿及同一 BA，核對展開外框的完整 XYZ bounds、147.5398223686155 × 107.5398223686155 × 1 mm 整體長寬厚，並用獨立 DXF group parser 檢查折彎中心線與切線。指定 T07 已完整覆蓋且本次通過；這不等於一般鈑金展開／折回或全部滑鼠流程完成。

[獨立 CAD 回讀](../scripts/formcad-independent-cad.py) 使用 CadQuery 2.7.0／native OCP 7.8.1.1 讀取瀏覽器真正匯出的 STEP，核對 150 × 60 × 8 mm、四個 Ø6 孔、71,095.2213157661 mm³、有效單實體與毫米宣告。這是不同應用與 native importer 的管線，仍同屬 OCCT 家族；沒有把它說成不同幾何核心、商用 CAD 或組合階層／名稱回讀的證書。此交換案例的孔距是模板定義的 64 × 34 mm；T01 距邊 10 mm 是另一個明確的 fixture。

[外來 STEP 改造測試](../scripts/formcad-external-direct-edit.mjs) 以 native CadQuery 產生、沒有原生特徵歷史的外來檔案，串接平面推拉、追加圓柱／矩形貫穿切除、合法凸台刪面修補、canonical save／fresh-worker reopen 及 STEP 匯出。`reports/delivery-external-direct-edit/report.json` 的有界流程與 native CadQuery 回讀均通過。**追加圓柱切除可擴孔，但不是圓柱面直接改半徑**；後者會明確拒絕，任意面旋轉及一般多面修補也未完成，因此 T05／F05 仍為 `partial`。本次單件外部回讀的另一份報告為 `reports/delivery-independent-cad/report.json`。

[設備元件測試](../scripts/formcad-equipment-test.mjs) 驗證八類通用參數化元件修改前後的解析體積、有效單實體與保存重開，另驗證 57／129 個實例的自動化與製程範例及有界行程。模型來源標示為自製通用幾何，並非原廠認證型錄或完整製造設計。

## 4. 單一 HTML 的 Windows 離線驗證

[formcad-verify.yml](../.github/workflows/formcad-verify.yml) 分成三種工作：

1. Linux 執行編譯、靜態資產完整性、離線打包及 document／exact kernel 測試。
2. Linux 執行 upstream browser 回歸與離線 PDF／SVG 輸出案例。
3. Windows 分別使用已安裝的 Chrome 與 Edge，執行最終 HTML 的獨立離線建模、曲面與輸出 smoke。

Windows 的重現命令可使用已觀察到的瀏覽器 executable；以下列出測試方式，不表示已在 Windows 執行通過。`formcad-offline-output.mjs` 的獨立 PDF 檢查另需 **Python 與 PyMuPDF 1.26.6**，可用 `FORMCAD_PDF_PYTHON` 指定已安裝該套件的 Python 執行檔。這些是測試工具的依賴，**不是使用者執行 Datumleaf.html 的依賴**；CI 會建立測試環境並安裝它們。

```powershell
node scripts/offline-browser-smoke.mjs --executable "C:\Program Files\Google\Chrome\Application\chrome.exe" --html dist/Datumleaf.html --report reports/offline-chrome.json
node scripts/offline-browser-smoke.mjs --executable "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --html dist/Datumleaf.html --report reports/offline-msedge.json
node scripts/formcad-offline-output.mjs --executable "C:\Program Files\Google\Chrome\Application\chrome.exe" --html dist/Datumleaf.html --report reports/output-chrome/report.json
node scripts/offline-surfaces-smoke.mjs --executable "C:\Program Files\Google\Chrome\Application\chrome.exe" --html dist/Datumleaf.html --report reports/surfaces-chrome/report.json
```

這個 gate 應具備：新的瀏覽器設定檔、真正 `file://` 開啟、網路離線、記錄所有 HTTP(S) 請求、實際 kernel 建模與專案 round trip。它不能採用關閉 web security、先在線載入快取、CDN、同源 HTTP 伺服器或未宣告的外部檔案來通過。實際執行範圍與版本須由 `offline-browser-smoke.mjs` 的當次 report 證明。

workflow 檔案存在只代表已配置。Windows 證據可來自 GitHub Actions 的實際 job／artifact，或目標 Windows 電腦上同一 HTML hash 的可重現報告；僅有環境清單不算測試通過。CI 的虛擬機與軟體繪圖也不能取代 T16 指定硬體、代表資料及 30 分鐘操作的驗收。

[離線輸出測試](../scripts/formcad-offline-output.mjs) 直接按輸出控制元件下載檔案，檢查 PDF byte offsets、頁數、紙張、向量線段比例與真實尺寸標示；寬度 100 → 150 mm 的模型，在 1:2 PDF 上應分別長 50／75 mm。另檢查 SVG 的實際比例、BOM PN／數量，以及 A4／A3 兩頁輸出。列印使用同一次 PDF 產生的向量命令建立同源 `srcdoc`，實測 `beforeprint`／`afterprint`、可復原的控制元件與 Chrome 列印 PDF 的兩個實際紙張尺寸。紙張邊長允許列印後端約一個 CSS pixel 的量化，幾何比例測試沒有套用此放寬。headless 證據不代表實體印表機或 Windows 原生對話框已驗收。

CI 上傳的 `Datumleaf.html` 是該次 commit 的候選檔案。工作流程名稱與 artifact 名稱均不宣稱完整產品驗收通過。

## 5. 原始 PRD 覆蓋

| PRD | 目前範圍 | 尚需完成或驗證 |
| --- | --- | --- |
| F01 專案 | 文件／資源序列化、歷程與復原模型 | Windows 單檔保存、搬移、重開與故障處理整體案例 |
| F02 視窗與選取 | 視圖、選取、場景與剖切控制；最終離線座標與實際 pointer 選取 | 代表設備的大型互動、全操作範圍及 Windows 實機 |
| F03 草圖 | 約束求解、參數、衝突、拖曳與部分參照 | 全工具集合；T02 完整案例；spline 實體消費限制 |
| F04 實體 | 真實 B-rep 特徵、布林、孔、螺紋及歷程 | 各特徵完整適用範圍、設備代表案例 |
| F05 Level 2 | 有界 push-pull、replace-face、delete-face；外來 STEP 支援操作串接及 native 回讀已通過 | 真圓柱面直接改半徑、任意面旋轉及一般多面修補；不能用追加切除／整體旋轉替代 |
| F06 曲面 | 七種操作、有效 B-rep；T06 邊界／厚度 oracle；最終離線核心及 UI 流程 | 邊界曲面、修剪／延伸、一般自由曲面；完整適用範圍及 Windows 平台 |
| F07 鈑金 | 基板、90° 基板邊翻邊、避讓、平板；T07 BA／外框長度／DXF 折彎線 oracle | 複雜鈑金、通用展開／折回及完整單檔滑鼠工作流 |
| F08 結構／焊件 | 構件、端部處理、焊道、切割清單 | 40×40 框架指定案例與型材精度 |
| F09 Hybrid 組合 | 定義／實例、配合、情境內編輯 | 完整 T09 及千件／萬件驗收 |
| F10 機構 | 求解器、自由度、機械配合與受限拖曳 | 全 T10、閉鏈、行程干涉工作流 |
| F11 工程檢查 | 精確物性、間隙與交集，含 T11 oracle | 全量測 UI 與大型動作檢查 |
| F12 工程圖 | HLR、衍生視圖、PDF／SVG、尺寸與表格 | 全紙張／剖視／公差範圍；完整 T12；DXF 的明確限制 |
| F13 名稱／PN／BOM | 定義中繼資料與表格基礎 | T13 多層彙總、排除與同 PN 規則 |
| F14 設備零件庫 | ISO 緊固件、八類通用參數化設備元件、57／129 實例範例 | 原廠／加工尺寸、最終 GUI 插入與修改流程 |
| F15 格式交換 | STEP、單體原生 BREP、既有 mesh／DXF；單件及有界改造件的 native CadQuery 回讀 | IGES／OBJ／GLB 等既定格式、階層／名稱等交換驗收；專有原生格式僅依可行性逐一擴充 |

T01、T06、T07、T11 的有界情境完整並已當次通過，不能因此將對應 F 功能集合標成完整。T04 的單件回讀及 T16 的簡單固定塊 1,000 定義／10,000 實例 exact worker、BOM 數量與 Three.js instance 的 CPU 變換／raycast／顏色均有證據；完整裝配交換、代表設備、Windows GPU 與長時間操作仍缺，因此 T04／T16 保持 `partial`。其他案例詳見 JSON 的 `scenarios`。

原 PRD 對專有 CAD 原生格式要求逐一驗證讀取器可取得性、授權、離線打包與保真；未通過者使用已驗收的中立格式，未確認的擴充不阻擋其他已確認功能。這不會取消 IGES／OBJ／GLB 等既定 F15 項目的缺口。

成本管理、售價、採購／ERP、FEA／動力學、強制 GD&T 與雲端協作均不列為本案必要驗收。尺寸公差仍是工程圖要求。

## 6. 報告與結果判讀

每次 runner 在 `reports/formcad/<UTC-run-id>/` 產生逐項 log 及 `report.json`，並保留一份 `latest-<suite>.json` 索引。報告包括 Node／OS／CPU、git commit、tracked changes、source 內容 digest、每個執行入口的 SHA-256、起迄時間、exit code、timeout、結果，以及存在時的 `Datumleaf.html` hash。

`revision.inputsStable` 為 false，表示測試期間來源有變動。該次個別觀察仍有參考價值，但不能當成同一個固定版本的完整測試結果；`--require-stable` 會以非零結束。CI 使用 fresh checkout，因此此選項也是對測試自身意外改寫來源的檢查。

runner 的 exit code：

| Code | 意義 |
| --- | --- |
| 0 | 所選回歸通過；不代表完整 PRD 通過。 |
| 1 | 回歸失敗、逾時，或編譯入口缺少而無法執行。 |
| 2 | 參數或驗收矩陣無效。 |
| 3 | 明確指定 `--require-complete-prd`，但完整 PRD 條件未達成。 |
| 4 | 明確指定 `--require-stable`，但測試期間來源變動。 |

完整 PRD 判定還要求功能／案例完整、全部測試通過、固定來源及外部平台／CAD／規模關卡具備證據。`fullPrdAccepted` 目前應為 false；不能為了讓欄位變綠而刪除未完成項目。
