import { validateAISuggestionsPayload } from '@/domain/aiSchema';
import { findVerbatimQuoteInExcerpt } from '@/domain/quotes';
import { AICandidate } from '@/domain/types';

describe('findVerbatimQuoteInExcerpt', () => {
  it('matches exact verbatim quotes directly', () => {
    const excerpt = 'Klein adjusted his monocle and stepped into the fog.';
    expect(findVerbatimQuoteInExcerpt(excerpt, 'stepped into the fog.')).toBe(
      'stepped into the fog.'
    );
  });

  it('normalizes smart quotes, dashes, and line breaks and returns the exact original slice', () => {
    const excerpt = '“Don’t look directly at the Crimson Moon,”\n   whispered Dunn—softly.';
    const llmQuote = '"Don\'t look directly at the Crimson Moon," whispered Dunn-softly.';
    const matched = findVerbatimQuoteInExcerpt(excerpt, llmQuote);

    expect(matched).toBe(excerpt);
    expect(excerpt.includes(matched!)).toBe(true);
  });

  it('returns null for paraphrased or hallucinated quotes', () => {
    const excerpt = 'Lin Feng drew the Cold Iron Blade from its sheath.';
    expect(findVerbatimQuoteInExcerpt(excerpt, 'Lin Feng unsheathed his legendary sword.')).toBeNull();
  });
});

describe('validateAISuggestionsPayload', () => {
  const excerpt =
    '“The Nighthawks patrol Tingen,” Dunn Smith told Klein Moretti after the ritual.';
  const candidatesByEntryId: Record<string, AICandidate> = {
    'entry-klein': {
      entryId: 'entry-klein',
      revisionId: 'rev-klein-1',
      chapterNumber: 3,
      name: 'Klein Moretti',
      aliases: ['Zhou Mingrui'],
      category: 'character',
      summary: 'History graduate.',
      details: 'Lives in Tingen.',
      createdAt: '2026-12-01T00:00:00Z',
      relatedEntryIds: [],
    },
  };

  it('drops individually quote-invalid suggestions while retaining valid ones and normalizing quotes', () => {
    const result = validateAISuggestionsPayload(
      {
        suggestions: [
          {
            action: 'update',
            temp_id: null,
            entry_id: 'entry-klein',
            name: 'Klein Moretti',
            aliases: ['Zhou Mingrui'],
            category: 'character',
            summary: 'Met Dunn Smith.',
            details: 'Spoke with Dunn after the ritual.',
            source_quote: '"The Nighthawks patrol Tingen," Dunn Smith told Klein Moretti',
            related_entry_ids: ['entry-klein', 'nonexistent-entry'], // self-link & invalid filtered
            related_temp_ids: ['draft_dunn', 'draft_invalid'],
          },
          {
            action: 'create',
            temp_id: 'draft_dunn',
            entry_id: null,
            name: 'Dunn Smith',
            aliases: [],
            category: 'character',
            summary: 'Nighthawks captain.',
            details: 'Spoke with Klein.',
            source_quote: 'Dunn Smith told Klein Moretti after the ritual.',
            related_entry_ids: ['entry-klein'],
            related_temp_ids: ['draft_dunn'], // self-link filtered
          },
          {
            action: 'create',
            temp_id: 'draft_invalid',
            entry_id: null,
            name: 'Hallucinated Villain',
            aliases: [],
            category: 'character',
            summary: 'Never appeared.',
            details: 'Invented.',
            source_quote: 'This sentence never appears in the text.',
            related_entry_ids: [],
            related_temp_ids: [],
          },
        ],
      },
      { excerpt, candidatesByEntryId }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.suggestions).toHaveLength(2);
    expect(result.droppedNotices).toHaveLength(1);
    expect(result.droppedNotices[0]?.name).toBe('Hallucinated Villain');

    const update = result.suggestions[0]!;
    expect(update.action).toBe('update');
    expect(excerpt.includes(update.sourceQuote)).toBe(true);
    expect(update.relatedEntryIds).toEqual([]);
    expect(update.relatedTempIds).toEqual(['draft_dunn']);

    const created = result.suggestions[1]!;
    expect(created.action).toBe('create');
    expect(created.relatedEntryIds).toEqual(['entry-klein']);
    expect(created.relatedTempIds).toEqual([]);
  });

  it('fails with a retryable error when zero suggestions pass validation', () => {
    const result = validateAISuggestionsPayload(
      {
        suggestions: [
          {
            action: 'create',
            temp_id: 'd1',
            entry_id: null,
            name: 'Fake',
            aliases: [],
            category: 'character',
            summary: 'Fake',
            details: '',
            source_quote: 'Not in excerpt',
            related_entry_ids: [],
            related_temp_ids: [],
          },
        ],
      },
      { excerpt, candidatesByEntryId }
    );

    expect(result.ok).toBe(false);
    expect(result.droppedNotices).toHaveLength(1);
  });
});
