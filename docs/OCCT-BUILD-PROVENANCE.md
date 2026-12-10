# OCCT 核心來源與固定建置配方

記錄日期：2026-12-10（Asia/Taipei）。

這份紀錄將目前 vendor 二進位、Replicad 的 binding 設定、固定 Docker image、image 內的 OCCT 與編譯工具來源分開核對。**已核對來源身分；尚未取得本配方重建結果。** 它不變更原始正式版門檻，也不代表授權交付審核完成。

## 已確認的來源鏈

| 項目 | 固定識別與直接證據 |
| --- | --- |
| vendor glue／WASM | 本專案 bytes 與 `replicad-opencascadejs@0.23.0` 對應；預期 SHA 與大小記錄於 [provenance.json](../vendor-source/occt/provenance.json)。 |
| Replicad package | [commit 19fb8212](https://github.com/sgenoud/replicad/tree/19fb8212e0bb12a07a7a49f96950f8903903d469/packages/replicad-opencascadejs)。[原始 YAML](https://github.com/sgenoud/replicad/blob/19fb8212e0bb12a07a7a49f96950f8903903d469/packages/replicad-opencascadejs/build-config/custom_build_single.yml) 已原樣保存，SHA-256 `8fec96b0068821ef1915ff922269155d19f5584ee45f14673aeb5cadbe17006f`。 |
| binary／config 的修改 | [bcc344da](https://github.com/sgenoud/replicad/commit/bcc344da9a02066702ba7452b7b652112886cb94) 同時修改 WASM 與 binding 設定；這兩個檔案的 Git blob 在 package commit 中維持相同。 |
| 可取得的建置 image | `donalffons/opencascade.js@sha256:3069f4c2e3ab62bb82d81843bad2c0f8552ee92373208f8f655ef9bf71c0524d`。Docker Registry 回傳的 manifest bytes 已計算 SHA，符合此 digest。[manifest](../vendor-source/occt/image-manifest.json) 與 [config](../vendor-source/occt/image-config.json) 原樣保存。 |
| OpenCascade.js 工具來源 | 從 image 的 COPY source layer 讀取 21 個來源檔，與 [b5ff9847 的 src](https://github.com/donalffons/opencascade.js/tree/b5ff9847200016dce0d92fe747fc38a945771dc5/src) 逐檔 Git blob 比對，全部相同。額外的一筆是 OCI whiteout 標記。[逐檔 hash](../vendor-source/occt/opencascadejs-source-files.json) 已保存。 |
| Emscripten | image 前 5 個 layer 與官方 `emscripten/emsdk:3.1.14` 的 Linux amd64 manifest 完全相同；固定 base digest 是 `sha256:4c3e0a0dac61430b719e82118ae9b2c7480902a2713267e80fa296d39f7ab921`。來源 [Dockerfile](https://github.com/donalffons/opencascade.js/blob/b5ff9847200016dce0d92fe747fc38a945771dc5/Dockerfile) 也指定 3.1.14。 |
| OCCT | image config 明列 `bb368e271e24f63078129283148ce83db6b9670a`；[官方版本標頭](https://github.com/Open-Cascade-SAS/OCCT/blob/bb368e271e24f63078129283148ce83db6b9670a/src/Standard/Standard_Version.hxx) 是 7.6.2。image 保存的原始 snapshot 共 35,523 個檔案；35,387 個與官方 Git blob byte-exact，136 個 Windows 範例／腳本只差 CRLF/LF，沒有其他內容差異，`src/` 全部 byte-exact。OpenCascade.js 的 patches 另由固定來源提供。 |
| RapidJSON／FreeType | 直接讀取 image source layer 的 Git HEAD：RapidJSON `083f359f5c36198accc2b9360ce1e32a333231d9`；FreeType `4d8db130ea4342317581bab65fc96365ce806b77`。原始 clone 來源列於固定 Dockerfile。 |

[DockerHub 的 latest metadata](https://hub.docker.com/v2/repositories/donalffons/opencascade.js/tags/latest) 僅作本次觀察紀錄；配方使用 immutable digest，執行時不再依賴 latest。原始 OCCT snapshot 在 image source layer 中為 48,209,164 bytes，SHA-256 `b9964cbeffb94cfd04413b9cd5c54057ba962493eb04b94b78ede0a9c43cc05a`。

這些證據確認了**候選固定 image 內的來源**。上游發布沒有提供把原 WASM 與這個 image digest 綁定的歷史 attestation；不能單憑日期或未變動的 latest tag 宣稱當年一定使用此 image。後續重建與比對負責驗證這組輸入能否產生目前 vendor bytes。

## 可重跑的驗證

[occt-rebuild.yml](../.github/workflows/occt-rebuild.yml) 僅支援手動 `workflow_dispatch`，不會因一般 push 自動執行。它會：

1. 核對固定 YAML、來源紀錄、目前 vendor hash，準備獨立的 `reports/occt-rebuild/`。
2. 拉取固定 Linux amd64 image，記錄實際 image inspect 與工具版本。
3. 從同一 image 匯出 OCCT、OpenCascade.js wrapper／patches、RapidJSON、FreeType 及本配方與授權文字，形成 `occt-source-inputs.tar.gz`。
4. 在 `--network none` 的容器中執行原本的 `custom_build_single.yml`。
5. 比較產生的 glue 與 WASM；**兩者都必須逐 byte hash 相同**，少檔或不相同都會失敗。
6. 不論成功失敗，保留來源包、候選檔、build log、環境與 `rebuild-comparison.json`。

這個工作流程重新編譯自訂 binding 並連結固定 image 中預先編譯的 OCCT objects，報告明列 `mode: pinned-image-relink`、`occtRecompiledFromSource: false`。它不宣稱已從零重編全部 OCCT C++。完整 source inputs 會保留，供後續重新編譯核心或替換核心驗證。

工作流程不修改或覆蓋 `src/static/vendor/`。比對失敗時保留失敗結果，不能把不同輸出直接換成新的驗收基準。

本機只檢查配方與既有 vendor：

```sh
python vendor-source/occt/verify-rebuild.py prepare
```

實際重建可以從 GitHub Actions 選擇 **Reproduce pinned OCCT binding package** 並執行。沒有 Docker 的開發電腦也可使用這條雲端驗證路徑；Datumleaf 的離線執行需求不受影響。

本次取得的 image 壓縮總大小為 **1,807,371,074 bytes**。尚無這個重建步驟在目前 runner 的實測時間或峰值記憶體；工作流程設定的 60 分鐘是執行上限，並非完成時間預估。

## 尚未完成的證據

- 固定配方實際產生的 glue／WASM 與目前 vendor 的比對結果。
- 全部 OCCT objects 從來源重新編譯及對照結果。
- 使用修改後核心的替換與應用回歸。
- 原始 PRD 中另列的正式發布與授權交付審核。

以上狀態保留在可重跑報告與原始驗收文件中，不以本文件或配方的存在替代執行證據。
