export const EMOTION_LABELS = [
  '開心',
  '無奈',
  '生氣',
  '崩潰',
  '吐槽',
  '撒嬌',
  '驚訝',
  '想睡',
  '裝可愛',
  '道歉',
] as const;

export type EmotionLabel = (typeof EMOTION_LABELS)[number];

export const LLM_EMOTIONS = [...EMOTION_LABELS, 'none'] as const;
export type LlmEmotion = (typeof LLM_EMOTIONS)[number];

export const LLM_ACTIONS = [
  '翻桌',
  '灑花',
  '下跪',
  '鞠躬',
  '逃跑',
  '揮手',
  '擁抱',
  '睡覺',
  '哭',
  '大笑',
  '攤手',
  '指人',
  '吃東西',
  '喝茶',
  '跳舞',
  '歡呼',
  '躲起來',
  '戳',
  '發抖',
  '暈倒',
  '揮拳',
  '親親',
  'none',
] as const;

export type LlmAction = (typeof LLM_ACTIONS)[number];

export type ConversionMode = 'keyword' | 'llm' | 'legacy-vector';
export type ActiveBackend = 'keyword' | 'llm-webgpu' | 'legacy-wasm';

export type EnginePhase =
  | 'initializing'
  | 'keyword-ready'
  | 'downloading-model'
  | 'model-ready'
  | 'error';

export interface EngineStatus {
  phase: EnginePhase;
  backend: ActiveBackend;
  progress: number; // 0..100
  message: string;
  indexCount: number;
}

export type EraStyle = 'wretch' | 'ptt' | 'clean';
export type PlacementMode = 'inline' | 'newline';
export type PreviewSkin = 'modern-dark' | 'bbs-green' | 'bbs-gray';

export interface SlimKaomojiEntry {
  id: number;
  k: string; // kaomoji text
  c: string; // category
  t: string; // space-separated tags
}

export interface GroupedKaomojiItem {
  k: string;
  w: number;
  f: number;
}

export interface KaomojiGroup {
  id: string;
  sourceCategories: string[];
  labelZh: string;
  kind: 'emotion' | 'action' | string;
  emotion: LlmEmotion | string;
  intensity: number; // 1 | 2 | 3
  actions: string[];
  scenesZh: string[];
  examplesZh: string[];
  kaomoji: GroupedKaomojiItem[];
}

export interface SentenceJudgment {
  i: number;
  emotion: LlmEmotion;
  intensity: 1 | 2 | 3;
  action: LlmAction;
  sarcasm: boolean;
  fallbackUsed?: boolean;
}

export interface KaomojiCandidate {
  id: number;
  kaomoji: string;
  category: string;
  score: number; // 0..1 similarity or intensity indicator
  width?: number;
  intensity?: number;
  groupId?: string;
}

export interface ConvertedSegment {
  index: number;
  type: 'clause' | 'break';
  text: string;
  eligible: boolean;
  /** All candidates for this clause (before inline width / concentration filter) */
  candidates: KaomojiCandidate[];
  /** Index inside `candidates` currently selected (-1 = hidden/not inserted) */
  selectedCandidateIdx: number;
  /** Score or normalized intensity used for telemetry */
  bestScore: number;
  /** Structured judgment from LLM or Keyword engine */
  judgment?: SentenceJudgment;
  /** Whether user manually picked or removed kaomoji on this segment */
  userOverridden?: boolean;
}

export interface ConversionResult {
  segments: ConvertedSegment[];
  backendUsed: ActiveBackend;
  elapsedMs: number;
  insertedCount: number;
  eligibleCount: number;
  fallbackCount?: number;
}

export interface PttMetaOptions {
  showHeader: boolean;
  showSignature: boolean;
  author: string;
  board: string;
  title: string;
}

export interface FormatOptions {
  era: EraStyle;
  placement: PlacementMode;
  pttMeta: PttMetaOptions;
}

export type FormattedPart =
  | { kind: 'text'; text: string; tone?: 'normal' | 'header' | 'divider' | 'signature' }
  | {
      kind: 'kaomoji';
      segmentIndex: number;
      kaomoji: string;
      category: string;
      score: number;
      candidates: KaomojiCandidate[];
      selectedCandidateIdx: number;
    };

export interface FormattedOutput {
  parts: FormattedPart[];
  plainText: string;
}

export type WorkerInboundMessage =
  | { type: 'INIT_INDEX' }
  | { type: 'INIT_LEGACY_VECTOR' }
  | {
      type: 'CONVERT_LEGACY_VECTOR';
      requestId: number;
      text: string;
      concentration: number;
      placement: PlacementMode;
    }
  | {
      type: 'EVAL_LEGACY_VECTOR';
      requestId: number;
      sentence: string;
    };

export type WorkerOutboundMessage =
  | { type: 'STATUS'; status: EngineStatus }
  | { type: 'CONVERT_RESULT'; requestId: number; result: ConversionResult }
  | {
      type: 'EVAL_RESULT';
      requestId: number;
      emotion: LlmEmotion;
      kaomoji: string;
      score: number;
      elapsedMs: number;
    }
  | { type: 'CONVERT_ERROR'; requestId: number; error: string };
