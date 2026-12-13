# 大型組合件：範圍、實作與量測

## 子執行緒與記憶體

程式依零件定義數、瀏覽器提供的記憶體與邏輯處理器數決定並行數。少於 32 個可獨立重建的定義時不開啟子執行緒。瀏覽器回報至少 8 GB 記憶體時，300 種定義最多使用 7 個，400 種最多 10 個，560 種以上最多 14 個。未提供記憶體資訊或回報值較低時最多使用 4 個。電腦有 16 個以上邏輯處理器時至少保留 2 個給其他工作，其餘電腦最多使用一半。

每次開啟離線 HTML 後，瀏覽器只需編譯一次 WebAssembly。工作執行緒共用編譯結果，分別持有記憶體與幾何物件。超過 6 個子執行緒時，每少 40 個待處理定義就能提前結束一個已完成工作的執行緒。以 14 個執行緒為例，還有 320 個定義待分派時開始縮減，最後一批最多使用 6 個。全部完成後不保留閒置子執行緒。

內部快照以同一個 B-Rep 中的子形體參照編碼名稱，還原時逐項核對完整來源、形體種類、識別與一對一覆蓋。外部匯入的持久參照維持原格式。

獨立重建的伸長與除料特徵仍逐步檢查有效實體、體積及面、邊、頂點名稱。符合條件的特徵鏈只將最後一步序列化供主執行緒還原。編輯其中一個步驟時，缺少中間快照的零件會從頭重建。使用面參照、連結草圖、非基準平面，或參數數值無法以 15 位有效數字往返時，仍逐步保存和還原。輸入的數值不會被改寫。

重建正確性以相同輸入的實體性質、位置、拓樸、精確參照與網格核對。冷啟動必須另以 Windows 單檔實測，不能由核心測試推算。正式驗收仍採原有的 60 秒、選取 p95 150 毫秒、旋轉 p95 33.3 毫秒及 4 GiB 取樣預算。

設計樹與備份版 `dd7459b7` 在瀏覽器回報至少 8 GB 記憶體時，將獨立零件的並行上限從 8 降為 7。未提供記憶體資訊或回報值更低時仍最多 4 個。實際數量另受處理器與零件數限制。

Linux 9 vCPU 的 1,000 種定義、10,000 件核心測試中，7 個與 8 個子執行緒各跑 4 次，重建中位數為 85.42 與 85.24 秒，Node RSS 取樣峰值中位數為 3,386 與 3,626 MiB。此處以測試環境模擬核心與記憶體提示，不能外推 Windows 私有記憶體用量。設計樹僅在模型完成重建、無編輯中操作時直接更新選取顏色。

## 2026-12-13 engineering.3 實機驗收

本次使用 Windows 11、i5-12500H、16 GB、RTX 4060 Laptop 與 Chrome 159.0.8154.58。每組在全新瀏覽器以 1920 × 1080 視窗離線開啟，從啟動計時到完整解析度的精確實體可用。測試檔不含預覽，未使用預存的精確幾何。

| 零件定義 × 實例 | 冷開 | 設計樹選取 p95 | 視窗選取 p95 | 旋轉提交間隔 p95 | 私有記憶體取樣峰值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 × 1,000 | 13.91 秒 | 41.74 ms | 29.80 ms | 4.3 ms | 1,236.3 MiB |
| 100 × 10,000 | 14.67 秒 | 70.22 ms | 106.83 ms | 16.6 ms | 1,349.7 MiB |
| 1,000 × 10,000 | 48.52 秒 | 58.51 ms | 104.33 ms | 16.8 ms | 2,981.3 MiB |

最大案例的 10,000 個實體逐件通過有效性與體積核對，操作前後的專案雜湊一致。連續操作 30 分 7.59 秒，收到 24,592 次可信輸入，361 次記憶體取樣的首尾差為 −559.64 MiB，斜率為每分鐘 −3.27 MiB。預設的增加上限為 128 MiB 及每分鐘 2 MiB。

