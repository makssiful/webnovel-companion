import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CATEGORY_LABELS, ENTRY_CATEGORIES, EntryCategory } from '../domain/constants';
import { VisibleEntry } from '../domain/types';
import { parseAliasesInput, validateEntryInput } from '../domain/validation';
import { colors, radii, spacing } from './theme';
import { Banner, Button, Card, Field } from './ui';

export interface EntryFormValues {
  chapterNumber: number;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  relatedEntryIds: string[];
}

export function EntryForm({
  currentChapter,
  availableEntries,
  excludeEntryId,
  initialValues,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  currentChapter: number;
  availableEntries: VisibleEntry[];
  excludeEntryId?: string;
  initialValues?: Partial<EntryFormValues>;
  submitLabel: string;
  onSubmit: (values: EntryFormValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [chapterStr, setChapterStr] = useState(
    String(initialValues?.chapterNumber ?? currentChapter)
  );
  const [name, setName] = useState(initialValues?.name ?? '');
  const [aliasesStr, setAliasesStr] = useState((initialValues?.aliases ?? []).join(', '));
  const [category, setCategory] = useState<EntryCategory>(
    initialValues?.category ?? 'character'
  );
  const [summary, setSummary] = useState(initialValues?.summary ?? '');
  const [details, setDetails] = useState(initialValues?.details ?? '');
  const [relatedIds, setRelatedIds] = useState<string[]>(initialValues?.relatedEntryIds ?? []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const linkableEntries = availableEntries.filter((e) => e.entryId !== excludeEntryId);

  const toggleRelated = (entryId: string) => {
    setRelatedIds((prev) =>
      prev.includes(entryId) ? prev.filter((id) => id !== entryId) : [...prev, entryId]
    );
  };

  const handleSubmit = async () => {
    const parsedChapter = Number.parseInt(chapterStr.trim(), 10);
    const chapterNumber = Number.isNaN(parsedChapter) ? -1 : parsedChapter;
    const validationErr = validateEntryInput({
      name,
      category,
      chapterNumber,
      currentChapter,
    });
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        chapterNumber,
        name: name.trim(),
        aliases: parseAliasesInput(aliasesStr),
        category,
        summary: summary.trim(),
        details: details.trim(),
        relatedEntryIds: relatedIds,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      {error ? <Banner message={error} tone="error" testID="entry-form-error" /> : null}

      <Field
        label="Display Name"
        inputProps={{
          testID: 'entry-name-input',
          placeholder: 'e.g. Klein Moretti',
          value: name,
          onChangeText: setName,
        }}
      />

      <Field
        label="Aliases (comma-separated)"
        hint="Alternate names, titles, or epithets visible by this chapter."
        inputProps={{
          testID: 'entry-aliases-input',
          placeholder: 'e.g. Zhou Mingrui, The Fool',
          value: aliasesStr,
          onChangeText: setAliasesStr,
        }}
      />

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Category</Text>
        <View style={styles.chipRow}>
          {ENTRY_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <Pressable
                key={cat}
                testID={`category-option-${cat}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                accessibilityLabel={`Category ${CATEGORY_LABELS[cat]}`}
                onPress={() => setCategory(cat)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {CATEGORY_LABELS[cat]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Field
        label="Revision Chapter"
        hint={`Must be between 0 and your current progress (Chapter ${currentChapter}).`}
        inputProps={{
          testID: 'entry-chapter-input',
          value: chapterStr,
          onChangeText: setChapterStr,
          keyboardType: 'number-pad',
        }}
      />

      <Field
        label="Summary"
        hint="Short plain-text overview shown in search and entry lists."
        inputProps={{
          testID: 'entry-summary-input',
          placeholder: 'One or two sentences summarizing this entry.',
          value: summary,
          onChangeText: setSummary,
        }}
      />

      <Field
        label="Details (Markdown)"
        hint="Supports headings, lists, bold/italic, quotes, and http(s) links. Raw HTML is rendered as plain text."
        inputProps={{
          testID: 'entry-details-input',
          placeholder: 'Longer notes as of this chapter…',
          value: details,
          onChangeText: setDetails,
          multiline: true,
        }}
      />

      {linkableEntries.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Related Entries</Text>
          <View style={styles.chipRow}>
            {linkableEntries.map((entry) => {
              const selected = relatedIds.includes(entry.entryId);
              return (
                <Pressable
                  key={entry.entryId}
                  testID={`related-entry-${entry.entryId}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`Link ${entry.name}`}
                  onPress={() => toggleRelated(entry.entryId)}
                  style={[styles.chip, selected && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                    {selected ? `✓ ${entry.name}` : entry.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={saving} />
        <Button
          label={saving ? 'Saving…' : submitLabel}
          onPress={handleSubmit}
          disabled={saving}
          testID="entry-form-submit"
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
