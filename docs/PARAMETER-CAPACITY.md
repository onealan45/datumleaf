# 參數容量

Schema 5 專案最多可有 **20,000 個參數**，合計專案、零件定義與組合定義中的參數。新增第 20,001 個參數時，驗證器會回傳 `LIMIT_PARAMETERS`，原專案保持不變。

文件內容上限為 20 MiB，最多可有 1,000 個零件定義與 10,000 個展開實例。重建時間、互動延遲與記憶體用量須在目標硬體與瀏覽器上另行量測。

## 容量驗證

```sh
node scripts/formcad-parameter-capacity.mjs --report reports/representative-scale/parameter-capacity.json
```

測試建立 1,000 個定義，每個定義含 20 個可求值參數。它檢查完整文件能否儲存及重開，並確認新增第 20,001 個參數失敗時，原專案保持不變。
