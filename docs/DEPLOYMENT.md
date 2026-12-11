# Webnovel Companion — Deployment Guide

This guide covers environment configuration, Supabase database migrations, Edge Function deployment, authentication redirects, static web hosting, Android production builds, and pre-release verification.

---

## 1. Environment Variables

### Client Variables (public — safe to bundle in Web and Android)

Set these in `.env` (for local builds), your static web host's build environment, and EAS Build secrets/env:

| Variable | Example | Description |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `eyJhbGciOi...` | Supabase anon/publishable key (protected by RLS) |
| `EXPO_PUBLIC_APP_MODE` | `supabase` | Set to `supabase` for production (`test` activates the local fixture repository for automated E2E) |
| `EXPO_PUBLIC_WEB_REDIRECT_URL` | `https://your-domain.example/auth/callback` | Web magic-link callback URL |
| `EXPO_PUBLIC_ANDROID_REDIRECT_URL` | `webnovelcompanion://auth/callback` | Android deep-link callback URL |

### Server-Only Secrets (Supabase Edge Functions — NEVER prefix with `EXPO_PUBLIC_`)

Configure exclusively via `supabase secrets set`:

| Secret | Example / Default | Description |
|---|---|---|
| `OPENAI_API_KEY` | `sk-...` | OpenAI API key for the Responses API |
| `OPENAI_MODEL` | `gpt-4.1-mini` | Model name used by `extract-glossary` |
| `AI_PROVIDER` | `openai` | `openai` in production (`fake` for deterministic non-production tests) |
| `AI_RATE_LIMIT_MAX_REQUESTS` | `10` | Max AI generation requests per user per window |
| `AI_RATE_LIMIT_WINDOW_SECONDS` | `300` | Sliding rate-limit window in seconds |
| `AI_TIMEOUT_MS` | `45000` | Upstream OpenAI Responses API timeout in milliseconds |

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are injected automatically into Supabase Edge Functions.

---

## 2. Supabase Database Migrations

1. Install and authenticate the Supabase CLI:
   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   ```
2. Push the SQL schema, `pg_trgm` extension, triggers, RLS policies, and RPCs (`supabase/migrations/20261211000001_initial_schema.sql`):
   ```bash
   supabase db push
   ```
3. Confirm in the Supabase Dashboard that:
   - Row-Level Security is enabled on `novels`, `entries`, `entry_revisions`, `entry_revision_links`, `source_excerpts`, and `ai_rate_limit_events`.
   - The `pg_trgm` extension is enabled.

---

## 3. Supabase Edge Function Deployment

1. Set server-only secrets:
   ```bash
   supabase secrets set \
     OPENAI_API_KEY="sk-..." \
     OPENAI_MODEL="gpt-4.1-mini" \
     AI_PROVIDER="openai" \
     AI_RATE_LIMIT_MAX_REQUESTS="10" \
     AI_RATE_LIMIT_WINDOW_SECONDS="300" \
     AI_TIMEOUT_MS="45000"
   ```
2. Deploy `extract-glossary` (JWT verification stays enabled per `supabase/config.toml`):
   ```bash
   supabase functions deploy extract-glossary
   ```

---

## 4. Supabase Auth Redirects & Email OTP Fallback

In **Supabase Dashboard → Authentication → URL Configuration**:

- **Site URL:** `https://your-domain.example`
- **Additional Redirect URLs:**
  - `https://your-domain.example/auth/callback`
  - `webnovelcompanion://auth/callback`
  - (Optional for local development) `http://localhost:8081/auth/callback`

In **Authentication → Email Templates → Magic Link**, ensure the email body includes **both** the confirmation link (`{{ .ConfirmationURL }}`) and the 6-digit backup token (`{{ .Token }}`) so Android users can complete sign-in even if their email opens on another device or inside an in-app browser.

---

## 5. Static Desktop Web Build & Hosting

1. Build the static SPA bundle into `dist/`:
   ```bash
   EXPO_PUBLIC_APP_MODE=supabase \
   EXPO_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co" \
   EXPO_PUBLIC_SUPABASE_ANON_KEY="<anon-key>" \
   EXPO_PUBLIC_WEB_REDIRECT_URL="https://your-domain.example/auth/callback" \
   pnpm run build:web
   ```
2. Deploy `dist/` to any static host (Cloudflare Pages, Vercel, Netlify, S3 + CloudFront, Nginx).
3. **Required SPA Rewrite Rule:** Configure all unknown paths to serve `/index.html` with HTTP 200 so Expo Router routes (`/auth/callback`, `/novel/:novelId`, `/novel/:novelId/entry/:entryId`) resolve on direct URL loads and reloads:
   - **Cloudflare Pages / Netlify (`_redirects`):** `/* /index.html 200`
   - **Nginx:** `try_files $uri $uri/ /index.html;`

---

## 6. Android Production Build & Signing

### Option A: EAS Build (Recommended)

1. Install EAS CLI and log in:
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. Configure environment variables in EAS (`eas env:create`) for `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_APP_MODE=supabase`, and `EXPO_PUBLIC_ANDROID_REDIRECT_URL=webnovelcompanion://auth/callback`.
3. Build a signed Android App Bundle (`.aab`) for Play Store or internal `.apk`:
   ```bash
   eas build --platform android --profile production
   # or for direct APK sideloading / testing:
   eas build --platform android --profile preview
   ```
   EAS manages the Android upload keystore automatically on first run (or lets you supply an existing `.jks` keystore).

### Option B: Local Android Build

1. Ensure JDK 17/21 and Android SDK (`ANDROID_HOME`) are installed.
2. Generate native Android project files and build a signed release:
   ```bash
   npx expo prebuild --platform android
   cd android
   ./gradlew bundleRelease
   ```
3. Configure signing credentials (`MYAPP_UPLOAD_STORE_FILE`, `MYAPP_UPLOAD_KEY_ALIAS`, `MYAPP_UPLOAD_STORE_PASSWORD`, `MYAPP_UPLOAD_KEY_PASSWORD`) in `android/gradle.properties` (never commit the keystore or passwords).

---

## 7. Verification & Pre-Release Smoke Test

### Automated Suites (No Provider Credentials Required)

```bash
pnpm run typecheck        # TypeScript strict check
pnpm run test:unit        # Jest + React Native Testing Library unit & component tests
pnpm run test:db          # Real PostgreSQL migration, RLS, spoiler-safety, & RPC tests (PGlite)
pnpm run build:web        # Production Expo static web export
pnpm run test:e2e:web     # Playwright desktop web 9-step E2E workflow
```

For Android E2E with Maestro on an emulator or device:
```bash
maestro test tests/e2e/maestro/primary_workflow.yaml
```

### Manual Real-Provider Smoke Test (Before Production Release)

1. Point one Android build and one desktop web deployment at the staging/production Supabase project with `AI_PROVIDER=openai` and a real `OPENAI_API_KEY`.
2. Sign in on desktop web via magic link; sign in on Android via deep link or 6-digit OTP fallback.
3. Create two novels, advance progress, paste a chapter excerpt, verify returned suggestions have verbatim quotes, accept/edit/reject, save atomically, and verify citations appear on both clients.
4. Rewind progress and verify later entries disappear across direct URLs, search, counts, aliases, links, and recent activity.
5. Sign into a second account and verify zero cross-account visibility.
