# FORMCAD 工程交付審查

更新日期：2026-12-10（Asia/Taipei）

審查範圍：原始碼、原始 PRD、驗收矩陣、實際測試報告、CI 設定與第三方來源。文件審查不代替測試，也不會將部分功能改標完整。

## 判定

**目前仍為工程驗收版本，完整 PRD 未通過。** 最終來源回歸已達 **107／107、inputsStable=true**，最終 HTML 另有六組 Linux `file://` 離線測試通過。這兩類證據的執行方式與產物對應清楚區分；Windows 實機、GitHub 發布與 GitHub Actions 執行仍未完成。

原始需求以 [MCAD-PRD-v1.0.md](MCAD-PRD-v1.0.md) 為準，SHA256 為 `19604268ed2a04c5dcb25de7e250ca721870c11465845388098e449a193c17d8`。原始 F01–F15、G0–G7、T01–T16 沒有減少或改寫。機器矩陣中 **T01、T06、T07、T11 的有界情境為 complete；F01–F15 全部仍是 partial**。

## 已核實的證據

| 範圍 | 實際結果與證據邊界 |
| --- | --- |
| 固定來源回歸 | commit `7d70752acef3b12183f9c1c4a16e0235422a0766`；52 kernel、29 document、26 browser 全部通過，無 blocked／timeout，執行期間 input digest 不變。原始報告：`reports/final-regression-optimized/2026-12-09T19-34-24-584Z-2/report.json`。 |
| HTML 包裝與離線執行 | 上述回歸的 `artifactAtStart/End` 為 null，因為 clean build 清掉 HTML，該輪驗證 compiled/server sources；沒有回填報告。凍結來源重新 bundle 後，六組離線報告均核對同一 HTML hash 並通過，涵蓋建模／存讀、曲面核心、曲面 UI、BREP、工程圖／中文列印及座標選取。 |
| 有界幾何情境 | T01 參數板與距邊孔、T06 曲面邊界／厚度／縫合封閉／拒絕非法結果、T07 指定 BA／DXF 折彎線／展開整體長度、T11 精確干涉／接觸／間隙，均有直接 oracle 且本次通過。 |
| 外部 CAD 及改造件回讀 | `reports/delivery-independent-cad/report.json` 與 `reports/delivery-external-direct-edit/report.json` 均通過。後者使用外來無歷史 STEP，驗證支援的平面推拉、追加貫穿切除、合法凸台刪面修補、重開及 native STEP 回讀；不冒稱支援圓柱面直接改徑或任意面旋轉。 |

最終 HTML 為 18,807,809 bytes，SHA256：

```text
dc2f7c4b65766a9ce4f1685e47bc37ee2fc328bf809b5e601ad11d0df50e2784
```

六份本次離線證據分別位於 `reports/delivery-offline-browser/`、`delivery-offline-surfaces/`、`delivery-offline-surface-ui/`、`delivery-offline-brep/`、`delivery-offline-output/`、`delivery-coordinates/` 的 `report.json`；均為 Linux，無 HTTP(S) 請求。大型組裝瀏覽器量測的當次結果由 [本次驗證總表](FORMCAD-VERIFICATION-2026-12-10.md) 另外結案，本文件不預先宣告其通過。

## 尚未滿足的主要條件

