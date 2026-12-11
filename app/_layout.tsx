import { Stack, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../src/components/theme';
import { AppProvider, useApp } from '../src/context/AppContext';

function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, authLoading } = useApp();
  const pathname = usePathname();
  const router = useRouter();

  const isAuthRoute = pathname === '/sign-in' || pathname.startsWith('/auth/callback');

  useEffect(() => {
    if (authLoading) return;
    if (!session && !isAuthRoute) {
      router.replace('/sign-in');
    } else if (session && pathname === '/sign-in') {
      router.replace('/');
    }
  }, [authLoading, session, isAuthRoute, pathname, router]);

  if (authLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading your reading library…</Text>
      </View>
    );
  }

  return <>{children}</>;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="dark" />
        <AuthGate>
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.surface },
              headerTintColor: colors.text,
              headerTitleStyle: { fontWeight: '700' },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: colors.bg },
            }}
          >
            <Stack.Screen name="index" options={{ title: 'Webnovel Companion' }} />
            <Stack.Screen name="sign-in" options={{ title: 'Sign In', headerShown: false }} />
            <Stack.Screen name="auth/callback" options={{ title: 'Signing In…', headerShown: false }} />
            <Stack.Screen name="novel/[novelId]/index" options={{ title: 'Novel Glossary' }} />
            <Stack.Screen name="novel/[novelId]/excerpt" options={{ title: 'AI Excerpt Review' }} />
            <Stack.Screen name="novel/[novelId]/entry/new" options={{ title: 'New Glossary Entry' }} />
            <Stack.Screen name="novel/[novelId]/entry/[entryId]/index" options={{ title: 'Glossary Entry' }} />
            <Stack.Screen name="novel/[novelId]/entry/[entryId]/edit" options={{ title: 'Edit Entry' }} />
          </Stack>
        </AuthGate>
      </AppProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 15,
    color: colors.textMuted,
  },
});
