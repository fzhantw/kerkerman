export interface RawSegment {
  index: number;
  type: 'clause' | 'break';
  text: string;
  eligible: boolean;
  queryText: string;
}

const FILLER_CONJUNCTIONS = new Set([
  '然後',
  '但是',
  '不過',
  '而且',
  '所以',
  '因為',
  '可是',
  '其實',
  '話說',
  '總之',
  '因此',
  '接著',
  '於是',
  '另外',
  '此外',
  '然而',
  '雖然',
  '只是',
  '反正',
  '對了',
  '順便一提',
  '就是',
  '那個',
  '這個',
  '同時',
  '總而言之',
  '換句話說',
  '首先',
  '其次',
  '最後',
  '還有',
  '再來',
  '畢竟',
  '甚至',
  '況且',
  '否則',
  '不然',
  '結果',
  '原來',
  '後來',
  '總結',
  '順帶一提',
]);

const SHORT_EMOTION_EXCEPTIONS = new Set([
  '好耶',
  '太棒',
  '超讚',
  '讚',
  '爽',
  '哭啊',
  '哭',
  '大哭',
  '嗚嗚',
  '崩潰',
  '絕望',
  '好慘',
  '慘',
  '傻眼',
  '無言',
  '氣死',
  '怒',
  '超怒',
  '好氣',
  '火大',
  '累',
  '好累',
  '想睡',
  '好睏',
  '愛你',
  '喜歡',
  '害羞',
  '暈',
  '好暈',
  '心動',
  '抱歉',
  '拍謝',
  '歹勢',
  '謝啦',
  '謝謝',
  '感謝',
  '拜託',
  '救命',
  '天啊',
  '真假',
  '笑死',
  '哈哈',
  '推',
  '推爆',
  '可愛',
  '好萌',
  'GG',
  'gg',
  'OMG',
  'omg',
]);

const LEADING_FILLER_RE =
  /^(然後|但是|不過|而且|所以|因為|可是|其實|話說|總之|因此|接著|於是|另外|此外|然而|雖然|只是|反正|對了|結果|後來)[，、,\s]+/;

const CLAUSE_STRIP_RE = /^[\s「」『』""''()（）【】《》〈〉。！？；!?，、,.~～…‧·\-—:：]+|[\s「」『』""''()（）【】《》〈〉。！？；!?，、,.~～…‧·\-—:：]+$/g;

// Matches:
// 1. A run of newlines (plus optional surrounding horizontal whitespace) -> break
// 2. Non-newline text ending with sentence punctuation (plus optional closing quotes/brackets) -> clause
const TOKEN_RE = /(\n+)|([^\n]*?[。！？；!?]+[」』”’")）】》〉]*|[^\n]+)/g;

function isSubstantiveClause(rawText: string): { eligible: boolean; queryText: string } {
  const core = rawText.replace(CLAUSE_STRIP_RE, '').trim();
  if (!core) {
    return { eligible: false, queryText: '' };
  }

  // Filter out pure URLs or pure numbers/punctuation
  if (/^https?:\/\/\S+$/i.test(core)) {
    return { eligible: false, queryText: '' };
  }
  if (/^[0-9\s.,:;+\-*/=<>()[\]{}|\\/_~@#$%^&]+$/.test(core)) {
    return { eligible: false, queryText: '' };
  }

  // Strip a trailing casual particle if checking short conjunctions (e.g. "然後呢", "但是吧")
  const coreWithoutParticle = core.replace(/[呢嗎吧啊啦喔哦嘛呀]+$/, '');
  if (FILLER_CONJUNCTIONS.has(core) || FILLER_CONJUNCTIONS.has(coreWithoutParticle)) {
    return { eligible: false, queryText: '' };
  }

  if (core.length <= 2 && !SHORT_EMOTION_EXCEPTIONS.has(core)) {
    return { eligible: false, queryText: '' };
  }

  // Strip leading filler conjunction only for embedding query purity
  const cleanedForQuery = rawText.trim().replace(LEADING_FILLER_RE, '').trim();
  const queryCore = cleanedForQuery.replace(CLAUSE_STRIP_RE, '').trim();
  if (!queryCore || FILLER_CONJUNCTIONS.has(queryCore)) {
    return { eligible: false, queryText: '' };
  }

  return {
    eligible: true,
    queryText: cleanedForQuery || core,
  };
}

/**
 * Splits an article into lossless segments preserving newlines and paragraph structure.
 * Joining all returned `segment.text` values reproduces the normalized input exactly.
 */
export function segmentArticle(input: string): RawSegment[] {
  const normalized = input.replace(/\r\n/g, '\n');
  if (!normalized) return [];

  const segments: RawSegment[] = [];
  let index = 0;

  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(normalized)) !== null) {
    const token = match[0];
    if (!token) continue;

    if (match[1]) {
      segments.push({
        index: index++,
        type: 'break',
        text: token,
        eligible: false,
        queryText: '',
      });
    } else {
      // Preserve trailing spaces before next token cleanly; if only whitespace, mark as break
      if (/^[ \t]+$/.test(token)) {
        segments.push({
          index: index++,
          type: 'break',
          text: token,
          eligible: false,
          queryText: '',
        });
      } else {
        const { eligible, queryText } = isSubstantiveClause(token);
        segments.push({
          index: index++,
          type: 'clause',
          text: token,
          eligible,
          queryText,
        });
      }
    }
  }

  return segments;
}
