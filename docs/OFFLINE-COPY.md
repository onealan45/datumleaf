# 複製與核對 Datumleaf 離線檔

如果可直接下載，請用 [Datumleaf.html](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.3/Datumleaf.html)。工作環境只允許複製文字時，先確認可儲存本機 HTML 並執行 JavaScript 和 WebAssembly。

## 將文字存成 HTML

1. 開啟 [Datumleaf.txt](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.3/Datumleaf.txt) 或公司核准的完整文字副本。若已下載 `.txt`，可直接將副檔名改成 `.html`，再核對檔案。
2. 從文字頁複製時，等內容載入完成。第一行是 `<!doctype html>`，最後一行是 `</html>`。
3. 按 **Ctrl+A**、**Ctrl+C**，再到 Windows 記事本按 **Ctrl+V**。按 **Ctrl+End** 確認檔尾完整。
4. 按 **Ctrl+Shift+S**。檔名填 `Datumleaf.html`，存檔類型選「所有檔案」，編碼選 UTF-8。確認檔名末尾沒有多出 `.txt`。

## 核對檔案

開啟 [Check-Datumleaf.html](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.3/Check-Datumleaf.html)，選取剛才儲存的檔案。核對頁只在本機讀取內容。它會統一 Windows 換行、UTF-8 BOM 和檔尾換行，再比對 SHA-256。

如果內容不符，請重新取得完整檔案。原檔共 20,541,549 位元組，SHA-256 為 `96e9518ca96135758e566a929d7e9808edf6531509ba30f38bc95b0af304c82b`。

## 確認能存檔

用 Chrome 或 Edge 開啟 `Datumleaf.html`。依[操作指南](user-guide.md)修改四孔板，儲存專案後再開啟 `.mcad` 檔，核對尺寸。若公司限制本機儲存，請先確認可用的存檔方式。