同一頁面開啟、清空 20 次，每次都讀回完整資料，清空後保留的精確形體與作用中子執行緒均為零。含暖機的首尾差為 +189.69 MiB。依既定規則排除前 5 次暖機後，首尾差為 +36.06 MiB，斜率為每次 −3.10 MiB，符合增加量至多 128 MiB、斜率至多每次 4 MiB 的標準。三段平均依序為 1,452.84、1,444.14 和 1,435.85 MiB。個別取樣仍有波動，最高和最低相差 484.11 MiB。

量測限於本機與固定實例，不含萬件連動配合求解。畫面間隔依提交紀錄計算。私有記憶體涵蓋本次瀏覽器的程序，未含獨立顯示記憶體。取樣無法涵蓋兩次讀值間的瞬時峰值。

- 單檔 SHA-256 為 `96e9518ca96135758e566a929d7e9808edf6531509ba30f38bc95b0af304c82b`。
- 實機原始報告 SHA-256 為 `0c7199f66b342f37a3bb28649a9166985e27384f4cb7da2ab76dd7ace78d7a95`。
- [驗收條件與重算方式](release-evidence-checks.md)說明如何核對原始紀錄和審查結果。工程版附件 `Datumleaf-Verification.json` 提供去識別化摘要及各項雜湊。

## 2026-12-12 設備模型冷開實測

Windows 11，i5-12500H、16 GB、RTX 4060 Laptop，Chrome 159.0.8154.58。每組都從全新瀏覽器啟動，開啟本機單檔，計時到精確重建完成並以完整解析度顯示。測試使用固定配置的鋁擠型、滑軌、馬達、軸承與中空腔體，不含萬件連動配合求解。版本欄標示 HTML 的 SHA-256 前八碼。選取時間分別取 20 次操作的 p95。

| 版本 | 零件定義 × 實例 | 冷開 | 設計樹選取 | 視窗選取 | 旋轉時畫面提交間隔 p95 | 瀏覽器私有記憶體取樣峰值 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 舊版 282d78e6 | 1,000 × 10,000 | 218.59 s | 134.0 ms | 93.1 ms | 16.8 ms | 3.47 GiB |
| 新版 cbcb9ee0 | 100 × 1,000 | 20.92 s | 59.4 ms | 21.3 ms | 16.9 ms | 2.24 GiB |
| 新版 cbcb9ee0 | 100 × 10,000 | 21.29 s | 113.9 ms | 77.6 ms | 17.0 ms | 2.17 GiB |
| 新版 cbcb9ee0 | 1,000 × 10,000 | 108.67 s | 132.6 ms | 95.0 ms | 16.8 ms | 3.76 GiB |
| 新版 cbcb9ee0 重測 | 1,000 × 10,000 | 108.94 s | 136.9 ms | 92.0 ms | 16.8 ms | 3.76 GiB |

新版兩次冷開平均 108.80 秒，比這次舊版測量少 50.2%。子執行緒建立下一個零件時，主幾何執行緒會還原並驗證上一個零件。處理大量獨立定義時，該版最多使用 8 個子工作執行緒，上限受處理器數量、瀏覽器回報的裝置記憶體及工作量限制。無法取得記憶體資訊時最多使用 4 個。每個子執行緒都有獨立的幾何核心。單獨測試最大案例時，新版的瀏覽器私有記憶體取樣峰值較舊版增加約 0.30 GiB。

