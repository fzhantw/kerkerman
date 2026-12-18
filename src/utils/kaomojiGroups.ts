import type {
  ActiveBackend,
  ConversionResult,
  ConvertedSegment,
  GroupedKaomojiItem,
  KaomojiCandidate,
  KaomojiGroup,
  PlacementMode,
  SentenceJudgment,
  SlimKaomojiEntry,
} from '../types/kaomoji';
import type { RawSegment } from './segmenter';

const INLINE_MAX_DISPLAY_WIDTH = 24;
const MAX_SWAP_CANDIDATES = 14;

const COMBINING_MARK_RE = /\p{M}/u;

function isZeroWidthCodePoint(cp: number): boolean {
  return (
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0xfeff ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33bf) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97c) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6b) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  );
}

/**
 * Computes terminal/visual column display width of a kaomoji string.
 */
export function getKaomojiDisplayWidth(str: string): number {
  let width = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (isZeroWidthCodePoint(cp) || COMBINING_MARK_RE.test(ch)) {
      continue;
    }
    width += isWideCodePoint(cp) ? 2 : 1;
  }
  return width;
}

export interface LoadedKaomojiDataset {
  groups: KaomojiGroup[];
  slimEntries: SlimKaomojiEntry[];
  source: 'groups-file' | 'fallback-kaomoji-json';
  totalKaomojiCount: number;
}

let datasetPromise: Promise<LoadedKaomojiDataset> | null = null;

function convertSlimEntriesToGroups(entries: SlimKaomojiEntry[]): KaomojiGroup[] {
  const byCategory = new Map<string, { items: GroupedKaomojiItem[]; tags: Set<string> }>();

  for (const entry of entries) {
    const cat = entry.c || '其他';
    let bucket = byCategory.get(cat);
    if (!bucket) {
      bucket = { items: [], tags: new Set<string>() };
      byCategory.set(cat, bucket);
    }
    bucket.items.push({
      k: entry.k,
      w: getKaomojiDisplayWidth(entry.k),
      f: 1,
    });
    if (entry.t) {
      for (const tag of entry.t.split(/\s+/)) {
        if (tag) bucket.tags.add(tag);
      }
    }
  }

  const groups: KaomojiGroup[] = [];
  for (const [category, bucket] of byCategory.entries()) {
    groups.push({
      id: `fallback-${category}`,
      sourceCategories: [category],
      labelZh: category,
      kind: 'emotion',
      emotion: category,
      intensity: 2,
      actions: [],
      scenesZh: Array.from(bucket.tags),
      examplesZh: [],
      kaomoji: bucket.items,
    });
  }
  return groups;
}

function normalizeGroups(rawGroups: unknown[]): KaomojiGroup[] {
  const normalized: KaomojiGroup[] = [];
  for (let idx = 0; idx < rawGroups.length; idx++) {
    const g = rawGroups[idx] as Record<string, unknown>;
    if (!g || typeof g !== 'object' || !Array.isArray(g.kaomoji)) continue;

    const items: GroupedKaomojiItem[] = [];
    for (const rawItem of g.kaomoji) {
      if (typeof rawItem === 'string') {
        items.push({ k: rawItem, w: getKaomojiDisplayWidth(rawItem), f: 1 });
      } else if (rawItem && typeof rawItem === 'object') {
        const obj = rawItem as Record<string, unknown>;
        const k = String(obj.k ?? '');
        if (!k) continue;
        const w =
          typeof obj.w === 'number' && Number.isFinite(obj.w)
            ? obj.w
            : getKaomojiDisplayWidth(k);
        const f = typeof obj.f === 'number' && Number.isFinite(obj.f) ? obj.f : 1;
        items.push({ k, w, f });
      }
    }

    if (items.length === 0) continue;

    normalized.push({
      id: String(g.id ?? `group-${idx}`),
      sourceCategories: Array.isArray(g.sourceCategories)
        ? g.sourceCategories.map(String)
        : [],
      labelZh: String(g.labelZh ?? g.emotion ?? `群組 ${idx + 1}`),
      kind: String(g.kind ?? 'emotion'),
      emotion: String(g.emotion ?? 'none'),
      intensity:
        typeof g.intensity === 'number' && Number.isFinite(g.intensity)
          ? g.intensity
          : 2,
      actions: Array.isArray(g.actions) ? g.actions.map(String) : [],
      scenesZh: Array.isArray(g.scenesZh) ? g.scenesZh.map(String) : [],
      examplesZh: Array.isArray(g.examplesZh) ? g.examplesZh.map(String) : [],
      kaomoji: items,
    });
  }
  return normalized;
}

