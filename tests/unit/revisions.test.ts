import {
  findNewerVisibleChapter,
  pruneRejectedDraftLinks,
  selectAICandidates,
  selectVisibleRevision,
} from '@/domain/revisions';
import { AICandidate, ReviewDraft, VisibleEntry } from '@/domain/types';

describe('selectVisibleRevision', () => {
  const revisions = [
    { id: 'rev-1', chapterNumber: 5, createdAt: '2026-12-01T10:00:00Z', name: 'Ch5 Old' },
    { id: 'rev-2', chapterNumber: 5, createdAt: '2026-12-01T11:00:00Z', name: 'Ch5 Newer' },
    { id: 'rev-3', chapterNumber: 12, createdAt: '2026-12-02T10:00:00Z', name: 'Ch12' },
    { id: 'rev-4', chapterNumber: 20, createdAt: '2026-12-03T10:00:00Z', name: 'Ch20 Spoiler' },
  ];

  it('returns null before any revision exists', () => {
    expect(selectVisibleRevision(revisions, 4)).toBeNull();
  });

  it('breaks same-chapter ties by createdAt then id', () => {
    expect(selectVisibleRevision(revisions, 5)?.id).toBe('rev-2');
    const sameTime = [
      { id: 'a-id', chapterNumber: 5, createdAt: '2026-12-01T11:00:00Z' },
      { id: 'z-id', chapterNumber: 5, createdAt: '2026-12-01T11:00:00Z' },
    ];
    expect(selectVisibleRevision(sameTime, 5)?.id).toBe('z-id');
  });

  it('selects latest revision at or before progress and hides later ones when rewound', () => {
    expect(selectVisibleRevision(revisions, 15)?.id).toBe('rev-3');
    expect(selectVisibleRevision(revisions, 25)?.id).toBe('rev-4');
    // Rewind back to chapter 11
    expect(selectVisibleRevision(revisions, 11)?.id).toBe('rev-2');
  });
});

describe('selectAICandidates', () => {
  it('prioritizes candidates mentioned by name or alias and respects char budget', () => {
    const candidates: AICandidate[] = Array.from({ length: 15 }, (_, idx) => ({
      entryId: `entry-${idx}`,
      revisionId: `rev-${idx}`,
      chapterNumber: 10,
      name: idx === 12 ? 'Azure Cloud Sect' : `Unrelated Character ${idx}`,
      aliases: idx === 14 ? ['Old Monster Lin'] : [],
      category: 'character',
      summary: `Summary ${idx}`,
      details: 'x'.repeat(500),
      createdAt: `2026-12-01T10:${String(idx).padStart(2, '0')}:00Z`,
      relatedEntryIds: [],
    }));

    const excerpt = 'Old Monster Lin returned to the Azure Cloud Sect before dawn.';
    const { fullCandidates, compactCandidates } = selectAICandidates(candidates, excerpt, {
      maxFullCandidates: 3,
      charBudget: 2500,
    });

    expect(fullCandidates.map((c) => c.entryId)).toContain('entry-12');
    expect(fullCandidates.map((c) => c.entryId)).toContain('entry-14');
    expect(fullCandidates.length).toBeLessThanOrEqual(3);
    expect(compactCandidates.length).toBeGreaterThan(0);
  });
});

describe('pruneRejectedDraftLinks', () => {
  it('removes pending temp_id links when target draft is rejected and records warning names', () => {
    const drafts: ReviewDraft[] = [
      {
        draftKey: 'c1',
        action: 'create',
        decision: 'accepted',
        tempId: 'draft_1',
        name: 'Lin Feng',
        aliases: [],
        category: 'character',
        summary: 'Disciple',
        details: '',
        sourceQuote: 'Lin Feng entered the Azure Cloud Sect.',
        relatedEntryIds: [],
        relatedTempIds: ['draft_2'],
        prunedLinkNames: [],
      },
      {
        draftKey: 'c2',
        action: 'create',
        decision: 'rejected',
        tempId: 'draft_2',
        name: 'Azure Cloud Sect',
        aliases: [],
        category: 'faction',
        summary: 'Sect',
        details: '',
        sourceQuote: 'Lin Feng entered the Azure Cloud Sect.',
        relatedEntryIds: [],
        relatedTempIds: ['draft_1'],
        prunedLinkNames: [],
      },
    ];

    const pruned = pruneRejectedDraftLinks(drafts);
    expect(pruned[0]?.relatedTempIds).toEqual([]);
    expect(pruned[0]?.prunedLinkNames).toEqual(['Azure Cloud Sect']);
  });
});

describe('findNewerVisibleChapter', () => {
  it('returns newer visible chapter when editing/extracting at an earlier chapter', () => {
    const visibleAtCurrent: VisibleEntry[] = [
      {
        entryId: 'e1',
        revisionId: 'r95',
        novelId: 'n1',
        novelTitle: 'Novel',
        novelCurrentChapter: 100,
        chapterNumber: 95,
        name: 'Klein',
        aliases: [],
        category: 'character',
        summary: '',
        details: '',
        sourceExcerptId: null,
        sourceQuote: null,
        origin: 'manual',
        createdAt: '2026-12-05T00:00:00Z',
      },
    ];

    expect(findNewerVisibleChapter('e1', 50, visibleAtCurrent)).toBe(95);
    expect(findNewerVisibleChapter('e1', 95, visibleAtCurrent)).toBeNull();
    expect(findNewerVisibleChapter('e2', 50, visibleAtCurrent)).toBeNull();
  });
});
