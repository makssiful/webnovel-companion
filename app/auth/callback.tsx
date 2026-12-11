import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../src/components/theme';
import { Banner, Button } from '../../src/components/ui';
import { useApp } from '../../src/context/AppContext';

export default function AuthCallbackScreen() {
  const { repo, triggerRefresh } = useApp();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const finish = async () => {
      try {
        const currentUrl =
          Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : '';
        const session = currentUrl
          ? await repo.completeMagicLinkCallback(currentUrl)
          : await repo.getSession();

        if (!active) return;
        if (session) {
          triggerRefresh();
          router.replace('/');
        } else {
          setError('Sign-in link could not be verified. Please request a new link or use the 6-digit code.');
        }
      } catch {
        if (active) {
          setError('Sign-in link could not be verified. Please request a new link.');
        }
      }
    };

    finish();
    return () => {
      active = false;
    };
  }, [repo, router, triggerRefresh]);

  return (
    <View style={styles.wrap}>
      {error ? (
        <View style={styles.errorBox}>
          <Banner message={error} tone="error" />
          <Button label="Return to Sign In" onPress={() => router.replace('/sign-in')} />
        </View>
      ) : (
        <>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.text}>Completing sign-in…</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  errorBox: {
    width: '100%',
    maxWidth: 420,
    gap: 16,
  },
  text: {
    fontSize: 15,
    color: colors.textMuted,
  },
});
