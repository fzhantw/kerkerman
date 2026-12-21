# 復古 BBS 顏文字文章轉換器 (Retro BBS Kaomoji Transformer)

純前端、零後端 AI 推論、可直接部署至 **Cloudflare Workers (Static Assets)** 的復古 BBS 顏文字文章轉換器。

支援在瀏覽器 **Web Worker** 中透過 **`@mlc-ai/web-llm`** 執行本地小型語言模型（預設 `Qwen3.5-2B-q4f16_1-MLC`，關閉思考鏈並啟用 XGrammar JSON Schema 結構化輸出），一次讀完上下文後逐句判斷真實情緒、強度、肢體動作與反話嘲諷，並保留免下載秒開的**關鍵字模式**作為預設後備。

---

## 核心特色與架構

1. **三種判讀模式（無縫切換與降級保護）**
   - **關鍵字模式（預設後備・免下載）**：進站立即可用，不自動下載任何大型模型；當裝置不支援 WebGPU、模型下載失敗，或 LLM 少數句子解析缺失時，皆會自動退回關鍵字模式，確保整篇轉換不中斷。
   - **AI 判讀模式（WebLLM Qwen3.5・使用者點擊才下載）**：
     - 透過 `CreateWebWorkerMLCEngine` 於 Web Worker 背景執行，不阻塞主執行緒 UI。
     - 以 `extra_body: { enable_thinking: false }` 關閉 Qwen3 系列思考推理區塊，搭配 `response_format: { type: "json_object", schema }` 強制輸出結構化 JSON 陣列（`emotion`、`intensity`、`action`、`sarcasm`）。
     - 長文自動以每 **12 句**分批，並附上前一批最後 **2 句**作為前文脈絡，精準辨識「結果／沒想到」轉折、否定句、反話嘲諷與無情緒字事件句。
   - **舊版向量模式（`Xenova/multilingual-e5-small` WASM `q8`）**：固定以 `device: "wasm"` 執行二元量化漢明距離檢索（避免 WebGPU + `q8` 向量與索引偏移）。

2. **分群顏文字挑選器 (`src/utils/kaomojiGroups.ts`)**
   - 優先讀取 `public/data/kaomoji-groups.json`；若檔案尚未產生，自動將 `public/data/kaomoji.json` 依分類臨時轉為相容群組格式。
   - `action` 非 `"none"` 時優先挑選含該動作的群組，否則挑選 `emotion` 相同且 `intensity` 最接近的群組（僅使用 `kind` 為 `emotion` 或 `action` 的群組，`emotion === "none"` 不插入）。
   - **句尾模式限寬**：句尾插入模式下自動排除顯示寬度 `> 24` 的超寬顏文字。
   - **強度導向濃度滑桿**：`30%` 只留 `intensity 3`、`60%` 留 `intensity 2` 以上、`100%` 全留。
   - **點擊換一組**：預覽區點擊任一顏文字可彈出同群其他顏文字與相鄰 `intensity` 群組的候選清單即時替換。

3. **復古 BBS 時代排版引擎 (`src/utils/bbsFormatter.ts`)**
   - 支援 **無名小站 / 奇摩家族風**、**PTT / BBS 鄉民風**（含選配標頭與簽名檔）、**純淨顏文字風**，以及「現代深色 / BBS 黑底綠字 / BBS 灰底白字」三種預覽皮膚。

---

## `/eval` 準確度檢查頁與瀏覽器實測數據

啟動網站後可點擊右上角 **「準確度檢查 (/eval)」** 或直接造訪 `/eval`，內建 [evalSet.ts](src/data/evalSet.ts) 共 **40 句**台灣常見語境基準測試集。

### 實測結果比較（Google Chrome 159 / macOS Apple Silicon WebGPU）

| 評測指標 / 類別（題數） | 關鍵字模式 | 舊版向量模式 (`e5-small` WASM) | LLM 判讀模式 (`Qwen3.5-2B-q4f16_1-MLC`) |
| :--- | :---: | :---: | :---: |
| **整體命中率（40 句）** | **42.5%** (17/40) | **55.0%** (22/40) | **92.5%** (37/40) |
| **無情緒字事件句（10 句）** | 10% (1/10) | 10% (1/10) | **80%** (8/10) |
| **否定句（5 句）** | 0% (0/5) | 60% (3/5) | **100%** (5/5) |
| **反話與嘲諷（5 句）** | 0% (0/5) | 60% (3/5) | **100%** (5/5) |
| **含陷阱字中性句（5 句）** | 20% (1/5) | 100% (5/5) | **80%** (4/5) |
| **純公告事實句（5 句）** | 100% (5/5) | 80% (4/5) | **100%** (5/5) |
| **一般情緒句（10 句）** | 100% (10/10) | 60% (6/10) | **100%** (10/10) |
| **單句獨立評測平均耗時** | **0.09 ms / 句** | **22.5 ms / 句** | **3,348.9 ms / 句** *(註)* |

