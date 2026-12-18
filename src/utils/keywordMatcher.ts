import type {
  EmotionLabel,
  LlmAction,
  LlmEmotion,
  SentenceJudgment,
  SlimKaomojiEntry,
} from '../types/kaomoji';

const EMOTION_KEYWORD_RULES: Array<{ category: EmotionLabel; keywords: string[] }> = [
  {
    category: '開心',
    keywords: [
      '開心', '高興', '快樂', '爽', '好耶', '太棒', '超讚', '讚', '喜', '慶祝',
      '灑花', '成功', '搞定', '中獎', '錄取', '放假', '下班', '週末', '好吃',
      '美味', '幸福', '期待', '加油', '太神', '耶', '哈哈', '嘻嘻', '小確幸',
    ],
  },
  {
    category: '無奈',
    keywords: [
      '無奈', '攤手', '算了', '隨便', '只好', '沒辦法', '嘆氣', '眼神死',
      '心累', '好煩', '尷尬', '佛系', '躺平', '習慣了', '不意外', '就這樣',
      '麻煩', '傷腦筋', '唉', '看破', '莫名其妙',
    ],
  },
  {
    category: '生氣',
    keywords: [
      '生氣', '怒', '氣死', '火大', '不爽', '翻桌', '討厭', '可惡', '離譜',
      '過分', '暴怒', '氣炸', '雷包', '豬隊友', '爛透', '抗議', '憑什麼',
      '白眼', '煩死', '滾', '改需求', '警告',
    ],
  },
  {
    category: '崩潰',
    keywords: [
      '崩潰', '哭', '淚', '好慘', '慘', '絕望', '難過', '傷心', '委屈',
      '完蛋', '失敗', '救命', '加班', '厭世', '吃土', '沒錢', '死定了',
      '陣亡', '掛掉', '心痛', '失戀', '孤單', '踩雷', '被騙', '虧大', '當機', '出竅',
    ],
  },
  {
    category: '吐槽',
    keywords: [
      '吐槽', '傻眼', '無言', '笑死', '太扯', '扯爆', '問號', '搞不懂',
      '真的假的', '真假', '懷疑', '邏輯', '吃瓜', '看戲', '打臉', '抓包',
      '荒謬', '冷場', '句點', '呵呵', '三小', '操作',
    ],
  },
  {
    category: '撒嬌',
    keywords: [
      '撒嬌', '害羞', '心動', '喜歡', '愛', '抱抱', '討拍', '安慰', '親親',
      '想你', '暈船', '好暈', '臉紅', '曖昧', '浪漫', '約會', '告白',
      '溫柔', '黏人', '啾咪', '晚安', '陪你', '辛苦了',
    ],
  },
  {
    category: '驚訝',
    keywords: [
      '驚訝', '震驚', '嚇死', '嚇一跳', '嚇呆', '居然', '竟然', '天啊',
      '天哪', '哇塞', '突然', '突發', '意外', '誇張', '怎麼會',
      '恐怖', '見鬼', '忘記了',
    ],
  },
  {
    category: '想睡',
    keywords: [
      '想睡', '睡覺', '好睏', '睡', '累', '疲憊', '哈欠', '熬夜', '賴床',
      '度估', '瞌睡', '沒電', '虛脫', '放空', '發呆', '懶', '耍廢', '起床',
      '早八', '咖啡',
    ],
  },
  {
    category: '裝可愛',
    keywords: [
      '可愛', '好萌', '賣萌', '貓咪', '喵', '熊熊', '兔兔', '寵物', '眨眼',
      '俏皮', '閃亮', '乖', '你好', '打招呼', '少女心', '軟萌',
    ],
  },
  {
    category: '道歉',
    keywords: [
      '道歉', '對不起', '抱歉', '不好意思', '拍謝', '歹勢', '原諒', '鞠躬',
      '跪求', '拜託', '麻煩', '感謝', '謝謝', '感激', '得救', '打擾',
      '請教', '請問', '保佑', '祈禱',
    ],
  },
];

