import type { InitProgressReport, WebWorkerMLCEngine } from '@mlc-ai/web-llm';
import {
  LLM_ACTIONS,
  LLM_EMOTIONS,
  type LlmAction,
  type LlmEmotion,
  type SentenceJudgment,
  type SlimKaomojiEntry,
} from '../types/kaomoji';
import { judgeSentenceByKeywords } from './keywordMatcher';
import type { RawSegment } from './segmenter';

const BATCH_SIZE = 12;
const CONTEXT_OVERLAP = 2;

const VALID_EMOTIONS = new Set<string>(LLM_EMOTIONS);
const VALID_ACTIONS = new Set<string>(LLM_ACTIONS);

export const SENTENCE_JUDGMENT_JSON_SCHEMA = JSON.stringify({
  type: 'array',
  items: {
    type: 'object',
    properties: {
      i: { type: 'integer' },
      emotion: {
        type: 'string',
        enum: [...LLM_EMOTIONS],
      },
      intensity: {
        type: 'integer',
        enum: [1, 2, 3],
      },
      action: {
        type: 'string',
        enum: [...LLM_ACTIONS],
      },
      sarcasm: { type: 'boolean' },
    },
    required: ['i', 'emotion', 'intensity', 'action', 'sarcasm'],
    additionalProperties: false,
  },
});

// 注意：這段 prompt 不可以放入 src/data/evalSet.ts 的句子或其改寫，否則 /eval 的命中率會失真。
const SYSTEM_PROMPT = `你在幫台灣網友的文章逐句判斷情緒與動作，用來決定句尾要接哪種顏文字。只輸出 JSON 陣列。

emotion 從下列 11 個選 1 個：
- 開心：高興、慶祝、期待
- 無奈：攤手、心累、只能算了
- 生氣：火大、被惹怒
- 崩潰：絕望、想哭、倒楣到不行
- 吐槽：傻眼、覺得荒謬、嘲諷
- 撒嬌：討拍、心動、害羞
- 驚訝：嚇一跳、意外
- 想睡：睏、疲憊
- 裝可愛：賣萌、覺得東西很可愛
- 道歉：對不起、不好意思
- none：沒有情緒的客觀敘述、公告、說明

判讀原則：
1. 依寫這句話的人當下的感受判斷，不要只看字面上出現的詞。句子沒有情緒字，但事件本身讓人有感受時，照樣填對應的 emotion。
2. 看上下文。轉折詞（結果、沒想到、偏偏）後面那句通常才是情緒所在。
3. 否定句要看否定之後剩下的意思：否定正面情緒通常是負面感受，否定負面狀態可能是正面感受。
4. 反話：字面是稱讚或感謝，實際在抱怨或嘲諷時，sarcasm 填 true，emotion 填真正的情緒。
5. 人名、地名、品名、作品名裡剛好含有情緒字，不算情緒。整句只是在陳述事實時填 "none"。
6. intensity：1 淡淡的，2 明顯，3 誇張爆炸。emotion 是 none 時 intensity 填 1、action 填 "none"。
7. action 只在句子明顯對應某個動作時才填，否則填 "none"。

示範 1（上下文與沒有情緒字的事件）：
[1] 上禮拜訂了一張演唱會門票。
[2] 結果今天收到信說場次取消，手續費還不退。
[3] 朋友聽到之後直接把他多的那張送我。
輸出：
[{"i":1,"emotion":"none","intensity":1,"action":"none","sarcasm":false},{"i":2,"emotion":"生氣","intensity":2,"action":"翻桌","sarcasm":false},{"i":3,"emotion":"開心","intensity":3,"action":"歡呼","sarcasm":false}]

示範 2（否定與反話）：
[1] 期末考考完了，但我並沒有鬆一口氣的感覺。
[2] 很會嘛，冷氣壞了三天房東才說下個月再來修。
輸出：
[{"i":1,"emotion":"無奈","intensity":2,"action":"攤手","sarcasm":false},{"i":2,"emotion":"吐槽","intensity":2,"action":"指人","sarcasm":true}]

示範 3（名稱裡的情緒字與公告）：
[1] 樂天超市這禮拜的鮮奶有打折。
[2] 圖書館三樓的自修室開放到晚上十點。
輸出：
[{"i":1,"emotion":"none","intensity":1,"action":"none","sarcasm":false},{"i":2,"emotion":"none","intensity":1,"action":"none","sarcasm":false}]

示範 4（其他）：
[1] 手機螢幕又被我摔裂了，這個月第二次。
[2] 抱歉回晚了，剛剛在騎車。
輸出：
[{"i":1,"emotion":"崩潰","intensity":2,"action":"哭","sarcasm":false},{"i":2,"emotion":"道歉","intensity":1,"action":"鞠躬","sarcasm":false}]`;

export interface LlmLoadProgress {
  progress: number; // 0..100
  text: string;
}

