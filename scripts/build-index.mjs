import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from '@huggingface/transformers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const INPUT_PATH = path.join(ROOT_DIR, 'data', 'raw-kaomoji.json');
const OUT_DIR = path.join(ROOT_DIR, 'public', 'data');
const EMBEDDINGS_OUT_PATH = path.join(OUT_DIR, 'embeddings.bin');
const KAOMOJI_OUT_PATH = path.join(OUT_DIR, 'kaomoji.json');

const MODEL_ID = 'Xenova/multilingual-e5-small';
const VECTOR_DIM = 384;
const BYTES_PER_VECTOR = VECTOR_DIM / 8; // 48 bytes
const BATCH_SIZE = 32;

/**
 * Quantize a 384-dim float vector into 48 bytes (1 bit per dim: > 0 => 1, <= 0 => 0).
 * Bit layout: byte = d >> 3, bit = 1 << (d & 7).
 */
function quantizeVector(floatSlice, targetBuffer, vectorIndex) {
  const baseOffset = vectorIndex * BYTES_PER_VECTOR;
  for (let d = 0; d < VECTOR_DIM; d++) {
    if (floatSlice[d] > 0) {
      targetBuffer[baseOffset + (d >> 3)] |= 1 << (d & 7);
    }
  }
}

async function main() {
  const startTime = Date.now();
  console.log(`[build:index] Reading dataset from ${INPUT_PATH}...`);
  const rawJson = await readFile(INPUT_PATH, 'utf8');
  const rawItems = JSON.parse(rawJson);

  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error('data/raw-kaomoji.json must be a non-empty JSON array.');
  }

  console.log(`[build:index] Loaded ${rawItems.length} kaomoji entries.`);
  console.log(`[build:index] Loading embedding model ${MODEL_ID} (dtype: q8)...`);

  const extractor = await pipeline('feature-extraction', MODEL_ID, {
    dtype: 'q8',
    progress_callback: (info) => {
      if (info.status === 'progress' && typeof info.progress === 'number') {
        const pct = Math.round(info.progress);
        if (pct % 25 === 0) {
          process.stdout.write(`\r[build:index] Downloading ${info.file ?? 'model'}: ${pct}%   `);
        }
      } else if (info.status === 'done') {
        process.stdout.write('\n');
      }
    },
  });

  const packedEmbeddings = new Uint8Array(rawItems.length * BYTES_PER_VECTOR);
  const slimIndex = new Array(rawItems.length);

  for (let start = 0; start < rawItems.length; start += BATCH_SIZE) {
    const end = Math.min(start + BATCH_SIZE, rawItems.length);
    const batch = rawItems.slice(start, end);

    const passages = batch.map((item) => {
      const category = String(item.category ?? '').trim();
      const tagsText = Array.isArray(item.tags)
        ? item.tags.map((t) => String(t).trim()).filter(Boolean).join(' ')
        : String(item.tags ?? '').trim();
      // multilingual-e5-small requires "passage: " prefix for indexed items
      return `passage: ${category} ${tagsText}`.trim();
    });

    const output = await extractor(passages, {
      pooling: 'mean',
      normalize: true,
    });

    const [batchLen, dim] = output.dims;
    if (batchLen !== batch.length || dim !== VECTOR_DIM) {
      throw new Error(
        `Unexpected embedding tensor shape [${output.dims.join(', ')}], expected [${batch.length}, ${VECTOR_DIM}]`
      );
    }

    const data = output.data;
    for (let i = 0; i < batch.length; i++) {
      const globalIdx = start + i;
      const vecStart = i * VECTOR_DIM;
      const floatSlice = data.subarray(vecStart, vecStart + VECTOR_DIM);
      quantizeVector(floatSlice, packedEmbeddings, globalIdx);

      const item = batch[i];
      const tagsText = Array.isArray(item.tags)
        ? item.tags.map((t) => String(t).trim()).filter(Boolean).join(' ')
        : String(item.tags ?? '').trim();

      slimIndex[globalIdx] = {
        id: globalIdx,
        k: String(item.kaomoji),
        c: String(item.category ?? ''),
        t: tagsText,
      };
    }

    console.log(`[build:index] Encoded ${end}/${rawItems.length} entries...`);
  }

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(EMBEDDINGS_OUT_PATH, packedEmbeddings);
  await writeFile(KAOMOJI_OUT_PATH, JSON.stringify(slimIndex));

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[build:index] Done in ${elapsedSec}s!`);
  console.log(`  - ${EMBEDDINGS_OUT_PATH} (${packedEmbeddings.byteLength} bytes, ${BYTES_PER_VECTOR}B/item)`);
  console.log(`  - ${KAOMOJI_OUT_PATH} (${slimIndex.length} entries, strictly aligned)`);
}

main().catch((err) => {
  console.error('[build:index] Failed:', err);
  process.exit(1);
});
