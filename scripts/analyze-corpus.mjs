// Step 2: clean and analyze the corpus.
// Reads node_modules/kaomoji-collection/kaomoji.json (upstream, MIT) plus the
// project's hand-curated data/raw-kaomoji.json (158 entries), deduplicates by
// exact string (keeping every upstream category a string belongs to), and
// writes data/corpus-stats.json + data/corpus-analyzed.json.
//
// Run: node scripts/analyze-corpus.mjs   (also part of `npm run build:groups`)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const UPSTREAM_PATH = path.join(ROOT_DIR, 'node_modules', 'kaomoji-collection', 'kaomoji.json');
const UPSTREAM_PKG_PATH = path.join(ROOT_DIR, 'node_modules', 'kaomoji-collection', 'package.json');
const EXISTING_PATH = path.join(ROOT_DIR, 'data', 'raw-kaomoji.json');
const STATS_OUT = path.join(ROOT_DIR, 'data', 'corpus-stats.json');
const ANALYZED_OUT = path.join(ROOT_DIR, 'data', 'corpus-analyzed.json');

// Expectation from the task brief (~535 categories / ~41k entries). If the
// installed package is far off these numbers, stop instead of building on a
// wrong corpus (e.g. a truncated install or a different package).
const EXPECTED = { categories: 535, total: 41596 };
const TOLERANCE = { categories: 0.08, total: 0.12 };

export const FEATURE_ORDER = [
  'tears',
  'sweat',
  'heart',
  'sparkle',
  'zzz',
  'table',
  'armsUp',
  'bow',
  'animal',
  'music',
  'angerMark',
];

// --- displayWidth -----------------------------------------------------------
// Fullwidth / East-Asian Wide / emoji presentation = 2, combining marks and
// format chars (ZWJ, variation selectors, emoji skin tones) = 0, everything
// else (incl. halfwidth kana, box drawing, Greek/Cyrillic) = 1. This is an
// approximation for sentence-end insertion sizing, not a wcwidth clone.

const ZERO_WIDTH_RE = /[\p{Mn}\p{Me}\p{Cf}]/u;
const WIDE_RANGES = [
  [0x1100, 0x115f], // Hangul Jamo
  [0x2329, 0x232a],
  [0x2e80, 0x303e], // CJK radicals, ideographic description
  [0x3041, 0x33ff], // Hiragana..CJK compatibility
  [0x3400, 0x4dbf], // CJK Ext A
  [0x4e00, 0x9fff], // CJK unified
  [0xa000, 0xa4cf], // Yi
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f], // CJK compatibility forms
  [0xff00, 0xff60], // Fullwidth forms (halfwidth kana FF61+ stay 1)
  [0xffe0, 0xffe6],
  [0x16fe0, 0x16fe4],
  [0x17000, 0x18cd5], // Tangut
  [0x1f000, 0x1faff], // emoji & pictographs (skin tones handled as 0 below)
  [0x20000, 0x2fffd], // CJK Ext B+
  [0x30000, 0x3fffd],
];
const WIDE_BMP_SINGLES = new Set([
  0x203c, 0x2049, 0x2122, 0x2139, 0x2194, 0x2195, 0x2196, 0x2197, 0x2198, 0x2199,
  0x21a9, 0x21aa, 0x231a, 0x231b, 0x23e9, 0x23ea, 0x23eb, 0x23ec, 0x23f0, 0x23f3,
  0x25fd, 0x25fe, 0x2614, 0x2615, 0x2648, 0x2649, 0x264a, 0x264b, 0x264c, 0x264d,
  0x264e, 0x264f, 0x2650, 0x2651, 0x2652, 0x2653, 0x265f, 0x2660, 0x2665, 0x2666,
  0x2668, 0x267f, 0x2693, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be, 0x26c4, 0x26c5,
  0x26ce, 0x26d4, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26fa, 0x26fd, 0x2705, 0x270a,
  0x270b, 0x2728, 0x274c, 0x274e, 0x2753, 0x2754, 0x2755, 0x2757, 0x2795, 0x2796,
  0x2797, 0x27b0, 0x27bf, 0x2b1b, 0x2b1c, 0x2b50, 0x2b55, 0x3030, 0x303d, 0x3297,
  0x3299,
]);

