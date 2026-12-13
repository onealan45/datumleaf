# 複製與核對 Datumleaf 離線檔

如果可直接下載，請用 [Datumleaf.html](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.4/Datumleaf.html)。工作環境只允許複製文字時，先確認可儲存本機 HTML 並執行 JavaScript 和 WebAssembly。

## 將文字存成 HTML

1. 開啟公司核准的完整文字副本。若已有完整的 `.txt`，可直接將副檔名改成 `.html`，再核對檔案。
2. 從文字頁複製時，等內容載入完成。第一行是 `<!doctype html>`，最後一行是 `</html>`。
3. 按 **Ctrl+A**、**Ctrl+C**，再到 Windows 記事本按 **Ctrl+V**。按 **Ctrl+End** 確認檔尾完整。
4. 按 **Ctrl+Shift+S**。檔名填 `Datumleaf.html`，存檔類型選「所有檔案」，編碼選 UTF-8。確認檔名末尾沒有多出 `.txt`。

## 核對檔案

開啟 [本機核對頁](check-copy.html)，選取剛才儲存的檔案。核對頁只在本機讀取內容。它會統一 Windows 換行、UTF-8 BOM 和檔尾換行，再比對 SHA-256。

如果內容不符，請重新取得完整檔案。原檔共 20,664,155 位元組，SHA-256 為 `c9f31c9126643ed3bbd59ec4b88b9920ffc478b38b629a1f3933da83acd27952`。

## 確認能存檔

用 Chrome 或 Edge 開啟 `Datumleaf.html`。依[操作指南](user-guide.md)修改四孔板，儲存專案後再開啟 `.mcad` 檔，核對尺寸。若公司限制本機儲存，請先確認可用的存檔方式。
