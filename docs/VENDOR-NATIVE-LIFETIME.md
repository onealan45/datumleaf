# Replicad 原生物件生命週期修正

本修正針對 `src/static/vendor/replicad.module.js` 的明確擁有權缺口。網格公差、幾何運算、persistent topology 規則及 BRep 有效性檢查均保留。WASM 與 Emscripten glue 不在這份 patch 的修改範圍。

## 來源與可重套紀錄

上游來源為 [Replicad v0.23.1](https://github.com/sgenoud/replicad/tree/v0.23.1)，授權檔為 `src/static/vendor/LICENSE-replicad.txt`。套用前的輸入是 repository commit `5248d9ee49e977e57fb768ce0e6cdcdabb920bdf` 的 vendor 檔，已包含本專案既有的 STEP WorkSession 擁有權修正；它的 checksum 不代表原始 npm tarball。

`patches/replicad-native-lifetime.json` 記錄輸入、輸出與 patch 三者的 SHA-256。`patches/replicad-native-lifetime.patch` 是可重套的完整差異。檢查目前檔案：

```sh
node scripts/apply-replicad-native-lifetime.mjs --check
```

對已知輸入套用修正：

```sh
node scripts/apply-replicad-native-lifetime.mjs --apply
```

腳本先驗證 patch 與輸入 checksum，再執行 `git apply --check`。已修正的輸入會直接成功；未知版本、其他局部修改或損壞輸入會在寫入前拒絕。上游升級時應先重作差異審查與驗證，再更新紀錄。

## 修正的擁有者

| 位置 | 原本行為 | 修正後行為 |
|---|---|---|
| `deserializeShape()` | `Read()` 的 raw TopoDS handle 經過 `cast()` 後沒有釋放 | `cast()` 建立結果擁有者後，原始 handle 在 `finally` 釋放；downcast 失敗也釋放 |
| `Shape._mesh()` | 建立 native mesher 後未呼叫 `delete()` | native mesher 在 `finally` 釋放；三角網格仍由 shape 擁有 |
| `Shape.mesh()` | 取得的 face wrappers 交由稍後的 GC 處理 | 所有取得的 faces 由 `finally` 釋放，包含中途失敗時尚未走訪的 faces |
| `Face.triangulation()` | native points、directions、locations 等暫存物件延後釋放 | 轉成 JavaScript 數值陣列後，以 local scope 立即釋放 |
| `Shape.meshEdges()` | edge／face wrappers 及部分 location transformations 延後釋放 | 原生暫存物件納入 local scope，在成功或例外路徑結束時釋放 |
| `_1DShape` 內部曲線讀取 | 每次端點、切線、型別或週期查詢建立的 curve adaptor 延後釋放 | 同步查詢結束即釋放暫時 Curve；公開 `.curve` 仍回傳由呼叫者擁有的 Curve |
| `Curve` 的點讀取 | `Value()` 回傳的原生點複製成 Vector 後未釋放 | Vector 保持獨立有效，原生點由 `finally` 釋放 |
| `iterTopo()`／`Shape._listTopo()` | 重複的 raw item、downcast 輸入及提早退出的 explorer 留下擁有者 | 未交付的 item、每個 downcast 輸入及 explorer 均明確釋放；中途失敗也釋放已完成的輸出 |
| `basicFaceExtrusion()` | prism 的 raw `Shape()` 經過 downcast 後沒有釋放 | 獨立 Solid 保持有效，raw Shape 及 prism builder 在 `finally` 釋放 |
| `curvesAsEdgesOnPlane()` | 3D curve handle 與 MakeEdge builder 沒有釋放 | 建立的 Edge 保持獨立有效；暫存 curve、builder 於 `finally` 釋放，中途失敗也清理先前建立的 edges |

`cast()` 的輸出擁有獨立 handle；刪除輸入 handle 並不刪除仍由結果持有的幾何。測試會重新序列化結果並比較內容，確認結果仍有效。

## 驗證

```sh
npm run build
node scripts/replicad-native-lifetime-test.mjs
node scripts/formcad-representative-kernel.mjs --case equipment-100x1000
```

第一支測試會從 patch 反向還原已知輸入，在同一個幾何核心上比較修正前後結果。箱體、中空圓柱、含四側槽與圓孔的實體，均比較完整頂點、法向量、三角形、邊界線及群組範圍陣列。幾何的來源 BRep 在雙方都先獨立重開；session display ID 不作為持久識別或幾何比較依據。

測試也直接記錄 native owner：20 次 mesher 建立與 20 次 BRep Read，在原始程式返回時均沒有釋放原始擁有者；修正版均完成 20 次對應釋放。尚未三角化的獨立 edge 會走另一條離散路徑，測試也記錄其原始 `gp_Pnt` 在 transform 後已釋放。故障注入會讓 downcast、triangulation 或 edge point transform 中途拋出例外，並檢查原始例外保留、raw owner、location 及所有取得的 face wrappers 已釋放。

直線與圓形會逐值比較端點、中間點、切線、曲線型別、封閉及週期資訊，並直接計數所有建立的曲線 adaptor 與原生點。curve type 故障注入驗證查詢失敗時 adaptor 仍會釋放。

箱體拓樸讀取會檢查 24 個原始 edge item 已釋放，且 12 條獨立 Edge 均可重新序列化。另測試 iterator 提早結束、HashCode 拋錯及第二次 downcast 失敗的清理。Prism 與平面曲線建邊則比較完整 mesh 或 BRep，並注入 downcast／部分建邊失敗，確認原始例外保留與已建立的暫存 owner 全部釋放。

最後驗證 patch 可套用、重複執行不重改檔案，及未知輸入在寫入前拒絕。結果寫入 `reports/representative-scale/replicad-native-lifetime.json`。

代表裝配測試另以實際孔、槽、圓柱、中空腔體驗證所有實例的單一有效 BRep、解析體積、source definition 共用與實際網格數量。這些 Node 驗證不等同 Windows 瀏覽器效能驗收；T16 的硬體、冷啟動、互動延遲、記憶體、30 分鐘操作與 20 次開關循環仍須使用最後產出的離線 HTML 分別量測。
