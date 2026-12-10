# 第三方元件與可重建來源

Datumleaf（原 FORMCAD）保留 PartMode 原始歷史與 AGPL-3.0-only 授權。此文件提供元件來源與替換途徑；不把工程檢查冒充法律意見或外部授權審核。

| 元件 | 此專案來源 | 授權檔 |
| --- | --- | --- |
| PartMode | https://github.com/BOMWiki/partmode ，基礎 commit fe88558a34c8d7a3e03b34c2a374ba5ce6febe9f | 根目錄 LICENSE |
| Replicad 0.23.1 | https://github.com/sgenoud/replicad/tree/v0.23.1 | src/static/vendor/LICENSE-replicad.txt |
| replicad-opencascadejs 0.23.0 | https://www.npmjs.com/package/replicad-opencascadejs/v/0.23.0 | vendor NOTICE、MIT、LGPL 與 OCCT exception |
| OpenCascade | 由上列套件提供 WASM；https://github.com/Open-Cascade-SAS/OCCT | LICENSE-LGPL-2.1.txt、LICENSE-OCCT-exception.txt |
| Three.js | src/static/vendor/three.module.min.js、three.core.min.js（版本與著作權標記保留於來源） | LICENSE-three.txt |
| esbuild、Playwright、Puppeteer、TypeScript | 開發／驗證依賴，確切版本記錄於 package-lock.json | 各套件隨附授權 |

## 幾何核心二進位來源核對

2026-12-10 直接取得 npm 官方 registry 的 `replicad-opencascadejs@0.23.0` metadata 與發布 tarball，將 tarball 內檔案逐 byte 比對本專案 vendor 檔。兩個檔案均完全相同，沒有以版本文字或檔名代替內容核對。

| 本專案檔案 | npm tarball 內檔案 | 大小（bytes） | SHA-256 |
| --- | --- | ---: | --- |
| `src/static/vendor/replicad-oc.module.js` | `package/src/replicad_single.js` | 135,504 | `0fefcfb51bb8aefbff826f5d25cd06781117197eef1e60700cf71ff4b754e90a` |
| `src/static/vendor/replicad_single.wasm` | `package/src/replicad_single.wasm` | 10,855,736 | `2e07c45b83267b38d3102ec411fad11e7ce2ed71854084e461c5ab5fee94aaff` |

核對來源：

- [npm 官方版本 metadata](https://registry.npmjs.org/replicad-opencascadejs/0.23.0)
- [npm 官方發布 tarball](https://registry.npmjs.org/replicad-opencascadejs/-/replicad-opencascadejs-0.23.0.tgz)
- npm metadata 所記錄的 `gitHead`：`19fb8212e0bb12a07a7a49f96950f8903903d469`。
- [該 commit 的 package.json](https://raw.githubusercontent.com/sgenoud/replicad/19fb8212e0bb12a07a7a49f96950f8903903d469/packages/replicad-opencascadejs/package.json) 與 [建置 README](https://raw.githubusercontent.com/sgenoud/replicad/19fb8212e0bb12a07a7a49f96950f8903903d469/packages/replicad-opencascadejs/README.md)。

這些證據確認了目前 JavaScript glue 與 WASM 的發布來源，**尚未完成從精確 OCCT 對應來源重建相同二進位的驗證**。該 commit 的 `buildSingle` 指令使用 `donalffons/opencascade.js`，沒有固定 image tag 或 digest；不能僅從這條指令推得當時採用的 OCCT source commit 和完整工具鏈。完整對應來源及授權交付審核仍保留為正式發行 gate。

## 修改記錄

`replicad.module.js` 的 STEP 匯出僅保留 `Handle_XSControl_WorkSession` 作為 session 的擁有者。裸 session 不再同時加入 GCWithScope，以避免 handle 和裸物件各釋放一次。其餘修改可由 git 對照基礎 commit 審查。

## 替換幾何核心

單檔包裝沒有加密或防修改限制。WASM 二進位和 Emscripten glue 各自存在 `src/static/vendor/`，沒有要求使用者透過雲端服務才可重新連結。

1. 取得 replicad-opencascadejs 對應版本的來源／建置設定及其 OCCT 來源，依上游方式編譯修改後的相容 WebAssembly 核心。
2. 將輸出 `replicad_single.wasm` 與相容 glue `replicad-oc.module.js` 放入 vendor 目錄。API／ABI 必須與目前的 replicad.module.js 相容；若改動 API，應同時適配呼叫點。
3. 執行 `npm ci`、`npm run build:offline`。包裝器從上述檔案讀入 bytes，不使用固定的遠端核心。
4. 執行數值及離線測試，檢查新 `dist/offline-build.json` 的 WASM 和 HTML hash。

WASM 對應 OCCT 的精確 source commit／完整自訂工具鏈應由上游套件的可重建來源確認。vendor NOTICE 中的版本資訊不足以代替全部對應源碼的授權交付審核；正式發行 gate 保留此審核項目。

HTML「說明 → 第三方授權與聲明」包含 AGPL、MIT、LGPL 與 OCCT 例外的完整文字，不需連網即可閱讀。
