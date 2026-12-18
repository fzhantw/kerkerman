// Step 3: label each corpus group with the DeepSeek API.
// Reads data/corpus-analyzed.json, builds one labeling task per upstream
// category (categories over 800 entries are first split by feature-combo
// subgroups), samples 30 kaomoji per task with a seeded RNG (stable across
// runs), and writes each validated result to data/labels/<groupId>.json
// immediately, so an interrupted run resumes where it left off.
//
// API (checked against https://api-docs.deepseek.com on 2026-12-18):
//   POST https://api.deepseek.com/chat/completions   (OpenAI-compatible)
//   model: `deepseek-flash` by default (DEEPSEEK_MODEL overrides; the legacy
//          `deepseek-chat` name no longer appears in the official pricing
//          table, which lists `deepseek-flash` and `deepseek-v4-pro`)
//   JSON output: response_format {"type":"json_object"} + the word "json"
//          and an example in the prompt + a sane max_tokens; blank content
//          must be treated as failure and retried (official JSON-mode guide).
//   Thinking mode is ON by default for current models; bulk labeling does
//          not need it, so we send {"thinking":{"type":"disabled"}}.
//
// The API key comes from DEEPSEEK_API_KEY only. It is never written to disk
// or printed. System prompt: scripts/prompts/label-group.txt.
//
// Usage:
//   node scripts/label-groups.mjs                    label every missing task
//   node scripts/label-groups.mjs --limit 10         first 10 tasks (trial)
//   node scripts/label-groups.mjs --only smile,cat   specific categories/ids
//   node scripts/label-groups.mjs --dry-run          print tasks/prompts, no API call
//   node scripts/label-groups.mjs --force            redo even if a label file exists

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLabel } from './lib/label-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const ANALYZED_PATH = path.join(ROOT_DIR, 'data', 'corpus-analyzed.json');
const TASKS_OUT = path.join(ROOT_DIR, 'data', 'label-tasks.json');
const LABELS_DIR = path.join(ROOT_DIR, 'data', 'labels');
const PROMPT_PATH = path.join(ROOT_DIR, 'scripts', 'prompts', 'label-group.txt');

const SAMPLE_SIZE = 30;
const SPLIT_THRESHOLD = 800;
const SMALL_SUBGROUP = 10; // feature-combo subgroups below this merge into "other"
const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-flash';
const FEATURE_ORDER = [
  'tears', 'sweat', 'heart', 'sparkle', 'zzz', 'table',
  'armsUp', 'bow', 'animal', 'music', 'angerMark',
];

export function parseArgs(argv) {
  const opts = { limit: null, only: null, force: false, dryRun: false, retries: 3 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') opts.force = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--limit') opts.limit = Number.parseInt(argv[(i += 1)], 10);
    else if (arg === '--only') opts.only = argv[(i += 1)].split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--retries') opts.retries = Number.parseInt(argv[(i += 1)], 10);
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`未知參數：${arg}（見 --help）`);
  }
  if (opts.limit !== null && (!Number.isInteger(opts.limit) || opts.limit < 1)) {
    throw new Error('--limit 需要正整數');
  }
  if (!Number.isInteger(opts.retries) || opts.retries < 0) throw new Error('--retries 需要非負整數');
  return opts;
}

// --- deterministic sampling ---------------------------------------------------

function fnv1a(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded shuffle-pick: the same groupId always yields the same 30 samples. */
export function sampleKaomoji(members, groupId, size = SAMPLE_SIZE) {
  const pool = [...members];
  const rand = mulberry32(fnv1a(groupId));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(size, pool.length));
}

function featureStats(items) {
  const stats = Object.fromEntries(FEATURE_ORDER.map((f) => [f, 0]));
  for (const item of items) for (const f of item.f) stats[f] += 1;
  return stats;
}

// --- task building ------------------------------------------------------------

/**
 * One task per upstream category. A category with > SPLIT_THRESHOLD members
 * is split by exact feature-combo; combos smaller than SMALL_SUBGROUP merge
 * into an "other" subgroup. (With the current corpus the largest category
 * has 312 entries, so the split never triggers yet — it is implemented per
 * spec and engages automatically if a future corpus has big categories.)
 */