> **註**：`/eval` 頁面為逐句獨立呼叫模型，每句皆需單獨執行一次 System Prompt Prefill；在首頁實際轉換整篇文章時，每 **12 句**共用一次批次呼叫與 Prefill，整篇 5～10 句文章總耗時約 **3.5～4.5 秒**（折合每句約 **350～500 ms**）。

---

## WebLLM 可選模型、下載量與硬體需求

所有模型僅在使用者點擊 **「啟用 AI 判讀」** 後才會從 Hugging Face 下載，並自動儲存於瀏覽器 Cache Storage 供後續離線/重整秒開使用：

| 選項等級 | WebLLM Model ID | 預估首次下載量 | 預估 VRAM 需求 | 適用情境 |
| :--- | :--- | :---: | :---: | :--- |
| **輕量** | `Qwen3.5-0.8B-q4f16_1-MLC` | 約 **0.45 GB** | 約 **1.6 GB** | 記憶體較小的筆電、追求最快載入與推論速度 |
| **標準（預設）** | `Qwen3.5-2B-q4f16_1-MLC` | 約 **1.05 GB** | 約 **2.3 GB** | 速度與語境理解準確度最均衡的推薦選項 |
| **高品質** | `Qwen3.5-4B-q4f16_1-MLC` | 約 **2.30 GB** | 約 **3.9 GB** | 具備獨立顯卡或 16GB+ 統一記憶體之桌面裝置 |

### 瀏覽器與硬體環境需求
- **瀏覽器**：需支援 **WebGPU** 與 `shader-f16`：
  - 桌面版 **Google Chrome 113+**、**Microsoft Edge 113+**（Windows / macOS 最穩定推薦）。
  - macOS **Safari 18+**（需系統支援 Apple Silicon Metal WebGPU）。
- **硬體**：建議具備至少 **4 GB 以上可用 GPU VRAM**（或 Apple Silicon M1/M2/M3/M4 8GB+ 統一記憶體）。若環境不支援 WebGPU，網站會自動停留在關鍵字模式並顯示原因。

### 已知限制
1. **首次下載體積**：首次啟用 LLM 模式需下載 `0.45 GB ~ 2.30 GB` 權重檔，建議在 Wi-Fi 或固網環境下啟用；快取完成後重整頁面不需重複下載。
2. **行動裝置限制**：多數手機瀏覽器對單一分頁的 WebGPU 記憶體上限較嚴格（可能無法載入 2B / 4B 模型），行動端建議使用「關鍵字模式」或「輕量 0.8B 模型」。
3. **分群資料來源**：若 `public/data/kaomoji-groups.json` 尚未放入專案，前端會自動將 `public/data/kaomoji.json` 依分類轉為 `intensity: 2` 的臨時群組格式；放入完整 `kaomoji-groups.json` 後即可直接啟用細粒度 `actions` 與 `intensity 1~3` 分群挑選，無須修改程式碼。
4. **極長單句或罕見雙關**：2B 模型在極少數帶有強烈情緒字眼的電影/作品專有名詞（例如《狂怒》電影發行資訊）仍可能誤判為情緒句，切換至 4B 模型可進一步降低誤判率。

---

## 開發與部署指令

```bash
# 1. 安裝依賴
npm install

# 2. (選用) 重建舊版向量模式之二元量化索引
npm run build:index

# 3. 啟動本地開發伺服器 (含 / 與 /eval)
npm run dev

# 4. TypeScript 型別檢查與正式打包
npm run build

# 5. 部署前檢查（打包＋wrangler dry-run，不會上傳）
npm run deploy:check

# 6. 部署至 Cloudflare Workers (Static Assets)
npm run deploy
```

### 線上網址與費用

- 正式網址：<https://kaomoji.fzhan.tw>（`wrangler.jsonc` 的 `routes` 以 custom domain 綁定，第一次 `npm run deploy` 會自動建立 DNS 紀錄與憑證；`*.workers.dev` 與預覽網址都關閉）。
- 只部署靜態檔：沒有 `main`、沒有任何 binding，Cloudflare 對靜態資源請求不計費，被大量瀏覽也不會產生帳單。
- 不需要任何 API 金鑰或環境變數：AI 判讀在訪客自己的瀏覽器跑，模型由訪客從 Hugging Face 下載。`scripts/label-groups.mjs` 用到的 `DEEPSEEK_API_KEY` 只在本機離線產生分群資料時使用，不會進入打包檔，也不要寫進 repo。
- 單一靜態檔上限 25 MiB；目前最大的是 onnxruntime 的 `.wasm`（約 21.6 MB），之後升級 `@huggingface/transformers` 時要留意。
