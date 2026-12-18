// Step 4: merge labels + the hand-curated 158 into the frontend data file.
// Reads data/corpus-analyzed.json, data/labels/<groupId>.json (written by
// label-groups.mjs), and data/raw-kaomoji.json; writes
// public/data/kaomoji-groups.json and data/groups-report.md.
//
// Rules:
//   - multiline kaomoji never enter a group's kaomoji array;
//   - each kaomoji string is assigned to exactly one group (first group in
//     upstream category order wins; later duplicates are skipped);
//   - the curated 158 merge by their Chinese category: an already-assigned
//     kaomoji keeps its group (tags still merge; emotion mismatches are
//     counted in the report), otherwise it joins the closest same-emotion
//     group (tag overlap with the group's text, then dominant-feature
//     overlap, then smaller group, then id); if no same-emotion group exists
//     yet (partial labeling), a fallback "existing-<emotion>" group is
//     created so curated entries are never lost;
//   - curated tags merge into the target group's scenesZh (deduped).
// Groups left empty (all members multiline / claimed by earlier groups) are
// dropped from the output and listed in the report.
//
// Run: node scripts/merge-groups.mjs   (also part of `npm run build:groups`)

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMOTIONS, validateLabel } from './lib/label-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const ANALYZED_PATH = path.join(ROOT_DIR, 'data', 'corpus-analyzed.json');
const LABELS_DIR = path.join(ROOT_DIR, 'data', 'labels');
const LABEL_TASKS_PATH = path.join(ROOT_DIR, 'data', 'label-tasks.json');
const EXISTING_PATH = path.join(ROOT_DIR, 'data', 'raw-kaomoji.json');
const OUT_PATH = path.join(ROOT_DIR, 'public', 'data', 'kaomoji-groups.json');
const REPORT_PATH = path.join(ROOT_DIR, 'data', 'groups-report.md');

const SIZE_LIMIT_BYTES = 3 * 1024 * 1024;
const EMOTION_SLUG = {
  開心: 'happy',
  無奈: 'helpless',
  生氣: 'angry',
  崩潰: 'breakdown',
  吐槽: 'roast',
  撒嬌: 'affection',
  驚訝: 'shock',
  想睡: 'sleepy',
  裝可愛: 'cute',
  道歉: 'apology',
  none: 'none',
};

