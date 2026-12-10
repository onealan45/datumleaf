# Datumleaf — 單檔離線機械 CAD

**One file. No installation. No cloud.**

Datumleaf（原 FORMCAD）是開放原始碼的自包含式機械 CAD。既有 `.mcad` 專案格式、內部相容性識別碼與歷史發布紀錄維持不變；不需要網站或網域即可離線使用。

以 [PartMode](https://github.com/BOMWiki/partmode) 的真實 OpenCascade B-rep 建模核心為基礎，製作以 Windows Chrome／Edge 直接開啟為目標的離線機械設計工具；**原版已實測 Linux；本版通過 Windows Chrome 離線核心流程**。程式、幾何核心、Worker、樣式、圖示與授權文字全部內嵌在 `Datumleaf.html`；每台設備保存為獨立的 `.mcad` 專案。

**目前為工程驗收版本 `0.1.0-engineering.2`，完整產品驗收尚未通過。** 原始需求保持完整，見 [MCAD-PRD-v1.0](docs/MCAD-PRD-v1.0.md)。此專案不宣稱與 SolidWorks 等效，不把選單或網格畫面當成精確幾何的完成證據。當次測試結果與尚未完成項目分別記錄。

原 FORMCAD 工程版於 2026-12-10 已完成來源 commit `7d70752acef3b12183f9c1c4a16e0235422a0766` 的 **107／107 回歸測試**，執行期間輸入穩定。當時的 HTML 另在 Linux 新瀏覽器設定檔中，以真正離線的 `file://` 通過建模／存讀、曲面、曲面 UI、BREP、工程圖／中文列印及座標選取等六組測試。此驗證報告只統計當時的 Linux 測試。來源回歸和 HTML 離線證據的對應見 [原工程版驗證報告](docs/FORMCAD-VERIFICATION-2026-12-10.md)。

本版 Datumleaf 已在 Windows Chrome 全新離線瀏覽器環境通過 12 組檢查，包含品牌、精確建模、STEP 往返與原版鈑金專案載入，零 HTTP(S) 請求。詳見 [本版驗證](verification/2026-12-10-datumleaf-brand/README.md)。完整工程驗收、全套 CI 及 Windows 原生列印仍未確認。

## 開始使用

1. [下載 `Datumleaf.html`](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.2/Datumleaf.html)，再從本機用 Chrome 或 Edge 開啟。[發布頁面](https://github.com/onealan45/datumleaf/releases/tag/v0.1.0-engineering.2)另附原始碼包、範例、操作指南與驗證檔。
2. 從「零件庫與範例」選擇範例，或建立空白零件。設備分類提供通用設備元件與設備組合件。
3. 編輯草圖、尺寸與特徵；以組合件管理多個零件定義和實例，設定配合、自由度和行程。
4. 選「儲存專案」下載 `.mcad` 檔。**確認下載檔案存在後再關閉。** 瀏覽器的復原副本不能替代專案檔。
5. 「輸出」工作區提供精確幾何、工程圖與網格等個別格式的輸出。實際格式範圍見下方文件。

執行 Datumleaf.html 不需要 npm、伺服器、帳號、連線或額外 WASM 檔。第一次使用也不需要先在線上載入。HTML 是程式；`.mcad` 是設備資料，兩者分開保存。

主操作列有繁中與英文切換，部分進階命令仍保留英文。視窗以模型為中心，提供設計樹、情境命令、工程檢查與工程圖工作區。操作說明及第三方授權可由右上角「說明」開啟。

初次使用可依 [繁體中文操作指南](docs/FORMCAD-USER-GUIDE.md) 完成修改零件、儲存設備專案和輸出工程圖。中文圖名、料號與註記請使用「列印」→「另存為 PDF」；內建直接 PDF 下載遇到無法編碼的文字會明確提示，不會把原文換成問號。

## 已接入的工程流程

- **參數化精確建模：** 草圖與約束、伸長／除料、旋轉、掃掠、放樣、孔、圓角、倒角、布林、多實體、參數公式與特徵歷程。幾何由 OCCT 計算，顯示網格只用於渲染和選取映射。
- **匯入改造：** STEP／單一實體 BREP 精確幾何及有條件的推拉、刪面修補、替換面等直接編輯。外來無歷史 STEP 已通過平面推拉、追加貫穿切除、有條件刪面修補、重開及 native CAD 回讀；圓柱面直接改半徑與任意面旋轉仍未完成。不恢復原 CAD 的原始特徵樹。
- **曲面：** 矩形／圓形平面、放樣、折線路徑掃掠、縫合、偏移、加厚、封閉成實體。開放曲面顯示面積且體積為空值；只有有效封閉實體具有實體體積。修剪、延伸、邊界曲面仍未完成。
- **鈑金：** 等厚基板、基板直邊 90° 翻邊、角落避讓、K-factor 展開，以及帶外框／折彎中心線／彎曲區邊界的 DXF。一般任意角度和連續折彎尚未完成。
- **結構與組合：** 結構構件、接合處理、焊道與切割清單；階層組合、配合、情境內編輯、運動行程、間隙與干涉。
- **名稱、PN、BOM：** 零件定義與實例分開管理；BOM 由實際專案計算。不包含成本管理。
- **設備零件庫：** 通用鋁擠型、滑軌、氣缸、馬達、軸承、螺桿、感測器及腳座。通用尺寸模型不是原廠認證型號，不具備未建模的製造細節或性能資料。
- **工程圖：** 精確隱藏線投影、基本／衍生視圖、尺寸與公差、表格、BOM，以及 SVG／PDF／DXF 的明確子集。完整要求與尚缺項目見驗收矩陣。

特徵失敗會保留診斷，某些情況顯示最後有效幾何。檢查狀態與文件版本，不能只根據螢幕上的形狀判斷修改成功。

## 範例

`examples/` 中的 `.mcad` 都是可編輯設計資料，含原始參數、特徵、定義及實例。自動化設備與製程設備範例使用虛構通用元件，沒有使用公司的設備檔或機密資料。鈑金外罩範例可用來檢查避讓、翻邊與展開。

大型組立的測試另在 `tests/formcad-scale-*.partmode.json`。這些簡單方塊資料用於驗證資料結構、共用幾何與實例渲染，不能代表任意 10,000 件實際製程設備的效能。

## 建置

開發環境需要 Node.js 22.13 以上及 npm；依賴以 lockfile 固定。這些是開發需求，不是使用者執行 HTML 的需求。

```sh
npm ci
npm run build:offline
```

結果：

- `dist/Datumleaf.html`：可獨立使用的程式。
- `dist/offline-build.json`：HTML、內嵌模組及 WASM 的 SHA-256 和包裝紀錄。

已安裝 Chrome／Edge 而不需下載 Puppeteer 瀏覽器時，可在 npm ci 前設定 `PUPPETEER_SKIP_DOWNLOAD=true`。Windows PowerShell：

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
npm ci
npm run build:offline
node scripts/offline-browser-smoke.mjs --executable 'C:\Program Files\Google\Chrome\Application\chrome.exe'
```

`npm run build` 會清除 `.build` 與 `dist`；不要在正在執行測試時重建。單獨執行 `node scripts/build-offline.mjs` 可從來源重包裝離線 HTML。

## 測試與完成判定

```sh
npm run typecheck
npm run check:integrity
npm run test:cad
npm run test:browser
npm run test:surfaces
npm run test:sheetmetal
npm run test:equipment
npm run test:instancing
npm run test:offline
```

儲存庫以 `.gitattributes` 固定文字換行為 LF，供 Windows／Linux 重建比對。

瀏覽器測試可用 `PUPPETEER_EXECUTABLE_PATH` 或個別腳本的 `--executable` 指向安裝的瀏覽器。`--channel chrome` 和 `--executable` 二擇一。

- [驗收規格與重現步驟](docs/FORMCAD-ACCEPTANCE.md)
- [完整功能限制](docs/FORMCAD-LIMITATIONS.md)
- [大型組立資料與核心量測](docs/FORMCAD-SCALE.md)
- [機器可讀的 F01–F15／T01–T16 矩陣](tests/formcad-acceptance.json)
- [固定來源的 CI 工作流程](.github/workflows/formcad-verify.yml)

`npm run test:prd` 會要求完整 PRD，未完成條件會讓它以非零狀態結束。回歸測試全綠不會自動把原始需求標成完成。CI 檔案存在也不等於 GitHub 上已執行過。

T01、T06、T07、T11 的指定有界情境已有完整覆蓋並在本次通過；F01–F15 的整體功能狀態仍全部為 `partial`。來源回歸最後一輪的 HTML artifact 欄位為 `null`：該輪驗證 compiled/server sources，之後由凍結來源重新打包，再以單獨離線測試驗證 HTML，沒有回填原始報告。

目前正式交付仍受這些項目限制：完整曲面與鈑金範圍、IGES／OBJ／GLB 等既定交換格式、組合階層／名稱及其他廠牌 CAD 回讀、代表設備的完整工程圖／改造／機構流程，以及 Windows 的代表萬件資料與長時間穩定性。單件 STEP 與外來件改造後的 STEP 已由 native CadQuery 回讀核對；這不涵蓋前述全部交換要求。專有 CAD 原生格式依 PRD 逐一評估可取得讀取器、授權、離線打包與保真，未確認的擴充不阻擋其他已確認功能的驗收。

## 專案結構

| 路徑 | 用途 |
| --- | --- |
| `src/page.html` | 模型工作區與命令介面 |
| `src/static/studio*.js` | 文件、約束、特徵、組合、工程圖、檢查與渲染 |
| `src/static/studio-kernel.worker.js` | 精確幾何、拓樸驗證及輸出 |
| `src/static/formcad-*.js` | 離線介面、曲面、鈑金、設備庫、實例渲染 |
| `src/static/vendor/` | 幾何與渲染依賴、WASM、授權文字 |
| `scripts/build-offline.mjs` | 單檔包裝與內容雜湊 |
| `scripts/formcad-*.mjs`, `scripts/offline-*.mjs` | 本 fork 的數值、流程及離線測試 |
| `docs/`, `tests/`, `examples/` | 契約、限制、測試資料與可編輯範例 |

上游的伺服器、帳號及 agent 支援保留在來源以便追蹤差異；離線產物不啟用帳號、雲端連線或本機配對。離線 HTML 以 CSP 禁止網路連線；明示的來源文件超連結需要使用者自行開啟。

## 授權與來源

基礎版本：BOMWiki/partmode，commit `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f`。完整原始 README 保留於 [README.upstream.md](README.upstream.md)，上游基準 commit、著作權及 [AGPL-3.0-only](LICENSE) 保留可追溯性。目前本地 clone 為 shallow，尚未取得完整上游 git 歷史。

本 fork 主要變更包括單一 HTML 包裝、設備元件、曲面操作、鈑金展開介面／DXF 折彎線、實例渲染、專案規模及測試。2026-12-10 修改 vendored Replicad 的 STEP session ownership，避免 OCCT 物件被重複釋放；原著作權與修改聲明見 vendor NOTICE。

Replicad／Three.js 的授權及 OCCT 的 LGPL-2.1／例外條款隨來源及 HTML 一併提供。元件來源、替換與重建方式見 [THIRD-PARTY.md](docs/THIRD-PARTY.md)。請連同對應來源和建置說明散布修改後版本。
