import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Play,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  checkWebGPUSupport,
  DEFAULT_LLM_MODEL_ID,
  getModelOptionById,
  LLM_MODEL_OPTIONS,
} from '../constants/llmModels';
import { EVAL_CATEGORIES, EVAL_SET, type EvalCategoryKey } from '../data/evalSet';
import type { ConversionMode, LlmAction, LlmEmotion } from '../types/kaomoji';
import { loadKaomojiDataset } from '../utils/kaomojiGroups';
import { judgeSentenceByKeywords } from '../utils/keywordMatcher';
import { legacyVectorClient } from '../utils/legacyVectorClient';
import { llmEngineManager } from '../utils/llmJudge';

interface EvalRowResult {
  caseId: string;
  actualEmotion: LlmEmotion;
  hit: boolean;
  elapsedMs: number;
  intensity?: number;
  action?: LlmAction;
  sarcasm?: boolean;
  fallbackUsed?: boolean;
}

interface EvalPageProps {
  onNavigateHome: () => void;
}

export function EvalPage({ onNavigateHome }: EvalPageProps) {
  const [mode, setMode] = useState<ConversionMode>('keyword');
  const [modelId, setModelId] = useState<string>(DEFAULT_LLM_MODEL_ID);
  const [webgpuCheck, setWebgpuCheck] = useState<{ supported: boolean; reason?: string }>({
    supported: true,
  });

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [loadingStage, setLoadingStage] = useState<{ progress: number; text: string } | null>(
    null
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resultsById, setResultsById] = useState<Record<string, EvalRowResult>>({});
  const [currentCaseIndex, setCurrentCaseIndex] = useState<number>(-1);

  const abortRef = useRef<boolean>(false);

  useEffect(() => {
    checkWebGPUSupport().then(setWebgpuCheck);
  }, []);

  useEffect(() => {
    const unsub = legacyVectorClient.subscribeStatus((st) => {
      if (st.phase === 'downloading-model') {
        setLoadingStage({ progress: st.progress, text: st.message });
      }
    });
    return unsub;
  }, []);

  const selectedModel = getModelOptionById(modelId);

  const handleStartEval = async () => {
    setErrorMessage(null);
    setResultsById({});
    setCurrentCaseIndex(0);
    setIsRunning(true);
    abortRef.current = false;

    try {
      const dataset = await loadKaomojiDataset();

      if (mode === 'llm') {
        if (!webgpuCheck.supported) {
          throw new Error(webgpuCheck.reason ?? '不支援 WebGPU');
        }
        if (!llmEngineManager.isReady(modelId)) {
          setLoadingStage({
            progress: 1,
            text: `正在下載並初始化 ${selectedModel.shortLabel}...`,
          });
          await llmEngineManager.loadModel(modelId, (rep) => {
            setLoadingStage({ progress: rep.progress, text: rep.text });
          });
        }
        setLoadingStage(null);
      } else if (mode === 'legacy-vector') {
        setLoadingStage({ progress: 5, text: '載入舊版 E5 WASM 向量模型...' });
        // Warm-up call ensures model download finishes before per-sentence latency timing!
        await legacyVectorClient.evalSentence('測試暖機');
        setLoadingStage(null);
      }

      for (let i = 0; i < EVAL_SET.length; i++) {
        if (abortRef.current) break;
        const item = EVAL_SET[i];
        setCurrentCaseIndex(i);

        const t0 = performance.now();
        let actualEmotion: LlmEmotion = 'none';
        let intensity: number | undefined;
        let action: LlmAction | undefined;
        let sarcasm: boolean | undefined;
        let fallbackUsed: boolean | undefined;
        let elapsedMs = 0;

        if (mode === 'keyword') {
          const j = judgeSentenceByKeywords(
            i + 1,
            item.sentence,
            item.sentence,
            dataset.slimEntries
          );
          elapsedMs = Number((performance.now() - t0).toFixed(2));
          actualEmotion = j.emotion;
          intensity = j.intensity;
          action = j.action;
        } else if (mode === 'legacy-vector') {
          const res = await legacyVectorClient.evalSentence(item.sentence);
          elapsedMs = res.elapsedMs;
          actualEmotion = res.emotion;
        } else {
          const j = await llmEngineManager.judgeSingleSentence(
            item.sentence,
            dataset.slimEntries
          );
          elapsedMs = Math.round(performance.now() - t0);
          actualEmotion = j.emotion;
          intensity = j.intensity;
          action = j.action;
          sarcasm = j.sarcasm;
          fallbackUsed = j.fallbackUsed;
        }

        const hit = item.acceptableEmotions.includes(actualEmotion);
        const rowResult: EvalRowResult = {
          caseId: item.id,
          actualEmotion,
          hit,
          elapsedMs,
          intensity,
          action,
          sarcasm,
          fallbackUsed,
        };

        setResultsById((prev) => ({ ...prev, [item.id]: rowResult }));

        // Yield one frame in keyword mode so UI updates sentence-by-sentence visibly
        if (mode === 'keyword') {
          await new Promise((r) => window.setTimeout(r, 8));
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
    } finally {
      setLoadingStage(null);
      setCurrentCaseIndex(-1);
      setIsRunning(false);
    }
  };

  const handleStop = () => {
    abortRef.current = true;
  };

  const summary = useMemo(() => {
    const completedRows = Object.values(resultsById);
    const totalDone = completedRows.length;
    const totalHits = completedRows.filter((r) => r.hit).length;
    const totalMs = completedRows.reduce((acc, r) => acc + r.elapsedMs, 0);
    const overallRate = totalDone > 0 ? (totalHits / totalDone) * 100 : 0;
    const avgMs = totalDone > 0 ? totalMs / totalDone : 0;

    const byCat: Record<
      EvalCategoryKey,
      { done: number; total: number; hits: number; rate: number }
    > = {
      'implicit-event': { done: 0, total: 0, hits: 0, rate: 0 },
      negation: { done: 0, total: 0, hits: 0, rate: 0 },
      sarcasm: { done: 0, total: 0, hits: 0, rate: 0 },
      'trap-neutral': { done: 0, total: 0, hits: 0, rate: 0 },
      announcement: { done: 0, total: 0, hits: 0, rate: 0 },
      'general-emotion': { done: 0, total: 0, hits: 0, rate: 0 },
    };

    for (const item of EVAL_SET) {
      byCat[item.category].total++;
      const res = resultsById[item.id];
      if (res) {
        byCat[item.category].done++;
        if (res.hit) byCat[item.category].hits++;
      }
    }

    for (const key of Object.keys(byCat) as EvalCategoryKey[]) {
      const c = byCat[key];
      c.rate = c.done > 0 ? (c.hits / c.done) * 100 : 0;
    }

    return {
      totalDone,
      totalHits,
      overallRate,
      avgMs,
      byCat,
    };
  }, [resultsById]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-zinc-100 sm:text-lg">
                情緒判讀準確度檢查頁 (/eval)
              </h1>
              <p className="text-xs text-zinc-400">
                共 {EVAL_SET.length} 句基準測試集：涵蓋無情緒字事件、否定、反話、陷阱詞、純公告與一般情緒
              </p>
            </div>
          </div>

          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigateHome();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回文章轉換器
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Controls Card */}
        <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-4 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-4">
              {/* Mode selector */}
              <div>
                <div className="mb-1.5 text-xs font-semibold text-zinc-300">評測模式</div>
                <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setMode('keyword')}
                    data-testid="mode-keyword"
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      mode === 'keyword'
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    關鍵字模式
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setMode('legacy-vector')}
                    data-testid="mode-legacy-vector"
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      mode === 'legacy-vector'
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    舊版向量模式 (WASM)
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setMode('llm')}
                    data-testid="mode-llm"
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      mode === 'llm'
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    LLM 判讀模式 (WebLLM)
                  </button>
                </div>
              </div>

              {/* LLM Model selector */}
              {mode === 'llm' && (
                <div>
                  <label
                    htmlFor="eval-model-select"
                    className="mb-1.5 block text-xs font-semibold text-zinc-300"
                  >
                    WebLLM 模型選擇
                  </label>
                  <select
                    id="eval-model-select"
                    data-testid="eval-model-select"
                    disabled={isRunning}
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
                  >
                    {LLM_MODEL_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}（下載 {opt.downloadText}・{opt.vramText}）
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <Square className="h-3.5 w-3.5" />
                  停止評測
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="start-eval-btn"
                  disabled={mode === 'llm' && !webgpuCheck.supported}
                  onClick={handleStartEval}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" />
                  {mode === 'llm' && !llmEngineManager.isReady(modelId)
                    ? `下載模型並開始評測（約 ${selectedModel.downloadGB} GB）`
                    : '開始逐句評測'}
                </button>
              )}
            </div>
          </div>

          {mode === 'llm' && !webgpuCheck.supported && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{webgpuCheck.reason}</span>
            </div>
          )}

          {loadingStage && (
            <div className="mt-4 space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
              <div className="flex items-center justify-between text-xs text-sky-200">
                <span className="truncate pr-2">{loadingStage.text}</span>
                <span className="font-bbs shrink-0">{loadingStage.progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full bg-sky-400 transition-all duration-200"
                  style={{ width: `${loadingStage.progress}%` }}
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              評測發生錯誤：{errorMessage}
            </div>
          )}
        </section>

        {/* Metrics Summary */}
        <section
          data-testid="eval-summary"
          data-done={summary.totalDone}
          data-total={EVAL_SET.length}
          data-running={isRunning ? 'true' : 'false'}
          className="grid grid-cols-1 gap-4 md:grid-cols-12"
        >
          <div className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4 md:col-span-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">整體命中率</span>
              <span className="font-bbs text-xs text-zinc-400">
                進度 {summary.totalDone} / {EVAL_SET.length}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span
                data-testid="overall-hit-rate"
                className="font-bbs text-3xl font-bold text-emerald-400"
              >
                {summary.overallRate.toFixed(1)}%
              </span>
              <span className="font-bbs text-xs text-zinc-400">
                ({summary.totalHits}/{summary.totalDone || EVAL_SET.length})
              </span>
            </div>
            <div className="mt-3 flex items-center gap-1.5 text-xs text-zinc-300">
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              平均每句耗時：
              <strong data-testid="avg-latency-ms" className="font-bbs text-sky-300">
                {summary.avgMs < 1 && summary.totalDone > 0
                  ? `${summary.avgMs.toFixed(2)} ms`
                  : `${summary.avgMs.toFixed(1)} ms`}
              </strong>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:col-span-8">
            {EVAL_CATEGORIES.map((cat) => {
              const stat = summary.byCat[cat.key];
              return (
                <div
                  key={cat.key}
                  data-testid={`cat-stat-${cat.key}`}
                  className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3"
                >
                  <div className="text-[11px] font-medium text-zinc-400">{cat.label}</div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="font-bbs text-lg font-bold text-zinc-100">
                      {stat.done > 0 ? `${stat.rate.toFixed(0)}%` : '—'}
                    </span>
                    <span className="font-bbs text-[11px] text-zinc-400">
                      {stat.hits}/{stat.total}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Per-Sentence Table */}
        <section className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/40">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/90 text-[11px] text-zinc-400">
                  <th className="px-3 py-2.5 font-medium">#</th>
                  <th className="px-3 py-2.5 font-medium">類別</th>
                  <th className="px-3 py-2.5 font-medium">測試句子</th>
                  <th className="px-3 py-2.5 font-medium">預期情緒</th>
                  <th className="px-3 py-2.5 font-medium">實際輸出</th>
                  <th className="px-3 py-2.5 font-medium">結果</th>
                  <th className="px-3 py-2.5 text-right font-medium">耗時</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {EVAL_SET.map((item, idx) => {
                  const res = resultsById[item.id];
                  const isActiveRow = isRunning && currentCaseIndex === idx;
                  return (
                    <tr
                      key={item.id}
                      className={`transition ${
                        isActiveRow
                          ? 'bg-sky-500/10'
                          : res
                            ? res.hit
                              ? 'bg-emerald-500/[0.03]'
                              : 'bg-rose-500/[0.05]'
                            : ''
                      }`}
                    >
                      <td className="px-3 py-2.5 font-bbs text-zinc-500">{idx + 1}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                          {item.categoryLabel}
                        </span>
                      </td>
                      <td className="min-w-[260px] px-3 py-2.5 text-zinc-200">{item.sentence}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-zinc-300">
                        {item.acceptableEmotions.join(' / ')}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {res ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-semibold text-zinc-100">
                              {res.actualEmotion}
                            </span>
                            {res.intensity && res.actualEmotion !== 'none' && (
                              <span className="rounded bg-zinc-800 px-1 py-0.5 font-bbs text-[10px] text-zinc-400">
                                Lv.{res.intensity}
                              </span>
                            )}
                            {res.action && res.action !== 'none' && (
                              <span className="rounded bg-sky-500/15 px-1 py-0.5 text-[10px] text-sky-300">
                                {res.action}
                              </span>
                            )}
                            {res.sarcasm && (
                              <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-300">
                                反話
                              </span>
                            )}
                            {res.fallbackUsed && (
                              <span className="rounded bg-rose-500/15 px-1 py-0.5 text-[10px] text-rose-300">
                                退回關鍵字
                              </span>
                            )}
                          </div>
                        ) : isActiveRow ? (
                          <span className="text-sky-300">判讀中...</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {res ? (
                          res.hit ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              命中
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                              <XCircle className="h-3 w-3" />
                              未命中
                            </span>
                          )
                        ) : (
                          <span className="text-zinc-600">待測</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-bbs text-zinc-400">
                        {res
                          ? res.elapsedMs < 1
                            ? `${res.elapsedMs.toFixed(2)} ms`
                            : `${Math.round(res.elapsedMs)} ms`
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