class LlmEngineManager {
  private worker: Worker | null = null;
  private engine: WebWorkerMLCEngine | null = null;
  private loadedModelId: string | null = null;
  private loadingPromise: Promise<void> | null = null;
  private loadingModelId: string | null = null;

  getLoadedModelId(): string | null {
    return this.loadedModelId;
  }

  isReady(modelId?: string): boolean {
    if (!this.engine || !this.loadedModelId) return false;
    return modelId ? this.loadedModelId === modelId : true;
  }

  async checkCached(modelId: string): Promise<boolean> {
    try {
      if (typeof caches === 'undefined') return false;
      const cache = await caches.open('webllm/config');
      const keys = await cache.keys();
      return keys.some((req) => req.url.includes(`/${modelId}/`));
    } catch {
      return false;
    }
  }

  async loadModel(
    modelId: string,
    onProgress?: (report: LlmLoadProgress) => void
  ): Promise<void> {
    if (this.engine && this.loadedModelId === modelId) {
      onProgress?.({ progress: 100, text: `模型 ${modelId} 已就緒` });
      return;
    }

    if (this.loadingPromise && this.loadingModelId === modelId) {
      return this.loadingPromise;
    }

    this.loadingModelId = modelId;
    this.loadingPromise = (async () => {
      try {
        const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
        const handleInitProgress = (report: InitProgressReport) => {
          const pct = Math.min(100, Math.max(0, Math.round((report.progress ?? 0) * 100)));
          onProgress?.({
            progress: pct,
            text: report.text || `載入模型中 (${pct}%)`,
          });
        };

        if (!this.worker) {
          this.worker = new Worker(new URL('../workers/llm.worker.ts', import.meta.url), {
            type: 'module',
          });
        }

        if (!this.engine) {
          this.engine = await CreateWebWorkerMLCEngine(this.worker, modelId, {
            initProgressCallback: handleInitProgress,
          });
        } else {
          this.engine.setInitProgressCallback(handleInitProgress);
          await this.engine.reload(modelId);
        }

        this.loadedModelId = modelId;
        onProgress?.({ progress: 100, text: `AI 判讀就緒 (${modelId})` });
      } catch (err) {
        // Reset broken worker/engine state on failure so user can retry or stay in keyword mode
        if (this.worker && !this.loadedModelId) {
          this.worker.terminate();
          this.worker = null;
          this.engine = null;
        }
        throw err;
      } finally {
        this.loadingPromise = null;
        this.loadingModelId = null;
      }
    })();

    return this.loadingPromise;
  }

  private parseJudgmentArray(rawContent: string): Map<number, SentenceJudgment> {
    // Strip any accidental <think>...</think> block defensively
    const cleaned = rawContent.replace(/^<think>[\s\S]*?<\/think>\s*/i, '').trim();
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('LLM output is not a JSON array');
    }

    const map = new Map<number, SentenceJudgment>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const i = typeof obj.i === 'number' ? Math.trunc(obj.i) : Number.NaN;
      if (!Number.isFinite(i)) continue;

      const rawEmotion = String(obj.emotion ?? 'none');
      const emotion: LlmEmotion = VALID_EMOTIONS.has(rawEmotion)
        ? (rawEmotion as LlmEmotion)
        : 'none';

      const rawInt = Number(obj.intensity ?? 1);
      const intensity: 1 | 2 | 3 = rawInt >= 3 ? 3 : rawInt === 2 ? 2 : 1;

      const rawAction = String(obj.action ?? 'none');
      const action: LlmAction = VALID_ACTIONS.has(rawAction)
        ? (rawAction as LlmAction)
        : 'none';

      const sarcasm = Boolean(obj.sarcasm);