export async function loadKaomojiDataset(): Promise<LoadedKaomojiDataset> {
  if (datasetPromise) return datasetPromise;

  datasetPromise = (async () => {
    const slimRes = await fetch('/data/kaomoji.json');
    let slimEntries: SlimKaomojiEntry[] = [];
    if (slimRes.ok && (slimRes.headers.get('content-type') ?? '').includes('json')) {
      slimEntries = (await slimRes.json()) as SlimKaomojiEntry[];
    }

    // Attempt loading public/data/kaomoji-groups.json first; guard against SPA HTML fallback
    try {
      const groupsRes = await fetch('/data/kaomoji-groups.json');
      const contentType = groupsRes.headers.get('content-type') ?? '';
      if (groupsRes.ok && contentType.includes('json')) {
        const parsed = (await groupsRes.json()) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const groups = normalizeGroups(parsed);
          if (groups.length > 0) {
            const uniqueSet = new Set<string>();
            for (const g of groups) {
              for (const item of g.kaomoji) uniqueSet.add(item.k);
            }
            return {
              groups,
              slimEntries,
              source: 'groups-file',
              totalKaomojiCount: uniqueSet.size,
            };
          }
        }
      }
    } catch {
      // Fall back to converting kaomoji.json below
    }

    if (slimEntries.length === 0) {
      throw new Error('無法載入 kaomoji-groups.json 或 kaomoji.json 資料檔');
    }

    const fallbackGroups = convertSlimEntriesToGroups(slimEntries);
    return {
      groups: fallbackGroups,
      slimEntries,
      source: 'fallback-kaomoji-json',
      totalKaomojiCount: slimEntries.length,
    };
  })();

  return datasetPromise;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

interface TaggedKaomojiItem {
  item: GroupedKaomojiItem;
  group: KaomojiGroup;
}

function collectAllowedItems(
  targetGroups: KaomojiGroup[],
  placement: PlacementMode
): TaggedKaomojiItem[] {
  const collected: TaggedKaomojiItem[] = [];
  for (const group of targetGroups) {
    for (const item of group.kaomoji) {
      if (placement === 'inline' && item.w > INLINE_MAX_DISPLAY_WIDTH) {
        continue;
      }
      collected.push({ item, group });
    }
  }
  return collected;
}

/**
 * Picks primary kaomoji + swap candidates from KaomojiGroup[] for a sentence judgment.
 */
