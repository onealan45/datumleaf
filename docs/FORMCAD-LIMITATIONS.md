# Datumleaf 已知範圍與限制

本文件描述目前實作和原始 MCAD PRD 的差距，搭配 [驗收規格](FORMCAD-ACCEPTANCE.md) 與 [機器矩陣](../tests/formcad-acceptance.json) 閱讀。它不是把原始「完整產品優先」需求縮減成展示版，也不是上游 roadmap 的完成宣告。

2026-12-10 的來源 commit `7d70752acef3b12183f9c1c4a16e0235422a0766` 已完成 **107／107 回歸、inputsStable=true**；最終 HTML 另通過六組 Linux 離線 `file://` 測試。T01、T06、T07、T11 的指定有界情境完整並在本次通過，**F01–F15 仍全部為 `partial`**。詳細報告與 HTML 包裝對應見 [本次驗證報告](FORMCAD-VERIFICATION-2026-12-10.md)。上述為原 FORMCAD 驗收時的狀態；Datumleaf 版 Windows Chrome 離線核心流程已通過，完整 CI 與原生列印仍待確認。見 [本版驗證](../verification/2026-12-10-datumleaf-brand/README.md)。

## 1. 真實核心的範圍

建模使用 OpenCascade／replicad 的精確 B-rep，透過 worker 重建。原始 source 有實體、特徵、拓樸、組合件、物性與工程圖的可執行測試。這能提供精確機械建模基礎，仍不能等同 SolidWorks／Shapr3D 全功能。

依 [上游 limits-and-safety](help/limits-and-safety.md)，相同畫面可以包含目前有效結果、失效診斷或最後有效幾何。核對模型時應同時檢查文件版本、重建結果、B-rep validity、實體數量與失效狀態；可見的三角網格本身不是製造幾何證據。

## 2. 曲面具備七種操作，完整工作台仍有缺口

本 fork 新增真正獨立的 surface feature、production worker 路徑與操作介面，支援平面、掃掠、疊層、偏移、縫合、加厚及封閉成實體。曲面結果有有效 B-rep、面積與面積重心，沒有把開放曲面的 `null` 體積當成有效實體體積。參數與來源依存可觸發重算；精確核心測試涵蓋解析面積、正負加厚、曲面偏移、縫合／封閉及錯誤拒絕。實作見 [formcad-surfaces.js](../src/static/formcad-surfaces.js)。

目前截面與路徑是明確的有界定義，尚缺邊界曲面、修剪、延伸及一般自由曲面操控；任意曲線與連續性條件未全面驗收。T06 的開放邊界、正負 2 mm 厚度、縫合／封閉及非法結果拒絕已有直接 oracle，且本次通過，故其有界情境為 `complete`。最終 HTML 的 9-body 核心及曲面 UI 建立、編輯、undo／redo、參數／進階模式與保存重開也已通過；這不涵蓋全部曲面工作流，**F06 仍為 `partial`**。

## 3. 鈑金為有界子集

詳見 [sheet-metal.md](sheet-metal.md)。目前可以精確計算基板、從基板直邊長出的 90° 翻邊、直角的矩形／圓形避讓及導出的平板。K-factor 與折彎表有明確的數值契約，並有 folded／flat exact volume 回歸。Datumleaf 另加入展開／避讓對話框、折彎／展開顯示切換及含折彎參照線的 DXF 輸出；這些新增介面要以本 fork 的 source 與當次測試判定，不能只依上游文件仍寫的 typed-only 狀態。

以下仍非完整能力：

- 非 90°、局部寬度、接續在翻邊上的翻邊，以及一般造型的鈑金轉換。
- 通用 unfold／fold、sketched bend、hem、jog、複雜封閉角及成形特徵。
- 一般展開工程圖與全部鈑金滑鼠工作流；BA、四邊展開外框長度及 DXF 折彎參照線的指定基準已通過，完整單檔操作範圍仍需驗收。
- 折彎表的任意內插或加工設備校正。現有查表是厚度與半徑的精確匹配。