function charWidth(cp) {
  if (cp === 0) return 0;
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0; // C0/C1 controls
  if (cp >= 0x1f3fb && cp <= 0x1f3ff) return 0; // emoji skin-tone modifiers
  if (ZERO_WIDTH_RE.test(String.fromCodePoint(cp))) return 0;
  if (WIDE_BMP_SINGLES.has(cp)) return 2;
  for (const [lo, hi] of WIDE_RANGES) {
    if (cp >= lo && cp <= hi) return 2;
  }
  return 1;
}

export function displayWidth(str) {
  let width = 0;
  for (const ch of str) width += charWidth(ch.codePointAt(0));
  return width;
}

// --- features (rule-based heuristics; overlapping flags are allowed) --------

const FEATURE_TESTS = [
  // tears 淚: tear drops / streaming-cry markers (｡ﾟ, ꒰ crying Q_Q, Korean ㅠㅜ,
  // doubled ; / ； tear streams, tear-shaped glyphs ߹ ᯅ ಥ ﹏ ༎ຶ)
  ['tears', (s) =>
    /｡ﾟ|ﾟ｡|･ﾟ|\(つ|T_T|Q_Q|QAQ|ㅠ|ㅜ|涙|;´|´;|;`|`;|；ω|ω；|ಥ|﹏|༎ຶ|꒰|߹|ᯅ/.test(s) ||
    /(^|[^A-Za-z])QQ([^A-Za-z]|$)/.test(s) ||
    /[;；][^()]{0,4}[;；]/.test(s)],
  // sweat 汗: semicolon sweat mark, sweat drop emoji, literal 汗
  ['sweat', (s) => /[;；]/.test(s) || s.includes('💦') || s.includes('💧') || s.includes('汗')],
  // heart 愛心
  ['heart', (s) => /[♥♡❤💕💖💗💓💔❣]/.test(s)],
  // sparkle 星星閃亮
  ['sparkle', (s) =>
    /[✧✩✪✫✬✭✮✯✰☆★✨✦✶✷✸✹✺✻✼✽✵✴❇❈❉💫🌟⭐]/.test(s) ||
    /\*･ﾟ|･ﾟ✧|キラ/.test(s)],
  // zzz 睡
  ['zzz', (s) => /[zZ]{2,}|💤|寝|眠/.test(s)],
  // table 翻桌的桌子 ┻━┻ / ┬─┬
  ['table', (s) => /┻━┻|┬─┬|╯︵/.test(s)],
  // armsUp 舉手: raised-hand glyphs ﾉ / ノ / ╯ at the edges, ＼( cheer arms
  ['armsUp', (s) =>
    /(^|[^a-zA-Z0-9])ﾉ|ﾉ($|[^a-zA-Z0-9])|ヽ\(|\(ﾉ|ﾉ\)|＼\(|\)ノ/.test(s)],
  // bow 鞠躬下跪: orz / m(_ _)m (incl. fullwidth ｍ) / <(_ _)> / ＿|￣|○ /
  // face-down (_ _) / (礼) / 合掌 人
  ['bow', (s) =>
    /orz|OTZ|[mｍ][\(（]\s*[_＿]|[\(（][\s*_＿]*[_＿][\s*_＿]*[\)）]|＿\||￣\|○|\(\s*\._\.\)|礼\)/.test(s) ||
    /\(\s*人\s*\)|\(人|\)人$/.test(s)],
  // animal 貓狗熊兔: ears/mouth/paw glyphs (ฅ cat paws, ᴥ bear/dog mouth,
  // ʕ bear, ૮₍ bunny, ˄ ears, =^ ^= cat ears). Plain (^ω^) smiles NOT flagged.
  ['animal', (s) => /ᴥ|ฅ|ʕ|૮|˄|ᐢ|=^|\^=|ↀ|ᶘ/.test(s)],
  // music 音符
  ['music', (s) => /[♪♫♬♩🎵🎶]/.test(s)],
  // angerMark 青筋: # vein, ╬, 💢
  ['angerMark', (s) => /#|╬|💢|＃/.test(s)],
];

export function detectFeatures(str) {
  return FEATURE_TESTS.filter(([, test]) => test(str)).map(([name]) => name);
}

// --- riskyChars -------------------------------------------------------------
// Chars likely to render as tofu boxes in Windows default fonts. Base UCAS
// (U+1400–167F, the ᐕᐛ faces) is covered by Gadugi on Windows, so it stays
// safe; exotic astral scripts (hieroglyphs, Linear B, Medefaidrin, Bamum,
// math alphanumeric, CJK Ext, variation-selector supplements), Mongolian /
// UCAS Ext-A / Vai BMP blocks, and Private Use are risky. Plane-1 emoji
// (U+1F000–1FAFF) is covered by Segoe UI Emoji on Windows 10+.

function isRiskyCodePoint(cp) {
  if (cp >= 0xe000 && cp <= 0xf8ff) return true; // Private Use Area
  if (cp >= 0x10000) return !(cp >= 0x1f000 && cp <= 0x1faff);
  if (cp >= 0x1800 && cp <= 0x18ff) return true; // Mongolian + UCAS Ext-A
  if (cp >= 0xa500 && cp <= 0xa63f) return true; // Vai
  return false;
}

export function riskyCharsOf(str) {
  const found = [];
  for (const ch of str) {
    if (isRiskyCodePoint(ch.codePointAt(0)) && !found.includes(ch)) found.push(ch);
  }
  return found;
}

function countLines(str) {
  return str.split(/\r\n|\r|\n/).length;
}

async function readJson(filePath, hint) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`無法讀取 ${filePath}（${hint}）：${err.message}`);
  }
}

