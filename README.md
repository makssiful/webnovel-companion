# Webnovel Companion

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

A private, spoiler-safe, AI-assisted glossary for reading long webnovels, built with **Expo Router + React Native + React Native Web** (targeting **Android** and **desktop web**) and **Supabase** (Auth, PostgreSQL with Row-Level Security, and Edge Functions).

## Features

- **Spoiler-safe by design:** Every entry stores immutable chapter-anchored revision snapshots. Rewinding or advancing your current chapter updates reads, search, counts, aliases, related links, and recent activity in PostgreSQL without deleting history.
- **Human-in-the-loop AI extraction:** Paste an excerpt from a chapter you have reached, review proposed creates/updates as editable diffs with verbatim source quotes, accept/edit/reject independently, and commit atomically.
- **Cross-device sync:** Shared codebase for Android and desktop web with email magic-link sign-in and a 6-digit email OTP fallback.
- **Private libraries:** Multi-account RLS isolation—each user sees only their own novels and glossaries.

---

## Quick Start (Try Locally in 2 Minutes)

Prerequisites: **Node.js 20+** and **pnpm** (`npm i -g pnpm`).

```bash
pnpm install
pnpm run web
```

Without a `.env` file, the app automatically runs in local fixture/test mode (using browser storage and a deterministic fake AI provider—no Supabase or OpenAI key required to try it out).

---

## Run Tests

```bash
pnpm run typecheck        # TypeScript strict check
pnpm run test:unit        # Jest + React Native Testing Library unit & component tests
pnpm run test:db          # PostgreSQL migration, RLS, spoiler-safety, & RPC tests (PGlite)
pnpm run build:web        # Static production web export -> dist/
pnpm run test:e2e:web     # Playwright desktop web E2E workflow
```

---

## Self-Host Your Own Deployment (Supabase + OpenAI + Web + Android)

1. Copy `.env.example` to `.env` and fill in your Supabase URL and anon key.
2. Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for:
   - Pushing the PostgreSQL migration (`supabase/migrations/20261211000001_initial_schema.sql`)
   - Deploying the `extract-glossary` Edge Function with your `OPENAI_API_KEY`
   - Configuring Auth magic-link redirects + 6-digit OTP email template
   - Hosting the static web export (`dist/`) on Cloudflare Pages / Netlify / Vercel
   - Building your Android `.apk` / `.aab` with EAS Build (`eas build --platform android --profile preview`)

See the full design specification in [docs/superpowers/specs/2026-12-11-webnovel-companion-design.md](docs/superpowers/specs/2026-12-11-webnovel-companion-design.md).
