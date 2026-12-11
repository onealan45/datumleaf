# Datumleaf — 單檔離線機械 CAD

**One file. No installation. No cloud.**

Datumleaf（原 FORMCAD）是開放原始碼的自包含式機械 CAD。既有 `.mcad` 專案格式、內部相容性識別碼與歷史發布紀錄維持不變；不需要網站或網域即可離線使用。

以 [PartMode](https://github.com/BOMWiki/partmode) 的真實 OpenCascade B-rep 建模核心為基礎，製作以 Windows Chrome／Edge 直接開啟為目標的離線機械設計工具；**Windows Chrome 已實測離線建模、專案保護及原生列印預覽**。程式、幾何核心、Worker、樣式、圖示與授權文字全部內嵌在 `Datumleaf.html`；每台設備保存為獨立的 `.mcad` 專案。

**目前為工程驗收版本 `0.1.0-engineering.3`，完整產品驗收尚未通過。** 原始需求保持完整，見 [MCAD-PRD-v1.0](docs/MCAD-PRD-v1.0.md)。此專案不宣稱與 SolidWorks 等效，不把選單或網格畫面當成精確幾何的完成證據。當次測試結果與尚未完成項目分別記錄。

本分支正在整合正式版候選。已發布的工程版與各自附件請從 [Releases](https://github.com/onealan45/datumleaf/releases) 取得；開發中的版本號不代表已發布。歷史報告只適用其中記錄的來源與 HTML SHA-256，不能套用到後續修改。

目前新增的可重現檢查包含草圖約束、樣條／橢圓精確輪廓、圓柱面改徑、曲面修剪／延伸、1°～179°鈑金翻邊、40×40鋁擠型與空心管框架、共享／獨立零件、受限滑台，以及工程圖關聯尺寸、公差、A0–A4、完整 SVG／DXF 圖紙與 STEP XCAF 階層交換。Windows Chrome／Edge 的逐項結果必須與最終整合產物重新核對。

STEP XCAF 與跨零件關聯孔位已整合；正式放行仍需核對最終同版的兩套設備端到端流程、跨 Windows 環境搬移，以及代表性千件／萬件場景與長時間操作。發布驗證會拒絕缺少、過期、平台不符或未綁定目前來源與產物的證據。進度以 [驗收矩陣](tests/formcad-acceptance.json) 為準。

## 開始使用

1. 到 [發布頁面](https://github.com/onealan45/datumleaf/releases) 選擇實際已發布版本，取得該版完整 `Datumleaf.html`，再從本機用 Chrome 或 Edge 開啟。若環境僅允許複製 GitHub 程式文字，使用該版本完整 HTML 原始碼頁的 **Copy raw file**，貼到純文字編輯器，以 UTF-8 儲存為 `Datumleaf.html`；不要只複製頁面顯示的片段。可下載的環境也可直接取得發布附件。使用與該版本相符的指南、範例和驗證檔。
2. 從「零件庫與範例」選擇範例，或建立空白零件。設備分類提供通用設備元件與設備組合件。
3. 編輯草圖、尺寸與特徵；以組合件管理多個零件定義和實例，設定配合、自由度和行程。
4. 選「儲存專案」下載 `.mcad` 檔。**確認下載檔案存在後再關閉。** 瀏覽器的復原副本不能替代專案檔。
5. 「輸出」工作區提供精確幾何、工程圖與網格等個別格式的輸出。實際格式範圍見下方文件。

執行 Datumleaf.html 不需要 npm、伺服器、帳號、連線或額外 WASM 檔。第一次使用也不需要先在線上載入。HTML 是程式；`.mcad` 是設備資料，兩者分開保存。

主操作列有繁中與英文切換，部分進階命令仍保留英文。視窗以模型為中心，提供設計樹、情境命令、工程檢查與工程圖工作區。操作說明及第三方授權可由右上角「說明」開啟。

候選版另提供「儲存含預覽專案」，保留完整設計並支援下次離線輕量開啟。可先點選並載入所選零件的精確幾何，再視需要載入完整設備。畫面會區分預覽、所選零件與完整精確模型；操作方式見指南的「大型專案的輕量開啟」。

初次使用可依 [繁體中文操作指南](docs/FORMCAD-USER-GUIDE.md) 完成修改零件、儲存設備專案和輸出工程圖。中文圖名、料號與註記請使用「列印」→「另存為 PDF」；內建直接 PDF 下載遇到無法編碼的文字會明確提示，不會把原文換成問號。

## 已接入的工程流程

- **參數化精確建模：** 草圖與約束、伸長／除料、旋轉、掃掠、放樣、孔、圓角、倒角、布林、多實體、參數公式與特徵歷程。幾何由 OCCT 計算，顯示網格只用於渲染和選取映射。
- **匯入改造：** STEP／單一實體 BREP 精確幾何及有條件的推拉、刪面修補、替換面等直接編輯。外來無歷史 STEP 已通過平面推拉、追加貫穿切除、有條件刪面修補、重開及 native CAD 回讀；另支援有條件的完整圓柱孔改徑；以中性平面為基準的平面傾斜使用 Draft。各操作須符合面型與拓樸條件。不恢復原 CAD 的原始特徵樹。
- **曲面：** 矩形／圓形平面、放樣、折線路徑掃掠、縫合、偏移、加厚、封閉成實體。開放曲面顯示面積且體積為空值；只有有效封閉實體具有實體體積。另支援3～32點直線封閉輪廓的邊界面，以及平面／圓柱面矩形參數區域的修剪、延伸。
- **鈑金：** 等厚基板、基板直邊 1°～179° 翻邊、角落避讓、K-factor 展開，以及帶外框／折彎中心線／彎曲區邊界的 DXF。支援角度修改與補償長度重算；鍊式翻邊和一般自由造型展開不在已驗證範圍。
- **結構與組合：** T槽鋁擠型、40×40×2空心方管、端部修剪／延伸／封蓋、接角、焊道與關聯切割清單；階層組合、配合、情境內編輯、運動行程、間隙與干涉。
- **名稱、PN、BOM：** 零件定義與實例分開管理；BOM 由實際專案計算。不包含成本管理。
- **設備零件庫：** 通用鋁擠型、滑軌、氣缸、馬達、軸承、螺桿、感測器及腳座。通用尺寸模型不是原廠認證型號，不具備未建模的製造細節或性能資料。
- **工程圖：** 精確隱藏線投影、基本／衍生視圖、關聯尺寸與四種公差、A0–A4、表格與BOM。PDF與完整單張SVG共用圖紙版面；DXF支援範圍另列於格式契約。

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
- `dist/offline-build.json`：HTML、WASM、完整來源輸入的 SHA-256、正規化路徑及包裝紀錄。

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
npm run test:release-evidence
npm run check:integrity
npm run test:cad
npm run test:browser
npm run test:surfaces
npm run test:sheetmetal
npm run test:equipment
npm run test:instancing
npm run test:offline
```

工程圖獨立回讀測試需要Python與PyMuPDF 1.26.6，可由`FORMCAD_PDF_PYTHON`指定；native CAD回讀另使用CadQuery／OCP。這些只屬開發驗證依賴。儲存庫以`.gitattributes`固定LF換行，供Windows／Linux重建比對。

瀏覽器測試可用 `PUPPETEER_EXECUTABLE_PATH` 或個別腳本的 `--executable` 指向安裝的瀏覽器。`--channel chrome` 和 `--executable` 二擇一。

- [驗收規格與重現步驟](docs/FORMCAD-ACCEPTANCE.md)
- [完整功能限制](docs/FORMCAD-LIMITATIONS.md)
- [大型組立資料與核心量測](docs/FORMCAD-SCALE.md)
- [機器可讀的 F01–F15／T01–T16 矩陣](tests/formcad-acceptance.json)
- [固定來源的 CI 工作流程](.github/workflows/formcad-verify.yml)

`npm run test:prd` 要求完整 PRD。`npm run release:check` 另核對當次完整回歸、HTML、來源 fingerprint 與外部報告。未完成、缺證據或 hash 不符都會以非零狀態結束；手動將矩陣標為 `verified` 不會通過。命令及證據 inventory 格式見 [發布檢查](docs/FORMCAD-ACCEPTANCE.md#7-正式發布證據檢查)。

功能範圍、案例覆蓋與當次執行結果分開記錄。F13 的名稱、PN、工程屬性與BOM已有完整實作契約，仍須在最終HTML重跑。歷史報告保留原始 artifact 欄位，不以新版結果回填舊報告。

格式交換已接入IGES精確幾何與STL／OBJ／自包含GLB／glTF參考網格。STEP的XCAF階層、共用定義、名稱、顏色及單位讀寫已整合，仍須在最終產物重新驗證；native CadQuery回讀屬另一應用的驗證，但仍使用OCCT家族，不能當成所有CAD廠牌的認證。專有格式依PRD逐一評估讀取器、授權、離線打包與保真。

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

基礎版本：BOMWiki/partmode，commit `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f`。完整原始 README 保留於 [README.upstream.md](README.upstream.md)，上游基準 commit、著作權及 [AGPL-3.0-only](LICENSE) 保留可追溯性。

本 fork 主要變更包括單一 HTML 包裝、設備元件、曲面操作、鈑金展開介面／DXF 折彎線、實例渲染、專案規模及測試。vendored Replicad 的STEP ownership、網格與拓樸物件釋放修補均保留可重現patch及測試；原著作權與修改聲明見vendor NOTICE。自訂核心必須附固定來源、重建配方與雙建置比較結果。

Replicad／Three.js 的授權及 OCCT 的 LGPL-2.1／例外條款隨來源及 HTML 一併提供。元件來源、替換與重建方式見 [THIRD-PARTY.md](docs/THIRD-PARTY.md)。請連同對應來源和建置說明散布修改後版本。
