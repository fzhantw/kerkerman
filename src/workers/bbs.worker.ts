import { env, pipeline } from '@huggingface/transformers';
import type {
  ConversionResult,
  ConvertedSegment,
  EngineStatus,
  KaomojiCandidate,
  LlmEmotion,
  PlacementMode,
  SlimKaomojiEntry,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../types/kaomoji';
import { getKaomojiDisplayWidth } from '../utils/kaomojiGroups';
import { segmentArticle, type RawSegment } from '../utils/segmenter';

const MODEL_ID = 'Xenova/multilingual-e5-small';
const VECTOR_DIM = 384;
const BYTES_PER_VECTOR = VECTOR_DIM / 8; // 48 bytes
const TOP_K_SEARCH = 25;
const MAX_CANDIDATES_RETURNED = 10;
const INLINE_MAX_WIDTH = 24;

// Precomputed 8-bit popcount lookup table for fast Hamming distance
const POPCOUNT_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let count = 0;
  let n = i;
  while (n) {
    count += n & 1;
    n >>>= 1;
  }
  POPCOUNT_TABLE[i] = count;
}

env.allowLocalModels = false;
env.useBrowserCache = true;

interface IndexedKaomoji extends SlimKaomojiEntry {
  width: number;
}

type TextFeatureExtractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean }
) => Promise<{ data: Float32Array; dims: number[] }>;

async function createWasmFeatureExtractor(
  progress_callback: (info: Record<string, unknown>) => void
): Promise<TextFeatureExtractor> {
  // Device is strictly pinned to 'wasm' because WebGPU + q8 produces mismatched vectors against the index
  const pipe = await (pipeline as unknown as (
    task: 'feature-extraction',
    model: string,
    opts: Record<string, unknown>
  ) => Promise<TextFeatureExtractor>)('feature-extraction', MODEL_ID, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback,
  });
  return pipe;
}

let kaomojiIndex: IndexedKaomoji[] = [];
let embeddingsBin: Uint8Array | null = null;
let centeredHubBias: Float32Array | null = null;
let extractor: TextFeatureExtractor | null = null;

const queryQuantizedCache = new Map<string, Uint8Array>();

let indexLoadPromise: Promise<void> | null = null;
let modelLoadPromise: Promise<void> | null = null;

function postMessageToMain(msg: WorkerOutboundMessage) {
  self.postMessage(msg);
}

function emitStatus(status: EngineStatus) {
  postMessageToMain({ type: 'STATUS', status });
}

function quantizeVector(vec: Float32Array): Uint8Array {
  const packed = new Uint8Array(BYTES_PER_VECTOR);
  for (let d = 0; d < VECTOR_DIM; d++) {
    if (vec[d] > 0) {
      packed[d >> 3] |= 1 << (d & 7);
    }
  }
  return packed;
}

function computeHubBias(bin: Uint8Array, total: number): Float32Array {
  const centroid = new Uint8Array(BYTES_PER_VECTOR);
  const sampleStep = Math.max(1, Math.floor(total / 2048));
  let sampleCount = 0;

  for (let i = 0; i < total; i += sampleStep) {
    sampleCount++;
  }

  for (let d = 0; d < VECTOR_DIM; d++) {
    let ones = 0;
    const byteIdx = d >> 3;
    const mask = 1 << (d & 7);
    for (let i = 0; i < total; i += sampleStep) {
      if (bin[i * BYTES_PER_VECTOR + byteIdx] & mask) {
        ones++;
      }
    }
    if (ones * 2 > sampleCount) {
      centroid[byteIdx] |= mask;
    }
  }

  const hub = new Float32Array(total);
  let sumHub = 0;
  for (let i = 0; i < total; i++) {
    const base = i * BYTES_PER_VECTOR;
    let dist = 0;
    for (let b = 0; b < BYTES_PER_VECTOR; b++) {
      dist += POPCOUNT_TABLE[centroid[b] ^ bin[base + b]];
    }
    const sim = 1 - dist / VECTOR_DIM;
    hub[i] = sim;
    sumHub += sim;
  }

  const meanHub = total > 0 ? sumHub / total : 0;
  for (let i = 0; i < total; i++) {
    hub[i] -= meanHub;
  }
  return hub;
}

