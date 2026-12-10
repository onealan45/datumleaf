# Datumleaf 0.1.0-engineering.2 品牌遷移驗證

本次測試針對重新命名後的單檔程式與既有專案格式。不是完整產品驗收或全面回歸通過的證明。

- Windows x64 Chrome 159.0.8154.58，全新 browser context，file://，offline=true。
- 型別檢查、編譯及靜態完整性檢查已通過；最終 HTML 重新包裝後，12 組瀏覽器檢查通過。
- 新品牌、DL 圖示、說明視窗、中英文標籤，精確建模、專案存讀、STEP 匯出與回讀、重複 STEP 匯出、舊鈑金專案 formcad-sheet-enclosure（schema 5）均通過。
- HTTP(S) 請求、page errors、console errors 皆為 0。
- 發布產物 SHA-256：f15a47afa4078ece192706e8a00428600c0d0d25762c4c6bb6b4f5c60462e81f；18806558 bytes。
- 舊版全套 Linux 驗證紀錄保留，不能直接當成此版測試證據。
- 舊版 GitHub Actions 已有 Linux pdfinfo 缺失及 Windows afterprint 檢查失敗；此版補充 Linux poppler-utils 安裝步驟，完整 CI 與 Windows 原生列印尚未確認。未放寬原有驗收條件。

原始資料：[offline-chrome.json](offline-chrome.json) · [offline-build.json](offline-build.json)。檔案中的本機路徑以 <repository> 取代。

重現：node scripts/offline-browser-smoke.mjs --executable "C:/Program Files/Google/Chrome/Application/chrome.exe" --html dist/Datumleaf.html --report reports/datumleaf-brand/offline-chrome.json
