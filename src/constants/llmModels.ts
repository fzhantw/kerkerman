export interface LlmModelOption {
  id: string;
  tier: 'light' | 'standard' | 'high';
  label: string;
  shortLabel: string;
  downloadGB: string;
  downloadText: string;
  vramGB: string;
  vramMB: number;
  vramText: string;
}

/**
 * Verified against `@mlc-ai/web-llm` prebuiltAppConfig.model_list and HuggingFace tensor-cache.json.
 */
export const LLM_MODEL_OPTIONS: LlmModelOption[] = [
  {
    id: 'Qwen3.5-0.8B-q4f16_1-MLC',
    tier: 'light',
    label: '輕量（Qwen3.5 0.8B）',
    shortLabel: 'Qwen3.5 0.8B',
    downloadGB: '0.45',
    downloadText: '約 0.45 GB',
    vramGB: '1.6',
    vramMB: 1630,
    vramText: '約 1.6 GB VRAM',
  },
  {
    id: 'Qwen3.5-2B-q4f16_1-MLC',
    tier: 'standard',
    label: '標準（Qwen3.5 2B）',
    shortLabel: 'Qwen3.5 2B',
    downloadGB: '1.05',
    downloadText: '約 1.05 GB',
    vramGB: '2.3',
    vramMB: 2246,
    vramText: '約 2.3 GB VRAM',
  },
  {
    id: 'Qwen3.5-4B-q4f16_1-MLC',
    tier: 'high',
    label: '高品質（Qwen3.5 4B）',
    shortLabel: 'Qwen3.5 4B',
    downloadGB: '2.30',
    downloadText: '約 2.30 GB',
    vramGB: '3.9',
    vramMB: 3868,
    vramText: '約 3.9 GB VRAM',
  },
];

export const DEFAULT_LLM_MODEL_ID = 'Qwen3.5-2B-q4f16_1-MLC';

export function getModelOptionById(modelId: string): LlmModelOption {
  return (
    LLM_MODEL_OPTIONS.find((m) => m.id === modelId) ??
    LLM_MODEL_OPTIONS[1] // fallback to Qwen3.5 2B
  );
}

export interface WebGPUCheckResult {
  supported: boolean;
  reason?: string;
}

export async function checkWebGPUSupport(): Promise<WebGPUCheckResult> {
  if (typeof navigator === 'undefined') {
    return { supported: false, reason: '目前非瀏覽器執行環境，已停留在關鍵字模式。' };
  }

  const navWithGpu = navigator as Navigator & {
    gpu?: {
      requestAdapter: () => Promise<unknown | null>;
    };
  };

  if (!navWithGpu.gpu) {
    return {
      supported: false,
      reason: '此瀏覽器未啟用或不支援 WebGPU（建議使用桌面版 Chrome / Edge 113+），已停留在關鍵字模式。',
    };
  }

  try {
    const adapter = await navWithGpu.gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        reason: '偵測不到可用的 WebGPU 顯示卡或硬體加速已停用，已停留在關鍵字模式。',
      };
    }
    return { supported: true };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      supported: false,
      reason: `WebGPU 初始化失敗（${detail}），已停留在關鍵字模式。`,
    };
  }
}