async function main() {
  const upstream = await readJson(
    UPSTREAM_PATH,
    '先執行 npm install -D kaomoji-collection',
  );
  const upstreamPkg = await readJson(UPSTREAM_PKG_PATH, '先執行 npm install -D kaomoji-collection');
  const existing = await readJson(EXISTING_PATH, '專案既有語料');
  if (!Array.isArray(existing)) throw new Error('data/raw-kaomoji.json 必須是陣列');

  const categoryOrder = Object.keys(upstream);
  const perCategory = {};
  let total = 0;
  for (const category of categoryOrder) {
    const list = upstream[category];
    if (!Array.isArray(list)) throw new Error(`上游分類 ${category} 不是陣列`);
    perCategory[category] = list.length;
    total += list.length;
  }

  const catDiff = Math.abs(categoryOrder.length - EXPECTED.categories) / EXPECTED.categories;
  const totalDiff = Math.abs(total - EXPECTED.total) / EXPECTED.total;
  if (catDiff > TOLERANCE.categories || totalDiff > TOLERANCE.total) {
    throw new Error(
      `語料規模與預期差很多，停止：分類 ${categoryOrder.length}（預期約 ${EXPECTED.categories}）、` +
        `總筆數 ${total}（預期約 ${EXPECTED.total}）。請先確認套件版本再重跑。`,
    );
  }

  // Dedupe by exact string; a string in several categories keeps all of them.
  const byKaomoji = new Map();
  const entryFor = (k) => {
    let entry = byKaomoji.get(k);
    if (!entry) {
      entry = { k, categories: [], existing: null };
      byKaomoji.set(k, entry);
    }
    return entry;
  };
  for (const category of categoryOrder) {
    for (const k of upstream[category]) {
      if (typeof k !== 'string' || k === '') continue;
      const entry = entryFor(k);
      if (!entry.categories.includes(category)) entry.categories.push(category);
    }
  }
  const existingByCategory = {};
  let overlap = 0;
  for (const item of existing) {
    const k = String(item.kaomoji ?? '');
    if (!k) continue;
    existingByCategory[item.category] = (existingByCategory[item.category] ?? 0) + 1;
    const entry = entryFor(k);
    if (entry.categories.length > 0) overlap += 1;
    entry.existing = {
      id: String(item.id ?? ''),
      categoryZh: String(item.category ?? ''),
      tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    };
  }

  const items = [...byKaomoji.values()].map((entry) => {
    const lines = countLines(entry.k);
    const riskyChars = riskyCharsOf(entry.k);
    return {
      k: entry.k,
      w: displayWidth(entry.k),
      lines,
      multiline: lines > 1,
      f: detectFeatures(entry.k),
      risky: riskyChars.length > 0,
      riskyChars,
      categories: entry.categories,
      existing: entry.existing,
    };
  });

  const sortedByCount = [...categoryOrder].sort(
    (a, b) => perCategory[b] - perCategory[a] || a.localeCompare(b),
  );
  const featureCounts = Object.fromEntries(FEATURE_ORDER.map((f) => [f, 0]));
  const multilineByCategory = {};
  let multilineItems = 0;
  let riskyItems = 0;
  for (const item of items) {
    for (const f of item.f) featureCounts[f] += 1;
    if (item.multiline) {
      multilineItems += 1;
      for (const c of item.categories) multilineByCategory[c] = (multilineByCategory[c] ?? 0) + 1;
    }
    if (item.risky) riskyItems += 1;
  }

  const stats = {
    source: 'kaomoji-collection',
    packageVersion: upstreamPkg.version ?? null,
    categories: categoryOrder.length,
    total,
    unique: items.length,
    perCategory,
    largest: { category: sortedByCount[0], count: perCategory[sortedByCount[0]] },
    smallest: {
      category: sortedByCount[sortedByCount.length - 1],
      count: perCategory[sortedByCount[sortedByCount.length - 1]],
    },
    over800: sortedByCount.filter((c) => perCategory[c] > 800).map((c) => ({
      category: c,
      count: perCategory[c],
    })),
    multiline: { entries: Object.values(multilineByCategory).reduce((a, b) => a + b, 0), uniqueItems: multilineItems, byCategory: multilineByCategory },
    riskyItems,
    featureCounts,
    existing: {
      count: existing.length,
      unique: new Set(existing.map((i) => String(i.kaomoji ?? ''))).size,
      categories: existingByCategory,
      overlapWithUpstream: overlap,
      onlyExisting: items.filter((i) => i.existing && i.categories.length === 0).length,
    },
  };

  await mkdir(path.join(ROOT_DIR, 'data'), { recursive: true });
  await writeFile(STATS_OUT, JSON.stringify(stats, null, 2) + '\n');
  await writeFile(
    ANALYZED_OUT,
    JSON.stringify({
      meta: {
        source: 'kaomoji-collection',
        packageVersion: upstreamPkg.version ?? null,
        upstreamPath: 'node_modules/kaomoji-collection/kaomoji.json',
        existingPath: 'data/raw-kaomoji.json',
        categoryOrder,
        uniqueItems: items.length,
        upstreamTotal: total,
        existingCount: existing.length,
      },
      items,
    }),
  );

  const statsBytes = Buffer.byteLength(JSON.stringify(stats, null, 2));
  const analyzedBytes = Buffer.byteLength(JSON.stringify({ items }));
  console.log(`[analyze] 分類數：${stats.categories}（預期約 ${EXPECTED.categories}）`);
  console.log(`[analyze] 上游總筆數：${total}（含跨分類重複；預期約 ${EXPECTED.total}）`);
  console.log(`[analyze] 去重後不重複字串：${items.length}（含既有 ${stats.existing.onlyExisting} 筆僅既有）`);
  console.log(`[analyze] 最大分類：${stats.largest.category}（${stats.largest.count}）、最小：${stats.smallest.category}（${stats.smallest.count}）`);
  console.log(`[analyze] 超過 800 筆的分類：${stats.over800.length} 個`);
  console.log(`[analyze] 多行不重複字串：${multilineItems}；risky 字元字串：${riskyItems}`);
  console.log(`[analyze] 既有 ${existing.length} 筆：與上游重疊 ${overlap}、僅既有 ${stats.existing.onlyExisting}`);
  console.log(`[analyze] features：${FEATURE_ORDER.map((f) => `${f}=${featureCounts[f]}`).join(' ')}`);
  console.log(`[analyze] 寫入 ${STATS_OUT}（${statsBytes} bytes）`);
  console.log(`[analyze] 寫入 ${ANALYZED_OUT}（約 ${analyzedBytes} bytes 的 items）`);
}

main().catch((err) => {
  console.error('[analyze] Failed:', err.message);
  process.exit(1);
});