function searchByHamming(
  queryPacked: Uint8Array,
  topK: number,
  placement: PlacementMode = 'newline'
): KaomojiCandidate[] {
  if (!embeddingsBin || kaomojiIndex.length === 0) return [];

  const total = kaomojiIndex.length;
  const adjustedSims = new Float32Array(total);
  let sumAdjusted = 0;

  for (let i = 0; i < total; i++) {
    const base = i * BYTES_PER_VECTOR;
    let dist = 0;
    for (let b = 0; b < BYTES_PER_VECTOR; b++) {
      dist += POPCOUNT_TABLE[queryPacked[b] ^ embeddingsBin[base + b]];
    }
    const rawSim = 1 - dist / VECTOR_DIM;
    const hubOffset = centeredHubBias ? centeredHubBias[i] : 0;
    const adj = rawSim - 0.65 * hubOffset;
    adjustedSims[i] = adj;
    sumAdjusted += adj;
  }

  const meanAdjusted = sumAdjusted / total;
  const topScores = new Float64Array(topK).fill(-1);
  const topIds = new Int32Array(topK).fill(-1);

  for (let i = 0; i < total; i++) {
    if (placement === 'inline' && kaomojiIndex[i].width > INLINE_MAX_WIDTH) {
      continue;
    }
    const contrast = adjustedSims[i] - meanAdjusted;
    const calibratedScore = Math.min(0.99, Math.max(0.5, 0.74 + contrast * 3.8));

    if (calibratedScore > topScores[topK - 1]) {
      let pos = topK - 1;
      while (pos > 0 && calibratedScore > topScores[pos - 1]) {
        topScores[pos] = topScores[pos - 1];
        topIds[pos] = topIds[pos - 1];
        pos--;
      }
      topScores[pos] = calibratedScore;
      topIds[pos] = i;
    }
  }

  const results: KaomojiCandidate[] = [];
  for (let i = 0; i < topK; i++) {
    const id = topIds[i];
    if (id < 0) break;
    const entry = kaomojiIndex[id];
    results.push({
      id,
      kaomoji: entry.k,
      category: entry.c,
      score: Number(topScores[i].toFixed(4)),
      width: entry.width,
    });
  }
  return results;
}

async function loadIndexAssets(): Promise<void> {
  if (indexLoadPromise) return indexLoadPromise;

  indexLoadPromise = (async () => {
    const [jsonRes, binRes] = await Promise.all([
      fetch('/data/kaomoji.json'),
      fetch('/data/embeddings.bin'),
    ]);

    if (!jsonRes.ok || !binRes.ok) {
      throw new Error(
        `無法載入舊版向量庫 (kaomoji.json: ${jsonRes.status}, embeddings.bin: ${binRes.status})`
      );
    }

    const [rawEntries, binBuffer] = await Promise.all([
      jsonRes.json() as Promise<SlimKaomojiEntry[]>,
      binRes.arrayBuffer(),
    ]);

    const expectedBytes = rawEntries.length * BYTES_PER_VECTOR;
    if (binBuffer.byteLength !== expectedBytes) {
      throw new Error(
        `向量索引長度不一致：預期 ${expectedBytes} bytes，實際 ${binBuffer.byteLength} bytes`
      );
    }

    embeddingsBin = new Uint8Array(binBuffer);
    centeredHubBias = computeHubBias(embeddingsBin, rawEntries.length);
    kaomojiIndex = rawEntries.map((item) => ({
      ...item,
      width: getKaomojiDisplayWidth(item.k),
    }));
  })();

  return indexLoadPromise;
}