async function readJson(filePath, fallback = undefined) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (err) {
    if (fallback !== undefined && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function mergeTags(group, tags) {
  for (const tag of tags) {
    const trimmed = String(tag).trim();
    if (trimmed && !group.scenesZh.includes(trimmed)) group.scenesZh.push(trimmed);
  }
}

function groupText(group) {
  return [group.labelZh, ...group.actions, ...group.scenesZh, ...group.examplesZh].join(' ');
}

function dominantFeatures(group) {
  const total = group.kaomoji.length;
  if (total === 0) return new Set();
  const threshold = Math.max(1, Math.ceil(total * 0.15));
  return new Set(
    Object.entries(group._featCounts).filter(([, n]) => n >= threshold).map(([f]) => f),
  );
}

function pickClosestGroup(entry, item, candidates) {
  const tags = entry.existing?.tags ?? [];
  let best = null;
  for (const group of candidates) {
    const text = groupText(group);
    const tagHits = tags.filter((t) => text.includes(String(t).trim())).length;
    const featureHits = item.f.filter((f) => dominantFeatures(group).has(f)).length;
    const score = tagHits * 3 + featureHits * 2;
    if (
      !best ||
      score > best.score ||
      (score === best.score && group.kaomoji.length < best.group.kaomoji.length) ||
      (score === best.score &&
        group.kaomoji.length === best.group.kaomoji.length &&
        group.id < best.group.id)
    ) {
      best = { group, score };
    }
  }
  return best.group;
}

async function main() {
  const analyzed = await readJson(ANALYZED_PATH).catch(() => {
    throw new Error(`找不到 ${ANALYZED_PATH}，請先執行 node scripts/analyze-corpus.mjs`);
  });
  const existing = await readJson(EXISTING_PATH);
  const byKaomoji = new Map(analyzed.items.map((i) => [i.k, i]));
  const categoryOrder = analyzed.meta?.categoryOrder ?? [];
  const categoryRank = new Map(categoryOrder.map((c, idx) => [c, idx]));

  const labelTasks = await readJson(LABEL_TASKS_PATH, null);
  const expectedTasks = labelTasks?.meta?.taskCount ?? null;

  const labelFiles = (await readdir(LABELS_DIR).catch(() => [])).filter((f) =>
    f.endsWith('.json'),
  );
  const labels = [];
  const invalidLabels = [];
  for (const file of labelFiles.sort()) {
    const parsed = await readJson(path.join(LABELS_DIR, file)).catch(() => null);
    const idOk = parsed && typeof parsed.id === 'string' && parsed.id === file.slice(0, -5);
    const membersOk =
      parsed && Array.isArray(parsed.kaomojiMembers) &&
      parsed.kaomojiMembers.every((m) => typeof m === 'string');
    if (!parsed || !idOk || !membersOk || !validateLabel(parsed).ok) {
      invalidLabels.push(file);
      continue;
    }
    labels.push(parsed);
  }
  labels.sort((a, b) => {
    const rank = (l) =>
      Math.min(...(l.sourceCategories ?? []).map((c) => categoryRank.get(c) ?? Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
    return rank(a) - rank(b) || a.id.localeCompare(b.id);
  });

  const counters = {
    multilineExcluded: 0,
    duplicateSkipped: 0,
    missingMembers: 0,
    existingAssigned: 0,
    existingRehomed: 0,
    existingFallback: 0,
    emotionMismatch: 0,
  };
  const assigned = new Map(); // kaomoji string -> group
  const groups = [];
  const fallbackGroups = new Map();

  const newGroup = (fields) => ({ ...fields, kaomoji: [], _featCounts: {} });
  const addKaomoji = (group, item) => {
    group.kaomoji.push({ k: item.k, w: item.w, f: item.f });
    for (const f of item.f) group._featCounts[f] = (group._featCounts[f] ?? 0) + 1;
    assigned.set(item.k, group);
  };

  for (const label of labels) {
    const group = newGroup({
      id: label.id,
      sourceCategories: Array.isArray(label.sourceCategories) ? label.sourceCategories : [],
      labelZh: label.labelZh.trim(),
      kind: label.kind,
      emotion: label.emotion,
      intensity: label.intensity,
      actions: [...label.actions],
      scenesZh: [...label.scenesZh],
      examplesZh: [...label.examplesZh],
    });
    for (const member of label.kaomojiMembers) {
      const item = byKaomoji.get(member);
      if (!item) {
        counters.missingMembers += 1;
        continue;
      }
      if (item.multiline) {
        counters.multilineExcluded += 1;
        continue;
      }
      if (assigned.has(member)) {
        counters.duplicateSkipped += 1;
        continue;
      }
      addKaomoji(group, item);
    }
    groups.push(group);
  }

  // Merge the curated 158 by Chinese category.
  for (const rawEntry of existing) {
    const k = String(rawEntry.kaomoji ?? '');
    const item = byKaomoji.get(k);
    if (!item) continue;
    const tags = Array.isArray(rawEntry.tags) ? rawEntry.tags : [];
    const emotion = EMOTIONS.includes(rawEntry.category) ? rawEntry.category : 'none';

    const already = assigned.get(k);
    if (already) {
      if (already.emotion !== emotion) counters.emotionMismatch += 1;
      mergeTags(already, tags);
      counters.existingAssigned += 1;
      continue;
    }

    let target = groups.filter((g) => g.emotion === emotion);
    if (target.length === 0) {
      if (!fallbackGroups.has(emotion)) {
        const fallback = newGroup({
          id: `existing-${EMOTION_SLUG[emotion] ?? 'none'}`,
          sourceCategories: [],
          labelZh: emotion === 'none' ? '既有未分類' : emotion,
          kind: 'emotion',
          emotion,
          intensity: 2,
          actions: [],
          scenesZh: [],
          examplesZh: [],
        });
        fallbackGroups.set(emotion, fallback);
        groups.push(fallback);
      }
      target = [fallbackGroups.get(emotion)];
      counters.existingFallback += 1;
    } else {
      target = [pickClosestGroup(rawEntry, item, target)];
      counters.existingRehomed += 1;
    }

    const group = target[0];
    if (item.multiline) counters.multilineExcluded += 1;
    else addKaomoji(group, item);
    mergeTags(group, tags);
  }

  const droppedEmpty = groups.filter((g) => g.kaomoji.length === 0);
  const finalGroups = groups
    .filter((g) => g.kaomoji.length > 0)
    .map(({ _featCounts, ...group }) => group);

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  const outJson = JSON.stringify(finalGroups);
  await writeFile(OUT_PATH, outJson);
  const outBytes = Buffer.byteLength(outJson);

  const report = buildReport({
    finalGroups,
    droppedEmpty,
    counters,
    invalidLabels,
    expectedTasks,
    labeledCount: labels.length,
    existingCount: existing.length,
    outBytes,
  });
  await writeFile(REPORT_PATH, report + '\n');

  const totalKaomoji = finalGroups.reduce((sum, g) => sum + g.kaomoji.length, 0);
  console.log(`[merge] 有效標籤 ${labels.length} 個；輸出 ${finalGroups.length} 群、共 ${totalKaomoji} 筆顏文字`);
  console.log(`[merge] 多行排除 ${counters.multilineExcluded}、跨群重複略過 ${counters.duplicateSkipped}、找不到成員 ${counters.missingMembers}`);
  console.log(
    `[merge] 既有 ${existing.length} 筆：原本已在群內 ${counters.existingAssigned}、併入最接近同 emotion 群 ${counters.existingRehomed}、fallback 群 ${counters.existingFallback}、emotion 不一致 ${counters.emotionMismatch}`,
  );
  if (droppedEmpty.length) {
    console.log(`[merge] 空群已剔除 ${droppedEmpty.length} 個：${droppedEmpty.map((g) => g.id).join(', ')}`);
  }
  if (expectedTasks !== null && labels.length < expectedTasks) {
    console.log(`[merge] 警告：標註未完成（${labels.length}/${expectedTasks}），此輸出為部分結果`);
  }
  console.log(`[merge] 寫入 ${OUT_PATH}（${outBytes} bytes，約 ${(outBytes / 1024).toFixed(1)} KiB）`);
  console.log(`[merge] 寫入 ${REPORT_PATH}`);
  if (outBytes > SIZE_LIMIT_BYTES) {
    console.log(
      `[merge] 警告：kaomoji-groups.json 為 ${(outBytes / 1024 / 1024).toFixed(2)} MiB，超過 3 MiB。` +
        '拆檔方案請見 groups-report.md 的「拆檔方案（待決定）」一節，本腳本不會自動拆檔。',
    );
  }
}

function buildReport({
  finalGroups,
  droppedEmpty,
  counters,
  invalidLabels,
  expectedTasks,
  labeledCount,
  existingCount,
  outBytes,
}) {
  const totalKaomoji = finalGroups.reduce((sum, g) => sum + g.kaomoji.length, 0);
  const byEmotion = new Map(EMOTIONS.map((e) => [e, { groups: 0, kaomoji: 0 }]));
  const byKind = new Map();
  for (const group of finalGroups) {
    const e = byEmotion.get(group.emotion) ?? { groups: 0, kaomoji: 0 };
    e.groups += 1;
    e.kaomoji += group.kaomoji.length;
    byEmotion.set(group.emotion, e);
    const k = byKind.get(group.kind) ?? { groups: 0, kaomoji: 0 };
    k.groups += 1;
    k.kaomoji += group.kaomoji.length;
    byKind.set(group.kind, k);
  }

  const sortedBySize = [...finalGroups].sort((a, b) => b.kaomoji.length - a.kaomoji.length);
  const largest = sortedBySize.slice(0, 5);
  const smallest = sortedBySize.slice(-5).reverse();
  const objectDecoration = finalGroups.filter((g) => g.kind === 'object' || g.kind === 'decoration');

  const lines = [];
  lines.push('# Kaomoji Groups Report');
  lines.push('');
  lines.push(`- 輸出檔案：\`public/data/kaomoji-groups.json\`（${outBytes} bytes，約 ${(outBytes / 1024).toFixed(1)} KiB）`);
  lines.push(`- 有效標籤：${labeledCount} 個${expectedTasks !== null ? `／全部任務 ${expectedTasks} 個` : ''}`);
  lines.push(`- 輸出群組：${finalGroups.length} 群，共 ${totalKaomoji} 筆顏文字（多行已排除）`);
  lines.push(`- 多行排除：${counters.multilineExcluded} 筆次；跨群重複略過：${counters.duplicateSkipped} 筆次；成員在語料中找不到：${counters.missingMembers} 筆次`);
  lines.push(
    `- 既有 ${existingCount} 筆合併：原本已在群內 ${counters.existingAssigned}、` +
      `併入最接近同 emotion 群 ${counters.existingRehomed}、fallback 群收容 ${counters.existingFallback}、` +
      `標籤 emotion 與既有 category 不一致 ${counters.emotionMismatch}`,
  );
  if (droppedEmpty.length) {
    lines.push(`- 空群已剔除（${droppedEmpty.length}）：${droppedEmpty.map((g) => `\`${g.id}\``).join('、')}`);
  }
  if (invalidLabels.length) {
    lines.push(`- 無效標籤檔已跳過（${invalidLabels.length}）：${invalidLabels.join('、')}`);
  }
  lines.push('');
  lines.push('## Emotion 分布');
  lines.push('');
  lines.push('| emotion | 群數 | 筆數 |');
  lines.push('|---|---:|---:|');
  for (const emotion of EMOTIONS) {
    const stats = byEmotion.get(emotion);
    lines.push(`| ${emotion} | ${stats.groups} | ${stats.kaomoji} |`);
  }
  lines.push('');
  lines.push('## Kind 分布');
  lines.push('');
  lines.push('| kind | 群數 | 筆數 |');
  lines.push('|---|---:|---:|');
  for (const [kind, stats] of [...byKind.entries()].sort((a, b) => b[1].kaomoji - a[1].kaomoji)) {
    lines.push(`| ${kind} | ${stats.groups} | ${stats.kaomoji} |`);
  }
  lines.push('');
  lines.push('## 標為 object 或 decoration 的分類');
  lines.push('');
  if (objectDecoration.length === 0) {
    lines.push('（無）');
  } else {
    lines.push('| id | sourceCategories | labelZh | kind | emotion | 筆數 |');
    lines.push('|---|---|---|---|---|---:|');
    for (const g of objectDecoration) {
      lines.push(`| ${g.id} | ${g.sourceCategories.join(', ')} | ${g.labelZh} | ${g.kind} | ${g.emotion} | ${g.kaomoji.length} |`);
    }
  }
  lines.push('');
  lines.push('## 最大與最小的群');
  lines.push('');
  lines.push('最大：');
  lines.push('');
  lines.push('| id | labelZh | emotion | 筆數 |');
  lines.push('|---|---|---|---:|');
  for (const g of largest) lines.push(`| ${g.id} | ${g.labelZh} | ${g.emotion} | ${g.kaomoji.length} |`);
  lines.push('');
  lines.push('最小：');
  lines.push('');
  lines.push('| id | labelZh | emotion | 筆數 |');
  lines.push('|---|---|---|---:|');
  for (const g of smallest) lines.push(`| ${g.id} | ${g.labelZh} | ${g.emotion} | ${g.kaomoji.length} |`);
  lines.push('');
  if (outBytes > SIZE_LIMIT_BYTES) {
    lines.push('## 拆檔方案（待決定）');
    lines.push('');
    lines.push(`\`kaomoji-groups.json\` 為 ${outBytes} bytes（約 ${(outBytes / 1024 / 1024).toFixed(2)} MiB），超過 3 MiB，請選一：`);
    lines.push('');
    lines.push('1. 依 emotion 拆檔（`kaomoji-groups-<emotion>.json`）+ 一個 index manifest，前端依目前情緒按需載入。');
    lines.push('2. 依 kind 拆檔（emotion / action / object / decoration 各一檔）+ index manifest。');
    lines.push('3. 維持單檔，靠伺服器 gzip/brotli 傳輸（這類 JSON 壓縮率通常 3–5 倍），前端 fetch 自動解壓。');
    lines.push('4. 瘦身欄位：`w`/`f` 拆到 sidecar 檔或只保留 `k`，標籤文字不重複存放。');
    lines.push('');
    lines.push('（本管線不會自行拆檔，等決定後再改。）');
    lines.push('');
  }
  return lines.join('\n');
}

main().catch((err) => {
  console.error('[merge] Failed:', err.message);
  process.exit(1);
});
