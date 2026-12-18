// Shared label schema for scripts/label-groups.mjs and scripts/merge-groups.mjs.
// A label is valid only when every field matches the step-4 output contract.

export const KINDS = ['emotion', 'action', 'object', 'decoration'];

export const EMOTIONS = [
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
  'none',
];

function cleanStringArray(value, field) {
  if (!Array.isArray(value)) {
    return { error: `${field} 必須是字串陣列` };
  }
  const out = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      return { error: `${field} 含有非字串元素` };
    }
    const trimmed = entry.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return { value: out };
}

/**
 * Validate and normalize a raw label object (from the DeepSeek API or a
 * saved data/labels/<id>.json file). Extra fields are ignored.
 * Returns { ok: true, value } or { ok: false, error }.
 */
export function validateLabel(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '標籤不是 JSON 物件' };
  }

  const labelZh = typeof raw.labelZh === 'string' ? raw.labelZh.trim() : '';
  if (!labelZh) return { ok: false, error: 'labelZh 缺失或空白' };
  if (labelZh.length > 40) return { ok: false, error: 'labelZh 超過 40 字元' };

  if (!KINDS.includes(raw.kind)) {
    return { ok: false, error: `kind 不合法：${JSON.stringify(raw.kind)}` };
  }
  if (!EMOTIONS.includes(raw.emotion)) {
    return { ok: false, error: `emotion 不合法：${JSON.stringify(raw.emotion)}` };
  }

  let intensity = raw.intensity;
  if (typeof intensity === 'string' && /^[123]$/.test(intensity.trim())) {
    intensity = Number(intensity.trim());
  }
  if (![1, 2, 3].includes(intensity)) {
    return { ok: false, error: `intensity 不合法：${JSON.stringify(raw.intensity)}` };
  }

  const actions = cleanStringArray(raw.actions, 'actions');
  if (actions.error) return { ok: false, error: actions.error };
  const scenesZh = cleanStringArray(raw.scenesZh, 'scenesZh');
  if (scenesZh.error) return { ok: false, error: scenesZh.error };
  const examplesZh = cleanStringArray(raw.examplesZh, 'examplesZh');
  if (examplesZh.error) return { ok: false, error: examplesZh.error };

  return {
    ok: true,
    value: {
      labelZh,
      kind: raw.kind,
      emotion: raw.emotion,
      intensity,
      actions: actions.value,
      scenesZh: scenesZh.value,
      examplesZh: examplesZh.value,
    },
  };
}