async function ensureLegacyVectorModel(): Promise<TextFeatureExtractor> {
  await loadIndexAssets();
  if (extractor) return extractor;

  if (!modelLoadPromise) {
    modelLoadPromise = (async () => {
      const fileProgress = new Map<string, { loaded: number; total: number }>();

      const progressCallback = (info: Record<string, unknown>) => {
        const status = String(info.status ?? '');
        const file = String(info.file ?? 'model');

        if (status === 'initiate' || status === 'download') {
          const total = typeof info.total === 'number' ? info.total : 0;
          if (!fileProgress.has(file)) {
            fileProgress.set(file, { loaded: 0, total });
          }
        } else if (status === 'progress') {
          const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
          const total = typeof info.total === 'number' ? info.total : 0;
          if (total > 0) {
            fileProgress.set(file, { loaded, total });
          } else if (typeof info.progress === 'number') {
            fileProgress.set(file, { loaded: info.progress, total: 100 });
          }

          let sumLoaded = 0;
          let sumTotal = 0;
          for (const entry of fileProgress.values()) {
            sumLoaded += entry.loaded;
            sumTotal += entry.total;
          }

          const pct =
            sumTotal > 0
              ? Math.min(99, Math.max(1, Math.round((sumLoaded / sumTotal) * 100)))
              : Math.min(99, Math.round(Number(info.progress ?? 0)));

          emitStatus({
            phase: 'downloading-model',
            backend: 'legacy-wasm',
            progress: pct,
            message: `舊版向量模型載入中 ${pct}% (WASM)`,
            indexCount: kaomojiIndex.length,
          });
        } else if (status === 'done') {
          const prev = fileProgress.get(file);
          if (prev && prev.total > 0) {
            fileProgress.set(file, { loaded: prev.total, total: prev.total });
          }
        }
      };

      emitStatus({
        phase: 'downloading-model',
        backend: 'legacy-wasm',
        progress: 2,
        message: '載入舊版 E5 向量模型 (WASM q8)...',
        indexCount: kaomojiIndex.length,
      });

      try {
        extractor = await createWasmFeatureExtractor(progressCallback);
        emitStatus({
          phase: 'model-ready',
          backend: 'legacy-wasm',
          progress: 100,
          message: '舊版向量模式就緒 (WASM)',
          indexCount: kaomojiIndex.length,
        });
      } catch (err) {
        modelLoadPromise = null;
        throw err;
      }
    })();
  }

  await modelLoadPromise;
  if (!extractor) {
    throw new Error('舊版向量模型載入失敗');
  }
  return extractor;
}

function assembleLegacyConversion(
  rawSegments: RawSegment[],
  candidatesBySegIdx: Map<number, KaomojiCandidate[]>,
  concentration: number,
  startTime: number
): ConversionResult {
  const clampedConcentration = Math.max(0, Math.min(100, concentration));
  const eligibleSegments = rawSegments.filter(
    (s) => s.eligible && candidatesBySegIdx.has(s.index)
  );

  const selectedSegIndices = new Set<number>();
  if (clampedConcentration > 0 && eligibleSegments.length > 0) {
    const ranked = eligibleSegments
      .map((seg) => {
        const cands = candidatesBySegIdx.get(seg.index) ?? [];
        const topScore = cands[0]?.score ?? 0;
        const punctBonus = /[！!？?]/.test(seg.text) ? 0.02 : 0;
        return {
          index: seg.index,
          topScore,
          salience: topScore + punctBonus,
        };
      })
      .sort((a, b) => b.salience - a.salience);

    const ratio = clampedConcentration / 100;
    const targetCount =
      clampedConcentration >= 98
        ? eligibleSegments.length
        : Math.max(1, Math.round(eligibleSegments.length * ratio));

    const scoreFloor = Math.max(0.76, 0.87 - ratio * 0.11);

    for (const item of ranked) {
      if (selectedSegIndices.size >= targetCount) break;
      if (clampedConcentration >= 95 || item.topScore >= scoreFloor) {
        selectedSegIndices.add(item.index);
      }
    }

    if (selectedSegIndices.size === 0 && clampedConcentration >= 15 && ranked.length > 0) {
      selectedSegIndices.add(ranked[0].index);
    }
  }

  const usedKaomojiIds = new Map<number, number>();
  let lastUsedId = -1;
  let insertedCount = 0;

  const convertedSegments: ConvertedSegment[] = rawSegments.map((seg) => {
    if (!seg.eligible || !selectedSegIndices.has(seg.index)) {
      return {
        index: seg.index,
        type: seg.type,
        text: seg.text,
        eligible: seg.eligible,
        candidates: [],
        selectedCandidateIdx: -1,
        bestScore: candidatesBySegIdx.get(seg.index)?.[0]?.score ?? 0,
      };
    }

    const pool = candidatesBySegIdx.get(seg.index) ?? [];
    if (pool.length === 0) {
      return {
        index: seg.index,
        type: seg.type,
        text: seg.text,
        eligible: seg.eligible,
        candidates: [],
        selectedCandidateIdx: -1,
        bestScore: 0,
      };
    }

    let bestPick = pool[0];
    let bestPenalized = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const priorUses = usedKaomojiIds.get(cand.id) ?? 0;
      const consecutivePenalty = cand.id === lastUsedId ? 0.16 : 0;
      const repeatPenalty = priorUses * 0.18;
      const penalized = cand.score - repeatPenalty - consecutivePenalty - i * 0.002;
      if (penalized > bestPenalized) {
        bestPenalized = penalized;
        bestPick = cand;
      }
    }

    usedKaomojiIds.set(bestPick.id, (usedKaomojiIds.get(bestPick.id) ?? 0) + 1);
    lastUsedId = bestPick.id;
    insertedCount++;

    const top10 = pool.slice(0, MAX_CANDIDATES_RETURNED);
    let selectedCandidateIdx = top10.findIndex((c) => c.id === bestPick.id);
    if (selectedCandidateIdx === -1) {
      top10[top10.length - 1] = bestPick;
      selectedCandidateIdx = top10.length - 1;
    }

    return {
      index: seg.index,
      type: seg.type,
      text: seg.text,
      eligible: seg.eligible,
      candidates: top10,
      selectedCandidateIdx,
      bestScore: pool[0].score,
    };
  });

  return {
    segments: convertedSegments,
    backendUsed: 'legacy-wasm',
    elapsedMs: Math.round(performance.now() - startTime),
    insertedCount,
    eligibleCount: eligibleSegments.length,
  };
}

