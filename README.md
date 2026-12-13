# Datumleaf 單檔離線機械 CAD

Datumleaf 原名 FORMCAD，沿用既有的 `.mcad` 格式和內部識別碼。在 Windows 用 Chrome 或 Edge 開啟 `Datumleaf.html`，就能畫零件、組裝設備、量測和出圖。這個檔案包含 OpenCascade 幾何核心、介面和授權文字。首次使用也能離線操作，無須安裝或登入。

| 使用目的 | 版本與文件 |
| --- | --- |
| 下載已發布的工程版 | 在[發布頁面](https://github.com/onealan45/datumleaf/releases)選擇版本，下載同版的程式、範例、操作指南與驗證報告。 |
| 從原始碼建置 | 本分支及[操作指南](docs/FORMCAD-USER-GUIDE.md)適用於 `0.1.0-engineering.3`。請比對單檔 SHA-256 確定驗收報告適用於手上的版本。 |

`engineering.3` 在 [Windows 實機測試](docs/FORMCAD-SCALE.md)中，以全新 Chrome 離線開啟 1,000 種零件、10,000 個固定實例的設備，精確重建到可操作共 48.52 秒。測試涵蓋 30 分鐘連續操作及 20 次開啟與清空。其他電腦與不同幾何的速度會有差異。

## 第一次使用

1. 從[發布頁面](https://github.com/onealan45/datumleaf/releases)取得同一版本的 `Datumleaf.html` 和操作指南。如果工作環境只允許複製程式文字，先看[如何複製並核對離線檔](docs/OFFLINE-COPY.md)。
2. 用瀏覽器開啟電腦上的 `Datumleaf.html`。網址應以 `file:///` 開頭。
3. 在「零件庫」選四孔安裝板 **Four-hole mounting plate**。把 `width` 改為 `100`，確認重建成功。若重建失敗，畫面可能保留上一次的形狀。
4. 按「儲存專案」。確認資料夾裡有 `.mcad` 檔，再用「開啟」讀回，核對板寬。

**程式和設計分開保存。** 每台設備各存一份 `.mcad`。若瀏覽器禁止儲存專案檔，先向資訊部門確認可用的存檔方式。清除瀏覽器資料可能一併清除復原副本。

## 功能與限制

| 工作 | 可以做什麼 | 需要注意 |
| --- | --- | --- |
| 參數建模 | 用約束草圖、樣條或橢圓建立輪廓，編輯尺寸、公式與特徵歷程。支援伸長、除料、旋轉、掃掠、疊層、孔、圓角、倒角、布林和多實體。 | 量測和輸出依據精確幾何。畫面網格用於顯示和選取。 |
| 匯入與修改 | 用 STEP XCAF 交換階層、共用定義、名稱、顏色與單位。可推拉、取代面、刪面修補、修改完整圓柱孔半徑或對平面拔模。 | 操作受面型和相鄰幾何限制。STEP 無法還原原始特徵樹。IGES、單一實體 BREP 和參考網格的用途見[格式交換](docs/FORMCAD-LIMITATIONS.md#8-格式交換)。 |
| 曲面 | 建立平面、邊界面、疊層與掃掠曲面，進行修剪、延伸、縫合、偏移、加厚或封閉成實體。 | 邊界面限 3～32 點的封閉直線輪廓。修剪與延伸限平面或圓柱面的矩形參數區域。 |
| 鈑金與結構 | 設定等厚基板、直邊 1°～179° 翻邊、角落避讓和展開補償。輸出含折彎線的 DXF。用 T 槽鋁擠型或空心方管建框架，處理接角、焊道與切割清單。 | 連續翻邊與任意自由造型展開尚未驗證。 |
| 設備組裝 | 編輯共用或獨立零件、子組合件及跨零件關聯孔位。設定配合與行程，檢查間隙、干涉。依實例計算[物料清單](docs/BOM.md)。 | 共用定義的變更會套用到每個實例。BOM 不含成本管理。 |
| 工程圖 | 建立 A0 至 A4 圖紙、隱藏線投影、衍生視圖、關聯尺寸、四種公差與 BOM。可輸出 PDF、單張 SVG 或[圖紙 DXF](docs/drawing-dxf.md)。 | 圖名、料號或註記含中文時，用瀏覽器「列印」再選「另存為 PDF」。 |

[設備零件庫與範例](docs/FORMCAD-EQUIPMENT.md)提供鋁擠型、滑軌、氣缸、馬達、軸承、螺桿、感測器與腳座。這些通用模型未經原廠認證。[範例專案](examples/)使用虛構設備，可直接修改參數。

大型專案可選「儲存含預覽專案」，下次先檢視設備，再載入個別零件。同一個瀏覽器設定檔可重用最近一次儲存且核對成功的精確零件。換機或快取失效時，程式從專案檔重新計算。完整量測、編輯與輸出需要完整精確模型。請參考[大型組合件量測](docs/FORMCAD-SCALE.md)核對場景與硬體條件。

## 建置

自行建置時，請安裝 Node.js 22.13 以上版本及 npm。在專案根目錄執行下列指令。

```sh
npm ci
npm run build:offline
```

建置結果會放在 `dist/`。

- `dist/Datumleaf.html`：可獨立使用的程式。
- `dist/offline-build.json`：HTML、WASM、完整來源輸入的 SHA-256、正規化路徑及包裝紀錄。

若要使用電腦上現有的 Chrome，可在 Windows PowerShell 執行下列指令。請依安裝位置調整路徑。

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
npm ci
npm run build:offline
node scripts/offline-browser-smoke.mjs --executable 'C:\Program Files\Google\Chrome\Application\chrome.exe'
```

測試期間請勿重建。`npm run build` 會先清除 `.build` 與 `dist`。若只要重新打包 HTML，可執行 `node scripts/build-offline.mjs`。

## 測試與驗收

建置後依需求選用下列指令。工程圖與 CAD 回讀需要額外的 Python 套件，版本見[驗收規格](docs/FORMCAD-ACCEPTANCE.md)和 [CI 設定](.github/workflows/formcad-verify.yml)。

```sh
npm run typecheck
npm run test:release-evidence
npm run check:integrity
npm run test:cad
npm run test:browser
npm run test:surfaces
npm run test:sheetmetal
npm run test:equipment
npm run test:instancing
npm run test:offline
```

瀏覽器測試可設定 `PUPPETEER_EXECUTABLE_PATH`，或依腳本指定 `--executable`。同一次執行只選 `--channel chrome` 或 `--executable` 其中一種。

[驗收矩陣](tests/formcad-acceptance.json)分別記錄功能實作與案例覆蓋。每份測試報告只適用於該次的來源和產物。正式發布前須以相同 HTML 驗證兩套設備流程、跨 Windows 電腦搬移，以及[代表性設備的長時間操作](docs/FORMCAD-SCALE.md)。

- `npm run test:prd` 依[原始需求](docs/MCAD-PRD-v1.0.md)檢查完整驗收條件。
- `npm run release:check` 核對來源、HTML 雜湊、回歸與外部報告。缺少證據或版本不符時會失敗。參數見[發布檢查](docs/FORMCAD-ACCEPTANCE.md#7-正式發布證據檢查)。

## 專案結構

| 路徑 | 用途 |
| --- | --- |
| `src/page.html` | 模型工作區與命令介面 |
| `src/static/studio*.js` | 文件、約束、特徵、組合、工程圖、檢查與渲染 |
| `src/static/studio-kernel.worker.js` | 精確幾何、拓樸驗證及輸出 |
| `src/static/formcad-*.js` | 離線介面、曲面、鈑金、設備庫、實例渲染 |
| `src/static/vendor/` | 幾何與渲染依賴、WASM、授權文字 |
| `scripts/build-offline.mjs` | 單檔包裝與內容雜湊 |
| `scripts/formcad-*.mjs`, `scripts/offline-*.mjs` | 數值、流程及離線測試 |
| `docs/`, `tests/`, `examples/` | 契約、限制、測試資料與可編輯範例 |

原始碼保留上游的伺服器、帳號及代理程式。離線 HTML 停用帳號、雲端連線和本機配對，並以 CSP 限制網路連線。手動開啟外部文件連結時才需要網路。

## 授權與來源

基礎版本：BOMWiki/partmode，commit `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f`。完整原始 README 保留於 [README.upstream.md](README.upstream.md)，上游基準 commit、著作權及 [AGPL-3.0-only](LICENSE) 保留可追溯性。

本 fork 主要變更包括單一 HTML 包裝、設備元件、曲面操作、鈑金展開介面／DXF 折彎線、實例渲染、專案規模及測試。vendored Replicad 的STEP ownership、網格與拓樸物件釋放修補均保留可重現patch及測試；原著作權與修改聲明見vendor NOTICE。自訂核心必須附固定來源、重建配方與雙建置比較結果。

Replicad／Three.js 的授權及 OCCT 的 LGPL-2.1／例外條款隨來源及 HTML 一併提供。元件來源、替換與重建方式見 [THIRD-PARTY.md](docs/THIRD-PARTY.md)。請連同對應來源和建置說明散布修改後版本。
