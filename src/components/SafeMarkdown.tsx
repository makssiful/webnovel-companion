import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { InlineToken, parseSafeMarkdown } from '../domain/markdown';
import { isSafeHttpUrl } from '../domain/validation';
import { colors, radii, spacing } from './theme';

function renderInlineTokens(tokens: InlineToken[]) {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <Text key={idx} style={styles.bold}>
            {token.value}
          </Text>
        );
      case 'italic':
        return (
          <Text key={idx} style={styles.italic}>
            {token.value}
          </Text>
        );
      case 'code':
        return (
          <Text key={idx} style={styles.inlineCode}>
            {token.value}
          </Text>
        );
      case 'link':
        return (
          <Text
            key={idx}
            accessibilityRole="link"
            style={styles.link}
            onPress={() => {
              if (isSafeHttpUrl(token.href)) {
                Linking.openURL(token.href).catch(() => {});
              }
            }}
          >
            {token.label}
          </Text>
        );
      default:
        return <Text key={idx}>{token.value}</Text>;
    }
  });
}

/**
 * Renders untrusted Markdown without executing raw HTML and allowing only
 * validated http:// and https:// links.
 */
export function SafeMarkdown({ content }: { content: string }) {
  const blocks = parseSafeMarkdown(content);
  if (blocks.length === 0) {
    return <Text style={styles.emptyText}>No detailed notes recorded yet.</Text>;
  }

  return (
    <View style={styles.container}>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading':
            return (
              <Text
                key={idx}
                accessibilityRole="header"
                style={[
                  styles.headingBase,
                  block.level === 1 && styles.h1,
                  block.level === 2 && styles.h2,
                  block.level === 3 && styles.h3,
                ]}
              >
                {renderInlineTokens(block.tokens)}
              </Text>
            );
          case 'blockquote':
            return (
              <View key={idx} style={styles.blockquote}>
                <Text style={styles.blockquoteText}>{renderInlineTokens(block.tokens)}</Text>
              </View>
            );
          case 'list_item':
            return (
              <View key={idx} style={styles.listItem}>
                <Text style={styles.bullet}>•</Text>
                <Text style={styles.bodyText}>{renderInlineTokens(block.tokens)}</Text>
              </View>
            );
          case 'code_block':
            return (
              <View key={idx} style={styles.codeBlock}>
                <Text style={styles.codeBlockText}>{block.code}</Text>
              </View>
            );
          case 'paragraph':
          default:
            return (
              <Text key={idx} style={styles.bodyText}>
                {renderInlineTokens(block.tokens)}
              </Text>
            );
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textSubtle,
    fontStyle: 'italic',
  },
  headingBase: {
    fontWeight: '700',
    color: colors.text,
    marginTop: 4,
  },
  h1: { fontSize: 20, lineHeight: 28 },
  h2: { fontSize: 17, lineHeight: 24 },
  h3: { fontSize: 15, lineHeight: 22 },
  bodyText: {
    fontSize: 15,
    lineHeight: 23,
    color: colors.text,
    flexShrink: 1,
  },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  inlineCode: {
    fontFamily: 'monospace',
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 4,
    borderRadius: 4,
    fontSize: 13,
  },
  link: {
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  blockquote: {
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    paddingLeft: spacing.sm,
    paddingVertical: 4,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.sm,
  },
  blockquoteText: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.textMuted,
    fontStyle: 'italic',
  },
  listItem: {
    flexDirection: 'row',
    gap: 8,
    paddingLeft: 4,
  },
  bullet: {
    fontSize: 15,
    color: colors.primary,
    fontWeight: '700',
  },
  codeBlock: {
    backgroundColor: colors.surfaceMuted,
    padding: spacing.sm,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  codeBlockText: {
    fontFamily: 'monospace',
    fontSize: 13,
    color: colors.text,
  },
});