export function buildTasks(analyzed) {
  const items = analyzed.items;
  const categoryOrder =
    analyzed.meta?.categoryOrder ??
    [...new Set(items.flatMap((i) => i.categories))];

  const byCategory = new Map(categoryOrder.map((c) => [c, []]));
  for (const item of items) {
    for (const c of item.categories) byCategory.get(c)?.push(item);
  }

  const tasks = [];
  const makeTask = (id, category, subgroup, members) => ({
    id,
    sourceCategories: [category],
    category,
    subgroup,
    count: members.length,
    members: members.map((m) => m.k),
    sample: sampleKaomoji(
      members.map((m) => m.k),
      id,
    ),
    featureStats: featureStats(members),
  });

  for (const category of categoryOrder) {
    const members = byCategory.get(category) ?? [];
    if (members.length === 0) continue;
    if (members.length <= SPLIT_THRESHOLD) {
      tasks.push(makeTask(category, category, null, members));
      continue;
    }
    const combos = new Map();
    for (const item of members) {
      const key = item.f.length > 0 ? item.f.join('+') : 'none';
      if (!combos.has(key)) combos.set(key, []);
      combos.get(key).push(item);
    }
    const other = [];
    for (const [key, group] of combos) {
      if (group.length < SMALL_SUBGROUP) other.push(...group);
      else tasks.push(makeTask(`${category}__${key.replaceAll('+', '-')}`, category, key, group));
    }
    if (other.length > 0) {
      tasks.push(makeTask(`${category}__other`, category, 'other', other));
    }
  }
  return tasks;
}

// --- label files (resume support) ----------------------------------------------

function labelPath(groupId) {
  return path.join(LABELS_DIR, `${groupId}.json`);
}

/** Returns the parsed label file when it exists and is fully valid, else null. */
async function readValidLabel(groupId) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(labelPath(groupId), 'utf8'));
  } catch {
    return null;
  }
  if (parsed.id !== groupId) return null;
  if (!validateLabel(parsed).ok) return null;
  if (!Array.isArray(parsed.kaomojiMembers) || parsed.kaomojiMembers.some((m) => typeof m !== 'string')) {
    return null;
  }
  return parsed;
}

async function writeLabelAtomic(groupId, payload) {
  await mkdir(LABELS_DIR, { recursive: true });
  const tmpPath = path.join(LABELS_DIR, `.${groupId}.tmp-${process.pid}`);
  await writeFile(tmpPath, JSON.stringify(payload, null, 2) + '\n');
  await rename(tmpPath, labelPath(groupId));
}

// --- DeepSeek API ----------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function buildUserPrompt(task) {
  const input = {
    groupId: task.id,
    category: task.category,
    subgroup: task.subgroup,
    count: task.count,
    sample: task.sample,
    featureStats: task.featureStats,
  };
  return (
    `請為下面這一群顏文字做標註。分類英文名「${task.category}」共 ${task.count} 筆，` +
    `隨機抽出 ${task.sample.length} 個樣本如下：\n` +
    JSON.stringify(input, null, 2) +
    '\n\n這些顏文字的共同意思為一群。請只輸出符合以下格式的 json（不要輸出 id 與 sourceCategories）：' +
    '{"labelZh":"...","kind":"emotion|action|object|decoration","emotion":"開心|無奈|生氣|崩潰|吐槽|撒嬌|驚訝|想睡|裝可愛|道歉|none","intensity":2,"actions":[],"scenesZh":[],"examplesZh":[]}'
  );
}

async function callDeepSeek(task, systemPrompt, { apiKey, model, baseUrl }) {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: buildUserPrompt(task) },
      ],
      response_format: { type: 'json_object' },
      max_tokens: 1200,
      thinking: { type: 'disabled' },
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(120_000),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 400);
    throw new HttpError(response.status, `HTTP ${response.status}：${detail}`);
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  const finishReason = payload?.choices?.[0]?.finish_reason;
  // Official JSON-mode guide: non-JSON output is replaced with spaces, so a
  // blank content can arrive with finish_reason "stop" — treat as failure.
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(`回傳 content 為空白（finish_reason=${finishReason}）`);
  }
  if (finishReason === 'length') {
    throw new Error('回傳因 max_tokens 被截斷（finish_reason=length）');
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('回傳不是合法 JSON');
  }
  const validation = validateLabel(parsed);
  if (!validation.ok) throw new Error(`回傳 JSON 不符合格式：${validation.error}`);
  return validation.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Load KEY=VALUE pairs from a project .env file into process.env when the
 * variable is not already set. Values are never printed. This keeps the
 * contract "the key comes from the DEEPSEEK_API_KEY environment variable"
 * while letting developers keep the secret in .env (gitignored).
 */
