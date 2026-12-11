import { isSafeHttpUrl } from './validation';

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; tokens: InlineToken[] }
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'blockquote'; tokens: InlineToken[] }
  | { type: 'list_item'; tokens: InlineToken[] }
  | { type: 'code_block'; code: string };

/**
 * Parses inline Markdown safely:
 * - Never interprets or executes raw HTML tags (rendered literally as text).
 * - Only converts `[label](url)` into a clickable link when `url` is `http://` or `https://`.
 *   Any unsafe link scheme (e.g. `javascript:`, `data:`, `intent:`) is downgraded to plain text.
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }

    const segment = match[0];
    if (segment.startsWith('**') && segment.endsWith('**')) {
      tokens.push({ type: 'bold', value: segment.slice(2, -2) });
    } else if (segment.startsWith('*') && segment.endsWith('*')) {
      tokens.push({ type: 'italic', value: segment.slice(1, -1) });
    } else if (segment.startsWith('`') && segment.endsWith('`')) {
      tokens.push({ type: 'code', value: segment.slice(1, -1) });
    } else if (segment.startsWith('[')) {
      const linkMatch = segment.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && linkMatch[1] && linkMatch[2]) {
        const label = linkMatch[1];
        const rawHref = linkMatch[2].trim();
        if (isSafeHttpUrl(rawHref)) {
          tokens.push({ type: 'link', label, href: rawHref });
        } else {
          // Strip unsafe scheme; render label as plain text only
          tokens.push({ type: 'text', value: label });
        }
      } else {
        tokens.push({ type: 'text', value: segment });
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return tokens.length > 0 ? tokens : [{ type: 'text', value: '' }];
}

/**
 * Parses a Markdown string into safe render blocks. Raw HTML is never executed or
 * parsed into DOM nodes; it remains plain text.
 */
export function parseSafeMarkdown(markdown: string): MarkdownBlock[] {
  if (!markdown || !markdown.trim()) return [];

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let inCodeFence = false;
  let codeLines: string[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    blocks.push({
      type: 'paragraph',
      tokens: parseInlineMarkdown(paragraphLines.join(' ').trim()),
    });
    paragraphLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine;

    if (line.trim().startsWith('```')) {
      flushParagraph();
      if (inCodeFence) {
        blocks.push({ type: 'code_block', code: codeLines.join('\n') });
        codeLines = [];
        inCodeFence = false;
      } else {
        inCodeFence = true;
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(line);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3,
        tokens: parseInlineMarkdown(headingMatch[2].trim()),
      });
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      blocks.push({
        type: 'blockquote',
        tokens: parseInlineMarkdown((quoteMatch[1] ?? '').trim()),
      });
      continue;
    }

    const listMatch = line.match(/^[-*+]\s+(.+)$/);
    if (listMatch && listMatch[1]) {
      flushParagraph();
      blocks.push({
        type: 'list_item',
        tokens: parseInlineMarkdown(listMatch[1].trim()),
      });
      continue;
    }

    paragraphLines.push(line.trim());
  }

  if (inCodeFence && codeLines.length > 0) {
    blocks.push({ type: 'code_block', code: codeLines.join('\n') });
  }
  flushParagraph();

  return blocks;
}
