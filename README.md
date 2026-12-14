# Datumleaf 離線機械 CAD

在 Windows 用 Chrome 或 Edge 開啟單一 HTML 檔，就能建立零件、組裝設備、量測和出圖。幾何核心已內嵌，首次使用即可離線操作，無須安裝或登入。

**[下載 Datumleaf.html](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.6/Datumleaf.html)**　[零件與組合件教學](TUTORIAL.md)　[操作指南](docs/user-guide.md)　[engineering.6 發布頁](https://github.com/onealan45/datumleaf/releases/tag/v0.1.0-engineering.6)

## 第一次使用

1. 用瀏覽器開啟下載的 `Datumleaf.html`。如果只能複製文字，請依[離線檔複製與核對步驟](docs/OFFLINE-COPY.md)儲存檔案。
2. 在「零件庫」選四孔安裝板 **Four-hole mounting plate**，把 `width` 改成 `100`。等畫面顯示「就緒」。
3. 按「儲存專案」，確認下載資料夾有 `.mcad` 檔。按「開啟」讀回檔案，確認板寬為 100 mm。

需要共用零件時，按 **分檔**。每種零件保存為一份 `.dpart`，組合件用 `.dasm` 記錄放置位置和配合。可下載 ZIP 一起搬移，或儲存一份獨立的 `.mcad` 快照。清除瀏覽器資料前，先確認專案已存到磁碟。

按 **Ctrl+O** 開檔，**Ctrl+K** 搜尋中英文指令，**F8** 收起或還原側欄。多選零件檔後可依 X 間距整批插入，按一次 **Ctrl+Z** 即可復原。

## 功能與限制

可在「分檔」設定多層專案和獨立圖紙。使用「組合件 → 同步進給」控制共用軸線的滑動及旋轉，用「輸出 → 裝配總圖」設定爆炸位移、零件外觀和 A1 版面。詳見[操作教學](TUTORIAL.md)。

| 工作 | 可以做什麼 | 需要注意 |
| --- | --- | --- |
| 參數建模 | 用約束草圖、樣條或橢圓建立輪廓，編輯尺寸、公式與特徵歷程。支援伸長、除料、旋轉、掃掠、疊層、孔、圓角、倒角、布林和多實體。 | 量測和輸出依據精確幾何。畫面網格用於顯示和選取。 |
| 匯入與修改 | 用 STEP XCAF 交換階層、共用定義、名稱、顏色與單位。可推拉、取代面、刪面修補、修改完整圓柱孔半徑或對平面拔模。 | 操作受面型和相鄰幾何限制。STEP 無法還原原始特徵樹。IGES、單一實體 BREP 和參考網格的用途見[格式交換](docs/limitations.md#8-格式交換)。 |
| 曲面 | 建立平面、邊界面、疊層與掃掠曲面，進行修剪、延伸、縫合、偏移、加厚或封閉成實體。 | 邊界面限 3～32 點的封閉直線輪廓。修剪與延伸限平面或圓柱面的矩形參數區域。 |
| 鈑金與結構 | 設定等厚基板、直邊 1°～179° 翻邊、角落避讓和展開補償。輸出含折彎線的 DXF。用 T 槽鋁擠型或空心方管建框架，處理接角、焊道與切割清單。 | 連續翻邊與任意自由造型展開尚未驗證。 |
| 設備組裝 | 編輯共用或獨立零件、子組合件及跨零件關聯孔位。設定配合與行程，檢查間隙、干涉。依實例計算[物料清單](docs/BOM.md)。 | 共用定義的變更會套用到每個實例。BOM 不含成本管理。 |
| 工程圖 | 建立 A0 至 A4 圖紙、隱藏線投影、衍生視圖、關聯尺寸、四種公差與 BOM。可輸出 PDF、單張 SVG 或[圖紙 DXF](docs/drawing-dxf.md)。 | 圖名、料號或註記含中文時，用瀏覽器「列印」再選「另存為 PDF」。 |

[設備零件庫與範例](docs/equipment.md)提供鋁擠型、滑軌、氣缸、馬達、軸承、螺桿、感測器與腳座。這些通用模型未經原廠認證。[範例專案](examples/)使用虛構設備，可直接修改參數。

大型專案可選「儲存含預覽專案」，下次先檢視設備，再載入個別零件。完整量測、編輯與輸出需要完整精確模型。

[大型組合件測試](docs/assembly-scale.md)涵蓋 1,000 份獨立零件、10,000 個固定實例的開啟與重新儲存。

## 從原始碼建置

安裝 Node.js 22.13 以上版本及 npm。在專案根目錄執行下列指令。

```sh
npm ci
npm run build:offline
```

開啟 `dist/Datumleaf.html`。建置清單 `dist/offline-build.json` 記錄程式、WASM 和各項輸入的 SHA-256。

- [功能與格式限制](docs/limitations.md)
- [測試與驗收](docs/acceptance.md)
- [貢獻指南](CONTRIBUTING.md)

## 授權與來源

Datumleaf 採用 [AGPL-3.0-only](LICENSE)。[第三方授權聲明](THIRD_PARTY_NOTICES.md)與[元件來源及重建方式](docs/THIRD-PARTY.md)列出各元件的著作權、授權與修改紀錄。
