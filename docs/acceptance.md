# Datumleaf 測試與驗收

## engineering.5 驗證範圍

[驗收矩陣](../tests/formcad-acceptance.json)列出通用 CAD 回歸範圍。零件和組合件分檔另有下列可重跑測試。

| 指令 | 核對內容 |
| --- | --- |
| `npm run test:linked` | 識別碼、材料、匯入資源、共用定義、投影和檔案衝突 |
| `node --test scripts/offline-compression.test.mjs scripts/offline-kernel-bootstrap.test.mjs` | 單檔內嵌資源解壓、完整性及核心啟動 |
| `node scripts/offline-file-workflows.mjs chrome` | 拖放、批次插入與復原、雙語搜尋、換檔保護、參數與鈑金編輯 |
| `node scripts/template-rebuild.mjs` | 建置後重建內建範例，對七種外殼和孔陣列另驗體積與拓樸名稱 |
| `node scripts/offline-linked-documents.mjs chrome` | 在本機 HTML 插入、重開、重新指定、更新、復原與下載備份 |
| `node scripts/offline-linked-folder.mjs chrome` | 使用隔離瀏覽器檔案系統測試兩份組合件共用一個零件。測試取代資料夾選擇器，不操作作業系統的權限視窗。 |
| `node scripts/offline-linked-scale.mjs chrome` | 將 1,000 份零件放置 10,000 次，逐件驗證體積、顯示與重新封裝 |

以 `msedge` 取代 `chrome` 可執行 Edge 測試。檢查的 HTML SHA-256 為 `7e44b2c53fdda60f2550e9f151d64086c0e1ba4c4f4c649c705f1f555ed6b726`。請依實際執行的報告判讀，分檔測試不涵蓋完整的硬體長測或全部外部驗收。

幾何核心另有[來源封存檔的時間戳差異](OCCT-BUILD-PROVENANCE.md)。

## 建置與測試

使用 Node.js 22.13 以上版本及 npm。在專案根目錄執行下列指令。

```sh
npm ci
npm run build
npm run check:integrity
node scripts/build-offline.mjs
node scripts/formcad-ci.mjs --suite document,kernel --require-stable
node scripts/formcad-ci.mjs --suite browser --require-stable
```

`npm run build` 會先清除 `.build` 和 `dist`。測試進行中請勿重建。若只要列出測試，執行 `node scripts/formcad-ci.mjs --list`。執行單一測試時可用 `--test formcad-prd-geometry`。

瀏覽器回歸可用 `PUPPETEER_EXECUTABLE_PATH` 指定執行檔。工程圖與 CAD 回讀另需 Python、PyMuPDF、ezdxf、Pillow、fonttools 和 CadQuery。套件版本及安裝步驟見 [CI 設定](../.github/workflows/formcad-verify.yml)。用 `FORMCAD_PDF_PYTHON` 指定 PDF 檢查器的 Python 執行檔。

## Windows 離線測試

分別用 Chrome 和 Edge 開啟本機 HTML。確認沒有 HTTP 請求、頁面錯誤或主控台錯誤，再核對儲存、重開、幾何和匯出結果。

```powershell
node scripts/offline-browser-smoke.mjs --channel chrome --html dist/Datumleaf.html --report reports/offline-chrome/report.json
node scripts/offline-browser-smoke.mjs --channel msedge --html dist/Datumleaf.html --report reports/offline-edge/report.json
```

- [設備組裝](G7-AUTOMATION-ACCEPTANCE.md)從零件開始，核對配合、修改、工程圖與儲存。
- [製程設備](release-evidence-checks.md)涵蓋多層 STEP、替換、干涉、BOM、出圖與獨立回讀。
- 跨機器測試在第二台 Windows 電腦用全新瀏覽器設定檔重開專案，核對幾何後另存。
- [大型設備測試](assembly-scale.md)使用實體 GPU，涵蓋冷開、選取、旋轉、連續操作及記憶體趨勢。

## 精確幾何檢查

[幾何測試](../tests/formcad-prd-geometry.mjs)以解析值核對目前文件的有效 B-rep。一般體積與距離的絕對容差為 `2e-5`，鈑金體積為 `2e-4`，折彎補償為 `1e-10`。

| 情境 | 輸入 | 預期結果 |
| --- | --- | --- |
| T01 | 100 × 60 × 8 mm 板，四個 Ø6 mm 通孔，板寬改為 150 mm | 鑽孔後體積為 47,095.2213 mm³，改寬後為 71,095.2213 mm³。各孔中心距相鄰板邊 10 mm。 |
| T05 | STEP 平面移動後，將孔半徑由 3 改為 4 mm，再切除與修補 | 原生 CadQuery 讀回一個有效實體，核對四孔與體積。 |
| T07 | 100 × 60 mm 基板，翻邊 20 mm，半徑 2 mm，厚 1 mm，K 值 0.4，折彎 90° | 折彎補償為 3.7699111843077517 mm。另以 DXF 讀取器檢查折彎中心線和切線。 |
| T11 | 兩個邊長 10 mm 的立方體，位移 8、10、12 mm | 交集 200 mm³、接觸且交集為零、間隙 2 mm。 |

表中體積顯示到小數點後四位。程式以完整精度比對。T15 直接觸發匯入逾時計時器的回呼，組合件求解則實際執行 60 次迭代，核對未收斂時的座標保留。

## 發布檢查

[需求契約](MCAD-PRD-v1.0.md)的 SHA-256 記錄在驗收矩陣中。回歸報告必須對應相同的來源指紋、驗收矩陣與 HTML。使用專案相對路徑指定實際報告和外部證據清單。

```sh
npm run test:release-evidence
npm run release:check -- \
	--regression reports/current-kernel-document/report.json \
	--regression reports/current-browser/report.json \
	--external-evidence reports/release-evidence.json \
	--report reports/release-check.json
```

核對輸出的 `ok`、`regressions`、`externalEvidence` 和 `reasons`。CI 彙整 85 項外部驗證，另需加入[實機原始報告與審查檔](release-evidence-checks.md#t16-measured-results-and-baseline-acceptance)。檢查器會重算檔案雜湊和記憶體趨勢，缺少或不符的證據會列入 `reasons`。
