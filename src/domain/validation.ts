import { ENTRY_CATEGORIES, EntryCategory, MAX_EXCERPT_LENGTH } from './constants';
import { NovelInput } from './types';

export function isValidCategory(value: unknown): value is EntryCategory {
  return typeof value === 'string' && (ENTRY_CATEGORIES as readonly string[]).includes(value);
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateOptionalHttpUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!isSafeHttpUrl(trimmed)) {
    return 'Source URL must begin with http:// or https:// and be a valid URL.';
  }
  return null;
}

export function validateChapterNumber(
  chapter: number,
  maxChapter?: number
): string | null {
  if (!Number.isInteger(chapter) || chapter < 0) {
    return 'Chapter number must be a whole number of 0 or greater.';
  }
  if (maxChapter !== undefined && chapter > maxChapter) {
    return `Chapter ${chapter} cannot exceed your current reading progress (Chapter ${maxChapter}).`;
  }
  return null;
}

export function validateExcerpt(excerpt: string, chapter: number, currentChapter: number): string | null {
  const chapterError = validateChapterNumber(chapter, currentChapter);
  if (chapterError) return chapterError;

  if (!excerpt || excerpt.trim().length === 0) {
    return 'Please paste a chapter excerpt before requesting AI suggestions.';
  }
  if (excerpt.length > MAX_EXCERPT_LENGTH) {
    return `Excerpt is ${excerpt.length.toLocaleString()} characters, exceeding the ${MAX_EXCERPT_LENGTH.toLocaleString()}-character limit. Please split it into smaller parts.`;
  }
  return null;
}

export function validateNovelInput(input: NovelInput): string | null {
  if (!input.title || input.title.trim().length === 0) {
    return 'Novel title is required.';
  }
  const urlError = validateOptionalHttpUrl(input.sourceUrl);
  if (urlError) return urlError;
  if (input.currentChapter !== undefined) {
    const chapterError = validateChapterNumber(input.currentChapter);
    if (chapterError) return chapterError;
  }
  return null;
}

export function validateEntryInput(input: {
  name: string;
  category: string;
  chapterNumber: number;
  currentChapter: number;
}): string | null {
  if (!input.name || input.name.trim().length === 0) {
    return 'Entry name is required.';
  }
  if (!isValidCategory(input.category)) {
    return 'Please choose a valid glossary category.';
  }
  const chapterError = validateChapterNumber(input.chapterNumber, input.currentChapter);
  if (chapterError) return chapterError;
  return null;
}

export function parseAliasesInput(raw: string): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const part of raw.split(',')) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      aliases.push(cleaned);
    }
  }
  return aliases;
}

export function parseConflictMessage(errorMessage: string): string[] | null {
  const match = errorMessage.match(/CONFLICT:([0-9a-fA-F,-]+)/);
  if (!match || !match[1]) return null;
  return match[1]
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}
