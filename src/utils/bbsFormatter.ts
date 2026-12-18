import type {
  ConvertedSegment,
  FormatOptions,
  FormattedOutput,
  FormattedPart,
  KaomojiCandidate,
} from '../types/kaomoji';

const WRETCH_TOP_DIVIDER = '．°∴°．°★．°∴°．°★．°∴°．';
const WRETCH_BOTTOM_DIVIDER = '☆．·°∴°·．☆°°♥．·°∴°·．☆';
const PTT_DIVIDER = '───────────────────────────────────────';

function getActiveCandidate(seg: ConvertedSegment): KaomojiCandidate | null {
  if (seg.selectedCandidateIdx < 0 || seg.selectedCandidateIdx >= seg.candidates.length) {
    return null;
  }
  return seg.candidates[seg.selectedCandidateIdx];
}

function formatPttTimestamp(date = new Date()): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = days[date.getDay()];
  const m = months[date.getMonth()];
  const dayNum = String(date.getDate()).padStart(2, ' ');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${d} ${m} ${dayNum} ${time} ${date.getFullYear()}`;
}

/**
 * Applies Wretch / Yahoo Kimo nostalgic tilde tweak to a clause string.
 */
function applyWretchTilde(text: string): string {
  // Replace trailing single full-width period (with optional closing quote) with ～
  return text.replace(/([^。])。([」』”’")）】》]*)$/, '$1～$2');
}

/**
 * Adjusts punctuation and inserts crisp BBS line breaks for PTT style.
 */
function applyPttCrispStyle(text: string): string {
  // Remove trailing single full-width period for crisp BBS line endings
  let result = text.replace(/([^。])。([」』”’")）】》]*)$/, '$1$2');

  // If a clause is long (> 30 chars) and contains Chinese commas, break cleanly at commas
  if (result.length > 30 && result.includes('，')) {
    const pieces = result.split('，');
    const lines: string[] = [];
    let current = '';
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      const withComma = i < pieces.length - 1 ? `${piece}，` : piece;
      if (current && current.length + withComma.length > 30) {
        lines.push(current.replace(/，$/, ''));
        current = withComma;
      } else {
        current += withComma;
      }
    }
    if (current) lines.push(current);
    result = lines.join('\n');
  }

  return result;
}

function pushTextPart(parts: FormattedPart[], text: string, tone: 'normal' | 'header' | 'divider' | 'signature' = 'normal') {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last && last.kind === 'text' && (last.tone ?? 'normal') === tone) {
    last.text += text;
  } else {
    parts.push({ kind: 'text', text, tone });
  }
}

export function formatConvertedArticle(
  segments: ConvertedSegment[],
  options: FormatOptions,
  timestampDate?: Date
): FormattedOutput {
  const parts: FormattedPart[] = [];
  const { era, placement, pttMeta } = options;

  if (segments.length === 0) {
    return { parts: [], plainText: '' };
  }

  // Era header
  if (era === 'wretch') {
    pushTextPart(parts, `${WRETCH_TOP_DIVIDER}\n\n`, 'divider');
  } else if (era === 'ptt' && pttMeta.showHeader) {
    const author = pttMeta.author.trim() || 'guest';
    const board = pttMeta.board.trim() || 'Gossiping';
    const title = pttMeta.title.trim() || '[心情] 今天的文章轉換紀錄';
    const authorCol = `作者  ${author}`.padEnd(42, ' ');
    const headerBlock =
      `${authorCol}看板  ${board}\n` +
      `標題  ${title}\n` +
      `時間  ${formatPttTimestamp(timestampDate)}\n`;
    pushTextPart(parts, headerBlock, 'header');
    pushTextPart(parts, `${PTT_DIVIDER}\n`, 'divider');
  }

  // Track whether we are at the start of a line (for Wretch full-width indentation)
  let atLineStart = true;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1];

    if (seg.type === 'break') {
      pushTextPart(parts, seg.text, 'normal');
      if (seg.text.includes('\n')) {
        atLineStart = true;
      }
      continue;
    }

    // Clause segment
    let clauseText = seg.text;
    if (era === 'wretch') {
      clauseText = applyWretchTilde(clauseText);
      if (atLineStart && !clauseText.startsWith('　')) {
        pushTextPart(parts, '　　', 'normal');
      }
    } else if (era === 'ptt') {
      clauseText = applyPttCrispStyle(clauseText);
    }

    pushTextPart(parts, clauseText, 'normal');
    atLineStart = false;

    const active = getActiveCandidate(seg);
    if (active) {
      if (placement === 'newline') {
        pushTextPart(parts, '\n', 'normal');
        if (era === 'wretch') {
          pushTextPart(parts, '　　', 'normal');
        }
        parts.push({
          kind: 'kaomoji',
          segmentIndex: seg.index,
          kaomoji: active.kaomoji,
          category: active.category,
          score: active.score,
          candidates: seg.candidates,
          selectedCandidateIdx: seg.selectedCandidateIdx,
        });
        if (nextSeg && nextSeg.type === 'clause') {
          pushTextPart(parts, '\n', 'normal');
          atLineStart = true;
        }
      } else {
        // Inline placement at sentence end
        pushTextPart(parts, ' ', 'normal');
        parts.push({
          kind: 'kaomoji',
          segmentIndex: seg.index,
          kaomoji: active.kaomoji,
          category: active.category,
          score: active.score,
          candidates: seg.candidates,
          selectedCandidateIdx: seg.selectedCandidateIdx,
        });

        if (nextSeg && nextSeg.type === 'clause') {
          if (era === 'ptt') {
            pushTextPart(parts, '\n', 'normal');
            atLineStart = true;
          } else {
            pushTextPart(parts, ' ', 'normal');
          }
        }
      }
    } else if (era === 'ptt' && nextSeg && nextSeg.type === 'clause') {
      // Even without kaomoji, PTT crisp mode puts separate sentences on crisp lines
      pushTextPart(parts, '\n', 'normal');
      atLineStart = true;
    }
  }

  // Era footer
  if (era === 'wretch') {
    pushTextPart(parts, `\n\n${WRETCH_BOTTOM_DIVIDER}`, 'divider');
  } else if (era === 'ptt' && pttMeta.showSignature) {
    const board = pttMeta.board.trim() || 'Gossiping';
    const sigBlock =
      `\n\n--\n` +
      `※ 發信站: 批踢踢實業坊(ptt.cc), 來自: 218.161.42.108\n` +
      `※ 文章網址: https://www.ptt.cc/bbs/${board}/M.1766041200.A.9F2.html`;
    pushTextPart(parts, sigBlock, 'signature');
  }

  const plainText = parts.map((p) => (p.kind === 'text' ? p.text : p.kaomoji)).join('');
  return { parts, plainText };
}
