import { AICandidate, RateLimitError, ValidationError } from '@/domain/types';
import { handleExtractGlossary } from '@/edge/extractGlossaryHandler';

describe('handleExtractGlossary', () => {
  const baseCandidates: AICandidate[] = [
    {
      entryId: 'entry-1',
      revisionId: 'rev-1',
      chapterNumber: 5,
      name: 'Lin Feng',
      aliases: ['Young Master Lin'],
      category: 'character',
      summary: 'Outer disciple.',
      details: 'Trains in the valley.',
      createdAt: '2026-12-01T00:00:00Z',
      relatedEntryIds: [],
    },
  ];

  it('rejects excerpt chapters above novel current_chapter', async () => {
    await expect(
      handleExtractGlossary(
        { novelId: 'novel-1', excerptChapter: 15, excerpt: 'Future spoiler text.' },
        {
          provider: 'fake',
          getNovelCurrentChapter: async () => 10,
          consumeRateLimit: async () => true,
          getCandidatesAtChapter: async () => baseCandidates,
        }
      )
    ).rejects.toThrow(ValidationError);
  });

  it('enforces per-account rate limiting', async () => {
    await expect(
      handleExtractGlossary(
        { novelId: 'novel-1', excerptChapter: 5, excerpt: 'Lin Feng reached Azure Cloud Sect.' },
        {
          provider: 'fake',
          getNovelCurrentChapter: async () => 10,
          consumeRateLimit: async () => false,
          getCandidatesAtChapter: async () => baseCandidates,
        }
      )
    ).rejects.toThrow(RateLimitError);
  });

  it('loads candidates strictly at excerptChapter (not currentChapter) and validates quotes', async () => {
    const requestedChapters: number[] = [];
    const excerpt =
      'Lin Feng entered the Azure Cloud Sect and met Elder Bai beside Jade Peak.';

    const res = await handleExtractGlossary(
      { novelId: 'novel-1', excerptChapter: 5, excerpt },
      {
        provider: 'fake',
        getNovelCurrentChapter: async () => 50,
        consumeRateLimit: async () => true,
        getCandidatesAtChapter: async (_novelId, ch) => {
          requestedChapters.push(ch);
          return baseCandidates;
        },
      }
    );

    expect(requestedChapters).toEqual([5]);
    expect(res.suggestions.length).toBeGreaterThanOrEqual(2);
    for (const s of res.suggestions) {
      expect(excerpt.includes(s.sourceQuote)).toBe(true);
    }
    expect(res.suggestions.some((s) => s.action === 'update' && s.entryId === 'entry-1')).toBe(true);
    expect(res.suggestions.some((s) => s.action === 'create')).toBe(true);
  });

  it('handles OpenAI Responses API structured JSON and drops individually invalid quotes', async () => {
    const excerpt = '“The Gray Fog stirred,” Klein murmured quietly.';
    const mockFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        output_text: JSON.stringify({
          suggestions: [
            {
              action: 'create',
              temp_id: 'draft_fog',
              entry_id: null,
              name: 'Gray Fog',
              aliases: [],
              category: 'place',
              summary: 'Mysterious realm.',
              details: 'Stirred around Klein.',
              source_quote: '"The Gray Fog stirred," Klein murmured quietly.',
              related_entry_ids: [],
              related_temp_ids: [],
            },
            {
              action: 'create',
              temp_id: 'draft_bad',
              entry_id: null,
              name: 'Invented Thing',
              aliases: [],
              category: 'item',
              summary: 'Hallucinated.',
              details: '',
              source_quote: 'Quote not present in text.',
              related_entry_ids: [],
              related_temp_ids: [],
            },
          ],
        }),
      }),
    })) as unknown as typeof fetch;

    const res = await handleExtractGlossary(
      { novelId: 'novel-1', excerptChapter: 1, excerpt },
      {
        provider: 'openai',
        openAiApiKey: 'test-secret-key',
        openAiModel: 'gpt-4.1-mini',
        getNovelCurrentChapter: async () => 5,
        consumeRateLimit: async () => true,
        getCandidatesAtChapter: async () => [],
        fetchImpl: mockFetch,
      }
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0]?.sourceQuote).toBe(excerpt);
    expect(res.droppedNotices).toHaveLength(1);
  });
});
