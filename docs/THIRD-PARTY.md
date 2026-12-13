# 第三方元件與對應來源

Datumleaf 保留 PartMode 原始歷史與 AGPL-3.0-only 授權。第三方授權文字均保留在原始碼與單一 HTML 的「說明 → 第三方授權與聲明」，離線即可閱讀。

| 元件 | 實際來源 | 授權與來源記錄 |
| --- | --- | --- |
| PartMode | [BOMWiki/partmode](https://github.com/BOMWiki/partmode)，基礎 commit `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f` | 根目錄 [LICENSE](../LICENSE)，AGPL-3.0-only。 |
| Replicad 0.23.1 | [sgenoud/replicad](https://github.com/sgenoud/replicad/tree/v0.23.1)，保留本地原生物件所有權修正 | [LICENSE-replicad.txt](../src/static/vendor/LICENSE-replicad.txt)、[NOTICE-replicad.txt](../src/static/vendor/NOTICE-replicad.txt)。 |
| 自訂 OCCT bindings | 以 `replicad-opencascadejs@0.23.0` 為基礎，加入 IGES、選定面偏移、STEP XCAF 與 Analyzer 釋放修正 | [採用紀錄](../vendor-source/occt/adopted-build.json)、[實際建置](https://github.com/onealan45/datumleaf/actions/runs/48599816452)、MIT 包裝授權。 |
| OpenCascade 7.6.2 | 固定 OCCT commit 與完整對應來源封存檔 | [LGPL-2.1](../src/static/vendor/LICENSE-LGPL-2.1.txt) 及 [OCCT exception](../src/static/vendor/LICENSE-OCCT-exception.txt)。 |
| OpenCascade.js、RapidJSON、FreeType | 固定 image 的完整來源與 patches | source archive 保留各自授權；commits 見 [核心重建紀錄](OCCT-BUILD-PROVENANCE.md)。 |
| Three.js | 內嵌原始版本與著作權標記 | [LICENSE-three.txt](../src/static/vendor/LICENSE-three.txt)。 |
| 開發／驗證工具 | esbuild、TypeScript、Playwright、Puppeteer、CadQuery／OCP、PyMuPDF 等；版本由 lockfile 或工作流程固定 | 隨各工具授權提供。離線應用不需安裝這些工具。 |

## 目前幾何核心

`replicad-oc.module.js` 與 `replicad_single.wasm` 已改為經兩次獨立建置核對的自訂核心，不能再宣稱是未修改的 npm 原版 bytes。精確大小、SHA-256、來源鏈、實際交換與記憶體檢查見 [OCCT-BUILD-PROVENANCE.md](OCCT-BUILD-PROVENANCE.md)。

對應 release 提供 `Datumleaf-OCCT-source.tar.gz`，包含建置所用 OCCT、OpenCascade.js、RapidJSON、FreeType 來源、binding 設定、patches、修補前後檔案與授權文字。未發布候選的同一來源包保存在上述建置 artifacts。完整應用原始碼由對應 Git tag 取得。

## 修改與重新連結

本地修改保留在 Git 歷史，包含 Replicad／應用的暫時 native owners 釋放、STEP export Handle 所有權、額外格式與幾何 bindings、Analyzer destructor 修正及確定性連結排序。

WASM 與 Emscripten glue 是可替換的獨立來源檔。打包器直接讀取 bytes 後嵌入 HTML，沒有防修改或線上依賴。修改者可依 [重建與替換步驟](OCCT-BUILD-PROVENANCE.md) 產生相容核心，重新執行 `npm run build:offline` 與幾何驗證。

本紀錄提供可核對的來源、授權文字與替換途徑；不同應用的 native OCP 回讀仍屬 OCCT 家族，不代表不同廠商幾何核心或商用 CAD 認證。
