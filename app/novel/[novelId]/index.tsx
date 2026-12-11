import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ProgressControl } from '../../../src/components/ProgressControl';
import { colors, radii, spacing } from '../../../src/components/theme';
import { Badge, Banner, Button, Card, EmptyState, PageShell } from '../../../src/components/ui';
import { useApp } from '../../../src/context/AppContext';
import { CATEGORY_LABELS, ENTRY_CATEGORIES, EntryCategory } from '../../../src/domain/constants';
import { ActivityItem, Novel, VisibleEntry } from '../../../src/domain/types';
import { isSafeHttpUrl } from '../../../src/domain/validation';

export default function NovelDashboardScreen() {
  const { novelId } = useLocalSearchParams<{ novelId: string }>();
  const { repo, session, refreshTick, triggerRefresh } = useApp();
  const router = useRouter();

  const [novel, setNovel] = useState<Novel | null>(null);
  const [entries, setEntries] = useState<VisibleEntry[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<EntryCategory | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatingProgress, setUpdatingProgress] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!session || !novelId) return;
    setLoading(true);
    setError(null);
    try {
      const n = await repo.getNovel(novelId);
      setNovel(n);
      if (!n) {
        setEntries([]);
        setActivity([]);
        return;
      }
      const [visibleEntries, recent] = await Promise.all([
        repo.getVisibleEntries({
          novelId,
          category: selectedCategory,
          query: searchQuery,
        }),
        repo.getRecentActivity({ novelId, limit: 10 }),
      ]);
      setEntries(visibleEntries);
      setActivity(recent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load novel glossary.');
    } finally {
      setLoading(false);
    }
  }, [repo, session, novelId, selectedCategory, searchQuery]);

  useFocusEffect(
    useCallback(() => {
      loadDashboard();
    }, [loadDashboard])
  );

  useEffect(() => {
    loadDashboard();
  }, [refreshTick, loadDashboard]);

  const handleProgressChange = async (nextChapter: number) => {
    if (!novel) return;
    setUpdatingProgress(true);
    setError(null);
    try {
      const updated = await repo.updateNovel(novel.id, { currentChapter: nextChapter });
      setNovel(updated);
      triggerRefresh();
      const [visibleEntries, recent] = await Promise.all([
        repo.getVisibleEntries({
          novelId: novel.id,
          category: selectedCategory,
          query: searchQuery,
        }),
        repo.getRecentActivity({ novelId: novel.id, limit: 10 }),
      ]);
      setEntries(visibleEntries);
      setActivity(recent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update reading progress.');
    } finally {
      setUpdatingProgress(false);
    }
  };

  if (!loading && !novel) {
    return (
      <PageShell>
        <EmptyState
          title="Resource not found"
          description="This novel could not be found in your library."
          action={<Button label="Back to Library" onPress={() => router.replace('/')} />}
        />
      </PageShell>
    );
  }

  return (
    <PageShell>
      {error ? <Banner message={error} tone="error" /> : null}

      {novel ? (
        <>
          <Card>
            <View style={styles.headerRow}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.title}>{novel.title}</Text>
                {novel.author ? <Text style={styles.author}>by {novel.author}</Text> : null}
                {novel.sourceUrl && isSafeHttpUrl(novel.sourceUrl) ? (
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => Linking.openURL(novel.sourceUrl!).catch(() => {})}
                  >
                    <Text style={styles.link}>{novel.sourceUrl}</Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.primaryActions}>
                <Button
                  label="+ Add Entry"
                  variant="secondary"
                  onPress={() => router.push(`/novel/${novel.id}/entry/new`)}
                  testID="novel-add-entry-btn"
                />
                <Button
                  label="Paste Chapter Excerpt (AI)"
                  onPress={() => router.push(`/novel/${novel.id}/excerpt`)}
                  testID="novel-paste-excerpt-btn"
                />
              </View>
            </View>

            <ProgressControl
              currentChapter={novel.currentChapter}
              onChangeChapter={handleProgressChange}
              disabled={updatingProgress}
            />
          </Card>

          <Card>
            <TextInput
              testID="novel-search-input"
              accessibilityLabel="Search entries in this novel"
              placeholder="Search names, aliases, summaries, or notes…"
              placeholderTextColor={colors.textSubtle}
              value={searchQuery}
              onChangeText={setSearchQuery}
              style={styles.searchInput}
            />
            <View style={styles.filterRow}>
              <Pressable
                testID="filter-category-all"
                accessibilityRole="button"
                accessibilityState={{ selected: selectedCategory === null }}
                onPress={() => setSelectedCategory(null)}
                style={[styles.filterChip, selectedCategory === null && styles.filterChipActive]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selectedCategory === null && styles.filterChipTextActive,
                  ]}
                >
                  All
                </Text>
              </Pressable>
              {ENTRY_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    testID={`filter-category-${cat}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setSelectedCategory(active ? null : cat)}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {CATEGORY_LABELS[cat]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <View style={styles.countRow}>
            <Text style={styles.sectionTitle} testID="novel-visible-count">
              Glossary Entries ({entries.length})
            </Text>
          </View>

          {entries.length === 0 ? (
            <EmptyState
              title={
                searchQuery.trim() || selectedCategory
                  ? 'No matching entries'
                  : 'Your glossary is empty at this chapter'
              }
              description={
                searchQuery.trim() || selectedCategory
                  ? 'Try clearing your search filter, or add a new entry manually.'
                  : 'Add an entry manually or paste a chapter excerpt to generate AI-assisted suggestions.'
              }
              action={
                <View style={styles.emptyActions}>
                  <Button
                    label="Add Entry Manually"
                    variant="secondary"
                    onPress={() => router.push(`/novel/${novel.id}/entry/new`)}
                  />
                  <Button
                    label="Paste Excerpt"
                    onPress={() => router.push(`/novel/${novel.id}/excerpt`)}
                  />
                </View>
              }
            />
          ) : (
            <View style={styles.entryList}>
              {entries.map((entry) => (
                <Pressable
                  key={entry.entryId}
                  testID={`entry-card-${entry.entryId}`}
                  accessibilityRole="button"
                  onPress={() => router.push(`/novel/${novel.id}/entry/${entry.entryId}`)}
                >
                  <Card style={styles.entryCard}>
                    <View style={styles.entryHeader}>
                      <Text style={styles.entryName}>{entry.name}</Text>
                      <View style={styles.badges}>
                        <Badge label={CATEGORY_LABELS[entry.category]} tone="primary" />
                        <Badge label={`Ch. ${entry.chapterNumber}`} tone="accent" />
                      </View>
                    </View>
                    {entry.aliases.length > 0 ? (
                      <Text style={styles.aliases}>Also known as: {entry.aliases.join(', ')}</Text>
                    ) : null}
                    {entry.summary ? <Text style={styles.summary}>{entry.summary}</Text> : null}
                  </Card>
                </Pressable>
              ))}
            </View>
          )}

          <Card>
            <Text style={styles.sectionTitle}>Recent Visible Activity</Text>
            {activity.length === 0 ? (
              <Text style={styles.mutedText}>
                No activity recorded at or before Chapter {novel.currentChapter}.
              </Text>
            ) : (
              activity.map((item) => (
                <Pressable
                  key={item.revisionId}
                  testID={`activity-item-${item.revisionId}`}
                  accessibilityRole="button"
                  onPress={() => router.push(`/novel/${novel.id}/entry/${item.entryId}`)}
                  style={styles.activityRow}
                >
                  <View style={styles.entryHeader}>
                    <Text style={styles.activityName}>{item.entryName}</Text>
                    <View style={styles.badges}>
                      <Badge label={`Ch. ${item.chapterNumber}`} tone="accent" />
                      <Badge
                        label={item.origin === 'ai_assisted' ? 'AI-assisted' : 'Manual'}
                        tone={item.origin === 'ai_assisted' ? 'primary' : 'neutral'}
                      />
                    </View>
                  </View>
                </Pressable>
              ))
            )}
          </Card>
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
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.text,
  },
  author: {
    fontSize: 14,
    color: colors.textMuted,
  },
  link: {
    fontSize: 13,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  primaryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  searchInput: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.bg,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  countRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  entryList: {
    gap: spacing.sm,
  },
  entryCard: {
    gap: 6,
  },
  entryHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  entryName: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  aliases: {
    fontSize: 13,
    color: colors.textSubtle,
    fontStyle: 'italic',
  },
  summary: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'center',
  },
  activityRow: {
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  activityName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  mutedText: {
    fontSize: 14,
    color: colors.textMuted,
  },
});