展開長度依所選補償規則計算。它不會自動保證某一材料、刀模與實際折床的成品尺寸。PRD 的 T07 有界數值案例已在本次通過，覆蓋為 `complete`；完整 F07 仍是 `partial`。

## 4. Level 2 直接編輯有幾何條件

push-pull、replace-face、delete-face 等操作有精確核心測試。支援的面型、合法拓樸、參照是否可唯一解決，都會影響成功與否。上游測試中的整體 body move／rotate 不是任意面旋轉。

外來 STEP 不會恢復原 CAD 的特徵歷史、配合與 PMI；本需求的 Level 2 本來就是以匯入精確實體進行改造。目前已用 native CadQuery 產生的無歷史 STEP，通過平面推拉、追加圓柱／矩形貫穿切除、合法凸台刪面修補、重新開啟及匯出後 native 回讀的有界串接，見 [測試腳本](../scripts/formcad-external-direct-edit.mjs) 與 `reports/delivery-external-direct-edit/report.json`。

**追加圓柱切除擴孔不等同圓柱面直接改半徑。** 真正的圓柱面改徑會明確拒絕；任意面旋轉、一般多面修補及任意外來拓樸也未完成。該測試通過的是明確支援的操作鏈，因此 T05／F05 仍為 `partial`。native CadQuery 與本產品仍同屬 OCCT 家族，不能把回讀結果說成另一幾何核心或所有商用 CAD 的相容性認證。

## 5. 格式支援應逐項表達

以下描述可從既有 source 與測試確認的路徑；實際讀寫版本、幾何、單位、命名、階層和容差仍應由各格式案例驗證。

| 格式／資料 | 目前可描述的範圍 | 不可延伸宣稱 |
| --- | --- | --- |
| 專案 JSON／內嵌 B-rep 資源 | 設計資料與資源序列化，有嚴格文件驗證 | 把內部資源格式當成所有外部 BREP 格式 |
| STEP | 精確幾何匯入／匯出、有界 healing／命名／拓樸測試；native CadQuery 單件回讀 | 原 CAD 特徵樹、原配合、原 PMI 完整還原；其他廠牌／複雜階層的相容性保證 |
| 原生 OpenCascade BREP | 單一有效實體讀寫、毫米座標；明確拒絕曲面／多實體／不明單位 | 原生格式不含完整單位、名稱／PN 或組合階層；不能當成通用多實體交換 |
| STL／AMF／3MF | 現有 mesh 匯出路徑 | 網格輸出就是可直接精密改面的 B-rep；或自動代表同格式匯入也完成 |
| DXF | [R12 有界幾何／草圖契約](dxf-export.md) | 完整 DWG、所有 DXF 版本與完整帶標註工程圖 |
| IGES／OBJ／GLB／glTF | 原始 F15 既定範圍，應用端支援及逐格式驗收仍有缺口 | 僅因核心或第三方 library 理論支援，就宣稱應用已支援 |
| SLDPRT／SLDASM／Inventor／CATIA／NX 等專有格式 | 尚無已驗證的原生讀寫契約；依 PRD 作逐一可行擴充 | 所有廠牌格式全支援，或把所有未確認擴充當成其他已確認功能的全面阻擋 |

專有格式必須分別確認讀取器可取得性、授權、離線打包與幾何保真；未支援者以已驗收的中立格式替代。原 PRD 明定未經確認的擴充不阻礙已確認功能驗收。這與 IGES／OBJ／GLB 等既定 F15 項目的缺口是不同問題。

DXF 的 R12 子集包含 LINE、ARC、CIRCLE 等明確型別。某些 polyline 是可選的相容性取捨；目前一般圖面 DXF 的重點是模型座標 1:1 的投影幾何，不等同 PDF／SVG 的完整圖框、尺寸及註解。匯入的檔案大小、entity 數及單位限制見格式文件。

STEP 匯入 source 有 1,000 個 exact-body resource 上限。這個數字不是組合件實例上限，也不是 10,000 實例可用性的證明；unique definitions、body resources、occurrences 和顯示網格數必須分開計量。

## 6. 大型設備尚未取得完整效能證據

