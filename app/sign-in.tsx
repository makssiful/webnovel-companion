import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../src/components/theme';
import { Badge, Banner, Button, Card, Field, PageShell } from '../src/components/ui';
import { useApp } from '../src/context/AppContext';

export default function SignInScreen() {
  const { repo, getAuthRedirectUrl, triggerRefresh } = useApp();
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [linkSent, setLinkSent] = useState(false);
  const [testMagicLink, setTestMagicLink] = useState<string | null>(null);
  const [testOtpHint, setTestOtpHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSendLink = async () => {
    setError(null);
    setBusy(true);
    try {
      const redirectUrl = getAuthRedirectUrl();
      const res = await repo.requestMagicLink(email, redirectUrl);
      setLinkSent(true);
      if (repo.mode === 'test' && repo.getTestInbox) {
        const inbox = repo.getTestInbox(email);
        setTestMagicLink(inbox?.magicLinkUrl ?? null);
        setTestOtpHint(res.otpHint ?? inbox?.otpCode ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send sign-in email.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    setBusy(true);
    try {
      await repo.verifyEmailOtp(email, otp);
      triggerRefresh();
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTestMagicLink = async () => {
    if (!testMagicLink) return;
    setError(null);
    setBusy(true);
    try {
      const session = await repo.completeMagicLinkCallback(testMagicLink);
      if (session) {
        triggerRefresh();
        router.replace('/');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Magic link sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell>
      <View style={styles.hero}>
        <Badge label="Spoiler-Safe Reading Companion" tone="primary" />
        <Text style={styles.title}>Webnovel Companion</Text>
        <Text style={styles.subtitle}>
          Keep track of characters, factions, realms, and items across long webnovels—synced
          between Android and desktop web, with zero future-chapter spoilers.
        </Text>
      </View>

      <Card style={styles.card}>
        <Text style={styles.cardTitle}>Sign in to your private library</Text>
        {error ? <Banner message={error} tone="error" testID="sign-in-error" /> : null}

        <Field
          label="Email address"
          hint="We will send a magic sign-in link and a 6-digit backup code."
          inputProps={{
            testID: 'sign-in-email-input',
            placeholder: 'reader@example.com',
            value: email,
            onChangeText: setEmail,
            autoCapitalize: 'none',
            keyboardType: 'email-address',
          }}
        />

        <Button
          label={busy ? 'Sending…' : linkSent ? 'Resend Magic Link & Code' : 'Send Magic Link'}
          onPress={handleSendLink}
          disabled={busy || !email.trim()}
          testID="sign-in-send-link"
        />

        {linkSent ? (
          <View style={styles.otpSection}>
            <Banner
              tone="success"
              message={`Sign-in link and 6-digit code sent to ${email.trim()}. Open the link on this device or enter the 6-digit code below.`}
              testID="sign-in-sent-banner"
            />

            {repo.mode === 'test' && testMagicLink ? (
              <View style={styles.testInbox} testID="test-mail-catcher">
                <Text style={styles.testInboxTitle}>Test Mail Catcher (Local Fixture Mode)</Text>
                <Text style={styles.testInboxText}>6-digit OTP code: {testOtpHint}</Text>
                <Button
                  label="Open Magic Link Redirect"
                  variant="secondary"
                  onPress={handleOpenTestMagicLink}
                  disabled={busy}
                  testID="test-open-magic-link"
                />
              </View>
            ) : null}

            <Field
              label="6-digit verification code (fallback)"
              hint="Useful if you opened your email on another device or in an in-app browser."
              inputProps={{
                testID: 'sign-in-otp-input',
                placeholder: '123456',
                value: otp,
                onChangeText: setOtp,
                keyboardType: 'number-pad',
                maxLength: 6,
              }}
            />
            <Button
              label={busy ? 'Verifying…' : 'Verify Code & Sign In'}
              onPress={handleVerifyOtp}
              disabled={busy || otp.trim().length < 6}
              testID="sign-in-verify-otp"
            />
          </View>
        ) : null}
      </Card>
    </PageShell>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  title: {
    fontSize: 30,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    color: colors.textMuted,
    textAlign: 'center',
    maxWidth: 540,
  },
  card: {
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  otpSection: {
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  testInbox: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 10,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    gap: spacing.sm,
  },
  testInboxTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  testInboxText: {
    fontSize: 13,
    color: colors.text,
  },
});
