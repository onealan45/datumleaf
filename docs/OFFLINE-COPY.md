# 只能複製程式文字時，如何使用 Datumleaf

公司允許複製外部原始碼、儲存本機 HTML 並執行其中的 JavaScript 和 WebAssembly 時，照下面的步驟操作。如果瀏覽器封鎖了原始碼頁、本機程式或剪貼簿，請向資訊部門申請核准的軟體交付方式。

## 1. 選一個版本，開啟純文字

在 [GitHub 發布頁](https://github.com/onealan45/datumleaf/releases)找 `v0.1.0-engineering.3`。若該版已發布，請使用該版的 `Datumleaf.txt` 或 `Datumleaf.html`。兩個檔案內容相同，只需一份。若公司使用內部文字頁，請先核對來源檔的 SHA-256。

以下連結保留給需要核對舊檔的人。早期候選版與精確快取版的內容不同。

| 原始碼 | 適合用途 | 原檔大小 |
| --- | --- | ---: |
| [engineering.3 設計樹與備份版](https://raw.githubusercontent.com/onealan45/datumleaf/dd317316ed5cd3202599f999d9938f651f9002a1/Datumleaf.html) | 管理 → 另存備份，設計樹選取加速 | 20,506,053 位元組 |
| [engineering.2](https://raw.githubusercontent.com/onealan45/datumleaf/c52de73f65559000fe5833d52e9e6b297b53c5b6/Datumleaf.html) | 試用已發布的工程版 | 18,806,558 位元組 |
| [engineering.3 組合件記憶體修正版](https://raw.githubusercontent.com/onealan45/datumleaf/178835082a01781f9e2373daea5dc9b69763a54c/Datumleaf.html) | 測試組合件重開、移面後修改孔徑及離線出圖 | 20,502,805 位元組 |

每版皆為完整程式，只需複製一份。候選版仍在驗收，請保留原專案副本。

若公司無法開啟純文字頁，可請資訊部門將核准的完整原始碼放到內部文字頁，或提供內容相同的 `Datumleaf.txt`。以下步驟也適用。

## 2. 在 Windows 另存為 HTML

1. 等純文字內容載入完畢。第一行是 `<!doctype html>`，最後一行是 `</html>`。GitHub 和聊天視窗的檔案預覽可能只顯示部分內容，請先確認檔尾。
2. 點一下程式文字，按 **Ctrl+A**、**Ctrl+C**。開啟 Windows「記事本」的新檔，按 **Ctrl+V**，等貼上完成。用 **Ctrl+End** 查看最後一行。
3. 按 **Ctrl+Shift+S** 另存新檔。檔名填 `Datumleaf.html`，存檔類型選「所有檔案」，編碼選 **UTF-8**。在檔案總管開啟「顯示副檔名」，確認檔名沒有多出 `.txt`。
4. 用 Chrome 或 Edge 開啟這個檔案。網址開頭應為 `file:///`。關閉原始碼頁後，程式仍可在本機執行。

## 3. 先測試存檔

開啟四孔安裝板範例，把板寬改成 100 mm。等重建完成，按「儲存專案」，確認資料夾裡有 `.mcad`，再開啟它，核對寬度和四個孔。

大型專案只需檢視時，可在精確重建完成後選「儲存含預覽專案」，下次以[輕量模式](FORMCAD-USER-GUIDE.md#大型專案的輕量開啟)開啟。

**若公司禁止瀏覽器儲存檔案，請先處理專案存檔問題。** 即使 HTML 能開啟，瀏覽器仍可能封鎖 `.mcad`、STEP 或工程圖輸出。工作階段的復原資料可能被清除。

## 可選的完整性核對

如果貼上後檔案異常小、開啟時白屏，或想在執行前核對內容，可將[核對頁原始碼](check-copy.html)用相同步驟另存為 `Check-Datumleaf.html`。開啟核對頁，選取剛才的 `Datumleaf.html`。核對頁僅讀取檔案並計算 SHA-256，不會執行檔案或發出網路請求。

複製時 Windows 可能改用 CRLF 換行或加上 UTF-8 BOM，瀏覽器也可能略去最後一個換行。核對頁會先把這三種差異還原再比對。若仍不相符，請勿執行該副本。

| 版本 | 原檔 SHA-256 |
| --- | --- |
| engineering.3 精確快取版，20,541,549 位元組 | `96e9518ca96135758e566a929d7e9808edf6531509ba30f38bc95b0af304c82b` |
| [engineering.3 設計樹與備份版](https://github.com/onealan45/datumleaf/tree/e2c16fb57c788a4fec0952b8083549fec4bbcd02) | `dd7459b7fcabfd910232224066864ba23e8d76720fc3c9af9518173abea2ee6c` |
| [engineering.2 發布檔](https://github.com/onealan45/datumleaf/releases/tag/v0.1.0-engineering.2) | `f15a47afa4078ece192706e8a00428600c0d0d25762c4c6bb6b4f5c60462e81f` |
| [engineering.3 組合件記憶體修正版](https://github.com/onealan45/datumleaf/tree/293dd1bce65836b96ee36bb43799d65c02bcc50a) | `30b1a68364d0d1af5cda7d1a13d60fb78e7d54c317a44b0c018afe6442974c5a` |
| [engineering.3 大型組合件候選版](https://github.com/onealan45/datumleaf/tree/4f93ce6f6a3d5134a6ce29aa0d30622928693753) | `cbcb9ee0a2f4cbeb161039dfeff9970e060f9e9c823b982f83aa2e23ed9de446` |
| [engineering.3 前一版原始碼](https://github.com/onealan45/datumleaf/tree/ae03eeaaf9daba5574449e7298d697e880e8b886) | `282d78e66dd7e1a6d3970da6bd58f3eeae0bdecd99ab6411dc8c29c9e50afdba` |
