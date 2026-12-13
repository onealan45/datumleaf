# OCCT 核心來源、重建與替換

Datumleaf 使用自訂的 OCCT 7.6.2 核心。[兩次獨立建置](https://github.com/onealan45/datumleaf/actions/runs/48618669188)的輸出與雜湊列在[採用紀錄](../vendor-source/occt/adopted-build.json)。

[核心重建檢查](https://github.com/onealan45/datumleaf/actions/runs/49118373293)的來源包比對未通過。3 個 IGES 與 1 個 STEP 測試檔會寫入產生時間，造成 `candidate-inputs.json` 的雜湊欄位不同。兩次重建的 JavaScript 與 WASM 均符合採用紀錄。將測試檔時間欄位對齊後，來源包也逐位元組相同。

## 目前分發的檔案

| 檔案 | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/static/vendor/replicad-oc.module.js` | 136,141 | `874a554539da96d5338e496e72949b7c8dc056481151452764149fe47bc0b86b` |
| `src/static/vendor/replicad_single.wasm` | 11,811,748 | `f0964bf3b6006146829de46a6739587d85b0a58329ba310977f2c88f91725f17` |
| [Datumleaf-OCCT-source.tar.gz](https://github.com/onealan45/datumleaf/releases/download/v0.1.0-engineering.3/Datumleaf-OCCT-source.tar.gz) | 55,199,628 | `c74188b093c1b29355b0ad5f4c7cbe6d3d90715b895282226a537b78026a8dde` |

建置時產生的 `occt-source-inputs.tar.gz` 包含 OCCT、OpenCascade.js、RapidJSON、FreeType、原生繫結、修補檔、編譯設定及授權文字。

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

[來源清單](../vendor-source/occt/provenance.json)記錄輸入與容器身分。發布檔的大小和雜湊以 [adopted-build.json](../vendor-source/occt/adopted-build.json) 為準。

## 重現性與記憶體修正

建置固定容器、編譯器設定、連結順序和封存檔中繼資料。兩個容器各自重建 20 個原生物件的繫結並連結核心。[連結輸入](../vendor-source/occt/adopted-evidence/replicad_iges_candidate.js.link-inputs.json)記錄各物件檔的大小與 SHA-256。

`BRepCheck_Analyzer` 和[清單中的 19 個型別](../vendor-source/occt/candidate/shape-lifetime-inputs.json)使用公開解構函式釋放原生資料。兩次建置分別執行以下測試，量測期間 WASM 堆積空間增量均為零。

| 測試 | 實際操作與幾何／所有權控制 | 第一份報告 |
| --- | --- | --- |
| Analyzer | 64 次暖身＋2,000 次建立／完整有效性檢查／釋放；非法缺面 solid 拒絕，來源 B-rep 與體積不變 | [Analyzer](../vendor-source/occt/adopted-evidence/first-analyzer-lifetime.json) |
| 九種 TopoDS values | 每類 2,064 次非空物件的 Embind clone／獨立 partner 生命週期，4,128 次完整有效性檢查、九個體積與 B-rep 控制 | [TopoDS](../vendor-source/occt/adopted-evidence/first-shape-lifetime.json) |
| HLR extractor | 刪除第一個 clone 不破壞存活 alias；最後一個 extractor alias 釋放後 Algo 引用計數由 2 回到 1 | [HLR](../vendor-source/occt/adopted-evidence/first-shape-lifetime.json) |
| Fillet／Chamfer | 每類 2,000 次建立、加入 1 mm 處理與釋放；保留的結果仍有效，解析體積與來源不變 | [Builders](../vendor-source/occt/adopted-evidence/first-builder-lifetime.json) |
| 七種 gp values | 每類獨立程序，各 1,000,000 次 constructor 與 getter 對照；數值、來源、clone 與 partner 均保留 | [Geometric values](../vendor-source/occt/adopted-evidence/first-geometric-value-lifetime.json) |

[完整測試資料](../vendor-source/occt/adopted-evidence/)包含兩組建置結果及各類別的獨立程序報告。建置使用固定容器內的 OCCT 物件檔，只重編修改和新增的繫結。來源包另附 Dockerfile 和完整對應來源。

## 重建與核對

核對目前提交的二進位、配方及已保存的實際報告：

```sh
python vendor-source/occt/verify-adopted-build.py
```

在 GitHub Actions 執行 **Reproduce and independently verify Datumleaf geometry core**。完整命令見 [occt-candidate.yml](../.github/workflows/occt-candidate.yml)，本機也可使用相同 Docker、Node 與 Python 依賴重跑。

流程建立兩個全新、停用網路的建置容器，比較十份完整 payload，對兩份 WASM 各自執行 IGES／STEP XCAF、毫米與英吋、選定孔面偏移及非法資料測試，再以獨立 native OCP 回讀實際輸出，最後執行四組 native lifetime gates。失敗報告與產物也會保留。已採用核心還須與 repository vendor 及 source archive hash 相同；`--rebuilt` 也會檢查該次實際產物的 native reports，只有相同二進位而沒有當次驗證結果仍不通過。

對單份已完成建置目錄再次核對：

```sh
python vendor-source/occt/verify-adopted-build.py --rebuilt reports/occt-candidate
```

這些是開發與驗證工具；使用離線 HTML 不需安裝它們。

## 使用修改後的核心

修改固定來源或 bindings 後，依同一配方編譯。將相容 glue 與 WASM 分別放到 `src/static/vendor/replicad-oc.module.js`、`src/static/vendor/replicad_single.wasm`，更新採用紀錄與實際驗證證據，再執行 `npm ci`、`npm run build:offline`。

打包器直接嵌入這兩份檔案 bytes，沒有加密、線上授權或遠端核心限制。API／ABI 必須與 Replicad 及應用呼叫相容。替換後重新執行精確幾何與離線操作測試，並記錄新 `dist/offline-build.json` 的核心／HTML hash。