同一個來源幾何可以被多個實例共用，組合測試會檢查此行為。本 fork 已加入簡單固定塊的 1,000 定義／10,000 實例 exact worker、BOM、保存與重開測試，另有 10,000 個 Three.js instance 的 CPU 變換、raycast 與顏色測試。這些是實際核心／資料層證據，並非 Windows GPU 效能。完整需求還包含代表設備的細節量、活動配合、干涉、工程圖、互動和長時間穩定性。

T16 必須使用代表性千件與萬件資料，記錄版本、CPU／GPU／RAM、瀏覽器、unique definitions、拓樸／三角形複雜度、冷啟動、p95 選取／互動、記憶體與持續操作。Linux headless SwiftShader 的小零件或幀率紀錄不能取代 Windows 工作站測試。尚無這項證據時，不能在交付說明寫「萬件驗收完成」。

## 7. 機構與工程圖

已有幾何配合求解、自由度與受限拖曳；它們是幾何機構能力。動力學、應力／FEA、碰撞力與加工認證均不列此專案需求。

工程圖有精確 HLR、衍生視圖、PDF／SVG、標註、尺寸、BOM 等有界測試。完整 A0–A4、全部剖視型式、尺寸公差組合、關聯重算及比例仍需 PRD 案例逐項驗收。尺寸公差仍屬需求；GD&T 不是必需功能，不能因未達 GD&T 而錯誤阻擋需求中的尺寸公差交付。

離線列印已使用同一 PDF 頁面向量內容生成同源 SVG 頁面，不依賴瀏覽器內建 PDF 插件；載入失敗會回復按鈕並顯示錯誤，模型版本改變則拒絕列印舊結果。1:2 PDF、A4／A3 多頁、BOM 與真實 `beforeprint`／`afterprint` 有專用離線測試。實體印表機仍需使用 100%／實際大小及相同紙張；自動縮放、非可列印邊界與設備校正不由瀏覽器模型保證。

## 8. 零件庫、名稱與 PN

上游標準件 catalog 以 ISO 4017 螺絲、ISO 4032 螺帽、ISO 7089 墊圈的有限規格為主。Datumleaf 另有八類自製通用元件：T 槽鋁擠型、線性滑軌、氣缸、馬達、軸承、滾珠螺桿、感測器與調整腳，具參數、PN、名目材料與安裝參照；精確測試比較改尺寸前後的解析體積及存讀。它們明確標記 `not-certified`，不能拿通用設備包絡當原廠精確型號；螺旋滾道、細部內構與加工尺寸仍需設計者確認。57／129 實例範例也不等於整台設備已完成製造設計。

名稱與 PN 是工程識別，不能把 PN 字串等同唯一內部零件 ID。BOM 應按明確的定義／實例和排除規則計數，並對同 PN 不同定義、參考件、抑制件與替換作測試。成本、價格、採購與 ERP 已排除。

## 9. 單檔與資料保存

離線包必須內含程式、worker、WASM 和必要資產，設計目標是由 Windows 直接開啟。目前已核實的最終產物是在 Linux fresh profile 以 `file://` 真正離線通過；Windows 實機尚未完成，已配置 Windows CI 不等於執行通過。

107 項來源回歸最後一輪的 HTML artifact 欄位為 `null`，因為 clean build 清掉了 HTML；該輪驗證 compiled/server sources。之後從凍結來源重新 bundle 的 18,807,809-byte HTML，其 SHA256 為 `dc2f7c4b65766a9ce4f1685e47bc37ee2fc328bf809b5e601ad11d0df50e2784`，另有 `reports/delivery-*` 的六組離線報告核對同一 hash。原始報告沒有事後回填。

程式 HTML 和設備專案是兩個不同檔案：一個程式可處理多個設備，每個設備保存自己的資料。瀏覽器本機復原資料受檔案來源與瀏覽器資料管理影響，因此不能代替使用者保存的專案檔。清除資料或把 HTML 搬位置後的行為須實測，不能依賴先前快取。

測試、限制與未完成項目應隨 source 一併交付。任何未完整驗證項目保持明列，直到取得對應實作和可重現證據。
