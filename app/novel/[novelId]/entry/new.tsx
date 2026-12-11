import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { EntryForm, EntryFormValues } from '../../../../src/components/EntryForm';
import { colors } from '../../../../src/components/theme';
import { Button, EmptyState, PageShell } from '../../../../src/components/ui';
import { useApp } from '../../../../src/context/AppContext';
import { Novel, VisibleEntry } from '../../../../src/domain/types';

export default function NewEntryScreen() {
  const { novelId } = useLocalSearchParams<{ novelId: string }>();
  const { repo, triggerRefresh } = useApp();
  const router = useRouter();

  const [novel, setNovel] = useState<Novel | null>(null);
  const [visibleEntries, setVisibleEntries] = useState<VisibleEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!novelId) return;
    let active = true;
    Promise.all([repo.getNovel(novelId), repo.getVisibleEntries({ novelId })])
      .then(([n, list]) => {
        if (!active) return;
        setNovel(n);
        setVisibleEntries(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [novelId, repo]);

  const handleSubmit = async (values: EntryFormValues) => {
    if (!novel) return;
    const res = await repo.createManualEntry({
      novelId: novel.id,
      chapterNumber: values.chapterNumber,
      name: values.name,
      aliases: values.aliases,
      category: values.category,
      summary: values.summary,
      details: values.details,
      relatedEntryIds: values.relatedEntryIds,
    });
    triggerRefresh();
    router.replace(`/novel/${novel.id}/entry/${res.entryId}`);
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

  return (
    <PageShell>
      {novel ? (
        <>
          <Text style={styles.title}>New Entry — {novel.title}</Text>
          <EntryForm
            currentChapter={novel.currentChapter}
            availableEntries={visibleEntries}
            submitLabel="Create Entry"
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
