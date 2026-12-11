# F03 建構線、開放線與延伸：候選版 4 實際證據

此目錄封存候選版 4 在 Windows Chrome 與 Edge 的離線操作原始報告、實際儲存的專案檔，以及正式證據驗證器的收據。兩次執行使用同一個 20,501,943 bytes 的 HTML，SHA-256 為 `f68653f0e9ffee96ec0e4e17d9833b377720b7b20d6caec9dc32384de45c8068`。這些是該候選版的實際證據，不代表後續不同 HTML 已通過驗收，也不宣稱整個專案已正式放行。

## 執行結果

| 環境 | 實際結果 | 原始檔案 |
| --- | --- | --- |
| Windows Chrome 159.0.8154.58；Node v24.19.0；離線 `file:`、fresh context | 9/9 檢查通過，報告記錄 51.447 秒 | [report.json](candidate4-chrome/report.json)、[authored-construction.mcad](candidate4-chrome/authored-construction.mcad)、[extended-profiles.mcad](candidate4-chrome/extended-profiles.mcad) |
| Windows Edge 158.0.4370.61；Node v24.19.0；離線 `file:`、fresh context | 9/9 檢查通過，報告記錄 55.916 秒 | [report.json](candidate4-msedge/report.json)、[authored-construction.mcad](candidate4-msedge/authored-construction.mcad)、[extended-profiles.mcad](candidate4-msedge/extended-profiles.mcad) |
| 本機 production worker／精確 OCCT | 30/30 檢查通過；包含實際 BREP 與 fresh-worker 重開 | [native-report.json](native-report.json) |

瀏覽器測試由 `scripts/offline-sketch-extend-smoke.mjs` 執行；原生測試由 `scripts/formcad-sketch-extend.mjs` 執行。原始報告自行記錄 verifier、fixtures、runtime dependencies 的 SHA-256。兩份瀏覽器報告均無 page errors 或 network requests。測試使用實際控制項、指標點擊、檔案開啟與儲存；沒有以狀態修改 hook 代替人的建模操作。

## 已直接驗證的行為

- 從沒有草圖、特徵或實體的空白 Part 開始，用 **Construction** 兩次點擊建立 `(10, -4)` 至 `(10, 12)` 的建構線，再用 **Line** 與 **Finish open** 建立 `(0, 0)` 至 `(6, 0)` 的開放線。
- 用 **Extend** 點自由端點及建構線，得到 `(10, 0)`；原曲線、點與既有約束 ID 保留，並加入邊界關係。再以三段開放線完成矩形，透過實際 Apply 與 linked Extrude 深度 4 mm 建立有效實體。
- 該矩形實體體積為 `320.0000000000001 mm³`、面積為 `304 mm²`、邊界為 `[[0,0,0],[10,8,4]]`。建構線不進入實體輪廓。實際下載的 `.mcad` 由新的瀏覽器 context 開啟後，仍有相同設計與精確結果。
- 既有點回起點閉合仍得到四點四線；取消草圖不改變已儲存的設計。另一組直接點擊驗證直線延伸、圓弧延伸、Undo／Redo、繁中／英文入口、有限邊界與選取歧義拒絕。
- 驅動線長與延伸不相容時，操作明確拒絕，草稿及專案不變。經實際刪除該尺寸約束後才成功延伸。原生測試另外驗證固定／共用端點、唯讀衍生資料、其他幾何被約束拖動、反向交點及重合歧義等拒絕情況。
- 原始矩形及半圓輪廓延伸後建立兩個精確實體，半圓體積為 `200π = 628.3185307179589 mm³`；所有精確面、邊、頂點具名稱。存檔及 fresh context 重開後保留曲線與端點關聯、約束、精確形狀及 canonical 文件內容。

半圓的原生拓樸命名缺陷另以同一失敗 fixture 修復，原始紅／綠報告及獨立端點回歸保存在 [profile endpoint naming 證據](../2026-12-11-profile-endpoint-naming/README.md)。此處沒有改弱原始半圓案例，也沒有改成較容易通過的矩形替代它。

## 原始性與驗收收據

兩個 `candidate4-*` 目錄的三個檔案均從實際執行目錄逐位元組複製。`acceptance-original.json` 與 `inventory-original.json` 保留原路徑與原內容；`origins.json` 記錄來源路徑及 SHA-256，沒有改寫歷史報告。

`inventory-archived.json` 僅將 gate 的報告路徑指向本封存目錄。正式 `validateExternalEvidence` 再以相同 HTML 雜湊驗證封存報告、verifier dependencies 與旁邊的實際 MCAD 檔，結果記錄於 `acceptance-archived.json`。`manifest.json` 對本次封存的原始檔、說明與收據逐一記錄大小及雜湊。

本次只增加 F03 的實作範圍與具體人類入口說明。需求矩陣的 `implementationStatus`、`validationStatus` 及整體 release gate 狀態保持原值；最終同版 HTML、其他草圖案例與完整 release 驗收仍由主流程彙整。