export function selectKaomojiForJudgment(
  judgment: SentenceJudgment,
  groups: KaomojiGroup[],
  placement: PlacementMode,
  usedKaomojiCounts: Map<string, number>,
  lastUsedKaomoji: string
): { candidates: KaomojiCandidate[]; chosenKaomoji: string } {
  if (judgment.emotion === 'none') {
    return { candidates: [], chosenKaomoji: '' };
  }

  // Only consider groups with kind === 'emotion' or 'action'
  const eligibleGroups = groups.filter(
    (g) => (g.kind === 'emotion' || g.kind === 'action') && g.kaomoji.length > 0
  );

  let primaryGroups: KaomojiGroup[] = [];
  let primaryIntensity: number = judgment.intensity;

  // 1. If action !== 'none', prioritize groups whose actions include judgment.action
  if (judgment.action !== 'none') {
    const actionMatches = eligibleGroups.filter((g) => g.actions.includes(judgment.action));
    if (actionMatches.length > 0) {
      // Among matching action groups, prefer matching emotion and closest intensity
      const exactEmotionAction = actionMatches.filter((g) => g.emotion === judgment.emotion);
      const pool = exactEmotionAction.length > 0 ? exactEmotionAction : actionMatches;
      const minDiff = Math.min(
        ...pool.map((g) => Math.abs(g.intensity - judgment.intensity))
      );
      primaryGroups = pool.filter(
        (g) => Math.abs(g.intensity - judgment.intensity) === minDiff
      );
      if (primaryGroups.length > 0) {
        primaryIntensity = primaryGroups[0].intensity;
      }
    }
  }

  // 2. Otherwise match emotion with closest intensity
  if (primaryGroups.length === 0) {
    const emotionMatches = eligibleGroups.filter((g) => g.emotion === judgment.emotion);
    if (emotionMatches.length === 0) {
      return { candidates: [], chosenKaomoji: '' };
    }
    const minDiff = Math.min(
      ...emotionMatches.map((g) => Math.abs(g.intensity - judgment.intensity))
    );
    primaryGroups = emotionMatches.filter(
      (g) => Math.abs(g.intensity - judgment.intensity) === minDiff
    );
    if (primaryGroups.length > 0) {
      primaryIntensity = primaryGroups[0].intensity;
    }
  }

  const primaryGroupIds = new Set(primaryGroups.map((g) => g.id));
  let primaryItems = shuffleArray(collectAllowedItems(primaryGroups, placement));

  // Adjacent intensity groups (same emotion, |intensity - primaryIntensity| === 1)
  const adjacentGroups = eligibleGroups.filter(
    (g) =>
      !primaryGroupIds.has(g.id) &&
      g.emotion === judgment.emotion &&
      Math.abs(g.intensity - primaryIntensity) === 1
  );
  const adjacentItems = shuffleArray(collectAllowedItems(adjacentGroups, placement));

  // If inline width <= 24 filtered out every item in primaryGroups, borrow from adjacentItems
  if (primaryItems.length === 0 && adjacentItems.length > 0) {
    primaryItems = adjacentItems;
  }
  if (primaryItems.length === 0) {
    return { candidates: [], chosenKaomoji: '' };
  }

  // Random selection within primary group with anti-repetition penalty
  let bestTagged = primaryItems[0];
  let bestPenalty = Infinity;

  for (const entry of primaryItems) {
    const priorUses = usedKaomojiCounts.get(entry.item.k) ?? 0;
    const consecutivePenalty = entry.item.k === lastUsedKaomoji ? 10 : 0;
    const totalPenalty = priorUses * 5 + consecutivePenalty;
    if (totalPenalty < bestPenalty) {
      bestPenalty = totalPenalty;
      bestTagged = entry;
      if (totalPenalty === 0) break; // primaryItems is already shuffled randomly!
    }
  }

  const seenStrings = new Set<string>();
  const candidates: KaomojiCandidate[] = [];
  let syntheticId = 0;

  const pushCandidate = (tagged: TaggedKaomojiItem, isPrimary: boolean) => {
    if (seenStrings.has(tagged.item.k) || candidates.length >= MAX_SWAP_CANDIDATES) return;
    seenStrings.add(tagged.item.k);
    const intensityBadge = tagged.group.intensity ? `Lv.${tagged.group.intensity}` : '';
    const catLabel =
      tagged.group.labelZh && tagged.group.labelZh !== judgment.emotion
        ? `${tagged.group.labelZh} ${intensityBadge}`.trim()
        : `${judgment.emotion} ${intensityBadge}`.trim();
    candidates.push({
      id: syntheticId++,
      kaomoji: tagged.item.k,
      category: catLabel,
      score: isPrimary ? Number((0.75 + judgment.intensity * 0.08).toFixed(2)) : 0.72,
      width: tagged.item.w,
      intensity: tagged.group.intensity,
      groupId: tagged.group.id,
    });
  };

  // Chosen candidate goes to slot 0, followed by remaining same-group items, then adjacent-intensity items
  pushCandidate(bestTagged, true);
  for (const entry of primaryItems) {
    pushCandidate(entry, true);
  }
  for (const entry of adjacentItems) {
    pushCandidate(entry, false);
  }

  return {
    candidates,
    chosenKaomoji: bestTagged.item.k,
  };
}

/**
 * Determines which sentence segment indices pass the intensity-based concentration filter.
 * Rules:
 * - emotion === 'none' never passes
 * - 30%: only intensity === 3
 * - 60%: intensity >= 2
 * - 100%: all non-none (intensity >= 1)
 * - Intermediate values interpolate monotonically by intensity high -> low.
 */
