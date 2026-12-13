# 第三方元件與對應來源

在 Datumleaf 開啟「說明」中的「第三方授權與聲明」，即可離線閱讀授權文字。

| 元件 | 實際來源 | 授權與來源記錄 |
| --- | --- | --- |
| PartMode | [BOMWiki/partmode](https://github.com/BOMWiki/partmode)，來源提交 `fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f` | 根目錄 [LICENSE](../LICENSE)，AGPL-3.0-only。 |
| Replicad 0.23.1 | [sgenoud/replicad](https://github.com/sgenoud/replicad/tree/v0.23.1)，保留本地原生物件所有權修正 | [LICENSE-replicad.txt](../src/static/vendor/LICENSE-replicad.txt)、[NOTICE-replicad.txt](../src/static/vendor/NOTICE-replicad.txt)。 |
| 自訂 OCCT bindings | 以 `replicad-opencascadejs@0.23.0` 為基礎，加入 IGES、選定面偏移、STEP XCAF 與 Analyzer 釋放修正 | [採用紀錄](../vendor-source/occt/adopted-build.json)、[實際建置](https://github.com/onealan45/datumleaf/actions/runs/48618669188)、MIT 包裝授權。 |
| OpenCascade 7.6.2 | 固定 OCCT commit 與完整對應來源封存檔 | [LGPL-2.1](../src/static/vendor/LICENSE-LGPL-2.1.txt) 及 [OCCT exception](../src/static/vendor/LICENSE-OCCT-exception.txt)。 |
| OpenCascade.js、RapidJSON、FreeType | 固定 image 的完整來源與 patches | source archive 保留各自授權；commits 見 [核心重建紀錄](OCCT-BUILD-PROVENANCE.md)。 |
| Three.js | 內嵌原始版本與著作權標記 | [LICENSE-three.txt](../src/static/vendor/LICENSE-three.txt)。 |
| 開發／驗證工具 | esbuild、TypeScript、Playwright、Puppeteer、CadQuery／OCP、PyMuPDF 等；版本由 lockfile 或工作流程固定 | 隨各工具授權提供。離線應用不需安裝這些工具。 |

## 幾何核心與重新連結

[核心來源包](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.4/Datumleaf-OCCT-source.tar.gz)含 OCCT、OpenCascade.js、RapidJSON、FreeType、建置設定、修補檔與授權文字。[應用程式原始碼](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.4/Datumleaf-source.zip)含打包程式與 [Replicad 記憶體管理修正](VENDOR-NATIVE-LIFETIME.md)。

依[重建與替換步驟](OCCT-BUILD-PROVENANCE.md)產生相容的 `replicad-oc.module.js` 和 `replicad_single.wasm`，再執行 `npm run build:offline` 與幾何測試。打包器會將這兩份檔案嵌入 HTML。
