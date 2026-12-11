import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeMarkdown } from '../../../../../src/components/SafeMarkdown';
import { colors, radii, spacing } from '../../../../../src/components/theme';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageShell,
} from '../../../../../src/components/ui';
import { useApp } from '../../../../../src/context/AppContext';
import { CATEGORY_LABELS } from '../../../../../src/domain/constants';
import { EntryDetail } from '../../../../../src/domain/types';

export default function EntryDetailScreen() {
  const { novelId, entryId } = useLocalSearchParams<{ novelId: string; entryId: string }>();
  const { repo, session, refreshTick, triggerRefresh } = useApp();
  const router = useRouter();

  const [entry, setEntry] = useState<EntryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadEntry = useCallback(async () => {
    if (!session || !entryId) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await repo.getEntryDetail(entryId);
      // Enforce novel path match; spoiler-hidden/archived/unowned all show generic not-found
      if (!detail || (novelId && detail.novelId !== novelId)) {
        setEntry(null);
      } else {
        setEntry(detail);
      }
    } catch {
      setEntry(null);
    } finally {
      setLoading(false);
    }
  }, [repo, session, entryId, novelId]);

  useFocusEffect(
    useCallback(() => {
      loadEntry();
    }, [loadEntry])
  );

  useEffect(() => {
    loadEntry();
  }, [refreshTick, loadEntry]);

  const handleArchive = async () => {
    if (!entry) return;
    try {
      await repo.archiveEntry(entry.entryId);
      setArchiveConfirm(false);
      triggerRefresh();
      router.replace(`/novel/${entry.novelId}`);
    } catch (err) {
      setArchiveConfirm(false);
      setError(err instanceof Error ? err.message : 'Unable to archive entry.');
    }
  };

  if (!loading && !entry) {
    return (
      <PageShell>
        <EmptyState
          title="Entry not found"
          description="This glossary entry does not exist or is not available."
          action={
            <Button
              label="Return to Glossary"
              onPress={() => router.replace(novelId ? `/novel/${novelId}` : '/')}
              testID="entry-not-found-back"
            />
          }
        />
      </PageShell>
    );
  }

  return (
    <PageShell>
      {error ? <Banner message={error} tone="error" /> : null}

      {entry ? (
        <>
          <Card>
            <View style={styles.headerRow}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.name} testID="entry-detail-name">
                  {entry.name}
                </Text>
                <View style={styles.badges}>
                  <Badge label={CATEGORY_LABELS[entry.category]} tone="primary" />
                  <Badge label={`Revision Ch. ${entry.chapterNumber}`} tone="accent" />
                  <Badge
                    label={entry.origin === 'ai_assisted' ? 'AI-assisted' : 'Manual'}
                    tone={entry.origin === 'ai_assisted' ? 'success' : 'neutral'}
                  />
                </View>
              </View>
              <View style={styles.actions}>
                <Button
                  label="Edit"
                  variant="secondary"
                  onPress={() => router.push(`/novel/${entry.novelId}/entry/${entry.entryId}/edit`)}
                  testID="entry-edit-btn"
                />
                <Button
                  label="Archive"
                  variant="ghost"
                  onPress={() => setArchiveConfirm(true)}
                  testID="entry-archive-btn"
                />
              </View>
            </View>

            {entry.aliases.length > 0 ? (
              <View style={styles.aliasSection}>
                <Text style={styles.metaLabel}>Aliases</Text>
                <View style={styles.badges}>
                  {entry.aliases.map((alias) => (
                    <Badge key={alias} label={alias} />
                  ))}
                </View>
              </View>
            ) : null}

            {entry.summary ? (
              <View style={styles.summaryBox}>
                <Text style={styles.metaLabel}>Summary</Text>
                <Text style={styles.summaryText} testID="entry-detail-summary">
                  {entry.summary}
                </Text>
              </View>
            ) : null}
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>Details</Text>
            <SafeMarkdown content={entry.details} />
          </Card>

          {entry.relatedEntries.length > 0 ? (
            <Card>
              <Text style={styles.sectionTitle}>Related Entries</Text>
              <View style={styles.relatedList}>
                {entry.relatedEntries.map((rel) => (
                  <Pressable
                    key={rel.entryId}
                    testID={`related-link-${rel.entryId}`}
                    accessibilityRole="link"
                    onPress={() => router.push(`/novel/${entry.novelId}/entry/${rel.entryId}`)}
                    style={styles.relatedChip}
                  >
                    <Text style={styles.relatedName}>{rel.name}</Text>
                    <Badge label={CATEGORY_LABELS[rel.category]} tone="primary" />
                  </Pressable>
                ))}
              </View>
            </Card>
          ) : null}

          {entry.sourceQuote ? (
            <Card style={styles.citationCard}>
              <Text style={styles.citationHeading}>
                Supporting Citation (Chapter {entry.chapterNumber})
              </Text>
              <Text style={styles.citationQuote} testID="entry-source-quote">
                “{entry.sourceQuote}”
              </Text>
            </Card>
          ) : null}

          <ConfirmDialog
            visible={archiveConfirm}
            title="Archive Glossary Entry?"
            message={`Archive "${entry.name}"? It will be hidden from your glossary, search, and related links without modifying past revision records.`}
            confirmLabel="Archive Entry"
            destructive
            onCancel={() => setArchiveConfirm(false)}
            onConfirm={handleArchive}
          />
        </>
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.text,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  aliasSection: {
    gap: 6,
    marginTop: 4,
  },
  metaLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  summaryBox: {
    gap: 4,
    marginTop: 4,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  summaryText: {
    fontSize: 16,
    lineHeight: 24,
    color: colors.text,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  relatedList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  relatedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
  },
  relatedName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  citationCard: {
    borderLeftWidth: 4,
    borderLeftColor: colors.accent,
  },
  citationHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  citationQuote: {
    fontSize: 15,
    lineHeight: 23,
    color: colors.text,
    fontStyle: 'italic',
  },
});