export function selectSegmentIndicesByConcentration(
  rawSegments: RawSegment[],
  judgmentsBySegIdx: Map<number, SentenceJudgment>,
  concentration: number
): Set<number> {
  const c = Math.max(0, Math.min(100, concentration));
  const selected = new Set<number>();
  if (c <= 0) return selected;

  const bucket3: number[] = [];
  const bucket2: number[] = [];
  const bucket1: number[] = [];

  for (const seg of rawSegments) {
    if (!seg.eligible) continue;
    const j = judgmentsBySegIdx.get(seg.index);
    if (!j || j.emotion === 'none') continue;
    if (j.intensity >= 3) bucket3.push(seg.index);
    else if (j.intensity === 2) bucket2.push(seg.index);
    else bucket1.push(seg.index);
  }

  if (c <= 30) {
    const keep3 = c === 30 ? bucket3.length : Math.ceil(bucket3.length * (c / 30));
    for (let i = 0; i < keep3 && i < bucket3.length; i++) {
      selected.add(bucket3[i]);
    }
    return selected;
  }

  // c > 30: keep all intensity 3
  for (const idx of bucket3) selected.add(idx);

  if (c <= 60) {
    const keep2 =
      c === 60 ? bucket2.length : Math.round(bucket2.length * ((c - 30) / 30));
    for (let i = 0; i < keep2 && i < bucket2.length; i++) {
      selected.add(bucket2[i]);
    }
    return selected;
  }

  // c > 60: keep all intensity 2
  for (const idx of bucket2) selected.add(idx);

  const keep1 =
    c >= 100 ? bucket1.length : Math.round(bucket1.length * ((c - 60) / 40));
  for (let i = 0; i < keep1 && i < bucket1.length; i++) {
    selected.add(bucket1[i]);
  }

  return selected;
}

/**
 * Builds ConvertedSegment[] from sentence judgments, concentration, and placement.
 */
export function buildConversionFromJudgments(
  rawSegments: RawSegment[],
  judgmentsBySegIdx: Map<number, SentenceJudgment>,
  groups: KaomojiGroup[],
  concentration: number,
  placement: PlacementMode,
  backendUsed: ActiveBackend,
  elapsedMs: number,
  fallbackCount = 0
): ConversionResult {
  const activeIndices = selectSegmentIndicesByConcentration(
    rawSegments,
    judgmentsBySegIdx,
    concentration
  );

  const usedKaomojiCounts = new Map<string, number>();
  let lastUsedKaomoji = '';
  let insertedCount = 0;
  let eligibleCount = 0;

  const converted: ConvertedSegment[] = rawSegments.map((seg) => {
    if (seg.eligible) eligibleCount++;
    const judgment = judgmentsBySegIdx.get(seg.index);

    if (!seg.eligible || !judgment || judgment.emotion === 'none') {
      return {
        index: seg.index,
        type: seg.type,
        text: seg.text,
        eligible: seg.eligible,
        candidates: [],
        selectedCandidateIdx: -1,
        bestScore: 0,
        judgment,
      };
    }

    const { candidates, chosenKaomoji } = selectKaomojiForJudgment(
      judgment,
      groups,
      placement,
      usedKaomojiCounts,
      lastUsedKaomoji
    );

    const isInserted = activeIndices.has(seg.index) && candidates.length > 0;
    if (isInserted && chosenKaomoji) {
      usedKaomojiCounts.set(
        chosenKaomoji,
        (usedKaomojiCounts.get(chosenKaomoji) ?? 0) + 1
      );
      lastUsedKaomoji = chosenKaomoji;
      insertedCount++;
    }

    return {
      index: seg.index,
      type: seg.type,
      text: seg.text,
      eligible: seg.eligible,
      candidates,
      selectedCandidateIdx: isInserted ? 0 : -1,
      bestScore: candidates[0]?.score ?? 0,
      judgment,
    };
  });

  return {
    segments: converted,
    backendUsed,
    elapsedMs,
    insertedCount,
    eligibleCount,
    fallbackCount,
  };
}
