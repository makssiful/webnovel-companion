import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ReviewDiffCard } from '../../../src/components/ReviewDiffCard';
import { colors, spacing } from '../../../src/components/theme';
import { Banner, Button, Card, EmptyState, Field, PageShell } from '../../../src/components/ui';
import { useApp } from '../../../src/context/AppContext';
import { MAX_EXCERPT_LENGTH } from '../../../src/domain/constants';
import { findNewerVisibleChapter, pruneRejectedDraftLinks } from '../../../src/domain/revisions';
import {
  AICandidate,
  CommitSuggestionPayload,
  ConflictError,
  DroppedSuggestionNotice,
  Novel,
  ReviewDraft,
  VisibleEntry,
} from '../../../src/domain/types';
import { validateExcerpt } from '../../../src/domain/validation';

export default function ExcerptReviewScreen() {
  const { novelId } = useLocalSearchParams<{ novelId: string }>();
  const { repo, triggerRefresh } = useApp();
  const router = useRouter();

  const [novel, setNovel] = useState<Novel | null>(null);
  const [visibleAtCurrent, setVisibleAtCurrent] = useState<VisibleEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [chapterStr, setChapterStr] = useState('0');
  const [excerpt, setExcerpt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reviewChapter, setReviewChapter] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<ReviewDraft[]>([]);
  const [droppedNotices, setDroppedNotices] = useState<DroppedSuggestionNotice[]>([]);
  const [candidatesByEntryId, setCandidatesByEntryId] = useState<Record<string, AICandidate>>({});
  const [conflictedIds, setConflictedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!novelId) return;
    let active = true;
    Promise.all([repo.getNovel(novelId), repo.getVisibleEntries({ novelId })])
      .then(([n, entries]) => {
        if (!active) return;
        setNovel(n);
        setVisibleAtCurrent(entries);
        if (n) setChapterStr(String(n.currentChapter));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [novelId, repo]);

  const candidateNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, c] of Object.entries(candidatesByEntryId)) {
      map[id] = c.name;
    }
    return map;
  }, [candidatesByEntryId]);

  const handleGenerate = async () => {
    if (!novel) return;
    const parsedChapter = Number.parseInt(chapterStr.trim(), 10);
    const chapterNum = Number.isNaN(parsedChapter) ? -1 : parsedChapter;
    const validationErr = validateExcerpt(excerpt, chapterNum, novel.currentChapter);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setGenerating(true);
    setError(null);
    setConflictedIds([]);
    try {
      const result = await repo.extractSuggestions({
        novelId: novel.id,
        excerptChapter: chapterNum,
        excerpt,
      });

      const initialDrafts: ReviewDraft[] = result.suggestions.map((s, idx) => {
        if (s.action === 'create') {
          return {
            draftKey: `create-${s.tempId}-${idx}`,
            action: 'create',
            decision: 'accepted',
            tempId: s.tempId,
            previousRevision: null,
            newerVisibleChapter: null,
            name: s.name,
            aliases: s.aliases,
            category: s.category,
            summary: s.summary,
            details: s.details,
            sourceQuote: s.sourceQuote,
            relatedEntryIds: s.relatedEntryIds,
            relatedTempIds: s.relatedTempIds,
            prunedLinkNames: [],
          };
        }

        const prev = result.candidatesByEntryId[s.entryId] ?? null;
        return {
          draftKey: `update-${s.entryId}-${idx}`,
          action: 'update',
          decision: 'accepted',
          entryId: s.entryId,
          baseRevisionId: s.baseRevisionId,
          previousRevision: prev,
          newerVisibleChapter: findNewerVisibleChapter(s.entryId, chapterNum, visibleAtCurrent),
          name: s.name,
          aliases: s.aliases,
          category: s.category,
          summary: s.summary,
          details: s.details,
          sourceQuote: s.sourceQuote,
          relatedEntryIds: s.relatedEntryIds,
          relatedTempIds: s.relatedTempIds,
          prunedLinkNames: [],
        };
      });

      setReviewChapter(chapterNum);
      setCandidatesByEntryId(result.candidatesByEntryId);
      setDroppedNotices(result.droppedNotices);
      setDrafts(pruneRejectedDraftLinks(initialDrafts));
    } catch (err) {
      // Leave excerpt intact in form for retry
      setError(err instanceof Error ? err.message : 'AI generation failed. Please retry.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDraftChange = (updated: ReviewDraft) => {
    setDrafts((prev) => {
      const next = prev.map((d) => (d.draftKey === updated.draftKey ? updated : d));
      return pruneRejectedDraftLinks(next);
    });
  };

  const acceptedDrafts = drafts.filter((d) => d.decision === 'accepted');

  const handleSaveAccepted = async () => {
    if (!novel || reviewChapter === null) return;
    if (acceptedDrafts.length === 0) {
      setError('Accept at least one suggestion before saving, or discard this review.');
      return;
    }

    const payload: CommitSuggestionPayload[] = acceptedDrafts.map((d) => ({
      action: d.action,
      temp_id: d.tempId,
      entry_id: d.entryId,
      base_revision_id: d.baseRevisionId,
      name: d.name.trim(),
      aliases: d.aliases,
      category: d.category,
      summary: d.summary.trim(),
      details: d.details.trim(),
      source_quote: d.sourceQuote,
      related_entry_ids: d.relatedEntryIds,
      related_temp_ids: d.relatedTempIds,
    }));

    setSaving(true);
    setError(null);
    setConflictedIds([]);
    try {
      await repo.commitAISuggestions({
        novelId: novel.id,
        excerptChapter: reviewChapter,
        excerptContent: excerpt,
        suggestions: payload,
      });
      triggerRefresh();
      router.back();
    } catch (err) {
      if (err instanceof ConflictError) {
        // Reload only conflicted entries' latest revisions as of reviewChapter while preserving unsaved edits!
        setConflictedIds(err.conflictedEntryIds);
        setError(
          'One or more entries changed since suggestions were generated. Conflicted entries have been reloaded while your other edits are preserved.'
        );
        try {
          const freshCandidates = await repo.getCandidatesAtChapter(novel.id, reviewChapter);
          const freshMap: Record<string, AICandidate> = {};
          for (const c of freshCandidates) {
            freshMap[c.entryId] = c;
          }
          setCandidatesByEntryId(freshMap);
          setDrafts((prev) =>
            prev.map((d) => {
              if (d.action === 'update' && d.entryId && err.conflictedEntryIds.includes(d.entryId)) {
                const latest = freshMap[d.entryId] ?? null;
                return {
                  ...d,
                  previousRevision: latest,
                  baseRevisionId: latest?.revisionId ?? d.baseRevisionId,
                };
              }
              return d;
            })
          );
        } catch {
          // Keep conflict error message visible
        }
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save accepted changes.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (!loading && !novel) {
    return (
      <PageShell>
        <EmptyState
          title="Resource not found"
          description="This novel could not be found."
          action={<Button label="Back to Library" onPress={() => router.replace('/')} />}
        />
      </PageShell>
    );
  }

  const overLimit = excerpt.length > MAX_EXCERPT_LENGTH;

  return (
    <PageShell>
      {novel ? (
        <>
          <Text style={styles.title}>AI-Assisted Excerpt Review — {novel.title}</Text>
          {error ? <Banner message={error} tone="error" testID="excerpt-error" /> : null}

          <Card>
            <Field
              label="Excerpt Chapter Number"
              hint={`Must be between 0 and your current reading progress (Chapter ${novel.currentChapter}).`}
              inputProps={{
                testID: 'excerpt-chapter-input',
                value: chapterStr,
                onChangeText: setChapterStr,
                keyboardType: 'number-pad',
                editable: !generating && !saving,
              }}
            />

            <Field
              label="Chapter Excerpt"
              hint={`Characters: ${excerpt.length.toLocaleString()} / ${MAX_EXCERPT_LENGTH.toLocaleString()} (inputs above the limit are rejected, never truncated)`}
              error={overLimit ? 'Excerpt exceeds the 40,000-character limit.' : null}
              inputProps={{
                testID: 'excerpt-text-input',
                placeholder: 'Paste text from a chapter you have already read…',
                value: excerpt,
                onChangeText: setExcerpt,
                multiline: true,
                editable: !generating && !saving,
                style: { minHeight: 160 },
              }}
            />

            <View style={styles.formActions}>
              <Button
                label="Back to Novel"
                variant="secondary"
                onPress={() => router.back()}
                disabled={generating || saving}
              />
              <Button
                label={generating ? 'Analyzing Excerpt…' : 'Generate Suggestions'}
                onPress={handleGenerate}
                disabled={generating || saving || overLimit}
                testID="excerpt-generate-btn"
              />
            </View>
          </Card>

          {droppedNotices.length > 0 ? (
            <Banner
              tone="warning"
              testID="dropped-suggestions-banner"
              message={`Dropped ${droppedNotices.length} invalid suggestion(s) during quote/schema verification: ${droppedNotices
                .map((n) => `${n.name} (${n.reason})`)
                .join('; ')}`}
            />
          ) : null}

          {drafts.length > 0 ? (
            <View style={styles.reviewSection}>
              <View style={styles.reviewHeader}>
                <View>
                  <Text style={styles.sectionTitle}>
                    Review Proposed Changes ({acceptedDrafts.length} of {drafts.length} accepted)
                  </Text>
                  <Text style={styles.reviewHint}>
                    Nothing is written to your glossary until you explicitly save accepted changes.
                  </Text>
                </View>
                <Button
                  label={
                    saving
                      ? 'Saving Atomically…'
                      : `Save ${acceptedDrafts.length} Accepted Change${
                          acceptedDrafts.length === 1 ? '' : 's'
                        }`
                  }
                  onPress={handleSaveAccepted}
                  disabled={saving || acceptedDrafts.length === 0}
                  testID="review-save-accepted"
                />
              </View>

              {drafts.map((draft) => (
                <ReviewDiffCard
                  key={draft.draftKey}
                  draft={draft}
                  allDrafts={drafts}
                  candidateNameMap={candidateNameMap}
                  conflicted={Boolean(draft.entryId && conflictedIds.includes(draft.entryId))}
                  onChange={handleDraftChange}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  formActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  reviewSection: {
    gap: spacing.md,
  },
  reviewHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  reviewHint: {
    fontSize: 13,
    color: colors.textMuted,
  },
});