const ACTION_KEYWORD_HINTS: Array<{ action: LlmAction; keywords: string[] }> = [
  { action: '翻桌', keywords: ['翻桌'] },
  { action: '灑花', keywords: ['灑花'] },
  { action: '下跪', keywords: ['跪求', '下跪', '土下座'] },
  { action: '鞠躬', keywords: ['鞠躬', '萬分抱歉', '敬禮'] },
  { action: '逃跑', keywords: ['逃跑', '快閃', '溜之大吉'] },
  { action: '擁抱', keywords: ['抱抱', '擁抱', '討拍'] },
  { action: '睡覺', keywords: ['睡覺', '蓋被子', '賴床', '晚安'] },
  { action: '哭', keywords: ['大哭', '爆哭', '痛哭', '淚崩', '流淚'] },
  { action: '大笑', keywords: ['大笑', '笑死', '哈哈'] },
  { action: '攤手', keywords: ['攤手', '聳肩', '沒辦法'] },
  { action: '歡呼', keywords: ['歡呼', '好耶', '慶祝'] },
  { action: '親親', keywords: ['親親', '飛吻', '啾咪'] },
];

export function judgeSentenceByKeywords(
  sentenceNumber: number,
  clauseText: string,
  queryText: string,
  slimEntries?: SlimKaomojiEntry[]
): SentenceJudgment {
  const lower = `${clauseText} ${queryText}`.toLowerCase();
  const scores = new Map<EmotionLabel, number>();

  for (const rule of EMOTION_KEYWORD_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (lower.includes(kw.toLowerCase())) {
        score += kw.length >= 2 ? 1.25 : 0.7;
      }
    }
    if (score > 0) {
      scores.set(rule.category, (scores.get(rule.category) ?? 0) + score);
    }
  }

  // Optional tag hits from slimEntries
  if (slimEntries && slimEntries.length > 0) {
    for (const entry of slimEntries) {
      const cat = entry.c as EmotionLabel;
      if (!entry.t) continue;
      for (const tag of entry.t.split(/\s+/)) {
        if (tag.length >= 2 && lower.includes(tag.toLowerCase())) {
          scores.set(cat, (scores.get(cat) ?? 0) + 0.45);
        }
      }
    }
  }

  const hasExclaim = /[！!]/.test(clauseText);
  const hasQuestion = /[？?]/.test(clauseText);
  const hasEllipsis = /\.{3}|…|～|~/.test(clauseText);

  let bestEmotion: LlmEmotion = 'none';
  let bestScore = 0;

  for (const [emotion, sc] of scores.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      bestEmotion = emotion;
    }
  }

  if (bestScore === 0) {
    if (hasQuestion) {
      bestEmotion = '吐槽';
      bestScore = 0.6;
    } else if (hasExclaim) {
      bestEmotion = '驚訝';
      bestScore = 0.6;
    } else if (hasEllipsis) {
      bestEmotion = '無奈';
      bestScore = 0.5;
    }
  }

  if (bestEmotion === 'none') {
    return {
      i: sentenceNumber,
      emotion: 'none',
      intensity: 1,
      action: 'none',
      sarcasm: false,
    };
  }

  const effectiveStrength = bestScore + (hasExclaim ? 0.8 : 0);
  const intensity: 1 | 2 | 3 =
    effectiveStrength >= 2.1 ? 3 : effectiveStrength >= 1.0 ? 2 : 1;

  let matchedAction: LlmAction = 'none';
  for (const hint of ACTION_KEYWORD_HINTS) {
    if (hint.keywords.some((kw) => lower.includes(kw))) {
      matchedAction = hint.action;
      break;
    }
  }

  return {
    i: sentenceNumber,
    emotion: bestEmotion,
    intensity,
    action: matchedAction,
    sarcasm: false,
  };
}
