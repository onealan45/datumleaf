# OCCT 核心來源、重建與替換

目前採用 Datumleaf 自訂的 OCCT 7.6.2 核心。兩次全新容器建置的 JavaScript、WASM、型別宣告、連結輸入清單、修補紀錄及完整來源封存檔已逐 byte 相同；兩份產物均通過實際交換與原生物件生命週期測試。[實際建置 48599816452](https://github.com/onealan45/datumleaf/actions/runs/48599816452) 與 [採用紀錄](../vendor-source/occt/adopted-build.json) 是本頁的直接證據。

此處核對的是幾何核心。完整應用、設備工作流、Windows 效能與正式發行仍依當次驗收報告判定。

## 目前分發的檔案

| 檔案 | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/static/vendor/replicad-oc.module.js` | 136,141 | `874a554539da96d5338e496e72949b7c8dc056481151452764149fe47bc0b86b` |
| `src/static/vendor/replicad_single.wasm` | 11,811,731 | `4dfd43517220c4f4710b3594f3e1367a581544026a411990ad60ededc05f7477` |
| `Datumleaf-OCCT-source.tar.gz`，建置中的原名為 `occt-source-inputs.tar.gz` | 51,999,594 | `013fe7c6c24239954c03e1037badd1ad4f1f84b338884c3535c543e9639e9794` |

來源包隨對應 release 提供；未發布的候選可從上述建置 artifacts 取得。來源包包含 OCCT、OpenCascade.js 的來源與 patches、RapidJSON、FreeType、自訂 binding 設定、修補前後的 builder／Analyzer 來源、編譯配方與授權文字。

## 固定來源鏈

| 項目 | 固定識別與證據 |
| --- | --- |
| 原始 binding 選擇 | Replicad package commit `19fb8212e0bb12a07a7a49f96950f8903903d469` 的 `custom_build_single.yml`；原檔 SHA-256 `8fec96b0068821ef1915ff922269155d19f5584ee45f14673aeb5cadbe17006f`。 |
| 自訂 binding | [custom_build_iges.yml](../vendor-source/occt/candidate/custom_build_iges.yml)、[face-offset-bindings.cpp](../vendor-source/occt/candidate/face-offset-bindings.cpp)、[stepcaf-bindings.cpp](../vendor-source/occt/candidate/stepcaf-bindings.cpp)。新增 IGES、選定面偏移、STEP XCAF、UTF-8 名稱及單位存取。 |
| 建置容器 | `donalffons/opencascade.js@sha256:3069f4c2e3ab62bb82d81843bad2c0f8552ee92373208f8f655ef9bf71c0524d`，Linux/amd64。[manifest](../vendor-source/occt/image-manifest.json) 和 [config](../vendor-source/occt/image-config.json) 保留原 bytes。 |
| OpenCascade.js | Commit `b5ff9847200016dce0d92fe747fc38a945771dc5`；image 的 21 個工具來源與該版本逐檔一致，見 [來源核對](../vendor-source/occt/opencascadejs-source-files.json)。 |
| OCCT | 7.6.2，commit `bb368e271e24f63078129283148ce83db6b9670a`；image 原始 snapshot 的 `src/` 與官方來源 byte-exact，另有 136 個 Windows 範例／腳本只有換行差異，見 [核對紀錄](../vendor-source/occt/occt-source-comparison.json)。 |
| Emscripten | 3.1.14；固定 base image digest `sha256:4c3e0a0dac61430b719e82118ae9b2c7480902a2713267e80fa296d39f7ab921`。 |
| RapidJSON / FreeType | Commits `083f359f5c36198accc2b9360ce1e32a333231d9` / `4d8db130ea4342317581bab65fc96365ce806b77`，來源及授權隨 source archive 保留。 |

[provenance.json](../vendor-source/occt/provenance.json) 保留早期 npm 原版核心與 image 來源身分的核對。它的 `expectedArtifacts` 是歷史原版 bytes；目前使用的自訂產物以 `adopted-build.json` 為準。

## 重現性與記憶體修正

原 builder 使用未排序的目錄遍歷，使相同來源在不同容器中得到不同連結順序。固定修補先核對原檔 hash，再排序 include、binding、OCCT object 與型別宣告；實際連結清單記錄每一物件的 bytes／SHA-256。Locale、時區、hash seed、編譯執行緒及封存檔 metadata 同時固定，兩份建置沒有共享可寫 compiler cache。

原生 `BRepCheck_Analyzer` 另被 binding generator 分類為不執行 destructor，導致 JavaScript 呼叫 `.delete()` 時未釋放其內部資料。修正限定此類別，核對來源身分後重新編譯 binding object，再確認連結輸入使用新的 object。

兩份實際新核心各經 64 次暖身、2,000 次被量測的建立／檢查／釋放循環，WASM heap 維持 16 MiB，量測期增加 0 bytes；缺一面的非法 solid 仍會拒絕，來源 B-rep 與解析體積不變。完整 [第一份](../vendor-source/occt/adopted-evidence/first-analyzer-lifetime.json) 和 [重複份](../vendor-source/occt/adopted-evidence/repeat-analyzer-lifetime.json) 報告保存實際採樣。此有界測試不能取代 T16 的大型設備與長時間瀏覽器驗收。

配方沿用固定 image 內的 OCCT library objects，重新編譯修正過的 Analyzer binding 與新增 binding，再確定性連結；沒有宣稱從零重編所有 OCCT C++。完整對應來源與原始 Dockerfile 一併提供，供修改者重編核心。

## 重建與核對

核對目前提交的二進位、配方及已保存的實際報告：

```sh
python vendor-source/occt/verify-adopted-build.py
```

在 GitHub Actions 執行 **Reproduce and independently verify Datumleaf geometry core**。完整命令見 [occt-candidate.yml](../.github/workflows/occt-candidate.yml)，本機也可使用相同 Docker、Node 與 Python 依賴重跑。

流程建立兩個全新、停用網路的建置容器，比較八份完整 payload，對兩份 WASM 各自執行 IGES／STEP XCAF、毫米與英吋、選定孔面偏移及非法資料測試，再以獨立 native OCP 回讀實際輸出，最後檢查 Analyzer 生命週期。失敗報告與產物也會保留。已採用核心還須與 repository vendor 及 source archive hash 相同。

對單份已完成建置目錄再次核對：

```sh
python vendor-source/occt/verify-adopted-build.py --rebuilt reports/occt-candidate
```

這些是開發與驗證工具；使用離線 HTML 不需安裝它們。

## 使用修改後的核心

修改固定來源或 bindings 後，依同一配方編譯。將相容 glue 與 WASM 分別放到 `src/static/vendor/replicad-oc.module.js`、`src/static/vendor/replicad_single.wasm`，更新採用紀錄與實際驗證證據，再執行 `npm ci`、`npm run build:offline`。

打包器直接嵌入這兩份檔案 bytes，沒有加密、線上授權或遠端核心限制。API／ABI 必須與 Replicad 及應用呼叫相容。替換後重新執行精確幾何與離線操作測試，並記錄新 `dist/offline-build.json` 的核心／HTML hash。