async function loadDotEnv() {
  let text;
  try {
    text = await readFile(path.join(ROOT_DIR, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// --- main ------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/label-groups.mjs [--limit N] [--only a,b] [--force] [--dry-run] [--retries N]');
    return;
  }

  let analyzed;
  try {
    analyzed = JSON.parse(await readFile(ANALYZED_PATH, 'utf8'));
  } catch {
    throw new Error(`找不到 ${ANALYZED_PATH}，請先執行 node scripts/analyze-corpus.mjs（或 npm run build:groups）`);
  }

  const tasks = buildTasks(analyzed);
  await mkdir(path.join(ROOT_DIR, 'data'), { recursive: true });
  await writeFile(
    TASKS_OUT,
    JSON.stringify({
      meta: {
        taskCount: tasks.length,
        sampleSize: SAMPLE_SIZE,
        splitThreshold: SPLIT_THRESHOLD,
        note: 'deterministic seeded sampling; members are stored in data/labels/<id>.json after labeling',
      },
      tasks: tasks.map(({ members, ...rest }) => rest),
    }, null, 2) + '\n',
  );

  let selected = tasks;
  if (opts.only) {
    const wanted = new Set(opts.only);
    selected = tasks.filter((t) => wanted.has(t.id) || wanted.has(t.category));
    const foundIds = new Set(selected.flatMap((t) => [t.id, t.category]));
    for (const name of opts.only) {
      if (!foundIds.has(name)) console.warn(`[label] 警告：找不到分類或群組 ${name}`);
    }
  }
  if (opts.limit !== null) selected = selected.slice(0, opts.limit);

  let systemPrompt;
  try {
    systemPrompt = (await readFile(PROMPT_PATH, 'utf8')).trim();
  } catch {
    throw new Error(`找不到 system prompt 檔案 ${PROMPT_PATH}，請先放入該檔案再執行標註`);
  }
  if (!systemPrompt) throw new Error(`${PROMPT_PATH} 是空的`);

  const promptHash = createHash('sha256').update(systemPrompt).digest('hex').slice(0, 12);

  if (opts.dryRun) {
    console.log(`[label]（dry-run）共 ${tasks.length} 個任務，本次選到 ${selected.length} 個，不呼叫 API。`);
    for (const task of selected.slice(0, 10)) {
      console.log(`  - ${task.id}：${task.count} 筆，features=${JSON.stringify(task.featureStats)}`);
      console.log(`    樣本：${task.sample.slice(0, 5).join(' ')}\n`);
    }
    const first = selected[0];
    if (first) {
      console.log('[label] 第一個任務的 user prompt 預覽：');
      console.log(buildUserPrompt(first));
    }
    return;
  }

  await loadDotEnv();
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error(
      '環境變數 DEEPSEEK_API_KEY 未設定（值不會被印出）。請先設定環境變數，或在專案根目錄的 .env 放入 DEEPSEEK_API_KEY=<你的 key> 後重跑。',
    );
  }
  const model = process.env.DEEPSEEK_MODEL || DEFAULT_MODEL;
  const baseUrl = process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL;

  let alreadyDone = 0;
  const pending = [];
  for (const task of selected) {
    if (!opts.force && (await readValidLabel(task.id))) alreadyDone += 1;
    else pending.push(task);
  }
  console.log(
    `[label] 任務總數 ${tasks.length}；本次範圍 ${selected.length}；已標註跳過 ${alreadyDone}；待標註 ${pending.length}；模型 ${model}`,
  );

  const failed = [];
  let done = 0;
  for (const task of pending) {
    let succeeded = false;
    for (let attempt = 0; attempt <= opts.retries; attempt += 1) {
      try {
        const label = await callDeepSeek(task, systemPrompt, { apiKey, model, baseUrl });
        await writeLabelAtomic(task.id, {
          id: task.id,
          sourceCategories: task.sourceCategories,
          ...label,
          kaomojiMembers: task.members,
          meta: {
            model,
            labeledAt: new Date().toISOString(),
            attempts: attempt + 1,
            promptSha256: promptHash,
          },
        });
        done += 1;
        succeeded = true;
        console.log(
          `✓ ${task.id}（${task.count} 筆）：${label.labelZh}｜${label.kind}｜${label.emotion}｜強度 ${label.intensity}`,
        );
        break;
      } catch (err) {
        if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
          throw new Error(`API 金鑰被拒（HTTP ${err.status}），停止整批標註：${err.message}`);
        }
        const retryable = !(err instanceof HttpError) || err.status === 429 || err.status >= 500;
        if (attempt < opts.retries && retryable) {
          const waitMs = Math.min(1000 * 2 ** attempt, 8000);
          console.warn(`… ${task.id} 第 ${attempt + 1} 次失敗（${err.message}），${waitMs}ms 後重試`);
          await sleep(waitMs);
        } else if (attempt < opts.retries) {
          console.warn(`… ${task.id} 第 ${attempt + 1} 次失敗（${err.message}），重試`);
        } else {
          console.warn(`✗ ${task.id} 失敗（共嘗試 ${attempt + 1} 次）：${err.message}`);
        }
      }
    }
    if (!succeeded) failed.push(task.id);
  }

  console.log(`[label] 完成：新標註 ${done}、跳過 ${alreadyDone}、失敗 ${failed.length}${failed.length ? `（${failed.join(', ')}）` : ''}`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[label] Failed:', err.message);
  process.exit(1);
});
