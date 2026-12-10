# FORMCAD 工程版本實作與驗證報告

日期：2026-12-10，Asia/Taipei。版本：`0.1.0-engineering.1`。

**已完成可操作的單檔離線工程版本，以及 107 項來源回歸和獨立的交付 HTML 測試；尚未完成原始完整產品驗收。** 這是可以下載、檢查及繼續開發的工程產物。原本選定的「完整產品優先」首版範圍沒有縮減；正式首版仍須補齊下列功能、Windows 與代表設備驗收。

## 1. 交付內容與版本識別

| 檔案 | 內容 |
| --- | --- |
| `CAD.html` | 18,807,809 bytes；包含應用程式、幾何 Worker、WASM、樣式、圖示與授權文字。執行不需要開發工具或另外的 WASM 檔。 |
| `FORMCAD-source.zip` | 原始碼、固定版本依賴、建置腳本、測試、原 PRD、限制文件及三個設備／鈑金範例；不含 node_modules。 |
| `FORMCAD-examples.zip` | 自動化設備、製程設備及鈑金外罩 `.mcad`。專案與程式分開保存。 |
| `FORMCAD-verification.zip` | 原始報告、逐項 log、失敗與改善歷程、輸出 CAD／工程圖、螢幕截圖及包裝 manifest。 |

交付 HTML SHA-256：

```text
dc2f7c4b65766a9ce4f1685e47bc37ee2fc328bf809b5e601ad11d0df50e2784
```

原始 PRD SHA-256：`19604268ed2a04c5dcb25de7e250ca721870c11465845388098e449a193c17d8`。完整來源及內嵌模組識別見 [建置 manifest](../verification/2026-12-10/offline-build.json)。主程式共 88 個已列入 manifest 的來源模組，交付前逐一核對內容 hash。

## 2. 實際建置內容

產品以 PartMode 的 OpenCascade／Replicad 精確 B-rep 架構為基礎，上游基準為 `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f`。保留 AGPL-3.0-only、原著作權與來源。這次不是從零重寫幾何核心，也不宣稱已達 SolidWorks 的完整功能。

本 fork 的實作包括單檔首次離線包裝、自包含 `.mcad`、繁中主操作介面、七種曲面操作、鈑金展開與折彎線介面、八類通用設備元件、重複實例渲染、精確 BREP 交換，以及輸出、座標與求解器修正。既有草圖、實體特徵、組合配合、情境內編輯、工程圖及檢查流程也納入回歸。

實際修正過的缺陷包括 STEP 重複匯出時的 OCCT 物件釋放、組合座標被重複轉換、同 ID 專案重開的舊快取、曲面編輯的基本／進階參數優先序、列印流程依賴 PDF 插件，以及草圖求解中重複計算對稱矩陣。模型的名稱、PN、材質與工程屬性保留；成本管理沒有加回來。

## 3. 已完成的驗證

### 3.1 固定來源完整回歸

[原始回歸 JSON](../verification/2026-12-10/core-regression.json) 記錄：

| 項目 | 結果 |
| --- | --- |
| 測試 commit | `7d70752acef3b12183f9c1c4a16e0235422a0766` |
| 回歸總數 | **107 通過、0 失敗、0 blocked、0 timeout** |
| 組成 | 29 document、52 kernel、26 browser |
| 執行期間來源 | `inputsStable=true`，289 個輸入檔案 hash 一致 |
| 時間 | 2026-12-10 03:34:24–03:44:27，約 602.764 秒 |
| 執行平台 | Linux、Node 24.22.3、Chrome 158.0.8127.0 |
| 完整產品判定 | `fullPrdAccepted=false` |

該輪來源 digest 為 `77dd8299f57a19097c1c7d28baca456f57f0159943b0f285da11179f86d6ead8`。當時 clean build 清掉了 HTML，因此原始 `artifactAtStart`／`artifactAtEnd` 為 **null**；沒有事後回填。該輪驗證 compiled/server sources，之後重新 bundle，再另外驗證真正的交付 HTML。

