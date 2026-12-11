import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { ProgressControl } from '@/components/ProgressControl';
import { ReviewDiffCard } from '@/components/ReviewDiffCard';
import { SafeMarkdown } from '@/components/SafeMarkdown';
import { ReviewDraft } from '@/domain/types';

describe('UI Components', () => {
  it('renders SafeMarkdown without executing raw HTML and neutralizes javascript: links', () => {
    const { getByText, queryAllByRole } = render(
      <SafeMarkdown
        content={`Hello <script>alert(1)</script> [Safe](https://example.com) [Bad](javascript:alert(1))`}
      />
    );

    expect(getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
    const links = queryAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.props.children).toBe('Safe');
  });

  it('controls reading progress forward and backward accessibly', () => {
    const onChange = jest.fn();
    const { getByTestId } = render(
      <ProgressControl currentChapter={10} onChangeChapter={onChange} />
    );

    fireEvent.press(getByTestId('progress-decrement'));
    expect(onChange).toHaveBeenCalledWith(9);

    fireEvent.press(getByTestId('progress-increment'));
    expect(onChange).toHaveBeenCalledWith(11);

    fireEvent.changeText(getByTestId('progress-chapter-input'), '4');
    fireEvent.press(getByTestId('progress-apply'));
    expect(onChange).toHaveBeenCalledWith(4);
  });

  it('renders ReviewDiffCard with side-by-side diff, read-only citation, conflict notice, and edit/reject controls', () => {
    const draft: ReviewDraft = {
      draftKey: 'u1',
      action: 'update',
      decision: 'accepted',
      entryId: 'e1',
      baseRevisionId: 'r1',
      previousRevision: {
        entryId: 'e1',
        revisionId: 'r1',
        chapterNumber: 3,
        name: 'Klein Moretti',
        aliases: [],
        category: 'character',
        summary: 'Old summary',
        details: 'Old details',
        createdAt: '2026-12-01T00:00:00Z',
        relatedEntryIds: [],
      },
      newerVisibleChapter: 12,
      name: 'Klein Moretti',
      aliases: ['The Fool'],
      category: 'character',
      summary: 'New summary',
      details: 'New details',
      sourceQuote: 'Klein entered the Nighthawks headquarters.',
      relatedEntryIds: [],
      relatedTempIds: [],
      prunedLinkNames: ['Rejected Sect'],
    };

    const onChange = jest.fn();
    const { getByText, getByTestId } = render(
      <ReviewDiffCard
        draft={draft}
        allDrafts={[draft]}
        candidateNameMap={{}}
        conflicted
        onChange={onChange}
      />
    );

    expect(getByText('Current Revision (Ch. 3)')).toBeTruthy();
    expect(getByText('Old summary')).toBeTruthy();
    expect(getByText(/Klein entered the Nighthawks headquarters/)).toBeTruthy();
    expect(getByText(/changed since suggestions were generated/i)).toBeTruthy();
    expect(getByText(/Chapter 12 will continue to take precedence/i)).toBeTruthy();
    expect(getByText(/Removed pending link\(s\) to rejected draft\(s\): Rejected Sect/)).toBeTruthy();

    fireEvent.changeText(getByTestId('review-summary-u1'), 'Edited summary');
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ summary: 'Edited summary' }));

    fireEvent.press(getByTestId('review-reject-u1'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ decision: 'rejected' }));
  });
});