萬件案例的 1,000 個來源網格與 10,000 個實體通過數量、幾何有效性與解析體積核對。新版三組測試各自的專案雜湊在操作前後一致，最大案例另做一次開啟、清空及重開。清空後保留的精確實體為 0。這次未重跑 30 分鐘連續操作與 20 次循環，尚未達成 60 秒冷開目標。只需檢視時，可選用[含預覽的專案](FORMCAD-USER-GUIDE.md#大型專案的輕量開啟)。

新舊版的萬件測試檔 SHA-256 均為 `4dfeb280ad3fff09b1f82513f6e7fb8b80803e2836c8aed46c8a0afcd75e3e68`。在 Linux 另以 `scripts/formcad-representative-kernel.mjs` 比對實體屬性、位置、拓樸名稱與網格，兩版輸出摘要均為 `58c466f6586096df157dbc0f822ba12260e02de18003676b4d13608b4a6d20d3`。

重測時先執行 `npm run build:offline`。下列命令沿用 4 GiB 預算與預設 300 秒載入期限。單獨重測最大案例可將 `--case all --cycles 1` 改成 `--case equipment-1000x10000 --cycles 0`。

```sh
node scripts/formcad-representative-browser.mjs --mode baseline --channel chrome --headless false --gpu auto --case all --cycles 1 --duration-minutes 0 --memory-budget-mib 4096 --report reports/assembly/report.json
```

## 固定長方體的規模測試

本次驗證實際建立 **1、100、1,000 個獨立零件定義**，並放置到最多 **10,000 個零件實例**的 schema 5 專案。獨立定義各自有一個可重建的精確矩形擠出特徵，不是網格占位符；高度依定義而不同。實例保留自己的名稱、放置矩陣及來源定義，BOM 保留 PN 並正確合計數量。

資料層測試涵蓋驗證、標準化儲存、重新開啟、組合件展開、配合求解及 BOM。精確測試使用與瀏覽器相同的 `studio-kernel.worker.js` 和內附 OpenCascade WASM，在 Node worker 中執行。每個返回實例的精確體積均與解析公式核對。

**這些數據不能解讀為 10,000 個複雜機械零件的效能保證。** 規模測試模型是長方體，每個獨立定義只有一個特徵，主要規模測試的實例全部固定，沒有活動配合。曲面、細密螺紋、大型 STEP、布林鏈、複雜配合圖與多實體零件的成本不同。下列資料層量測與後面的瀏覽器實測分開記錄，不以 Node 結果推論 GUI FPS，也不以 Linux SwiftShader 結果推論 Windows GPU 效能。

## 實作內容

`studio-project-v5.js` 將獨立零件定義上限設為 1,000、組合件定義上限設為 1,000、全專案顯式 occurrence 上限設為 10,000。完整展開後的每個組合件另有 10,000 個 part instance 上限，避免少量巢狀定義或多來源陣列在展開時產生遠超過上限的數量。組合件階層上限為 100 層。20 MiB 純文件 JSON、100 MiB 解碼資源及 160 MiB 編碼檔案上限維持不變。

變更不只調高常數：

- 父 occurrence 鏈的循環檢查共用完成狀態，每條父連結只需走訪一次，避免長鏈重複走訪祖先。
- 組合件驗證在配置葉節點之前，先以定義圖計算實際展開數量，包含重複子組合件與多來源陣列的乘法效應。
- `solveStudioV5Assembly` 在單次求值中快取同一子組合件定義的局部解；各外層實例再套用自己的位置、名稱及可見性。
- 陣列依頂層來源 occurrence 建立索引，避免每個來源都重新掃描所有葉節點。
- 求解器展開路徑也檢查數量及深度，直接 API 呼叫不能繞過檔案驗證造成無界配置。

既有 worker 已依 `sourceKey` 共用同一參數變體的精確幾何，僅傳送一份來源網格，再用 `renderSourceBodyId`、`sharesSourceGeometry` 與 `renderTransform` 表達其他實例。量測確認這條正式路徑確實共用幾何。瀏覽器渲染批次的進一步實作與驗證屬於另外的 GUI 驗收，不由本資料層測試代替。

## 資料層量測

環境：Linux x64、Node v24.22.3。每個階段執行三次，表中為中位數。完整樣本、時間及記憶體欄位見 `tests/formcad-scale-exact-results.json`。測量包含驗證與必要資料複製，不含 GPU 顯示。

| 獨立定義 | 實例 | 文件大小 | 驗證 | 儲存標準化 | 重開 | 組合求解 | BOM 計畫 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 10,000 | 2,201,270 bytes | 169.6 ms | 231.1 ms | 100.2 ms | 40.2 ms | 180.1 ms |
| 100 | 1,000 | 348,051 bytes | 17.4 ms | 23.0 ms | 17.0 ms | 3.0 ms | 18.2 ms |
| 100 | 10,000 | 2,337,644 bytes | 102.8 ms | 158.3 ms | 131.4 ms | 50.7 ms | 207.6 ms |
| 1,000 | 10,000 | 3,519,629 bytes | 140.3 ms | 174.1 ms | 165.5 ms | 55.1 ms | 158.8 ms |

BOM 計畫測試會核對列數、PN、每列數量及總數量，並非把這些資料排版成一張工程圖。現有 SVG 工程圖輸出限制為每張最多 100 列 BOM；1,000 列 BOM 的資料正確性不等於一張 1,000 列工程圖已可用。

## 正式精確 worker 量測

每個案例使用新啟動的 kernel worker，等待 kernel ready 後計時至完整 rebuild response。幾何為 20 × 10 mm 矩形擠出，高度 `8 + definitionIndex / 1000` mm。每一個實例皆檢查 `volume = 20 × 10 × height`。

| 獨立定義 | 實例 | 精確重建 | 傳送來源網格 | 共用幾何實例 | 三種主要 typed mesh array 大小 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 10,000 | 1.572 s | 1 | 9,999 | 720 bytes |
| 100 | 10,000 | 5.266 s | 100 | 9,900 | 72,000 bytes |
| 1,000 | 10,000 | 43.122 s | 1,000 | 9,000 | 720,000 bytes |

最後一欄只合計 `vertices`、`normals`、`triangles` 的 byteLength，**不是整個 worker 訊息或專案的大小**；拓撲、邊線、實例資料與其他欄位仍有成本。

1,000 定義案例前後取樣的整體 Node RSS 為 758,575,104 與 1,653,481,472 bytes。這包含主執行緒、worker、WASM 及之前測試仍保留的資料；它不是峰值，也不是此案例的純增量或 Windows 最低記憶體需求。測試結果清楚顯示：即使實例數相同，獨立精確幾何數量仍會大幅增加時間及記憶體成本。

## 邊界與回歸驗證

額外驗證包含：

- 10,001 顯式 occurrence、1,001 獨立零件定義會拒絕。
- 兩來源各產生 5,000 陣列實例（含原始來源共 10,002）在配置前拒絕；兩來源各產生 4,999 則形成 10,000 個唯一、有效實例。
- 101 個各含 100 個零件的重複子模組會拒絕；100 個模組產生的 10,000 個實例有唯一 occurrence path 及正確外層位置。
- 10,000 節點父鏈有效且可線性驗證；首尾相接的循環會拒絕。
- 101 層子組合件階層會拒絕。
- 2,000 個 occurrence、1,000 個獨立配合分量求解，總 rank 為 3,000；每個活動 occurrence 保留 3 DOF。
- 變更後重新執行既有 `studio-assembly-constraint-core-smoke`、`studio-mechanical-mates-smoke` 與 `studio-project-bundle-smoke`，皆通過。這些回歸涵蓋閉環、欠約束、冗餘、衝突、收斂失敗、距離／角度限制、齒輪、鉸鏈及專案封裝。

## 重跑

先完成一般專案 build，以取得 headless host 的編譯輸出；資料測試直接讀取最新 source。

```sh
node scripts/formcad-assembly-scale.mjs
node scripts/formcad-assembly-scale.mjs --kernel --write-fixtures
```

第一個命令建立 `tests/formcad-scale-results.json`，第二個建立 `tests/formcad-scale-exact-results.json` 及可重新開啟的 `.partmode.json` 驗收專案。`--baseline` 用來記錄限制拒絕，不能當成驗收模式。JSON 報告中的 `exactKernelExecuted`／`exactKernel` 欄位與命令輸出用來區別資料測試及實際幾何執行。

測試程式在幾何、身分、儲存重開、BOM 或上限檢查失敗時會退出非零狀態。時間作為觀測資料保留，沒有把此台容器的絕對時間當作所有硬體的保證。

## 瀏覽器渲染與實際操作驗收

新增的 shared solid batches 依共用來源幾何及材質建立 InstancedMesh，同一個來源保留一份 GPU 幾何，再為每個實例保存矩陣與色彩。獨立精確 body mesh 仍保留作為拓樸選取與射線點選依據。大量樹狀結構與外觀查詢改用一次建立的索引，避免每個實例再次掃描完整零件清單。

scripts/formcad-assembly-browser.mjs 直接以 file:// 開啟固定 SHA-256 的單一 HTML，每個案例使用全新的離線 browser context。它執行 1、100、1,000 個來源定義各 10,000 個長方體，以及 57 件自動化設備、129 件製程設備五個案例。後兩個案例有 T 槽、孔、圓柱、法蘭及螺絲，不能用它們推論萬件複雜設備已通過。

驗證包括全部 exact body 有效、來源 BufferGeometry 共用數、每個實例 placement、真正的樹狀選取／隱藏／恢復、Fit、canvas pointer hit，以及連續 pointer orbit。報告保留三角形數、draw calls、實例 buffer bytes、主執行緒 JS heap、冷開時間、實際 WebGL renderer 與畫面截圖。

FPS 使用 application completeRenderedFrame 的 renderSerial 增量。rAF 只觀察 renderSerial 變化，沒有渲染的 callback 不列入 frame interval；報告另外保存 p95 觀測間隔與五次真實選取的延遲。這些時間包含自動化與排程成本，不是 GPU timestamp query。SwiftShader 手勢可能啟用包圍盒 LOD，因此報告會明確記錄 interactionLodActive 與對應三角形數。靜止後會恢復精確網格，截圖等待完整像素比例。

主執行緒 JS heap 不包含 worker WASM、GPU 或其他程序的記憶體，也不是峰值。60 秒冷開及 p95 時間目標各自保留是否達標，不會因為功能測試成功便宣告效能驗收通過。這些短時測試沒有取代 Windows 16 GB／實體 GPU、30 分鐘耐久操作及 20 次開關循環驗收。

執行例：

    node scripts/formcad-assembly-browser.mjs --executable /tmp/chromium --gpu software --report reports/formcad-browser-scale/results.json
    node scripts/formcad-assembly-browser.mjs --channel msedge --gpu hardware --case diverse --report reports/windows-diverse/results.json

--case diverse 僅執行 1,000 個不同定義、10,000 個實例。--case boxes 執行 1 與 100 個來源定義；--case equipment 執行兩個設備範例；預設 all 包含五個案例。--gpu hardware 不強制 SwiftShader，仍以 WebGL 回傳的 renderer 判定實際是否落在軟體渲染。

## CAD 與顯示座標的回歸

GUI 探索發現既有 worker 的 renderTransform 使用 scene basis，但 mesh vertices 使用 CAD basis；若把這個矩陣直接放在 CAD→scene 旋轉 parent 下，Y／Z 放置便會再被旋轉一次，導致 Fit 與真實選取錯位。UI 現在於接收邊界轉回 CAD 矩陣，再由 parent 做唯一一次顯示座標轉換。worker 的傳輸契約保持不變。

scripts/formcad-coordinates-browser.mjs 保存三個非對稱 X／Y／Z 位置，並包含 X 軸與 Z 軸的 90° 旋轉。在真實離線 HTML 裡逐項比較 UI matrix、獨立角點計算的 exact bounds，最後以真正的 pointer 點選每個實體。這個回歸用來防止僅核對正體積與實體數量時漏掉顯示放置錯誤。

    node scripts/formcad-coordinates-browser.mjs --executable /tmp/chromium --gpu software --report reports/formcad-coordinates-browser/results.json
