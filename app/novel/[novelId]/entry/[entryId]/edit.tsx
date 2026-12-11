import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { EntryForm, EntryFormValues } from '../../../../../src/components/EntryForm';
import { colors } from '../../../../../src/components/theme';
import { Banner, Button, EmptyState, PageShell } from '../../../../../src/components/ui';
import { useApp } from '../../../../../src/context/AppContext';
import { ConflictError, EntryDetail, VisibleEntry } from '../../../../../src/domain/types';

export default function EditEntryScreen() {
  const { novelId, entryId } = useLocalSearchParams<{ novelId: string; entryId: string }>();
  const { repo, triggerRefresh } = useApp();
  const router = useRouter();

  const [entry, setEntry] = useState<EntryDetail | null>(null);
  const [visibleEntries, setVisibleEntries] = useState<VisibleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  const loadData = useCallback(async () => {
    if (!novelId || !entryId) return;
    setLoading(true);
    try {
      const [detail, list] = await Promise.all([
        repo.getEntryDetail(entryId),
        repo.getVisibleEntries({ novelId }),
      ]);
      setEntry(detail && detail.novelId === novelId ? detail : null);
      setVisibleEntries(list);
    } finally {
      setLoading(false);
    }
  }, [novelId, entryId, repo]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSubmit = async (values: EntryFormValues) => {
    if (!entry) return;
    setConflictBanner(null);
    try {
      await repo.updateManualEntry({
        entryId: entry.entryId,
        chapterNumber: values.chapterNumber,
        baseRevisionId: entry.revisionId,
        name: values.name,
        aliases: values.aliases,
        category: values.category,
        summary: values.summary,
        details: values.details,
        relatedEntryIds: values.relatedEntryIds,
      });
      triggerRefresh();
      router.replace(`/novel/${entry.novelId}/entry/${entry.entryId}`);
    } catch (err) {
      if (err instanceof ConflictError) {
        setConflictBanner(
          'This entry was updated in another session. The latest visible revision has been reloaded—please review and save again.'
        );
        await loadData();
        setFormKey((k) => k + 1);
        return;
      }
      throw err;
    }
  };

  if (!loading && !entry) {
    return (
      <PageShell>
        <EmptyState
          title="Entry not found"
          description="This entry could not be found."
          action={
            <Button
              label="Return to Glossary"
              onPress={() => router.replace(novelId ? `/novel/${novelId}` : '/')}
            />
          }
        />
      </PageShell>
    );
  }

  return (
    <PageShell>
      {conflictBanner ? <Banner message={conflictBanner} tone="warning" /> : null}
      {entry ? (
        <>
          <Text style={styles.title}>Edit {entry.name}</Text>
          <EntryForm
            key={formKey}
            currentChapter={entry.novelCurrentChapter}
            availableEntries={visibleEntries}
            excludeEntryId={entry.entryId}
            initialValues={{
              chapterNumber: entry.novelCurrentChapter,
              name: entry.name,
              aliases: entry.aliases,
              category: entry.category,
              summary: entry.summary,
              details: entry.details,
              relatedEntryIds: entry.relatedEntries.map((r) => r.entryId),
            }}
            submitLabel="Save New Revision"
            onSubmit={handleSubmit}
            onCancel={() => router.back()}
          />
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
});
