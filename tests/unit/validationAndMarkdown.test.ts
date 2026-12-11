import { MAX_EXCERPT_LENGTH } from '@/domain/constants';
import { parseSafeMarkdown } from '@/domain/markdown';
import {
  isSafeHttpUrl,
  validateChapterNumber,
  validateExcerpt,
  validateNovelInput,
} from '@/domain/validation';

describe('URL and input validation', () => {
  it('allows only http:// and https:// URLs', () => {
    expect(isSafeHttpUrl('https://example.com/novel/1')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8081/book')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('intent://evil#Intent;end')).toBe(false);
    expect(isSafeHttpUrl('ftp://files.example.com')).toBe(false);
  });

  it('rejects invalid novel source_url schemes', () => {
    expect(
      validateNovelInput({ title: 'Test Novel', sourceUrl: 'javascript:alert(1)' })
    ).toMatch(/http:\/\/ or https:\/\//);
    expect(
      validateNovelInput({ title: 'Test Novel', sourceUrl: 'https://example.com' })
    ).toBeNull();
  });

  it('rejects chapters above current progress and excerpts over 40,000 chars', () => {
    expect(validateChapterNumber(-1)).toBeTruthy();
    expect(validateChapterNumber(15, 10)).toMatch(/cannot exceed/);
    expect(validateExcerpt('', 5, 10)).toBeTruthy();
    expect(validateExcerpt('a'.repeat(MAX_EXCERPT_LENGTH + 1), 5, 10)).toMatch(/exceeding/);
    expect(validateExcerpt('Valid chapter text.', 5, 10)).toBeNull();
  });
});

describe('parseSafeMarkdown', () => {
  it('keeps raw HTML as plain text and strips unsafe link schemes', () => {
    const md = [
      '# Overview',
      'Contains <script>alert("xss")</script> and [Safe Link](https://example.com) plus [Bad Link](javascript:alert(1)).',
      '- **Bold** bullet with <img src=x onerror=alert(1)>',
    ].join('\n');

    const blocks = parseSafeMarkdown(md);
    expect(blocks).toHaveLength(3);

    const para = blocks[1]!;
    expect(para.type).toBe('paragraph');
    if (para.type !== 'paragraph') return;

    const links = para.tokens.filter((t) => t.type === 'link');
    expect(links).toEqual([{ type: 'link', label: 'Safe Link', href: 'https://example.com' }]);

    const combinedText = para.tokens
      .map((t) => ('value' in t ? t.value : t.label))
      .join('');
    expect(combinedText).toContain('<script>alert("xss")</script>');
    expect(combinedText).toContain('Bad Link');
    expect(combinedText).not.toContain('javascript:');
  });
});
