# Datumleaf 測試與驗收

## engineering.3 驗收結果

[驗收矩陣](../tests/formcad-acceptance.json)涵蓋 15 項功能與 18 個情境。[建置與回歸](https://github.com/onealan45/datumleaf/actions/runs/49114497581)和 [Windows 實機測試](assembly-scale.md)使用相同的離線 HTML。

| 項目 | 結果 |
| --- | --- |
| 文件、幾何與瀏覽器回歸 | 173 項通過 |
| 外部驗證 | 86 項通過，含兩套設備流程、跨機器重開、檔案回讀與實機效能 |
| 程式 SHA-256 | `96e9518ca96135758e566a929d7e9808edf6531509ba30f38bc95b0af304c82b` |

[下載驗收摘要](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.3/Datumleaf-Verification.json)可查閱逐項結果、雜湊及量測限制。幾何核心另有[來源封存檔的時間戳差異](OCCT-BUILD-PROVENANCE.md)，該項重建比對未通過。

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
