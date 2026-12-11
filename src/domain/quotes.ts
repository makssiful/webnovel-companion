/**
 * Verbatim quote verification with light normalization (whitespace, line breaks,
 * and smart punctuation) that maps back to the exact verbatim substring in the
 * original excerpt.
 */

function normalizeChar(ch: string): string {
  switch (ch) {
    case '\u2018': // ‘
    case '\u2019': // ’
    case '\u201A': // ‚
    case '\u201B': // ‛
      return "'";
    case '\u201C': // “
    case '\u201D': // ”
    case '\u201E': // „
    case '\u201F': // ‟
      return '"';
    case '\u2013': // –
    case '\u2014': // —
    case '\u2212': // −
      return '-';
    case '\u00A0': // NBSP
      return ' ';
    default:
      return ch;
  }
}

interface NormalizedMap {
  normalized: string;
  /** originalStart[i] is the index in the original string where normalized[i] begins */
  originalStart: number[];
  /** originalEnd[i] is the exclusive end index in the original string for normalized[i] */
  originalEnd: number[];
}

function buildNormalizedMap(input: string): NormalizedMap {
  const chars: string[] = [];
  const originalStart: number[] = [];
  const originalEnd: number[] = [];

  let i = 0;
  while (i < input.length) {
    const ch = normalizeChar(input[i]!);
    if (/\s/.test(ch)) {
      const start = i;
      while (i < input.length && /\s/.test(normalizeChar(input[i]!))) {
        i += 1;
      }
      // Collapse runs of whitespace into a single space, skipping leading whitespace
      if (chars.length > 0) {
        chars.push(' ');
        originalStart.push(start);
        originalEnd.push(i);
      }
    } else if (ch === '\u2026') {
      // Ellipsis character -> '...'
      for (let k = 0; k < 3; k += 1) {
        chars.push('.');
        originalStart.push(i);
        originalEnd.push(i + 1);
      }
      i += 1;
    } else {
      chars.push(ch);
      originalStart.push(i);
      originalEnd.push(i + 1);
      i += 1;
    }
  }

  // Trim trailing collapsed space
  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop();
    originalStart.pop();
    originalEnd.pop();
  }

  return {
    normalized: chars.join(''),
    originalStart,
    originalEnd,
  };
}

/**
 * Returns the exact verbatim substring from `excerpt` matching `proposedQuote`,
 * or `null` if no match is found even after whitespace/smart-quote normalization.
 */
export function findVerbatimQuoteInExcerpt(
  excerpt: string,
  proposedQuote: string
): string | null {
  if (!excerpt || !proposedQuote) return null;

  const trimmed = proposedQuote.trim();
  if (!trimmed) return null;

  // Fast path: exact verbatim match
  const directIndex = excerpt.indexOf(trimmed);
  if (directIndex !== -1) {
    return excerpt.slice(directIndex, directIndex + trimmed.length);
  }

  // Normalized path: collapse whitespace/line-breaks and normalize smart punctuation
  const normExcerpt = buildNormalizedMap(excerpt);
  const normQuote = buildNormalizedMap(trimmed).normalized;

  if (!normQuote) return null;

  const matchIdx = normExcerpt.normalized.indexOf(normQuote);
  if (matchIdx === -1) return null;

  const origStart = normExcerpt.originalStart[matchIdx];
  const origEnd = normExcerpt.originalEnd[matchIdx + normQuote.length - 1];
  if (origStart === undefined || origEnd === undefined) return null;

  const exactSlice = excerpt.slice(origStart, origEnd);
  return excerpt.includes(exactSlice) ? exactSlice : null;
}