      map.set(i, {
        i,
        emotion,
        intensity: emotion === 'none' ? 1 : intensity,
        action: emotion === 'none' ? 'none' : action,
        sarcasm,
      });
    }
    return map;
  }

  private async runBatchCompletion(userPrompt: string): Promise<Map<number, SentenceJudgment>> {
    if (!this.engine) {
      throw new Error('LLM 引擎尚未初始化');
    }

    const response = await this.engine.chat.completions.create({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0,
      max_tokens: 1024,
      response_format: {
        type: 'json_object',
        schema: SENTENCE_JUDGMENT_JSON_SCHEMA,
      },
      extra_body: {
        enable_thinking: false,
      },
    });

    const content = response.choices[0]?.message?.content ?? '[]';
    return this.parseJudgmentArray(content);
  }

  /**
   * Judges an entire segmented article (in batches of 12 eligible sentences + 2 overlap context).
   * If any batch fails JSON parsing or misses sentences, falls back per-sentence to Keyword Mode.
   */
  async judgeArticleSegments(
    rawSegments: RawSegment[],
    slimEntries?: SlimKaomojiEntry[],
    onBatchProgress?: (doneSentences: number, totalSentences: number) => void
  ): Promise<{
    judgmentsBySegIdx: Map<number, SentenceJudgment>;
    fallbackCount: number;
  }> {
    const eligibleList: Array<{ seg: RawSegment; num: number }> = [];
    let counter = 1;
    for (const seg of rawSegments) {
      if (seg.eligible) {
        eligibleList.push({ seg, num: counter++ });
      }
    }

    const judgmentsBySegIdx = new Map<number, SentenceJudgment>();
    if (eligibleList.length === 0) {
      return { judgmentsBySegIdx, fallbackCount: 0 };
    }

    let fallbackCount = 0;

    // Build prompt preserving full article flow when <= 12 sentences
    if (eligibleList.length <= BATCH_SIZE) {
      const segNumMap = new Map<number, number>();
      for (const item of eligibleList) {
        segNumMap.set(item.seg.index, item.num);
      }

      let formattedArticle = '';
      for (const seg of rawSegments) {
        const num = segNumMap.get(seg.index);
        if (num !== undefined) {
          formattedArticle += `[${num}] ${seg.text}`;
        } else {
          formattedArticle += seg.text;
        }
      }

      const userPrompt = `請判讀以下文章中編號 [1] 到 [${eligibleList.length}] 的每一句，回傳 JSON 陣列（共 ${eligibleList.length} 筆）：\n\n${formattedArticle.trim()}`;

      let batchMap = new Map<number, SentenceJudgment>();
      try {
        batchMap = await this.runBatchCompletion(userPrompt);
      } catch (err) {
        console.warn('[llmJudge] Batch JSON inference failed, falling back to keywords:', err);
      }

      for (const item of eligibleList) {
        const found = batchMap.get(item.num);
        if (found) {
          judgmentsBySegIdx.set(item.seg.index, found);
        } else {
          fallbackCount++;
          const kw = judgeSentenceByKeywords(
            item.num,
            item.seg.text,
            item.seg.queryText,
            slimEntries
          );
          judgmentsBySegIdx.set(item.seg.index, { ...kw, fallbackUsed: true });
        }
      }

      onBatchProgress?.(eligibleList.length, eligibleList.length);
      return { judgmentsBySegIdx, fallbackCount };
    }

    // Long articles: batches of 12 sentences, prepending last 2 sentences of prior batch as context
    for (let start = 0; start < eligibleList.length; start += BATCH_SIZE) {
      const batch = eligibleList.slice(start, start + BATCH_SIZE);
      const contextSlice =
        start >= CONTEXT_OVERLAP
          ? eligibleList.slice(start - CONTEXT_OVERLAP, start)
          : eligibleList.slice(0, start);

      let userPrompt = '';
      if (contextSlice.length > 0) {
        const ctxLines = contextSlice
          .map((c) => `（前文脈絡）${c.seg.text.trim()}`)
          .join('\n');
        userPrompt += `【前文脈絡（僅供理解語境，請勿輸出前文編號）】：\n${ctxLines}\n\n`;
      }

      const firstNum = batch[0].num;
      const lastNum = batch[batch.length - 1].num;
      const targetLines = batch
        .map((b) => `[${b.num}] ${b.seg.text.trim()}`)
        .join('\n');

      userPrompt += `【待判讀句子（請只輸出編號 ${firstNum} 到 ${lastNum} 的 JSON 陣列，共 ${batch.length} 筆）】：\n${targetLines}`;

      let batchMap = new Map<number, SentenceJudgment>();
      try {
        batchMap = await this.runBatchCompletion(userPrompt);
      } catch (err) {
        console.warn(`[llmJudge] Batch ${firstNum}..${lastNum} failed, falling back:`, err);
      }

      for (const item of batch) {
        const found = batchMap.get(item.num);
        if (found) {
          judgmentsBySegIdx.set(item.seg.index, found);
        } else {
          fallbackCount++;
          const kw = judgeSentenceByKeywords(
            item.num,
            item.seg.text,
            item.seg.queryText,
            slimEntries
          );
          judgmentsBySegIdx.set(item.seg.index, { ...kw, fallbackUsed: true });
        }
      }

      onBatchProgress?.(Math.min(start + BATCH_SIZE, eligibleList.length), eligibleList.length);
    }

    return { judgmentsBySegIdx, fallbackCount };
  }

  /**
   * Single-sentence evaluation helper for /eval benchmark page.
   */
  async judgeSingleSentence(
    sentence: string,
    slimEntries?: SlimKaomojiEntry[]
  ): Promise<SentenceJudgment> {
    const userPrompt = `請判讀以下編號 [1] 的句子，回傳只含 1 個元素的 JSON 陣列：\n[1] ${sentence.trim()}`;
    try {
      const batchMap = await this.runBatchCompletion(userPrompt);
      const found = batchMap.get(1) ?? Array.from(batchMap.values())[0];
      if (found) {
        return { ...found, i: 1 };
      }
    } catch (err) {
      console.warn('[llmJudge] Single sentence eval fallback to keyword:', err);
    }
    const kw = judgeSentenceByKeywords(1, sentence, sentence, slimEntries);
    return { ...kw, fallbackUsed: true };
  }
}

export const llmEngineManager = new LlmEngineManager();
