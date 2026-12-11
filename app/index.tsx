import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { NovelFormModal } from '../src/components/NovelFormModal';
import { colors, radii, spacing } from '../src/components/theme';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageShell,
} from '../src/components/ui';
import { useApp } from '../src/context/AppContext';
import { CATEGORY_LABELS } from '../src/domain/constants';
import { ActivityItem, Novel, NovelInput, VisibleEntry } from '../src/domain/types';
import { isSafeHttpUrl } from '../src/domain/validation';

export default function LibraryScreen() {
  const { repo, session, refreshTick, triggerRefresh, signOut } = useApp();
  const router = useRouter();

  const [novels, setNovels] = useState<Novel[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<VisibleEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalVisible, setModalVisible] = useState(false);
  const [editingNovel, setEditingNovel] = useState<Novel | null>(null);
  const [deletingNovel, setDeletingNovel] = useState<Novel | null>(null);

  const loadLibrary = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const [novelList, recent] = await Promise.all([
        repo.listNovels(),
        repo.getRecentActivity({ limit: 8 }),
      ]);
      setNovels(novelList);
      setActivity(recent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your library.');
    } finally {
      setLoading(false);
    }
  }, [repo, session]);

  useFocusEffect(
    useCallback(() => {
      loadLibrary();
    }, [loadLibrary])
  );

  useEffect(() => {
    loadLibrary();
  }, [refreshTick, loadLibrary]);

  useEffect(() => {
    if (!session) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    repo
      .getVisibleEntries({ query: trimmed })
      .then((res) => {
        if (!cancelled) setSearchResults(res);
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      });
    return () => {
      cancelled = true;
    };
  }, [searchQuery, repo, session, refreshTick]);

  const handleSaveNovel = async (input: NovelInput) => {
    if (editingNovel) {
      await repo.updateNovel(editingNovel.id, input);
    } else {
      await repo.createNovel(input);
    }
    triggerRefresh();
    await loadLibrary();
  };

  const handleConfirmDelete = async () => {
    if (!deletingNovel) return;
    await repo.deleteNovel(deletingNovel.id);
    setDeletingNovel(null);
    triggerRefresh();
    await loadLibrary();
  };

  return (
    <PageShell>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.pageTitle}>Your Reading Library</Text>
          <Text style={styles.pageSubtitle}>{session?.email}</Text>
        </View>
        <View style={styles.topActions}>
          <Button
            label="+ Add Novel"
            onPress={() => {
              setEditingNovel(null);
              setModalVisible(true);
            }}
            testID="library-add-novel"
          />
          <Button
            label="Sign Out"
            variant="secondary"
            onPress={async () => {
              await signOut();
              router.replace('/sign-in');
            }}
            testID="library-sign-out"
          />
        </View>
      </View>

      {error ? <Banner message={error} tone="error" /> : null}

      <Card>
        <Text style={styles.sectionLabel}>Search Across Your Library</Text>
        <TextInput
          testID="library-search-input"
          accessibilityLabel="Search glossary entries across all novels"
          placeholder="Search characters, factions, abilities, aliases…"
          placeholderTextColor={colors.textSubtle}
          value={searchQuery}
          onChangeText={setSearchQuery}
          style={styles.searchInput}
        />
        {searchResults !== null ? (
          <View style={styles.searchResultsWrap}>
            <Text style={styles.resultCount} testID="library-search-count">
              {searchResults.length} visible {searchResults.length === 1 ? 'result' : 'results'}
            </Text>
            {searchResults.length === 0 ? (
              <Text style={styles.emptySearchText}>
                No matching entries at your current reading progress. Try another term or add an
                entry inside a novel.
              </Text>
            ) : (
              searchResults.map((entry) => (
                <Pressable
                  key={entry.entryId}
                  testID={`library-search-result-${entry.entryId}`}
                  accessibilityRole="button"
                  onPress={() => router.push(`/novel/${entry.novelId}/entry/${entry.entryId}`)}
                  style={styles.searchResultRow}
                >
                  <View style={styles.rowHeader}>
                    <Text style={styles.resultName}>{entry.name}</Text>
                    <View style={styles.rowBadges}>
                      <Badge label={entry.novelTitle} tone="primary" />
                      <Badge label={CATEGORY_LABELS[entry.category]} />
                      <Badge label={`Ch. ${entry.chapterNumber}`} tone="accent" />
                    </View>
                  </View>
                  {entry.summary ? (
                    <Text style={styles.resultSummary} numberOfLines={2}>
                      {entry.summary}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            )}
          </View>
        ) : null}
      </Card>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Webnovels ({novels.length})</Text>
      </View>

      {loading && novels.length === 0 ? (
        <Card>
          <Text style={styles.mutedText}>Loading novels…</Text>
        </Card>
      ) : novels.length === 0 ? (
        <EmptyState
          title="No webnovels in your library yet"
          description="Add a webnovel you are currently reading to start building a spoiler-safe glossary."
          action={
            <Button
              label="Add Your First Webnovel"
              onPress={() => {
                setEditingNovel(null);
                setModalVisible(true);
              }}
              testID="library-empty-add-novel"
            />
          }
        />
      ) : (
        <View style={styles.novelGrid}>
          {novels.map((novel) => (
            <Card key={novel.id} style={styles.novelCard}>
              <View style={styles.rowHeader}>
                <Pressable
                  testID={`open-novel-${novel.id}`}
                  accessibilityRole="button"
                  onPress={() => router.push(`/novel/${novel.id}`)}
                  style={{ flex: 1 }}
                >
                  <Text style={styles.novelTitle}>{novel.title}</Text>
                  {novel.author ? <Text style={styles.novelAuthor}>by {novel.author}</Text> : null}
                </Pressable>
                <Badge label={`Ch. ${novel.currentChapter}`} tone="accent" />
              </View>

              {novel.sourceUrl && isSafeHttpUrl(novel.sourceUrl) ? (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => Linking.openURL(novel.sourceUrl!).catch(() => {})}
                >
                  <Text style={styles.sourceLink} numberOfLines={1}>
                    {novel.sourceUrl}
                  </Text>
                </Pressable>
              ) : null}

              <View style={styles.novelActions}>
                <Button
                  label="Open Glossary"
                  onPress={() => router.push(`/novel/${novel.id}`)}
                  testID={`novel-open-btn-${novel.id}`}
                />
                <Button
                  label="Edit"
                  variant="secondary"
                  onPress={() => {
                    setEditingNovel(novel);
                    setModalVisible(true);
                  }}
                  testID={`novel-edit-btn-${novel.id}`}
                />
                <Button
                  label="Delete"
                  variant="ghost"
                  onPress={() => setDeletingNovel(novel)}
                  testID={`novel-delete-btn-${novel.id}`}
                />
              </View>
            </Card>
          ))}
        </View>
      )}

      <Card>
        <Text style={styles.sectionTitle}>Recent Visible Activity</Text>
        {activity.length === 0 ? (
          <Text style={styles.mutedText}>
            No glossary updates visible yet. Open a novel to add entries manually or paste a chapter
            excerpt.
          </Text>
        ) : (
          activity.map((item) => (
            <Pressable
              key={item.revisionId}
              accessibilityRole="button"
              onPress={() => router.push(`/novel/${item.novelId}/entry/${item.entryId}`)}
              style={styles.activityRow}
            >
              <View style={styles.rowHeader}>
                <Text style={styles.activityTitle}>
                  {item.entryName}{' '}
                  <Text style={styles.activityNovel}>in {item.novelTitle}</Text>
                </Text>
                <View style={styles.rowBadges}>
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

      <NovelFormModal
        visible={modalVisible}
        initialNovel={editingNovel}
        onClose={() => setModalVisible(false)}
        onSubmit={handleSaveNovel}
      />

      <ConfirmDialog
        visible={Boolean(deletingNovel)}
        title="Delete Webnovel?"
        message={`Delete "${deletingNovel?.title ?? ''}" and all of its glossary entries, revisions, and saved excerpts? This cannot be undone.`}
        confirmLabel="Delete Novel"
        destructive
        onCancel={() => setDeletingNovel(null)}
        onConfirm={handleConfirmDelete}
      />
    </PageShell>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.text,
  },
  pageSubtitle: {
    fontSize: 13,
    color: colors.textSubtle,
  },
  topActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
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
  searchResultsWrap: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  resultCount: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  emptySearchText: {
    fontSize: 14,
    color: colors.textMuted,
  },
  searchResultRow: {
    padding: spacing.sm + 2,
    borderRadius: radii.md,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  rowHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rowBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  resultName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  resultSummary: {
    fontSize: 14,
    color: colors.textMuted,
  },
  sectionHeader: {
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  novelGrid: {
    gap: spacing.md,
  },
  novelCard: {
    gap: spacing.sm,
  },
  novelTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.text,
  },
  novelAuthor: {
    fontSize: 14,
    color: colors.textMuted,
    marginTop: 2,
  },
  sourceLink: {
    fontSize: 13,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  novelActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: 4,
  },
  activityRow: {
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  activityTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  activityNovel: {
    fontWeight: '400',
    color: colors.textMuted,
  },
  mutedText: {
    fontSize: 14,
    color: colors.textMuted,
  },
});