async function encodeQueries(queries: string[]): Promise<void> {
  const pipe = await ensureLegacyVectorModel();
  const uncached: string[] = [];
  const seen = new Set<string>();

  for (const q of queries) {
    if (!queryQuantizedCache.has(q) && !seen.has(q)) {
      seen.add(q);
      uncached.push(q);
    }
  }

  if (uncached.length > 0) {
    const prefixed = uncached.map((q) => `query: ${q}`);
    const output = await pipe(prefixed, { pooling: 'mean', normalize: true });
    const data = output.data as Float32Array;
    for (let i = 0; i < uncached.length; i++) {
      const slice = data.subarray(i * VECTOR_DIM, (i + 1) * VECTOR_DIM);
      queryQuantizedCache.set(uncached[i], quantizeVector(slice));
    }
  }
}

self.addEventListener('message', async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  try {
    if (msg.type === 'INIT_INDEX') {
      await loadIndexAssets();
      return;
    }

    if (msg.type === 'INIT_LEGACY_VECTOR') {
      await ensureLegacyVectorModel();
      return;
    }

    if (msg.type === 'CONVERT_LEGACY_VECTOR') {
      const startTime = performance.now();
      const rawSegments = segmentArticle(msg.text);
      const eligibleClauses = rawSegments.filter((s) => s.eligible);

      await encodeQueries(eligibleClauses.map((s) => s.queryText));

      const candidatesBySegIdx = new Map<number, KaomojiCandidate[]>();
      for (const seg of eligibleClauses) {
        const packed = queryQuantizedCache.get(seg.queryText);
        if (packed) {
          candidatesBySegIdx.set(
            seg.index,
            searchByHamming(packed, TOP_K_SEARCH, msg.placement)
          );
        }
      }

      const result = assembleLegacyConversion(
        rawSegments,
        candidatesBySegIdx,
        msg.concentration,
        startTime
      );
      postMessageToMain({
        type: 'CONVERT_RESULT',
        requestId: msg.requestId,
        result,
      });
      return;
    }

    if (msg.type === 'EVAL_LEGACY_VECTOR') {
      const startTime = performance.now();
      const pipe = await ensureLegacyVectorModel();
      const output = await pipe([`query: ${msg.sentence.trim()}`], {
        pooling: 'mean',
        normalize: true,
      });
      const packed = quantizeVector((output.data as Float32Array).subarray(0, VECTOR_DIM));
      const cands = searchByHamming(packed, 5, 'newline');
      const top = cands[0];
      // Threshold below 0.835 represents low semantic contrast -> 'none'
      const emotion: LlmEmotion =
        top && top.score >= 0.835 ? (top.category as LlmEmotion) : 'none';
      postMessageToMain({
        type: 'EVAL_RESULT',
        requestId: msg.requestId,
        emotion,
        kaomoji: top?.kaomoji ?? '',
        score: top?.score ?? 0,
        elapsedMs: Math.round(performance.now() - startTime),
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[bbs.worker] Error:', err);
    if ('requestId' in msg) {
      postMessageToMain({
        type: 'CONVERT_ERROR',
        requestId: msg.requestId,
        error: message,
      });
    } else {
      emitStatus({
        phase: 'error',
        backend: 'keyword',
        progress: 0,
        message: `舊版向量載入失敗 (${message})`,
        indexCount: kaomojiIndex.length,
      });
    }
  }
});
