import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  Copy,
  Cpu,
  Download,
  FlaskConical,
  Monitor,
  Sparkles,
  Terminal,
  Wand2,
  Zap,
} from 'lucide-react';
import { CandidatePopover, type PopoverAnchorState } from './components/CandidatePopover';
import { EvalPage } from './components/EvalPage';
import { LivePage } from './components/LivePage';
import {
  checkWebGPUSupport,
  DEFAULT_LLM_MODEL_ID,
  getModelOptionById,
  LLM_MODEL_OPTIONS,
} from './constants/llmModels';
import { SAMPLE_ARTICLES } from './data/samples';
import type {
  ActiveBackend,
  ConversionMode,
  ConvertedSegment,
  EngineStatus,
  EraStyle,
  PlacementMode,
  PreviewSkin,
  PttMetaOptions,
  SentenceJudgment,
} from './types/kaomoji';
import { formatConvertedArticle } from './utils/bbsFormatter';
import {
  buildConversionFromJudgments,
  loadKaomojiDataset,
  type LoadedKaomojiDataset,
} from './utils/kaomojiGroups';
import { judgeSentenceByKeywords } from './utils/keywordMatcher';
import { legacyVectorClient } from './utils/legacyVectorClient';
import { llmEngineManager } from './utils/llmJudge';
import { segmentArticle, type RawSegment } from './utils/segmenter';

const CONCENTRATION_PRESETS = [
  { label: '微糖 30%', value: 30 },
  { label: '半糖 60%', value: 60 },
  { label: '全糖 100%', value: 100 },
] as const;

const ERA_OPTIONS: Array<{ id: EraStyle; label: string; desc: string }> = [
  { id: 'wretch', label: '無名小站 / 奇摩家族', desc: '全形縮排・波浪號・星心分隔線' },
  { id: 'ptt', label: 'PTT / BBS 鄉民風', desc: '文章標頭・簽名檔・俐落斷行' },
  { id: 'clean', label: '純淨顏文字', desc: '保留原文，適合 Threads / IG / LINE' },
];

const SKIN_OPTIONS: Array<{ id: PreviewSkin; label: string }> = [
  { id: 'modern-dark', label: '現代深色' },
  { id: 'bbs-green', label: 'BBS 黑底綠字' },
  { id: 'bbs-gray', label: 'BBS 灰底白字' },
];

interface CachedJudgmentBatch {
  text: string;
  backendUsed: ActiveBackend;
  rawSegments: RawSegment[];
  judgmentsBySegIdx: Map<number, SentenceJudgment>;
  elapsedMs: number;
  fallbackCount: number;
}

export default function App() {
  const [routePath, setRoutePath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => setRoutePath(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
      setRoutePath(path);
    }
  }, []);

  if (routePath === '/eval' || routePath === '/eval/') {
    return <EvalPage onNavigateHome={() => navigateTo('/')} />;
  }

  if (routePath === '/live' || routePath === '/live/') {
    return <LivePage onNavigateHome={() => navigateTo('/')} />;
  }

  return (
    <ConverterWorkspace
      onNavigateEval={() => navigateTo('/eval')}
      onNavigateLive={() => navigateTo('/live')}
    />
  );
}

