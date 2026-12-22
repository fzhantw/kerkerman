# 第三方資料與授權聲明（Third-Party Notices）

本專案的顏文字資料包含下列第三方內容。這份文件只說明第三方內容的授權；本專案自己的程式碼與文件並未以 MIT 或其他開放原始碼授權釋出。

## kaomoji-collection

- 來源：https://github.com/kaomojiya-collection/kaomoji-collection
- 套件：`kaomoji-collection` 1.0.0（npm）
- 原始出處：顔文字屋 Kaomojiya（https://www.kaomojiya.org）
- 授權：MIT License

### 本專案中包含與衍生此資料的檔案

下列檔案皆由 `kaomoji-collection` 上游資料衍生、與上游資料合併，或由合併後的資料再產生，依 MIT License 使用；原作者版權聲明與授權全文見下。

直接衍生自上游資料（`scripts/analyze-corpus.mjs` → `scripts/label-groups.mjs` → `scripts/merge-groups.mjs` 管線）：

- `public/data/kaomoji-groups.json`：每個群組的 `kaomoji` 陣列與 `sourceCategories` 欄位
- `data/corpus-stats.json`：上游分類數與筆數統計（`source: kaomoji-collection`，共 535 個分類、41,596 筆）
- `data/groups-report.md`：上述分群輸出的統計報告

既有語料與其衍生物（與上游資料合併，或由既有語料產生）：

- `data/raw-kaomoji.json`：專案既有手工語料（158 筆），經管線與上游資料合併（其中 97 筆字串與上游重疊、61 筆僅既有語料）；其中文分類與標籤為本專案新增，不屬於原始資料
- `public/data/kaomoji.json`：由 `data/raw-kaomoji.json` 經 `scripts/build-index.mjs` 產生的精簡索引（`id`／`k`／`c`／`t`）
- `public/data/embeddings.bin`：由 `data/raw-kaomoji.json` 內容經 `Xenova/multilingual-e5-small` 產生向量後二元量化得到的向量檔（158 筆 × 48 bytes），與 `public/data/kaomoji.json` 嚴格對齊

管線中間產物（列於 `.gitignore`，未入版控、未隨站發佈）：

- `data/corpus-analyzed.json`、`data/label-tasks.json`、`data/labels/*.json`：由上游資料與既有語料衍生的去重分析與分群標註中間檔

### 本專案對原始資料所做的修改

- 移除重複與多行的顏文字
- 加上顯示寬度與結構特徵標記
- 依原始分類整理成群組，並加上中文名稱、情緒分類、使用情境與例句（這些新增欄位不屬於原始資料）

### 授權全文

```
MIT License

Copyright (c) 2026 Kaomojiya (https://www.kaomojiya.org)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 執行時模型（權重不在本 repo 內）

下列模型權重未包含在本 repo 中。使用者在瀏覽器點擊啟用 AI 判讀或舊版向量模式後，才由瀏覽器從 Hugging Face 下載並快取於本機；各依其 Hugging Face 模型頁所載授權使用，本專案不散布其權重。

- Qwen3.5（經 `@mlc-ai/web-llm` 執行）：`mlc-ai/Qwen3.5-0.8B-q4f16_1-MLC`、`mlc-ai/Qwen3.5-2B-q4f16_1-MLC`、`mlc-ai/Qwen3.5-4B-q4f16_1-MLC`。MLC 轉換版的 Hugging Face 模型頁未另列授權；其上游 `Qwen/Qwen3.5-0.8B`、`Qwen/Qwen3.5-2B`、`Qwen/Qwen3.5-4B` 於 Hugging Face 標示為 Apache License 2.0（`apache-2.0`）。
- `Xenova/multilingual-e5-small`（經 `@huggingface/transformers` 執行）：Xenova 模型頁未另列授權；其基底模型 `intfloat/multilingual-e5-small` 於 Hugging Face 標示為 MIT License（`license:mit`）。

## 部署設定備註

- `wrangler.jsonc` 中的 Cloudflare `account_id` 為帳戶部署識別資訊，非 API 金鑰或憑證；部署需要此設定，故予以保留。
