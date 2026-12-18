import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, ArrowLeft, LoaderCircle, Sparkles, Terminal } from 'lucide-react';
import { checkWebGPUSupport, DEFAULT_LLM_MODEL_ID, getModelOptionById } from '../constants/llmModels';
import type { KaomojiCandidate, SentenceJudgment } from '../types/kaomoji';
import {
  loadKaomojiDataset,
  selectKaomojiForJudgment,
  type LoadedKaomojiDataset,
} from '../utils/kaomojiGroups';
import { llmEngineManager } from '../utils/llmJudge';
import { segmentArticle, type RawSegment } from '../utils/segmenter';

interface LivePageProps {
  onNavigateHome: () => void;
}

interface CachedSuggestion {
  judgment: SentenceJudgment;
  candidates: KaomojiCandidate[];
}

interface AnalysisJob {
  requestId: number;
  text: string;
  cacheKey: string;
  segments: RawSegment[];
  targetSegmentIndex: number;
}

const INPUT_DELAY_MS = 1500;
const MAX_CONTEXT_SENTENCES = 2;

const mirrorTextStyle =
  'live-text-layer absolute inset-0 h-full w-full overflow-auto whitespace-pre-wrap break-words p-4 pb-10 text-base leading-7';

export function LivePage({ onNavigateHome }: LivePageProps) {
  const [inputText, setInputText] = useState('');
  const [webgpuSupport, setWebgpuSupport] = useState<{ supported: boolean; reason?: string } | null>(
    null
  );
  const [isModelCached, setIsModelCached] = useState<boolean | null>(null);
  const [isModelReady, setIsModelReady] = useState(false);
  const [loadingStage, setLoadingStage] = useState<{ progress: number; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [suggestion, setSuggestion] = useState<CachedSuggestion | null>(null);
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const inputTextRef = useRef('');
  const selectionStartRef = useRef(0);
  const selectionEndRef = useRef(0);
  const isComposingRef = useRef(false);
  const suppressSelectionScheduleForTextRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const inputTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRequestIdRef = useRef(0);
  const queuedJobRef = useRef<AnalysisJob | null>(null);
  const isInferenceRunningRef = useRef(false);
  const drainQueueRef = useRef<() => void>(() => undefined);
  const datasetRef = useRef<LoadedKaomojiDataset | null>(null);
  const judgmentCacheRef = useRef<Map<string, CachedSuggestion>>(new Map());
  const modelLoadInProgressRef = useRef(false);

  const selectedModel = getModelOptionById(DEFAULT_LLM_MODEL_ID);

  const loadModel = useCallback(async () => {
    if (modelLoadInProgressRef.current || llmEngineManager.isReady(DEFAULT_LLM_MODEL_ID)) {
      if (llmEngineManager.isReady(DEFAULT_LLM_MODEL_ID) && mountedRef.current) {
        setIsModelReady(true);
      }
      return;
    }

    modelLoadInProgressRef.current = true;
    setLoadError(null);
    setLoadingStage({ progress: 1, text: `正在下載並初始化 ${selectedModel.shortLabel}...` });
    try {
      await llmEngineManager.loadModel(DEFAULT_LLM_MODEL_ID, (report) => {
        if (mountedRef.current) {
          setLoadingStage({ progress: report.progress, text: report.text });
        }
      });
      if (mountedRef.current) {
        setIsModelCached(true);
        setIsModelReady(true);
      }
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      modelLoadInProgressRef.current = false;
      if (mountedRef.current) setLoadingStage(null);
    }
  }, [selectedModel.shortLabel]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (inputTimerRef.current) clearTimeout(inputTimerRef.current);
      latestRequestIdRef.current += 1;
      queuedJobRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkSupportAndCache = async () => {
      const support = await checkWebGPUSupport();
      if (cancelled) return;
      setWebgpuSupport(support);
      if (!support.supported) return;

      const cached = await llmEngineManager.checkCached(DEFAULT_LLM_MODEL_ID);
      if (cancelled) return;
      setIsModelCached(cached);
      if (llmEngineManager.isReady(DEFAULT_LLM_MODEL_ID)) {
        setIsModelReady(true);
      } else if (cached) {
        void loadModel();
      }
    };
    void checkSupportAndCache();
    return () => {
      cancelled = true;
    };
  }, [loadModel]);

  const runAnalysis = useCallback(async (job: AnalysisJob) => {
    try {
      const dataset = datasetRef.current ?? (await loadKaomojiDataset());
      datasetRef.current = dataset;
      if (
        job.requestId !== latestRequestIdRef.current ||
        job.text !== inputTextRef.current ||
        textareaRef.current?.selectionStart !== job.text.length ||
        textareaRef.current?.selectionEnd !== job.text.length
      ) {
        return;
      }

      const { judgmentsBySegIdx } = await llmEngineManager.judgeArticleSegments(
        job.segments,
        dataset.slimEntries
      );
      const judgment = judgmentsBySegIdx.get(job.targetSegmentIndex);
      if (
        job.requestId !== latestRequestIdRef.current ||
        job.text !== inputTextRef.current ||
        textareaRef.current?.selectionStart !== job.text.length ||
        textareaRef.current?.selectionEnd !== job.text.length
      ) {
        return;
      }

      if (!judgment) {
        setSuggestion(null);
        return;
      }

      const { candidates } = selectKaomojiForJudgment(
        judgment,
        dataset.groups,
        'inline',
        new Map(),
        ''
      );
      const result = { judgment, candidates };
      judgmentCacheRef.current.set(job.cacheKey, result);
      if (judgment.emotion === 'none' || candidates.length === 0) {
        setSuggestion(null);
      } else {
        setSuggestion(result);
        setSelectedCandidateIndex(0);
      }
      setAnalysisError(null);
    } catch (error) {
      if (
        job.requestId === latestRequestIdRef.current &&
        job.text === inputTextRef.current
      ) {
        setAnalysisError(error instanceof Error ? error.message : String(error));
        setSuggestion(null);
      }
    }
  }, []);

  const runAnalysisRef = useRef(runAnalysis);
  runAnalysisRef.current = runAnalysis;

  drainQueueRef.current = () => {
    if (isInferenceRunningRef.current || !queuedJobRef.current) return;
    const job = queuedJobRef.current;
    queuedJobRef.current = null;
    if (
      job.requestId !== latestRequestIdRef.current ||
      job.text !== inputTextRef.current
    ) {
      drainQueueRef.current();
      return;
    }

    isInferenceRunningRef.current = true;
    setIsAnalyzing(true);
    void runAnalysisRef.current(job).finally(() => {
      isInferenceRunningRef.current = false;
      if (queuedJobRef.current) {
        drainQueueRef.current();
      } else if (mountedRef.current) {
        setIsAnalyzing(false);
      }
    });
  };

  const triggerAnalysis = useCallback((text: string) => {
    const textarea = textareaRef.current;
    if (
      !textarea ||
      isComposingRef.current ||
      text !== inputTextRef.current ||
      textarea.selectionStart !== text.length ||
      textarea.selectionEnd !== text.length ||
      selectionStartRef.current !== text.length ||
      selectionEndRef.current !== text.length
    ) {
      return;
    }

    const segments = segmentArticle(text);
    const eligibleSegments = segments.filter((segment) => segment.eligible);
    const target = eligibleSegments[eligibleSegments.length - 1];
    if (!target) return;

    const relevantSegments = eligibleSegments.slice(-(MAX_CONTEXT_SENTENCES + 1));
    const context = relevantSegments.slice(0, -1).map((segment) => segment.text.trim());
    const cacheKey = JSON.stringify([context, target.text.trim()]);
    const requestId = ++latestRequestIdRef.current;
    const cached = judgmentCacheRef.current.get(cacheKey);
    if (cached) {
      if (cached.judgment.emotion !== 'none' && cached.candidates.length > 0) {
        setSuggestion(cached);
        setSelectedCandidateIndex(0);
      } else {
        setSuggestion(null);
      }
      return;
    }

    setAnalysisError(null);
    queuedJobRef.current = {
      requestId,
      text,
      cacheKey,
      segments: relevantSegments,
      targetSegmentIndex: target.index,
    };
    drainQueueRef.current();
  }, []);

  const scheduleAnalysis = useCallback(
    (text: string) => {
      if (inputTimerRef.current) clearTimeout(inputTimerRef.current);
      if (
        isComposingRef.current ||
        !webgpuSupport?.supported ||
        !isModelReady ||
        selectionStartRef.current !== text.length ||
        selectionEndRef.current !== text.length
      ) {
        return;
      }
      inputTimerRef.current = setTimeout(() => triggerAnalysis(text), INPUT_DELAY_MS);
    },
    [isModelReady, triggerAnalysis, webgpuSupport?.supported]
  );

  useEffect(() => {
    if (isModelReady && webgpuSupport?.supported) {
      scheduleAnalysis(inputTextRef.current);
    }
  }, [isModelReady, scheduleAnalysis, webgpuSupport?.supported]);

  const handleInputChange = (value: string, selectionStart: number, selectionEnd: number) => {
    suppressSelectionScheduleForTextRef.current = null;
    inputTextRef.current = value;
    selectionStartRef.current = selectionStart;
    selectionEndRef.current = selectionEnd;
    setInputText(value);
    setSuggestion(null);
    setAnalysisError(null);
    latestRequestIdRef.current += 1;
    queuedJobRef.current = null;
    if (inputTimerRef.current) clearTimeout(inputTimerRef.current);
    if (!isComposingRef.current) scheduleAnalysis(value);
  };

  const handleSelectionChange = (textarea: HTMLTextAreaElement) => {
    selectionStartRef.current = textarea.selectionStart;
    selectionEndRef.current = textarea.selectionEnd;
    if (isComposingRef.current) return;

    if (
      textarea.selectionStart !== textarea.value.length ||
      textarea.selectionEnd !== textarea.value.length
    ) {
      if (inputTimerRef.current) clearTimeout(inputTimerRef.current);
      latestRequestIdRef.current += 1;
      queuedJobRef.current = null;
      setSuggestion(null);
    } else {
      if (suppressSelectionScheduleForTextRef.current !== textarea.value) {
        scheduleAnalysis(textarea.value);
      }
    }
  };

  const handleCompositionStart = () => {
    isComposingRef.current = true;
    if (inputTimerRef.current) clearTimeout(inputTimerRef.current);
    latestRequestIdRef.current += 1;
    queuedJobRef.current = null;
    setSuggestion(null);
  };

  const handleCompositionEnd = (textarea: HTMLTextAreaElement) => {
    isComposingRef.current = false;
    handleInputChange(textarea.value, textarea.selectionStart, textarea.selectionEnd);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const candidate = suggestion?.candidates[selectedCandidateIndex];
    if (
      event.key !== 'Tab' ||
      !candidate ||
      isComposingRef.current ||
      event.currentTarget.selectionStart !== inputTextRef.current.length ||
      event.currentTarget.selectionEnd !== inputTextRef.current.length
    ) {
      return;
    }

    event.preventDefault();
    const textarea = event.currentTarget;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const nextText = `${inputTextRef.current.slice(0, start)} ${candidate.kaomoji}${inputTextRef.current.slice(end)}`;
    const nextCaret = start + 1 + candidate.kaomoji.length;
    inputTextRef.current = nextText;
    suppressSelectionScheduleForTextRef.current = nextText;
    selectionStartRef.current = nextCaret;
    selectionEndRef.current = nextCaret;
    latestRequestIdRef.current += 1;
    queuedJobRef.current = null;
    setInputText(nextText);
    setSuggestion(null);
    setAnalysisError(null);
    requestAnimationFrame(() => {
      const currentTextarea = textareaRef.current;
      currentTextarea?.focus();
      currentTextarea?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const handleScroll = (textarea: HTMLTextAreaElement) => {
    if (mirrorRef.current) {
      mirrorRef.current.scrollTop = textarea.scrollTop;
      mirrorRef.current.scrollLeft = textarea.scrollLeft;
    }
  };

  const activeCandidate = suggestion?.candidates[selectedCandidateIndex];
  const isCheckingModel = webgpuSupport?.supported && isModelCached === null;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-zinc-100 sm:text-lg">
                即時情緒判讀輸入 (/live)
              </h1>
              <p className="text-xs text-zinc-400">瀏覽器本地 Qwen3.5 2B・按 Tab 採用顏文字</p>
            </div>
          </div>

          <a
            href="/"
            onClick={(event) => {
              event.preventDefault();
              onNavigateHome();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回首頁
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        <section className="space-y-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Sparkles className="h-4 w-4 text-sky-400" />
                即時輸入
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                停止輸入 1.5 秒後判讀游標前的最後一句；顏文字影子出現後按 Tab 插入。
              </p>
            </div>
            {isCheckingModel && (
              <span className="text-xs text-zinc-400">正在檢查模型快取…</span>
            )}
          </div>

          {webgpuSupport && !webgpuSupport.supported && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>{webgpuSupport.reason}</span>
            </div>
          )}

          {webgpuSupport?.supported &&
            !isModelReady &&
            isModelCached === false &&
            !loadingStage &&
            !loadError && (
            <button
              type="button"
              onClick={() => void loadModel()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
            >
              <Sparkles className="h-4 w-4" />
              啟用即時判讀（需下載模型，約 {selectedModel.downloadGB} GB）
            </button>
          )}

          {webgpuSupport?.supported && !isModelReady && loadError && !loadingStage && (
            <button
              type="button"
              onClick={() => void loadModel()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400"
            >
              重新載入模型
            </button>
          )}

          {loadingStage && (
            <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
              <div className="flex items-center justify-between gap-3 text-xs text-sky-200">
                <span className="truncate">{loadingStage.text}</span>
                <span className="shrink-0 font-bbs">{loadingStage.progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full bg-sky-400 transition-all duration-200"
                  style={{ width: `${loadingStage.progress}%` }}
                />
              </div>
            </div>
          )}

          {loadError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              模型載入失敗：{loadError}
            </div>
          )}

          <div className="relative h-80 overflow-hidden rounded-xl border border-zinc-700/80 bg-zinc-950/80 focus-within:border-sky-500/50">
            <div
              ref={mirrorRef}
              aria-hidden="true"
              className={`${mirrorTextStyle} pointer-events-none text-transparent`}
            >
              <span>{inputText}</span>
              {activeCandidate && (
                <>
                  <span className="text-zinc-400/35">{activeCandidate.kaomoji}</span>
                  <span className="text-zinc-500/60">（{suggestion?.judgment.emotion}）</span>
                </>
              )}
            </div>
            <textarea
              ref={textareaRef}
              aria-label="即時輸入文章"
              data-testid="live-textarea"
              value={inputText}
              onChange={(event) =>
                handleInputChange(
                  event.currentTarget.value,
                  event.currentTarget.selectionStart,
                  event.currentTarget.selectionEnd
                )
              }
              onSelect={(event) => handleSelectionChange(event.currentTarget)}
              onClick={(event) => handleSelectionChange(event.currentTarget)}
              onKeyUp={(event) => handleSelectionChange(event.currentTarget)}
              onCompositionStart={handleCompositionStart}
              onCompositionEnd={(event) => handleCompositionEnd(event.currentTarget)}
              onKeyDown={handleKeyDown}
              onScroll={(event) => handleScroll(event.currentTarget)}
              placeholder="在這裡輸入文字…"
              spellCheck={false}
              className={`${mirrorTextStyle} z-10 resize-none border-0 bg-transparent text-zinc-100 outline-none placeholder:text-zinc-600`}
            />
            {isAnalyzing && (
              <LoaderCircle
                aria-label="正在分析"
                className="pointer-events-none absolute bottom-3 right-3 z-20 h-4 w-4 animate-spin text-zinc-500"
              />
            )}
          </div>

          {suggestion && suggestion.candidates.length > 1 && (
            <div className="flex flex-wrap items-center gap-2" aria-label="替換顏文字">
              <span className="text-xs text-zinc-500">替換：</span>
              {suggestion.candidates.map((candidate, index) => (
                <button
                  key={`${candidate.id}-${candidate.kaomoji}`}
                  type="button"
                  aria-pressed={selectedCandidateIndex === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setSelectedCandidateIndex(index);
                    const textarea = textareaRef.current;
                    if (textarea) {
                      textarea.focus();
                      textarea.setSelectionRange(inputTextRef.current.length, inputTextRef.current.length);
                      selectionStartRef.current = inputTextRef.current.length;
                      selectionEndRef.current = inputTextRef.current.length;
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-sm transition ${
                    selectedCandidateIndex === index
                      ? 'border-sky-500/50 bg-sky-500/10 text-sky-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {candidate.kaomoji}
                </button>
              ))}
            </div>
          )}

          {analysisError && (
            <div className="text-xs text-rose-300">判讀失敗：{analysisError}</div>
          )}

          {isModelReady && (
            <p className="text-[11px] text-zinc-500">
              {selectedModel.shortLabel} 已就緒。只有游標在全文末端時會顯示建議；未出現影子時 Tab 維持原有功能。
            </p>
          )}
        </section>
      </main>
    </div>
  );
}