function ConverterWorkspace({
  onNavigateEval,
  onNavigateLive,
}: {
  onNavigateEval: () => void;
  onNavigateLive: () => void;
}) {

  const [inputText, setInputText] = useState<string>(SAMPLE_ARTICLES[0].text);
  const [concentration, setConcentration] = useState<number>(60);
  const [era, setEra] = useState<EraStyle>('ptt');
  const [placement, setPlacement] = useState<PlacementMode>('inline');
  const [skin, setSkin] = useState<PreviewSkin>('bbs-green');

  const [mode, setMode] = useState<ConversionMode>('keyword');
  const [selectedModelId, setSelectedModelId] = useState<string>(DEFAULT_LLM_MODEL_ID);
  const [isModelCached, setIsModelCached] = useState<boolean>(false);

  const [webgpuSupport, setWebgpuSupport] = useState<{
    checked: boolean;
    supported: boolean;
    reason?: string;
  }>({ checked: false, supported: true });

  const [llmLoading, setLlmLoading] = useState<{
    loading: boolean;
    progress: number;
    text: string;
  }>({ loading: false, progress: 0, text: '' });
  const [llmErrorReason, setLlmErrorReason] = useState<string | null>(null);
  const [loadedLlmModelId, setLoadedLlmModelId] = useState<string | null>(() =>
    llmEngineManager.getLoadedModelId()
  );

  const [legacyStatus, setLegacyStatus] = useState<EngineStatus | null>(() =>
    legacyVectorClient.getStatus()
  );

  const [datasetInfo, setDatasetInfo] = useState<{
    count: number;
    source: 'groups-file' | 'fallback-kaomoji-json';
  } | null>(null);

  const [pttMeta, setPttMeta] = useState<PttMetaOptions>({
    showHeader: true,
    showSignature: true,
    author: 'kaomojiKing',
    board: SAMPLE_ARTICLES[0].board,
    title: SAMPLE_ARTICLES[0].title,
  });

  const [segments, setSegments] = useState<ConvertedSegment[]>([]);
  const [lastMeta, setLastMeta] = useState<{
    backendUsed: ActiveBackend;
    elapsedMs: number;
    insertedCount: number;
    eligibleCount: number;
    fallbackCount?: number;
  } | null>(null);
  const [isConverting, setIsConverting] = useState<boolean>(false);
  const [convertProgressText, setConvertProgressText] = useState<string | null>(null);
  const [popoverAnchor, setPopoverAnchor] = useState<PopoverAnchorState | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedRecently, setCopiedRecently] = useState<boolean>(false);

  const datasetRef = useRef<LoadedKaomojiDataset | null>(null);
  const cachedJudgmentRef = useRef<CachedJudgmentBatch | null>(null);
  const convertSeqRef = useRef<number>(0);

  const selectedModelOption = getModelOptionById(selectedModelId);
  const isSelectedLlmLoaded = loadedLlmModelId === selectedModelId && llmEngineManager.isReady(selectedModelId);

  // Subscribe to legacy vector worker status
  useEffect(() => {
    return legacyVectorClient.subscribeStatus(setLegacyStatus);
  }, []);

  // Check browser cache hint for selected model (does NOT download anything!)
  useEffect(() => {
    let active = true;
    llmEngineManager.checkCached(selectedModelId).then((cached) => {
      if (active) setIsModelCached(cached);
    });
    return () => {
      active = false;
    };
  }, [selectedModelId, loadedLlmModelId]);

  const runConversion = useCallback(
    async (
      targetText: string,
      targetMode: ConversionMode,
      conc: number,
      place: PlacementMode
    ) => {
      if (!targetText.trim()) {
        setSegments([]);
        setLastMeta(null);
        setPopoverAnchor(null);
        cachedJudgmentRef.current = null;
        return;
      }

      const seq = ++convertSeqRef.current;
      setIsConverting(true);
      setConvertProgressText(null);

      try {
        const dataset = datasetRef.current ?? (await loadKaomojiDataset());
        datasetRef.current = dataset;

        if (targetMode === 'legacy-vector') {
          const result = await legacyVectorClient.convertArticle(targetText, conc, place);
          if (seq !== convertSeqRef.current) return;
          cachedJudgmentRef.current = null;
          setSegments(result.segments);
          setLastMeta({
            backendUsed: result.backendUsed,
            elapsedMs: result.elapsedMs,
            insertedCount: result.insertedCount,
            eligibleCount: result.eligibleCount,
          });
          setPopoverAnchor(null);
          return;
        }

        const t0 = performance.now();
        const rawSegments = segmentArticle(targetText);

        if (targetMode === 'llm' && llmEngineManager.isReady()) {
          const { judgmentsBySegIdx, fallbackCount } =
            await llmEngineManager.judgeArticleSegments(
              rawSegments,
              dataset.slimEntries,
              (done, total) => {
                if (total > 12) {
                  setConvertProgressText(`AI 批次判讀中 (${done}/${total} 句)...`);
                }
              }
            );
          if (seq !== convertSeqRef.current) return;

          const elapsedMs = Math.round(performance.now() - t0);
          cachedJudgmentRef.current = {
            text: targetText,
            backendUsed: 'llm-webgpu',
            rawSegments,
            judgmentsBySegIdx,
            elapsedMs,
            fallbackCount,
          };

          const built = buildConversionFromJudgments(
            rawSegments,
            judgmentsBySegIdx,
            dataset.groups,
            conc,
            place,
            'llm-webgpu',
            elapsedMs,
            fallbackCount
          );
          setSegments(built.segments);
          setLastMeta({
            backendUsed: built.backendUsed,
            elapsedMs: built.elapsedMs,
            insertedCount: built.insertedCount,
            eligibleCount: built.eligibleCount,
            fallbackCount: built.fallbackCount,
          });
          setPopoverAnchor(null);
          return;
        }

        // Default / Fallback: Keyword Mode (instant, zero download)
        const judgmentsBySegIdx = new Map<number, SentenceJudgment>();
        let num = 1;
        for (const seg of rawSegments) {
          if (!seg.eligible) continue;
          const j = judgeSentenceByKeywords(num++, seg.text, seg.queryText, dataset.slimEntries);
          judgmentsBySegIdx.set(seg.index, j);
        }

        if (seq !== convertSeqRef.current) return;
        const elapsedMs = Math.max(1, Math.round(performance.now() - t0));

        cachedJudgmentRef.current = {
          text: targetText,
          backendUsed: 'keyword',
          rawSegments,
          judgmentsBySegIdx,
          elapsedMs,
          fallbackCount: 0,
        };

        const built = buildConversionFromJudgments(
          rawSegments,
          judgmentsBySegIdx,
          dataset.groups,
          conc,
          place,
          'keyword',
          elapsedMs,
          0
        );
        setSegments(built.segments);
        setLastMeta({
          backendUsed: built.backendUsed,
          elapsedMs: built.elapsedMs,
          insertedCount: built.insertedCount,
          eligibleCount: built.eligibleCount,
        });
        setPopoverAnchor(null);
      } catch (err) {
        if (seq !== convertSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setToastMessage(`轉換失敗：${msg}`);
      } finally {
        if (seq === convertSeqRef.current) {
          setIsConverting(false);
          setConvertProgressText(null);
        }
      }
    },
    []
  );

  // Startup: check WebGPU (no model download!) + load kaomoji groups + run initial Keyword conversion
  useEffect(() => {
    let mounted = true;

    checkWebGPUSupport().then((res) => {
      if (mounted) {
        setWebgpuSupport({ checked: true, supported: res.supported, reason: res.reason });
      }
    });

    loadKaomojiDataset()
      .then((ds) => {
        if (!mounted) return;
        datasetRef.current = ds;
        setDatasetInfo({ count: ds.totalKaomojiCount, source: ds.source });
        const activeMode: ConversionMode = llmEngineManager.isReady() ? 'llm' : 'keyword';
        if (activeMode === 'llm') {
          setMode('llm');
          setLoadedLlmModelId(llmEngineManager.getLoadedModelId());
        }
        void runConversion(SAMPLE_ARTICLES[0].text, activeMode, 60, 'inline');
      })
      .catch((err) => {
        if (mounted) {
          setToastMessage(`資料載入失敗：${err instanceof Error ? err.message : String(err)}`);
        }
      });

    return () => {
      mounted = false;
    };
  }, [runConversion]);

  // Re-apply concentration or inline width <= 24 filter in 0ms when judgments are already cached!
  const applyCachedOrConvert = useCallback(
    (nextConc: number, nextPlacement: PlacementMode) => {
      const cached = cachedJudgmentRef.current;
      const ds = datasetRef.current;
      if (
        cached &&
        ds &&
        cached.text === inputText &&
        ((mode === 'keyword' && cached.backendUsed === 'keyword') ||
          (mode === 'llm' && cached.backendUsed === 'llm-webgpu'))
      ) {
        const built = buildConversionFromJudgments(
          cached.rawSegments,
          cached.judgmentsBySegIdx,
          ds.groups,
          nextConc,
          nextPlacement,
          cached.backendUsed,
          cached.elapsedMs,
          cached.fallbackCount
        );
        setSegments(built.segments);
        setLastMeta({
          backendUsed: built.backendUsed,
          elapsedMs: built.elapsedMs,
          insertedCount: built.insertedCount,
          eligibleCount: built.eligibleCount,
          fallbackCount: built.fallbackCount,
        });
        setPopoverAnchor(null);
        return;
      }
      void runConversion(inputText, mode, nextConc, nextPlacement);
    },
    [inputText, mode, runConversion]
  );

  // User explicitly clicks "啟用 AI 判讀" to download & initialize WebLLM
  const handleEnableLlm = async () => {
    setLlmErrorReason(null);
    const gpu = await checkWebGPUSupport();
    setWebgpuSupport({ checked: true, supported: gpu.supported, reason: gpu.reason });

    if (!gpu.supported) {
      setMode('keyword');
      setLlmErrorReason(gpu.reason ?? '不支援 WebGPU，已停留在關鍵字模式。');
      return;
    }

    setLlmLoading({
      loading: true,
      progress: 1,
      text: `準備下載並初始化 ${selectedModelOption.shortLabel}...`,
    });

    try {
      await llmEngineManager.loadModel(selectedModelId, (rep) => {
        setLlmLoading({
          loading: true,
          progress: rep.progress,
          text: rep.text,
        });
      });
      setLoadedLlmModelId(selectedModelId);
      setIsModelCached(true);
      setLlmLoading({ loading: false, progress: 100, text: 'AI 判讀就緒' });
      setMode('llm');
      setToastMessage(`${selectedModelOption.shortLabel} 已載入完成，正在為文章進行 AI 判讀！`);
      await runConversion(inputText, 'llm', concentration, placement);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setLlmLoading({ loading: false, progress: 0, text: '' });
      setMode('keyword');
      setLlmErrorReason(`模型載入失敗（${detail}），已自動停留在關鍵字模式。`);
      void runConversion(inputText, 'keyword', concentration, placement);
    }
  };

  const handleSelectMode = (nextMode: ConversionMode) => {
    setMode(nextMode);
    if (nextMode === 'keyword') {
      void runConversion(inputText, 'keyword', concentration, placement);
    } else if (nextMode === 'legacy-vector') {
      legacyVectorClient.initModel();
      void runConversion(inputText, 'legacy-vector', concentration, placement);
    } else if (nextMode === 'llm') {
      if (llmEngineManager.isReady(selectedModelId)) {
        void runConversion(inputText, 'llm', concentration, placement);
      }
    }
  };

  // Auto-dismiss toast notification
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const formatted = useMemo(
    () =>
      formatConvertedArticle(segments, {
        era,
        placement,
        pttMeta,
      }),
    [segments, era, placement, pttMeta]
  );

  const handleSelectCandidate = useCallback((segmentIndex: number, candidateIdx: number) => {
    setSegments((prev) =>
      prev.map((seg) =>
        seg.index === segmentIndex
          ? { ...seg, selectedCandidateIdx: candidateIdx, userOverridden: true }
          : seg
      )
    );
  }, []);

  const handleCycleNext = useCallback((segmentIndex: number) => {
    setSegments((prev) =>
      prev.map((seg) => {
        if (seg.index !== segmentIndex || seg.candidates.length === 0) return seg;
        const nextIdx = (seg.selectedCandidateIdx + 1) % seg.candidates.length;
        return { ...seg, selectedCandidateIdx: nextIdx, userOverridden: true };
      })
    );
  }, []);

  const handleRemoveKaomoji = useCallback((segmentIndex: number) => {
    setSegments((prev) =>
      prev.map((seg) =>
        seg.index === segmentIndex
          ? { ...seg, selectedCandidateIdx: -1, userOverridden: true }
          : seg
      )
    );
  }, []);

  const handleCopyPlainText = async () => {
    if (!formatted.plainText) return;
    try {
      await navigator.clipboard.writeText(formatted.plainText);
      setCopiedRecently(true);
      setToastMessage('已複製純文字到剪貼簿！');
      window.setTimeout(() => setCopiedRecently(false), 1800);
    } catch {
      setToastMessage('無法存取剪貼簿，請手動全選複製');
    }
  };

  const handleLoadSample = (sample: (typeof SAMPLE_ARTICLES)[number]) => {
    setInputText(sample.text);
    setPttMeta((prev) => ({
      ...prev,
      board: sample.board,
      title: sample.title,
    }));
    const effectiveMode: ConversionMode =
      mode === 'llm' && !llmEngineManager.isReady() ? 'keyword' : mode;
    void runConversion(sample.text, effectiveMode, concentration, placement);
  };

  // Top navbar status indicator
  const statusIndicator = (() => {
    if (llmLoading.loading) {
      return {
        dot: 'bg-sky-400 animate-pulse',
        border: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
        text: `下載 AI 模型 ${llmLoading.progress}%`,
        progress: llmLoading.progress,
      };
    }
    if (mode === 'llm' && loadedLlmModelId) {
      const loadedOpt = getModelOptionById(loadedLlmModelId);
      return {
        dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]',
        border: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
        text: `AI 判讀就緒（${loadedOpt.shortLabel}・WebGPU）`,
        progress: null,
      };
    }
    if (mode === 'legacy-vector') {
      if (legacyStatus?.phase === 'downloading-model') {
        return {
          dot: 'bg-sky-400 animate-pulse',
          border: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
          text: legacyStatus.message,
          progress: legacyStatus.progress,
        };
      }
      if (legacyStatus?.phase === 'model-ready') {
        return {
          dot: 'bg-indigo-400',
          border: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200',
          text: '舊版向量模式（WASM）',
          progress: null,
        };
      }
    }
    return {
      dot: 'bg-amber-400',
      border: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
      text: '關鍵字模式就緒（免下載）',
      progress: null,
    };
  })();

  const skinStyles = (() => {
    if (skin === 'bbs-green') {
      return {
        container: 'bg-[#040905] border-emerald-900/70 text-[#4ade80] bbs-green-glow',
        headerTone: 'text-cyan-300',
        dividerTone: 'text-emerald-600',
        signatureTone: 'text-emerald-500/80',
        kaomojiBtn:
          'border-emerald-500/45 bg-emerald-500/15 text-amber-300 hover:bg-emerald-500/30 hover:border-amber-300/70',
        scanlines: true,
      };
    }
    if (skin === 'bbs-gray') {
      return {
        container: 'bg-[#2f3338] border-zinc-500/60 text-zinc-100',
        headerTone: 'text-sky-300',
        dividerTone: 'text-zinc-400',
        signatureTone: 'text-zinc-300/80',
        kaomojiBtn:
          'border-zinc-400/50 bg-zinc-700/80 text-yellow-200 hover:bg-zinc-600 hover:border-yellow-200/70',
        scanlines: true,
      };
    }
    return {
      container: 'bg-zinc-900/90 border-zinc-800 text-zinc-100',
      headerTone: 'text-sky-400',
      dividerTone: 'text-zinc-500',
      signatureTone: 'text-zinc-400',
      kaomojiBtn:
        'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/25 hover:border-emerald-400/70',
      scanlines: false,
    };
  })();

  const activeKaomojiCount = useMemo(
    () =>
      segments.filter(
        (s) => s.selectedCandidateIdx >= 0 && s.selectedCandidateIdx < s.candidates.length
      ).length,
    [segments]
  );

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-zinc-100 sm:text-lg">
                  復古 BBS 顏文字文章轉換器
                </h1>
                <span className="hidden rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-bbs text-[10px] text-zinc-400 sm:inline-block">
                  BROWSER WebLLM
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                瀏覽器本地 Qwen3.5 語境判讀（否定・反話・無情緒字事件）× 復古排版
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {datasetInfo && (
              <span className="hidden rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-bbs text-[11px] text-zinc-400 lg:inline-flex">
                顏文字庫 {datasetInfo.count.toLocaleString()} 筆
              </span>
            )}

            <a
              href="/eval"
              onClick={(e) => {
                e.preventDefault();
                onNavigateEval();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/40 hover:bg-zinc-800 hover:text-emerald-200"
            >
              <FlaskConical className="h-3.5 w-3.5 text-emerald-400" />
              準確度檢查 (/eval)
            </a>

            <a
              href="/live"
              onClick={(e) => {
                e.preventDefault();
                onNavigateLive();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-sky-500/40 hover:bg-zinc-800 hover:text-sky-200"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-400" />
              即時輸入 (/live)
            </a>

            <div
              className={`relative flex items-center gap-2 overflow-hidden rounded-full border px-3 py-1.5 text-xs font-medium ${statusIndicator.border}`}
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusIndicator.dot}`} />
              <span className="truncate">{statusIndicator.text}</span>
              {statusIndicator.progress !== null && (
                <div
                  className="absolute bottom-0 left-0 h-0.5 bg-sky-400 transition-all duration-300"
                  style={{ width: `${statusIndicator.progress}%` }}
                />
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Dual-Column Workspace */}
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:py-6">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* LEFT COLUMN: Input + AI Mode + Controls */}
          <section className="flex flex-col gap-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-4 sm:p-5 lg:col-span-6">
            {/* Engine Mode + On-Demand WebLLM Download Card */}
            <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/75 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Brain className="h-4 w-4 text-emerald-400" />
                  判讀引擎模式
                </div>
                <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => handleSelectMode('keyword')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      mode === 'keyword'
                        ? 'bg-zinc-800 text-amber-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    關鍵字模式
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectMode('llm')}
                    disabled={!webgpuSupport.supported}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      mode === 'llm'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    AI 判讀 (LLM)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectMode('legacy-vector')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      mode === 'legacy-vector'
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    舊版向量模式
                  </button>
                </div>
              </div>

              {/* LLM Model Dropdown & Explicit Download Trigger */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <select
                  aria-label="選擇 AI 判讀模型"
                  value={selectedModelId}
                  disabled={llmLoading.loading}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
                >
                  {LLM_MODEL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}｜下載 {opt.downloadText}・{opt.vramText}
                    </option>
                  ))}
                </select>

                {isSelectedLlmLoaded ? (
                  <button
                    type="button"
                    onClick={() => handleSelectMode('llm')}
                    className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      mode === 'llm'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    {mode === 'llm' ? 'AI 判讀啟用中' : '切換至已載入 AI'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!webgpuSupport.supported || llmLoading.loading}
                    onClick={handleEnableLlm}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-500/90 px-3.5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {llmLoading.loading
                      ? `下載載入中 ${llmLoading.progress}%`
                      : isModelCached
                        ? `啟用 AI 判讀（已快取・約 ${selectedModelOption.downloadGB} GB）`
                        : `啟用 AI 判讀（需下載約 ${selectedModelOption.downloadGB} GB）`}
                  </button>
                )}
              </div>

              {/* Download Progress Bar */}
              {llmLoading.loading && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] text-sky-300">
                    <span className="truncate pr-2">{llmLoading.text}</span>
                    <span className="font-bbs shrink-0">{llmLoading.progress}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-sky-400 transition-all duration-200"
                      style={{ width: `${llmLoading.progress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* WebGPU Unavailable or Download Error Notice */}
              {((webgpuSupport.checked && !webgpuSupport.supported) || llmErrorReason) && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{llmErrorReason ?? webgpuSupport.reason}</span>
                </div>
              )}

              {mode === 'legacy-vector' && (
                <div className="text-[11px] text-indigo-300/90">
                  目前使用舊版向量模式（multilingual-e5-small・固定以 WASM 執行，避免 WebGPU q8 向量偏移）。
                </div>
              )}
            </div>

            {/* Article Input Header & Samples */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-200">原始文章輸入</h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500">試用範本：</span>
                {SAMPLE_ARTICLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleLoadSample(sample)}
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              rows={8}
              placeholder="貼上或輸入一段現代文章，例如你的日常吐槽、心得日記、心情抒發..."
              className="w-full resize-y rounded-xl border border-zinc-800 bg-zinc-950/90 p-3.5 text-sm leading-relaxed text-zinc-100 placeholder-zinc-600 transition focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
            />

            {/* Concentration Control (Intensity-driven) */}
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="concentration-slider"
                  className="text-xs font-semibold text-zinc-300"
                >
                  顏文字濃度：<span className="font-bbs text-emerald-400">{concentration}%</span>
                </label>
                <div className="flex items-center gap-1.5">
                  {CONCENTRATION_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => {
                        setConcentration(preset.value);
                        applyCachedOrConvert(preset.value, placement);
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                        concentration === preset.value
                          ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50'
                          : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                id="concentration-slider"
                type="range"
                min={0}
                max={100}
                step={5}
                value={concentration}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConcentration(val);
                  if (mode !== 'legacy-vector') {
                    applyCachedOrConvert(val, placement);
                  }
                }}
                onMouseUp={() => {
                  if (mode === 'legacy-vector') {
                    applyCachedOrConvert(concentration, placement);
                  }
                }}
                onTouchEnd={() => {
                  if (mode === 'legacy-vector') {
                    applyCachedOrConvert(concentration, placement);
                  }
                }}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-emerald-400"
              />
              <div className="mt-1.5 flex justify-between text-[10px] text-zinc-500">
                <span>0% 不插入</span>
                <span>30% 只留強情緒 (Lv.3)</span>
                <span>60% 留中高 (Lv.2+)</span>
                <span>100% 有情緒全留</span>
              </div>
            </div>

            {/* Era Style Switcher */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-300">時代排版風格（即時切換）</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ERA_OPTIONS.map((opt) => {
                  const active = era === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEra(opt.id)}
                      className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                        active
                          ? 'border-emerald-500/60 bg-emerald-500/12 text-emerald-100'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900'
                      }`}
                    >
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span className="mt-0.5 text-[10px] text-zinc-400">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional PTT Metadata Controls */}
            {era === 'ptt' && (
              <div className="space-y-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-300">BBS 文章標頭與簽名檔設定</span>
                  <div className="flex items-center gap-3 text-xs text-zinc-300">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={pttMeta.showHeader}
                        onChange={(e) =>
                          setPttMeta((prev) => ({ ...prev, showHeader: e.target.checked }))
                        }
                        className="accent-emerald-400"
                      />
                      顯示標頭
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={pttMeta.showSignature}
                        onChange={(e) =>
                          setPttMeta((prev) => ({ ...prev, showSignature: e.target.checked }))
                        }
                        className="accent-emerald-400"
                      />
                      底部簽名檔
                    </label>
                  </div>
                </div>
                {pttMeta.showHeader && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={pttMeta.author}
                      onChange={(e) =>
                        setPttMeta((prev) => ({ ...prev, author: e.target.value }))
                      }
                      placeholder="作者 ID"
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-bbs text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={pttMeta.board}
                      onChange={(e) =>
                        setPttMeta((prev) => ({ ...prev, board: e.target.value }))
                      }
                      placeholder="看板 (如 Gossiping)"
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-bbs text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={pttMeta.title}
                      onChange={(e) =>
                        setPttMeta((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder="文章標題"
                      className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none sm:col-span-1"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Placement + Convert Action Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">插入位置：</span>
                <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPlacement('inline');
                      applyCachedOrConvert(concentration, 'inline');
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      placement === 'inline'
                        ? 'bg-zinc-800 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                    title="句尾模式會自動排除寬度超過 24 的超寬顏文字"
                  >
                    句尾（限寬 ≤24）
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlacement('newline');
                      applyCachedOrConvert(concentration, 'newline');
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      placement === 'newline'
                        ? 'bg-zinc-800 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    獨立一行
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const effectiveMode: ConversionMode =
                    mode === 'llm' && !llmEngineManager.isReady() ? 'keyword' : mode;
                  void runConversion(inputText, effectiveMode, concentration, placement);
                }}
                disabled={isConverting || !inputText.trim()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-initial"
              >
                <Wand2 className="h-4 w-4" />
                {isConverting ? convertProgressText ?? '分析轉換中...' : '立即轉換文章'}
              </button>
            </div>
          </section>

          {/* RIGHT COLUMN: Retro Preview Output */}
          <section className="flex flex-col gap-3 rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-4 sm:p-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-200">復古預覽輸出</h2>
                <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 text-[10px] text-zinc-400">
                  點擊顏文字可換一組
                </span>
              </div>

              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
                {SKIN_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSkin(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      skin === opt.id
                        ? 'bg-zinc-800 text-emerald-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`relative min-h-[420px] flex-1 overflow-hidden rounded-xl border p-4 transition-colors sm:p-5 ${skinStyles.container}`}
            >
              {skinStyles.scanlines && (
                <div className="bbs-scanlines pointer-events-none absolute inset-0 opacity-45" />
              )}

              <div className="relative z-10 font-bbs text-[13.5px] leading-7 whitespace-pre-wrap break-words sm:text-sm">
                {formatted.parts.length === 0 ? (
                  <div className="flex h-64 flex-col items-center justify-center text-center text-xs opacity-60">
                    <p>在左側輸入文章並點擊「立即轉換文章」</p>
                    <p className="mt-1">系統將自動判斷每句情緒並嵌入復古顏文字 (ﾉ&gt;ω&lt;)ﾉ</p>
                  </div>
                ) : (
                  formatted.parts.map((part, idx) => {
                    if (part.kind === 'text') {
                      const toneClass =
                        part.tone === 'header'
                          ? skinStyles.headerTone
                          : part.tone === 'divider'
                            ? skinStyles.dividerTone
                            : part.tone === 'signature'
                              ? skinStyles.signatureTone
                              : '';
                      return (
                        <span key={`t-${idx}`} className={toneClass}>
                          {part.text}
                        </span>
                      );
                    }

                    const isPopoverOpen = popoverAnchor?.segmentIndex === part.segmentIndex;

                    return (
                      <button
                        key={`k-${part.segmentIndex}-${idx}`}
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPopoverAnchor({
                            segmentIndex: part.segmentIndex,
                            anchorRect: {
                              top: rect.top,
                              left: rect.left,
                              bottom: rect.bottom,
                              right: rect.right,
                            },
                          });
                        }}
                        title={`分類：${part.category}｜點擊切換同群或相鄰強度候選`}
                        className={`inline-block cursor-pointer rounded border px-1.5 py-0.5 align-baseline font-bbs text-[13px] leading-tight transition ${
                          skinStyles.kaomojiBtn
                        } ${isPopoverOpen ? 'ring-2 ring-amber-400/80' : ''}`}
                      >
                        {part.kaomoji}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Bottom Action & Telemetry Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                {lastMeta ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 font-bbs text-[11px]">
                      {lastMeta.backendUsed === 'keyword' ? (
                        <Zap className="h-3 w-3 text-amber-400" />
                      ) : lastMeta.backendUsed === 'llm-webgpu' ? (
                        <Brain className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Cpu className="h-3 w-3 text-indigo-400" />
                      )}
                      {lastMeta.backendUsed === 'keyword'
                        ? '關鍵字模式'
                        : lastMeta.backendUsed === 'llm-webgpu'
                          ? `AI 判讀 (${loadedLlmModelId ? getModelOptionById(loadedLlmModelId).shortLabel : 'WebLLM'})`
                          : '舊版向量模式 (WASM)'}
                    </span>
                    <span>
                      已嵌入 <strong className="text-zinc-200">{activeKaomojiCount}</strong> /{' '}
                      {lastMeta.eligibleCount} 句（{lastMeta.elapsedMs} ms）
                    </span>
                    {Boolean(lastMeta.fallbackCount) && (
                      <span className="text-amber-300">
                        （{lastMeta.fallbackCount} 句退回關鍵字）
                      </span>
                    )}
                  </>
                ) : (
                  <span>準備就緒</span>
                )}
              </div>

              <button
                type="button"
                onClick={handleCopyPlainText}
                disabled={!formatted.plainText}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-100 transition hover:border-emerald-500/50 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {copiedRecently ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    已複製純文字
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    一鍵複製純文字
                  </>
                )}
              </button>
            </div>
          </section>
        </div>
      </main>

      {popoverAnchor &&
        (() => {
          const targetSeg = segments.find((s) => s.index === popoverAnchor.segmentIndex);
          if (!targetSeg || targetSeg.candidates.length === 0) return null;
          return (
            <CandidatePopover
              segmentIndex={targetSeg.index}
              candidates={targetSeg.candidates}
              selectedCandidateIdx={targetSeg.selectedCandidateIdx}
              anchorRect={popoverAnchor.anchorRect}
              onSelectCandidate={handleSelectCandidate}
              onCycleNext={handleCycleNext}
              onRemoveKaomoji={handleRemoveKaomoji}
              onClose={() => setPopoverAnchor(null)}
            />
          );
        })()}

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-zinc-900/95 px-4 py-2.5 text-xs font-medium text-emerald-200 shadow-2xl backdrop-blur-md"
        >
          <Check className="h-4 w-4 text-emerald-400" />
          {toastMessage}
        </div>
      )}
    </div>
  );
}