回歸後只更正大型組合件獨立測試的旋轉判定及文件／CI 設定，沒有修改產品來源。交付程式的 88 個內嵌模組與上述凍結版本相符。修正後的組合件測試另有獨立報告，不能把舊失敗結果改標通過。

### 3.2 真正的單檔離線操作

以下六組測試直接開啟同一 SHA-256 的 `CAD.html`，使用新瀏覽器 context、`file://` 和離線模式。**六組的 HTTP(S) 請求與 page errors 均為零**；其中五組另採集 console errors，結果為零，座標測試沒有採集 console。沒有關閉瀏覽器的 web security。

| 測試 | 已核實內容 | 原始證據 |
| --- | --- | --- |
| 離線建模與檔案 | 100→150 mm 參數修改、保存 `.mcad`、相同 ID 專案重開、STEP 匯出／匯入、重複匯出所有權 | [JSON](../verification/2026-12-10/offline-browser.json) |
| 曲面核心 | 九個結果、參數依存、不變重建、面積／體積區分及存讀 | [JSON](../verification/2026-12-10/offline-surfaces.json) |
| 曲面操作介面 | 建立平面、加厚、Undo／Redo、厚度編輯、參數更新、進階模式與保存重開 | [JSON](../verification/2026-12-10/offline-surface-ui.json) |
| BREP | 單一有效實體往返、世界位置保持、錯誤輸入拒絕、實際檔案介面 | [JSON](../verification/2026-12-10/offline-brep.json) |
| 工程圖輸出 | 1:2 比例、模型更新、SVG、BOM、A4／A3 雙頁 PDF、列印與 Unicode | [JSON](../verification/2026-12-10/offline-output.json) |
| 座標與選取 | 三個非對稱位移／旋轉實例、精確 bounds、顯示矩陣與真實 pointer 選取 | [JSON](../verification/2026-12-10/coordinates.json) |

工程圖的 100 mm 模型邊在 1:2 PDF 中為 50 mm，修改為 150 mm 後圖上為 75 mm。中文「精密機構總圖 Ø6 ±0.02」經 Chrome 列印成 PDF，再由 PyMuPDF 讀回文字與向量，另目視檢查字形。內建直接 PDF 下載遇到不支援的文字會明確拒絕，中文目前使用「列印 → 另存為 PDF」。這不是實體印表機或 Windows 原生列印的驗收證據。

### 3.3 精確數值及外部 CAD 回讀

| 項目 | 可核對結果 |
| --- | --- |
| 四孔板 | 100×60×8 mm：48,000 mm³；四個 Ø6 通孔後 47,095.22131576614 mm³；板寬 150 後 71,095.22131576614 mm³。T01 另檢查孔中心距指定邊緣不變。 |
| 干涉／接觸／間隙 | 10 mm 立方體位移 8 mm，交集 200 mm³；位移 10 mm 為接觸、零體積重疊；位移 12 mm 間隙 2 mm。 |
| 鈑金 | R=2 mm、t=1 mm、K=0.4、90° 時 BA=3.7699111843077517 mm。四邊指定翻邊展開 bounds 為147.5398223686155×107.5398223686155×1 mm，DXF 折彎中心與切線另由獨立 parser 核對。 |
| 真實匯出 STEP | native CadQuery 2.7.0／OCP 7.8.1.1 讀回瀏覽器實際輸出：150×60×8 mm、四個 Ø6 孔、毫米宣告、單一有效實體、71,095.2213157661 mm³。 |
| 外來 STEP 改造 | 無特徵歷史的原生 CAD fixture 經平面推拉、追加切除、凸台刪面修補、全新 worker 重開及 STEP 匯出；native 讀回最終105×60×8 mm，體積約48,359.29212716475 mm³。 |