| 條件 | 具體缺口 | 完成路徑 |
| --- | --- | --- |
| Windows 實際使用 | Windows 環境清單、Linux 離線結果及配置好的 CI，不等於 Windows 操作通過。 | 在 Chrome／Edge 執行相同 HTML 的 fresh profile 離線流程並保存報告；另在目標 GPU／代表設備量測。 |
| GitHub 發布及 CI 執行 | 尚未完成 GitHub 發布，也沒有已執行的 Actions job／artifact 證據。 | 完成授權範圍內的發布，核對實際 commit、job 與產物；不能把 workflow 設定當成執行結果。 |
| 萬件代表設備及長時間穩定性 | 既有長方體資料、精確 worker、實例渲染及小型設備案例不能替代代表萬件設備；30 分鐘操作與 20 次開關循環仍缺。 | 使用有來源、可重建的代表資料，在指定硬體記錄冷開、p95、場景複雜度、完整程序記憶體及正確性。 |
| 完整功能範圍 | 曲面修剪／延伸／邊界曲面、一般鈑金折彎與展開、真圓柱面改徑／面旋轉、IGES／OBJ／GLB 等仍缺；Hybrid、機構、BOM、工程圖亦未完成全部原始案例。 | 按 [驗收矩陣](../tests/formcad-acceptance.json) 補實作與指定情境，保留每項適用範圍。 |
| 對應來源與授權交付 | vendor glue／WASM 已與 npm 0.23.0 發布內容逐 byte 相符；精確 OCCT source commit／完整工具鏈與替換重建仍缺端到端證明。 | 依 [THIRD-PARTY.md](THIRD-PARTY.md) 保留 binary provenance，補對應來源與重建證據，再完成原 PRD 的正式發行 gate。 |

專有 CAD 原生格式依 PRD 是**逐一可行擴充**：分別確認讀取器、授權、離線打包及幾何保真，未支援者使用已驗收中立格式。未經確認的擴充不阻擋其他已確認功能驗收；不能把「支援所有專有格式」另造為全面發行門檻。IGES／OBJ／GLB 等原已列入 F15 的缺口仍須保留。

## 已處理的測試與效能問題

- 設備測試 registry 的 `argv` 已改為 runner 使用的 `args`；runner 會拒絕錯誤欄位與非字串參數，避免靜默忽略。
- 座標回歸與單一定義 10,000 實例瀏覽器流程已接入 `formcad-verify.yml`。這是可執行設定，尚不是 GitHub job 通過證據；software renderer 也不證明實體 GPU 門檻。
- 四項過時契約已改查真正的螺紋表單還原、三種刪除操作、DOM DXF accept tokens 與完整 feature enum。最終 107 項已包含這些修正。
- 草圖效能曾在兩輪完整測試超過原 p95 75 ms 門檻。CPU profile 定位 JᵀJ 重複內積後，產品改為計算上三角並鏡射，沒有放寬門檻。最終完整測試使用新的 crypto-random seed `2003538374`，500／1,000 實體草圖 p95 為 47.8／47.0 ms；精確約束及連動檢查保留。

三輪 102／107、106／107、107／107 的原始報告、失敗紀錄、固定 seed 配對數據與無效診斷嘗試均保留於驗證附件的 `reports/REGRESSION-HISTORY.md` 及其引用資料。沒有以重試或文件狀態變更抹去失敗。

## 判讀範圍

**情境與功能集合分開。** T06、T07 的開放邊界、正負厚度、有效實體、非法結果拒絕，以及指定 BA、整體 XYZ bounds、獨立 DXF 讀取器所檢查的折彎線已有直接證據。完整 F06／F07 的額外功能仍未完成。相同原則適用 T01／F04、T11／F11。

**外部回讀已有成果，範圍仍有限。** CadQuery 2.7.0／native OCP 7.8.1.1 是不同應用與 native importer，仍與本產品同屬 OCCT 家族。單件與有界改造件的回讀通過，不證明所有商用 CAD、階層／名稱、PMI 或原始歷史復原。

**輸出文字不可無聲遺失。** 中文及 Ø／± 的列印 PDF 已實際回讀；直接 PDF 下載遇到不支援的文字編碼會明確拒絕並提示列印另存 PDF。這不等於直接下載已支援全部 Unicode 字元。

## 本文件的更新方式

本次更新直接核對最終 runner、六份 delivery 離線報告、兩份 native 回讀報告與機器矩陣，沒有修改 PRD、機器矩陣或原始測試報告。先前對 npm 官方 tarball、vendor byte identity、來源 URL 與 gitHead 的核對保留於 THIRD-PARTY；這項來源審查也不代替正式發行 gate 的剩餘工作。Windows、GitHub Actions 與完整產品尚未完成的狀態保持明列。
