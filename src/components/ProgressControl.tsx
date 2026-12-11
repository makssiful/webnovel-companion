import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radii, spacing } from './theme';
import { Button } from './ui';

export function ProgressControl({
  currentChapter,
  onChangeChapter,
  disabled = false,
}: {
  currentChapter: number;
  onChangeChapter: (nextChapter: number) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(String(currentChapter));

  useEffect(() => {
    setDraft(String(currentChapter));
  }, [currentChapter]);

  const applyDraft = () => {
    const parsed = Number.parseInt(draft.trim(), 10);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed !== currentChapter) {
      onChangeChapter(parsed);
    } else {
      setDraft(String(currentChapter));
    }
  };

  return (
    <View style={styles.wrap} accessibilityLabel="Reading progress controls">
      <View style={styles.headerRow}>
        <Text style={styles.label}>Current Reading Progress</Text>
        <Text style={styles.hint}>
          Entries beyond Chapter {currentChapter} stay hidden until you advance.
        </Text>
      </View>
      <View style={styles.controlsRow}>
        <Button
          label="-1"
          variant="secondary"
          disabled={disabled || currentChapter <= 0}
          accessibilityLabel="Decrease current chapter by 1"
          testID="progress-decrement"
          onPress={() => onChangeChapter(Math.max(0, currentChapter - 1))}
          style={styles.stepBtn}
        />
        <View style={styles.inputGroup}>
          <Text style={styles.chapterPrefix}>Ch.</Text>
          <TextInput
            testID="progress-chapter-input"
            accessibilityLabel="Current chapter number"
            keyboardType="number-pad"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={applyDraft}
            editable={!disabled}
            style={styles.chapterInput}
          />
        </View>
        <Button
          label="Set"
          variant="primary"
          disabled={disabled}
          accessibilityLabel="Set current chapter"
          testID="progress-apply"
          onPress={applyDraft}
        />
        <Button
          label="+1"
          variant="secondary"
          disabled={disabled}
          accessibilityLabel="Increase current chapter by 1"
          testID="progress-increment"
          onPress={() => onChangeChapter(currentChapter + 1)}
          style={styles.stepBtn}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  headerRow: {
    gap: 2,
  },
  label: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  hint: {
    fontSize: 13,
    color: colors.textMuted,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepBtn: {
    minWidth: 52,
  },
  inputGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    minHeight: 44,
    gap: 6,
  },
  chapterPrefix: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  chapterInput: {
    minWidth: 64,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    paddingVertical: 6,
  },
});