數值 oracle 在比較前固定；不從畫面或受測函式回填預期答案。外部回讀見 [單件報告](../verification/2026-12-10/independent-cad.json) 與 [直接編輯報告](../verification/2026-12-10/external-direct-edit.json)。CadQuery 是獨立應用及 native importer，但與產品同屬 OCCT 家族；此證據沒有擴張成其他廠牌、所有階層／名稱或所有拓樸的認證。

外來件的擴孔使用**追加圓柱切除**，真正的圓柱面直接改半徑仍會拒絕。這項界線保留在報告與產品限制中，沒有將支援操作串接的成功改稱完整 T05。

## 4. 大型組合件實測

五個案例的功能檢查全部通過，均為同一交付 HTML。性能觀察如下：

| 場景 | 定義／實體 | 載入＋精確重建 | 冷啟動合計 | 選取 p95 | 操作 FPS | render interval p95 | 主執行緒 heap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 共用長方體 | 1／10,000 | 13.88 s | 16.17 s | 965.3 ms | 17.35 | 133.3 ms | 227.0 MB |
| 100種長方體 | 100／10,000 | 16.43 s | 17.01 s | 970.6 ms | 20.13 | 116.6 ms | 441.2 MB |
| 1,000種長方體 | 1000／10,000 | 47.47 s | 48.08 s | 845.9 ms | 17.29 | 116.7 ms | 234.1 MB |
| 自動化設備範例 | 17／57 | 9.69 s | 10.25 s | 52.5 ms | 54.65 | 16.8 ms | 15.2 MB |
| 製程設備範例 | 25／129 | 18.81 s | 19.68 s | 60.5 ms | 54.61 | 16.8 ms | 49.4 MB |

完整資料見 [大型組合件報告](../verification/2026-12-10/assembly-browser.json)。測量在 Linux、1920×1080 viewport、Chrome 158、**SwiftShader 軟體繪圖**進行。三個萬件案例均為簡單長方體；設備例子分別有57／129個葉節點實體，不能代替萬件精密設備。

「載入＋精確重建」不含 HTML 啟動；報告另記兩者相加的冷啟動值。「選取 p95」來自五次實際樹列點選到觀察到完成渲染，包含自動化傳輸與捲動成本。FPS 來自真實 pointer 拖曳期間完成的應用渲染提交，沒有把空閒 rAF 回呼當成幀率。主執行緒 JS heap 是操作後單次樣本，不含 Worker WASM、GPU 或程序峰值。互動時的畫質降級狀態與三角形數另在 JSON 記錄。

**上述是有界功能及性能量測，沒有通過原 PRD 的 Windows 代表萬件設備性能驗收。** 暫定選取 p95≤150 ms、render interval p95≤33.3 ms 等目標仍按原數值列出，未為取得通過標籤而放寬。尚未完成30分鐘操作、20次開關循環及完整程序記憶體檢查。

## 5. 失敗、定位與修正紀錄

三輪完整回歸結果依序為102／107、106／107、107／107。四項過時測試契約改查實際表單、操作入口、DXF accept tokens及新增曲面feature enum；保留原精確幾何與資料檢查。

草圖拖曳曾出現p95 78.7 ms及75.2 ms，超過原75 ms門檻。CPU profile指出求解器JᵀJ對稱矩陣的重複內積是主要熱點，改為只算上三角再鏡射，保留每個內積累加順序。固定seed配對的1,000實體p95由66.5降至51.5 ms；最終完整回歸使用新隨機seed `2003538374`，500／1,000實體p95為47.8／47.0 ms。這是本機量測，不作跨硬體性能保證。

最終大型組合件測試曾在第二案報「旋轉後方向未變」。診斷證明測試判定有反例：50次真實拖曳中，方向向量最大位移0.639539，結束卻回到頂視極點，僅比較起終點會誤報。修正測試經真實UI選iso與orbit、確認起點命中canvas，在完成renderSerial改變時記錄整段方向；原`>1e-4`、FPS及選取目標不變。原失敗、無效的空白頁診斷、有效設備反例及修正後報告均保留。

