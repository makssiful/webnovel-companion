import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CATEGORY_LABELS, ENTRY_CATEGORIES, EntryCategory } from '../domain/constants';
import { ReviewDraft } from '../domain/types';
import { parseAliasesInput } from '../domain/validation';
import { colors, radii, spacing } from './theme';
import { Badge, Banner, Card, Field } from './ui';

export function ReviewDiffCard({
  draft,
  allDrafts,
  candidateNameMap,
  conflicted = false,
  onChange,
}: {
  draft: ReviewDraft;
  allDrafts: readonly ReviewDraft[];
  candidateNameMap: Record<string, string>;
  conflicted?: boolean;
  onChange: (updated: ReviewDraft) => void;
}) {
  const isAccepted = draft.decision === 'accepted';

  const draftNameByTempId: Record<string, string> = {};
  for (const d of allDrafts) {
    if (d.tempId) draftNameByTempId[d.tempId] = d.name || d.tempId;
  }

  return (
    <Card
      style={
        !isAccepted
          ? styles.rejectedCard
          : conflicted
          ? styles.conflictedCard
          : styles.acceptedCard
      }
    >
      <View style={styles.header}>
        <View style={styles.badges}>
          <Badge
            label={draft.action === 'create' ? 'New Entry' : 'Update Existing'}
            tone={draft.action === 'create' ? 'primary' : 'accent'}
          />
          <Badge label={CATEGORY_LABELS[draft.category]} />
          <Badge
            label={isAccepted ? 'Accepted' : 'Rejected'}
            tone={isAccepted ? 'success' : 'danger'}
          />
        </View>
        <View style={styles.toggleRow}>
          <Pressable
            testID={`review-accept-${draft.draftKey}`}
            accessibilityRole="button"
            accessibilityLabel={`Accept suggestion ${draft.name}`}
            accessibilityState={{ selected: isAccepted }}
            onPress={() => onChange({ ...draft, decision: 'accepted' })}
            style={[styles.decisionBtn, isAccepted && styles.acceptActive]}
          >
            <Text style={[styles.decisionText, isAccepted && styles.decisionTextActive]}>
              Accept
            </Text>
          </Pressable>
          <Pressable
            testID={`review-reject-${draft.draftKey}`}
            accessibilityRole="button"
            accessibilityLabel={`Reject suggestion ${draft.name}`}
            accessibilityState={{ selected: !isAccepted }}
            onPress={() => onChange({ ...draft, decision: 'rejected' })}
            style={[styles.decisionBtn, !isAccepted && styles.rejectActive]}
          >
            <Text style={[styles.decisionText, !isAccepted && styles.decisionTextActive]}>
              Reject
            </Text>
          </Pressable>
        </View>
      </View>

      {conflicted ? (
        <Banner
          tone="warning"
          message="This entry changed since suggestions were generated. The current revision below has been reloaded—review your update and save again."
        />
      ) : null}

      {draft.newerVisibleChapter != null ? (
        <Banner
          tone="info"
          message={`Note: this entry already has a visible revision at Chapter ${draft.newerVisibleChapter}. Saving this earlier-chapter revision preserves historical state, while Chapter ${draft.newerVisibleChapter} will continue to take precedence at your current progress.`}
        />
      ) : null}

      {draft.prunedLinkNames.length > 0 ? (
        <Banner
          tone="warning"
          message={`Removed pending link(s) to rejected draft(s): ${draft.prunedLinkNames.join(', ')}`}
        />
      ) : null}

      <View style={styles.diffGrid}>
        {draft.action === 'update' && draft.previousRevision ? (
          <View style={styles.diffColumn}>
            <Text style={styles.columnHeading}>
              Current Revision (Ch. {draft.previousRevision.chapterNumber})
            </Text>
            <View style={styles.currentBox}>
              <Text style={styles.prevName}>{draft.previousRevision.name}</Text>
              {draft.previousRevision.aliases.length > 0 ? (
                <Text style={styles.prevMeta}>
                  Aliases: {draft.previousRevision.aliases.join(', ')}
                </Text>
              ) : null}
              <Text style={styles.prevMeta}>
                Category: {CATEGORY_LABELS[draft.previousRevision.category]}
              </Text>
              <Text style={styles.prevLabel}>Summary</Text>
              <Text style={styles.prevBody}>{draft.previousRevision.summary || '—'}</Text>
              <Text style={styles.prevLabel}>Details</Text>
              <Text style={styles.prevBody}>{draft.previousRevision.details || '—'}</Text>
            </View>
          </View>
        ) : null}

        <View style={styles.diffColumn}>
          <Text style={styles.columnHeading}>
            {draft.action === 'update' ? 'Proposed Replacement Revision' : 'Proposed New Entry'}
          </Text>
          <Field
            label="Name"
            inputProps={{
              testID: `review-name-${draft.draftKey}`,
              value: draft.name,
              editable: isAccepted,
              onChangeText: (name) => onChange({ ...draft, name }),
            }}
          />
          <Field
            label="Aliases (comma-separated)"
            inputProps={{
              testID: `review-aliases-${draft.draftKey}`,
              value: draft.aliases.join(', '),
              editable: isAccepted,
              onChangeText: (val) => onChange({ ...draft, aliases: parseAliasesInput(val) }),
            }}
          />
          <View style={styles.catWrap}>
            <Text style={styles.catLabel}>Category</Text>
            <View style={styles.catRow}>
              {ENTRY_CATEGORIES.map((cat: EntryCategory) => {
                const selected = draft.category === cat;
                return (
                  <Pressable
                    key={cat}
                    disabled={!isAccepted}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => onChange({ ...draft, category: cat })}
                    style={[styles.catChip, selected && styles.catChipSelected]}
                  >
                    <Text style={[styles.catChipText, selected && styles.catChipTextSelected]}>
                      {CATEGORY_LABELS[cat]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Field
            label="Summary"
            inputProps={{
              testID: `review-summary-${draft.draftKey}`,
              value: draft.summary,
              editable: isAccepted,
              onChangeText: (summary) => onChange({ ...draft, summary }),
            }}
          />
          <Field
            label="Details (Markdown)"
            inputProps={{
              testID: `review-details-${draft.draftKey}`,
              value: draft.details,
              editable: isAccepted,
              multiline: true,
              onChangeText: (details) => onChange({ ...draft, details }),
            }}
          />
        </View>
      </View>

      {(draft.relatedEntryIds.length > 0 || draft.relatedTempIds.length > 0) ? (
        <View style={styles.linksRow}>
          <Text style={styles.linksLabel}>Proposed Related Links:</Text>
          {draft.relatedEntryIds.map((id) => (
            <Badge key={id} label={candidateNameMap[id] ?? id} tone="primary" />
          ))}
          {draft.relatedTempIds.map((tid) => (
            <Badge
              key={tid}
              label={`${draftNameByTempId[tid] ?? tid} (new)`}
              tone="accent"
            />
          ))}
        </View>
      ) : null}

      <View style={styles.quoteBox} accessibilityLabel="Supporting verbatim source quote">
        <Text style={styles.quoteLabel}>Verbatim Supporting Quote (read-only citation)</Text>
        <Text style={styles.quoteText}>“{draft.sourceQuote}”</Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  acceptedCard: {
    borderColor: colors.borderStrong,
  },
  rejectedCard: {
    opacity: 0.6,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  conflictedCard: {
    borderColor: colors.warning,
    borderWidth: 2,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  toggleRow: {
    flexDirection: 'row',
    gap: 6,
  },
  decisionBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  acceptActive: {
    backgroundColor: colors.success,
    borderColor: colors.success,
  },
  rejectActive: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  decisionText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  decisionTextActive: {
    color: '#FFFFFF',
  },
  diffGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  diffColumn: {
    flex: 1,
    minWidth: 280,
    gap: spacing.sm,
  },
  columnHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  currentBox: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
  },
  prevName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  prevMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  prevLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSubtle,
    marginTop: 6,
  },
  prevBody: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  catWrap: { gap: 6 },
  catLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  catChipSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  catChipText: { fontSize: 12, fontWeight: '600', color: colors.text },
  catChipTextSelected: { color: '#FFFFFF' },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  linksLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  quoteBox: {
    backgroundColor: colors.surfaceMuted,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
    padding: spacing.sm + 2,
    borderRadius: radii.sm,
    gap: 4,
  },
  quoteLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  quoteText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
    fontStyle: 'italic',
  },
});
