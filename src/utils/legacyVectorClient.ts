import type {
  ConversionResult,
  EngineStatus,
  LlmEmotion,
  PlacementMode,
  WorkerOutboundMessage,
} from '../types/kaomoji';

export interface LegacyEvalResponse {
  emotion: LlmEmotion;
  kaomoji: string;
  score: number;
  elapsedMs: number;
}

type StatusListener = (status: EngineStatus) => void;

class LegacyVectorClient {
  private worker: Worker | null = null;
  private reqCounter = 0;
  private listeners = new Set<StatusListener>();
  private lastStatus: EngineStatus | null = null;
  private pendingConvert = new Map<
    number,
    { resolve: (res: ConversionResult) => void; reject: (err: Error) => void }
  >();
  private pendingEval = new Map<
    number,
    { resolve: (res: LegacyEvalResponse) => void; reject: (err: Error) => void }
  >();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/bbs.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        const msg = event.data;
        if (msg.type === 'STATUS') {
          this.lastStatus = msg.status;
          for (const cb of this.listeners) cb(msg.status);
          return;
        }
        if (msg.type === 'CONVERT_RESULT') {
          const entry = this.pendingConvert.get(msg.requestId);
          if (entry) {
            this.pendingConvert.delete(msg.requestId);
            entry.resolve(msg.result);
          }
          return;
        }
        if (msg.type === 'EVAL_RESULT') {
          const entry = this.pendingEval.get(msg.requestId);
          if (entry) {
            this.pendingEval.delete(msg.requestId);
            entry.resolve({
              emotion: msg.emotion,
              kaomoji: msg.kaomoji,
              score: msg.score,
              elapsedMs: msg.elapsedMs,
            });
          }
          return;
        }
        if (msg.type === 'CONVERT_ERROR') {
          const err = new Error(msg.error);
          const conv = this.pendingConvert.get(msg.requestId);
          if (conv) {
            this.pendingConvert.delete(msg.requestId);
            conv.reject(err);
          }
          const ev = this.pendingEval.get(msg.requestId);
          if (ev) {
            this.pendingEval.delete(msg.requestId);
            ev.reject(err);
          }
        }
      };
    }
    return this.worker;
  }

  getStatus(): EngineStatus | null {
    return this.lastStatus;
  }

  subscribeStatus(cb: StatusListener): () => void {
    this.listeners.add(cb);
    if (this.lastStatus) cb(this.lastStatus);
    return () => {
      this.listeners.delete(cb);
    };
  }

  initModel(): void {
    const w = this.ensureWorker();
    w.postMessage({ type: 'INIT_LEGACY_VECTOR' });
  }

  convertArticle(
    text: string,
    concentration: number,
    placement: PlacementMode
  ): Promise<ConversionResult> {
    const w = this.ensureWorker();
    const requestId = ++this.reqCounter;
    return new Promise<ConversionResult>((resolve, reject) => {
      this.pendingConvert.set(requestId, { resolve, reject });
      w.postMessage({
        type: 'CONVERT_LEGACY_VECTOR',
        requestId,
        text,
        concentration,
        placement,
      });
    });
  }

  evalSentence(sentence: string): Promise<LegacyEvalResponse> {
    const w = this.ensureWorker();
    const requestId = ++this.reqCounter;
    return new Promise<LegacyEvalResponse>((resolve, reject) => {
      this.pendingEval.set(requestId, { resolve, reject });
      w.postMessage({
        type: 'EVAL_LEGACY_VECTOR',
        requestId,
        sentence,
      });
    });
  }
}

export const legacyVectorClient = new LegacyVectorClient();