逐項原始log與上述診斷收於`FORMCAD-verification.zip`的`reports/REGRESSION-HISTORY.md`、`reports/orbit-diagnostic/`與`reports/assembly-orbit-endpoint-failure/`。不要將無效診斷或帶Profiler的時間當成正式成績。

## 6. 正式首版尚未完成的項目

| 範圍 | 狀態與必須完成的內容 |
| --- | --- |
| 完整曲面 | 已有七種精確操作；仍缺邊界曲面、修剪、延伸及完整自由曲面工作流。T06通過不代表F06完整。 |
| 完整鈑金 | 已有90°基板邊全寬翻邊與數值展開；任意角度、接續翻邊、局部寬度及一般展開／折回未完成。 |
| Level 2改造 | 平面推拉及有條件切除／刪面已測；直接改圓柱面半徑、任意面旋轉仍缺。 |
| 格式交換 | STEP／單體BREP及部分mesh／DXF有明確範圍；IGES、OBJ、GLB／glTF仍有應用端缺口，STEP階層／名稱等也未完整驗收。 |
| 框架、Hybrid與機構 | 已有實作及回歸；40×40骨架／接角／切割清單、共享與獨立副本的完整T09、閉鏈及全行程干涉等指定流程仍待整體驗收。 |
| 完整工程圖與BOM | 投影、剖視、尺寸／公差與輸出已有實作；完整關聯更新／失效參照、紙張與公差組合、大型多頁BOM仍待補足，SVG BOM目前100列上限。 |
| Windows及可靠性 | Chrome／Edge真正離線執行、跨Windows搬移、代表設備性能、30分鐘／20次開關、完整故障注入仍缺當次證據。 |
| 來源／發行條件 | `replicad-oc.module.js` glue與`replicad_single.wasm`兩檔已與npm發布內容逐byte一致；另一檔`replicad.module.js`含已聲明的ownership修正。精確OCCT來源／工具鏈與替換重建的端到端證據仍待補齊原PRD發行關卡。 |

原需求矩陣中的F01–F15仍全部為`partial`；T01、T06、T07、T11僅是其**指定有界情境**已有完整覆蓋且本次通過。詳見[驗收規格](FORMCAD-ACCEPTANCE.md)、[功能限制](FORMCAD-LIMITATIONS.md)與[機器矩陣](../tests/formcad-acceptance.json)。

專有CAD原生格式屬逐一可行擴充，沒有加造「支援每一家原生格式」的硬門檻。原廠認證元件、成本、採購、FEA、動力學及GD&T不是此案必要交付。

## 7. 重現與證據閱讀

一般使用者下載`CAD.html`，以目標Chrome／Edge開啟；操作見[繁中指南](FORMCAD-USER-GUIDE.md)。Windows仍待驗，不能從Linux測試直接推論已通過。

開發重現：

```sh
npm ci
npm run build:offline
npm run typecheck
npm run check:integrity
node scripts/formcad-ci.mjs --suite all --require-stable
```

瀏覽器腳本可用`--executable`或`PUPPETEER_EXECUTABLE_PATH`指定已安裝的瀏覽器。獨立PDF與CAD讀回需要測試環境中的PyMuPDF／CadQuery；這不是執行HTML的依賴。`npm run build`會清除編譯及dist，測試期間不可重建。

GitHub workflow已配置Linux回歸與Windows Chrome／Edge離線工作；**配置不等於執行成功**，以實際Actions job與artifact為準。上游原本的週期服務工作已改為手動觸發，避免fork後自動執行與本離線產品無關的排程。

`verification/2026-12-10/`保留原始JSON副本及manifest。完整逐項log、截圖、原生CAD與工程圖輸出收在驗證ZIP，維持原始repository相對目錄。原始JSON中的`/workspace/scratch/5543c02fcd71/formcad/`前綴對應解壓後的repository根目錄；為保留來源紀錄，沒有改寫原始報告。來源ZIP、HTML及驗證ZIP的檔案hash另附交付manifest。
