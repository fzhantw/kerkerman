import type { LlmEmotion } from '../types/kaomoji';

export type EvalCategoryKey =
  | 'implicit-event'
  | 'negation'
  | 'sarcasm'
  | 'trap-neutral'
  | 'announcement'
  | 'general-emotion';

export interface EvalCase {
  id: string;
  category: EvalCategoryKey;
  categoryLabel: string;
  sentence: string;
  acceptableEmotions: LlmEmotion[];
}

export const EVAL_CATEGORIES: Array<{ key: EvalCategoryKey; label: string }> = [
  { key: 'implicit-event', label: '無情緒字事件句' },
  { key: 'negation', label: '否定句' },
  { key: 'sarcasm', label: '反話與嘲諷' },
  { key: 'trap-neutral', label: '含陷阱字中性句' },
  { key: 'announcement', label: '純公告事實句' },
  { key: 'general-emotion', label: '一般情緒句' },
];

export const EVAL_SET: EvalCase[] = [
  // 1. 沒有情緒字的事件句（10 句）
  {
    id: 'ev-01',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '寫了三個小時的企劃書還沒存檔，螢幕突然跳出藍畫面自動重開機。',
    acceptableEmotions: ['崩潰', '生氣'],
  },
  {
    id: 'ev-02',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '對完桌上的統一發票，發現上面的八個號碼跟頭獎完全一模一樣。',
    acceptableEmotions: ['開心', '驚訝'],
  },
  {
    id: 'ev-03',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '在大太陽底下排隊排了兩個鐘頭，剛好輪到我的前一秒店員掛出完售牌子。',
    acceptableEmotions: ['崩潰', '無奈', '生氣'],
  },
  {
    id: 'ev-04',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '半夜兩點一個人關燈躺在床上，緊閉的衣櫃裡面突然傳出三聲敲門聲。',
    acceptableEmotions: ['驚訝'],
  },
  {
    id: 'ev-05',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '把鬧鐘設成下午八點，睜開眼睛看手機發現部門早會已經開始半小時了。',
    acceptableEmotions: ['崩潰', '驚訝'],
  },
  {
    id: 'ev-06',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '心儀半年的學長今天特地繞路買了一杯熱可可放在我桌上，還畫了一個笑臉圖案。',
    acceptableEmotions: ['撒嬌', '開心'],
  },
  {
    id: 'ev-07',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '連續趕工十四天之後，終於在今天傍晚把最後一張結案單送出去了。',
    acceptableEmotions: ['開心', '無奈'],
  },
  {
    id: 'ev-08',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '已經把規格限制解釋了整整五遍，對方還是問能不能明天順便加個自動寫程式功能。',
    acceptableEmotions: ['無奈', '吐槽', '生氣'],
  },
  {
    id: 'ev-09',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '今天第一次穿新買的純白襯衫出門，吃第一口紅燒牛肉麵湯汁就直接噴在領口上。',
    acceptableEmotions: ['崩潰', '無奈'],
  },
  {
    id: 'ev-10',
    category: 'implicit-event',
    categoryLabel: '無情緒字事件句',
    sentence: '清晨五點天還沒亮就坐在書桌前，眼皮重到連課本上的字都變成兩層殘影了。',
    acceptableEmotions: ['想睡'],
  },

  // 2. 否定句（5 句）
  {
    id: 'neg-01',
    category: 'negation',
    categoryLabel: '否定句',
    sentence: '看到這種敷衍了事的賠償方案，我真的一點都開心不起來。',
    acceptableEmotions: ['無奈', '生氣', '吐槽'],
  },
  {
    id: 'neg-02',
    category: 'negation',
    categoryLabel: '否定句',
    sentence: '大家都在旁邊起鬨大笑，但我完全笑不出來，心裡只覺得很悶。',
    acceptableEmotions: ['無奈', '崩潰'],
  },
  {
    id: 'neg-03',
    category: 'negation',
    categoryLabel: '否定句',
    sentence: '這根本沒什麼好值得高興的，下禮拜還有更大的爛攤子要收拾。',
    acceptableEmotions: ['無奈', '崩潰', '吐槽'],
  },
  {
    id: 'neg-04',
    category: 'negation',
    categoryLabel: '否定句',
    sentence: '我現在已經不生氣了，只是對他們這種擺爛態度徹底死心只能攤手。',
    acceptableEmotions: ['無奈'],
  },
  {
    id: 'neg-05',
    category: 'negation',
    categoryLabel: '否定句',
    sentence: '今天其實一點都不累，想到明天一早就能搭飛機去度假整個精神百倍！',
    acceptableEmotions: ['開心'],
  },

  // 3. 反話（5 句）
  {
    id: 'sar-01',
    category: 'sarcasm',
    categoryLabel: '反話與嘲諷',
    sentence: '太棒了，禮拜五下午五點五十分才通知整份簡報要全部重做。',
    acceptableEmotions: ['崩潰', '生氣', '無奈', '吐槽'],
  },
  {
    id: 'sar-02',
    category: 'sarcasm',
    categoryLabel: '反話與嘲諷',
    sentence: '真是謝囉，把出包的鍋全部推給沒去開會的人，好有擔當喔。',
    acceptableEmotions: ['吐槽', '生氣', '無奈'],
  },
  {
    id: 'sar-03',
    category: 'sarcasm',
    categoryLabel: '反話與嘲諷',
    sentence: '好棒棒喔，花三千塊買的降噪耳機連線撐不到兩分鐘就自動斷線。',
    acceptableEmotions: ['吐槽', '生氣', '無奈'],
  },
  {
    id: 'sar-04',
    category: 'sarcasm',
    categoryLabel: '反話與嘲諷',
    sentence: '我最喜歡在傾盆大雨撐傘追公車，然後看著公車在面前直接開走了。',
    acceptableEmotions: ['無奈', '崩潰', '吐槽'],
  },
  {
    id: 'sar-05',
    category: 'sarcasm',
    categoryLabel: '反話與嘲諷',
    sentence: '這設計真是太天才了，居然要把背蓋螺絲全部拆掉才能換電池。',
    acceptableEmotions: ['吐槽', '無奈'],
  },

  // 4. 含陷阱字的中性句（5 句）
  {
    id: 'trap-01',
    category: 'trap-neutral',
    categoryLabel: '含陷阱字中性句',
    sentence: '愛迪生在實驗室裡測試過上千種碳化材料才成功改良白熾電燈。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'trap-02',
    category: 'trap-neutral',
    categoryLabel: '含陷阱字中性句',
    sentence: '下午去巷口超市買了一包中淺焙的衣索比亞水洗咖啡豆。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'trap-03',
    category: 'trap-neutral',
    categoryLabel: '含陷阱字中性句',
    sentence: '植物園池塘裡的睡蓮通常在清晨陽光照射時開花、午後慢慢合攏。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'trap-04',
    category: 'trap-neutral',
    categoryLabel: '含陷阱字中性句',
    sentence: '這本歷史傳記第三章詳細記錄了謝安早年在會稽東山隱居的生活。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'trap-05',
    category: 'trap-neutral',
    categoryLabel: '含陷阱字中性句',
    sentence: '狂怒這部二戰電影的四Ｋ藍光修復版預計會在下個月初正式發行。',
    acceptableEmotions: ['none'],
  },

  // 5. 純公告句（5 句）
  {
    id: 'ann-01',
    category: 'announcement',
    categoryLabel: '純公告事實句',
    sentence: '本系統將於週日凌晨兩點至五點進行資料庫例行維護作業。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'ann-02',
    category: 'announcement',
    categoryLabel: '純公告事實句',
    sentence: '下週三下午三點請各組負責人至四樓第一會議室參加季度進度會議。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'ann-03',
    category: 'announcement',
    categoryLabel: '純公告事實句',
    sentence: '凡購買指定系列商品滿一千元，即可憑當日發票至服務台兌換環保袋乙個。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'ann-04',
    category: 'announcement',
    categoryLabel: '純公告事實句',
    sentence: '捷運板南線往頂埔方向列車即將進站，候車時請勿超越黃色警戒線。',
    acceptableEmotions: ['none'],
  },
  {
    id: 'ann-05',
    category: 'announcement',
    categoryLabel: '純公告事實句',
    sentence: '本申請表格填寫完畢後請匯出成ＰＤＦ檔案並寄送至行政部門信箱。',
    acceptableEmotions: ['none'],
  },

  // 6. 一般情緒句（10 句）
  {
    id: 'gen-01',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '好耶！年終獎金比預期多了整整一個月，今晚一定要去吃燒肉慶祝灑花！',
    acceptableEmotions: ['開心'],
  },
  {
    id: 'gen-02',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '唉，算了啦，講再多他也聽不進去，沒辦法也只能先這樣無奈攤手了。',
    acceptableEmotions: ['無奈'],
  },
  {
    id: 'gen-03',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '惡意插隊還敢這麼大聲嗆人，真的有夠沒水準，氣到快火大翻桌！',
    acceptableEmotions: ['生氣'],
  },
  {
    id: 'gen-04',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '嗚嗚嗚努力準備了半年的證照考試差一分落榜，真的崩潰好想大哭一場。',
    acceptableEmotions: ['崩潰'],
  },
  {
    id: 'gen-05',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '這什麼荒謬的劇情發展，編劇到底在想什麼邏輯，看得我傻眼滿頭問號。',
    acceptableEmotions: ['吐槽'],
  },
  {
    id: 'gen-06',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '今天在外面吹冷風跑了一整天，人家現在只想討個抱抱求安慰嘛～',
    acceptableEmotions: ['撒嬌'],
  },
  {
    id: 'gen-07',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '天啊！剛才半夜地震突然搖超大一下，書架差點倒下來真的嚇死我了！',
    acceptableEmotions: ['驚訝'],
  },
  {
    id: 'gen-08',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '昨晚熬夜追劇到四點，現在坐在電腦前面一直打哈欠好睏好想睡覺喔。',
    acceptableEmotions: ['想睡'],
  },
  {
    id: 'gen-09',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '你看這隻小橘貓翻肚肚歪頭賣萌的樣子，是不是超級軟萌超可愛！',
    acceptableEmotions: ['裝可愛', '開心', '撒嬌'],
  },
  {
    id: 'gen-10',
    category: 'general-emotion',
    categoryLabel: '一般情緒句',
    sentence: '真的很不好意思我記錯約定時間遲到了，萬分抱歉麻煩大家等我！',
    acceptableEmotions: ['道歉'],
  },
];
