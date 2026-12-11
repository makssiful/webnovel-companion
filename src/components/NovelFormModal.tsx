import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { Novel, NovelInput } from '../domain/types';
import { validateNovelInput } from '../domain/validation';
import { colors, radii, spacing } from './theme';
import { Banner, Button, Field } from './ui';

export function NovelFormModal({
  visible,
  initialNovel,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  initialNovel?: Novel | null;
  onClose: () => void;
  onSubmit: (input: NovelInput) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [currentChapter, setCurrentChapter] = useState('0');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setTitle(initialNovel?.title ?? '');
      setAuthor(initialNovel?.author ?? '');
      setSourceUrl(initialNovel?.sourceUrl ?? '');
      setCurrentChapter(String(initialNovel?.currentChapter ?? 0));
      setError(null);
    }
  }, [visible, initialNovel]);

  if (!visible) return null;

  const handleSave = async () => {
    const parsedChapter = Number.parseInt(currentChapter.trim() || '0', 10);
    const payload: NovelInput = {
      title: title.trim(),
      author: author.trim() || null,
      sourceUrl: sourceUrl.trim() || null,
      currentChapter: Number.isNaN(parsedChapter) ? -1 : parsedChapter,
    };

    const validationErr = validateNovelInput(payload);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save novel.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>
            {initialNovel ? 'Edit Webnovel' : 'Add Webnovel to Library'}
          </Text>
          {error ? <Banner message={error} tone="error" testID="novel-form-error" /> : null}
          <Field
            label="Title"
            inputProps={{
              testID: 'novel-title-input',
              placeholder: 'e.g. Lord of the Mysteries',
              value: title,
              onChangeText: setTitle,
              autoFocus: true,
            }}
          />
          <Field
            label="Author (optional)"
            inputProps={{
              testID: 'novel-author-input',
              placeholder: 'Author name',
              value: author,
              onChangeText: setAuthor,
            }}
          />
          <Field
            label="Source Link (optional)"
            hint="Must start with http:// or https://"
            inputProps={{
              testID: 'novel-source-url-input',
              placeholder: 'https://example.com/novel',
              value: sourceUrl,
              onChangeText: setSourceUrl,
              autoCapitalize: 'none',
              keyboardType: 'url',
            }}
          />
          <Field
            label="Current Chapter"
            hint="Use 0 if you are starting from the prologue or before chapter 1."
            inputProps={{
              testID: 'novel-chapter-input',
              value: currentChapter,
              onChangeText: setCurrentChapter,
              keyboardType: 'number-pad',
            }}
          />
          <View style={styles.actions}>
            <Button label="Cancel" variant="secondary" onPress={onClose} disabled={saving} />
            <Button
              label={saving ? 'Saving…' : initialNovel ? 'Save Changes' : 'Add Novel'}
              onPress={handleSave}
              disabled={saving}
              testID="novel-form-submit"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(28, 25, 23, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.md,
  },
  card: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.text,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
