# Webnovel Companion Design

**Date:** 2026-12-11  
**Status:** Approved design, ready for implementation planning

## Purpose

Webnovel Companion is a private, AI-assisted glossary for people reading long webnovels. It helps the reader remember characters, factions, places, abilities, items, concepts, and events without exposing information from chapters they have not reached.

The application is a reading companion, not a fiction-writing tool. The reader adds existing webnovels to a personal library. AI extracts reference information only from chapter excerpts supplied by the reader; it does not write fiction, fetch unseen chapters, or use outside knowledge to fill gaps.

## Goals

- Sync a personal reading library and its glossaries between an Android app and desktop web app.
- Support manually created entries and AI-assisted entry suggestions.
- Require human review before any AI suggestion changes the glossary.
- Track each novel's current chapter and hide later information everywhere in the interface.
- Preserve source excerpts and exact supporting quotes for accepted AI changes.
- Provide fast, spoiler-safe search within and across novels.

## Non-goals for the first release

- Bulk-importing complete novels.
- Scraping webnovel websites or automatically fetching chapters.
- Public sharing, comments, or collaborative editing.
- Offline use or local-first conflict resolution.
- Matching characters or concepts across different novels.
- Generating fiction or answering questions from knowledge outside supplied excerpts.
- Automatic chapter-progress updates.
- An iOS release, although the shared client architecture must not prevent adding iOS later.

## Users and primary workflow

The initial product is single-user in the sense that each account owns a private library; separate accounts may use the same deployment without accessing one another's data.

The primary workflow is:

1. Add an existing webnovel by title, with optional author and source link.
2. Set the current chapter independently for that novel.
3. Add a glossary entry manually or paste an excerpt from a chapter already reached.
4. For AI assistance, review proposed new entries and full-revision updates as editable diffs.
5. Accept, edit, or reject suggestions independently, then save all accepted changes atomically.
6. Search and browse the glossary at the current reading progress.
7. Move progress forward or backward without deleting any entry history.

Success means the reader can maintain glossaries for at least two novels on Android and desktop web, approve an AI update with its citation intact, and return to an earlier chapter without seeing later information.

## Architecture

Use a shared Expo Router and React Native application written in TypeScript, targeting Android and responsive desktop web through React Native Web. Keep platform-specific code limited to concerns such as authentication redirects and platform navigation so an iOS target can be added later without redesigning the domain or backend.

- **Android client:** Expo/React Native, built as a production Android app with EAS Build or an equivalent local Android build.
- **Desktop web client:** the same Expo Router interface exported for web and hosted as a static web application.
- **Authentication, database, and server functions:** Supabase Auth, Supabase PostgreSQL, and Supabase Edge Functions.
- **Sign-in:** email magic link with an Android deep-link redirect and a separate web redirect, plus a 6-digit email OTP fallback so Android sign-in is not blocked by cross-device email opens or in-app email browsers.
- **Database access and sync:** user-scoped Supabase access with row-level security; spoiler-filtered reads and atomic multi-table writes run through PostgreSQL views and RPC functions so visibility and transaction rules are enforced in the database. Cross-client sync is pull-based (refetch on navigation, focus, and writes); no Realtime subscription layer is required for the first release. Server-only secrets never reach either client.
- **Search:** PostgreSQL full-text search over per-revision search columns filtered to only the latest visible revision of each non-archived entry, using `'simple'` tokenization and/or `pg_trgm` matching on names and aliases alongside full-text search on summaries and details so proper nouns and transliterated webnovel terms match reliably.
- **AI:** a Supabase Edge Function that calls the OpenAI Responses API with structured JSON output, bounded by explicit request timeouts and PostgreSQL-backed per-account rate limiting. The API key and model name come from server-only environment variables.
- **Styling:** shared responsive React Native components with accessible labels, keyboard operation on web, visible focus, Android back navigation, and mobile-friendly touch targets.
- **Testing:** Jest with `jest-expo` and React Native Testing Library, database integration tests for security and transactions, Playwright for desktop web workflows, and Maestro for Android workflows.

No separate search service, background worker, vector database, general provider-abstraction layer, or independent desktop interface is needed for the first release.

## Interface

### Library

The library lists existing webnovels being read, their current chapter, and recent visible glossary activity. It provides cross-novel spoiler-safe search, the add-novel form, edit and delete actions for novel metadata (with confirmation before destructive novel deletion), and navigation to each novel. Empty and loading states use the same page structure and do not expose entries from other accounts.

### Novel dashboard

The dashboard provides:

- Novel title and current-chapter controls.
- Search and category filters.
- A visible entry list with names and summaries appropriate to current progress.
- Actions to add an entry manually and paste a chapter excerpt.
- Recent visible glossary activity, derived from visible `entry_revisions` of non-archived entries ordered by `created_at` descending.

Changing chapter progress updates the dashboard and all entry results. Moving backward hides newer content without deleting it.

### Entry page

An entry page shows the latest revision at or before the novel's current chapter for a non-archived entry:

- Display name and aliases.
- Category.
- Summary and longer details.
- Related entries rendered in a dedicated wiki-style links section backed by `entry_revision_links` (not inline `[[Entry]]` syntax inside Markdown `details`), so link visibility stays strictly database-enforced.
- Revision chapter and supporting source quote, when present.
- Manual edit action (defaulting to the novel's current chapter) and an archive action with confirmation to remove mistaken or duplicate entries without mutating revision history.

Entries that are archived or have no revision at or before current progress do not appear and return the same not-found response as nonexistent entries. Related links are omitted unless their target is also non-archived and visible at current progress.

### AI review

The review view receives an excerpt and its chapter number. It presents each suggestion as a new entry or an update to a specific existing entry. Updates show the revision visible at `excerpt.chapter_number` beside the proposed full replacement revision. If an entry already has a visible revision newer than `excerpt.chapter_number` (up to `current_chapter`), the UI notes that the newer revision will continue to take precedence at current progress.

The reader can accept, edit, or reject each suggestion. Editing an accepted AI suggestion keeps `origin` as AI-assisted and keeps `source_quote` read-only (or re-validated as a verbatim excerpt substring) so citation integrity cannot be broken. New entries in the same batch may link to existing entries or to other draft entries via temporary batch IDs; rejecting a draft entry automatically drops any pending links targeting it and reflects the removal in the diff. Saving applies only accepted suggestions in one transaction. Rejected suggestions are discarded. The application never auto-accepts a suggestion.

## Domain model and storage

All content is scoped to an account and a novel.

### `novels`

- `id`: UUID primary key.
- `user_id`: owner reference.
- `title`: required title of the existing webnovel.
- `author`: optional author name.
- `source_url`: optional reading/reference link, restricted to `http://` or `https://` URLs.
- `current_chapter`: nonnegative integer, initially zero.
- `created_at` and `updated_at`: timestamps.

Novels may be updated or deleted by their owner. Deleting a novel cascades to its entries, revisions, links, and source excerpts.

### `entries`

An entry is a stable identity within one novel, not a container for spoiler-visible display content.

- `id`: UUID primary key.
- `novel_id`: owning novel.
- `archived_at`: nullable timestamp; when set, the entry is hidden from all reads, search, counts, links, activity, and AI candidates.
- `created_at`: timestamp.
- A unique constraint on `(novel_id, id)` supports database-enforced same-novel foreign keys.

### `entry_revisions`

Every manual or AI-assisted create/edit operation writes a complete revision snapshot.

- `id`: UUID primary key.
- `novel_id`: owning novel (with a composite foreign key `(novel_id, entry_id)` referencing `entries(novel_id, id)`).
- `entry_id`: stable entry identity.
- `chapter_number`: nonnegative integer no greater than the novel's current chapter when saved.
- `name`: display name for this revision.
- `aliases`: text array for this revision.
- `category`: `TEXT` with a `CHECK` constraint allowing `character`, `faction`, `place`, `ability`, `item`, `concept`, or `event`.
- `summary`: short plain-text summary.
- `details`: longer Markdown details.
- `search_vector`: generated per-revision `tsvector` indexed for search queries over visible revisions (paired with trigram/prefix matching on `name` and `aliases`).
- `source_excerpt_id`: nullable source reference.
- `source_quote`: nullable exact quote from the source excerpt.
- `base_revision_id`: nullable previous revision used for concurrency checks.
- `origin`: manual or AI-assisted.
- `created_at`: timestamp.
- A unique constraint on `(novel_id, id)` supports database-enforced same-novel foreign keys from `entry_revision_links`.

The visible revision is the row with the greatest `chapter_number` at or before current progress, breaking ties by `created_at` and then `id`. An entry that is archived or has no qualifying revision is invisible. A later revision cannot overwrite or mutate an earlier one; client RLS policies forbid `UPDATE` and `DELETE` on `entry_revisions` (deletions occur only via cascading novel deletion).

Recent visible glossary activity is derived from `entry_revisions` joined with non-archived `entries` where `chapter_number <= novel.current_chapter`, ordered by `created_at` descending.

### `entry_revision_links`

- `novel_id`: owning novel.
- `revision_id`: revision containing the relationship (composite foreign key `(novel_id, revision_id)` referencing `entry_revisions(novel_id, id)`).
- `target_entry_id`: related entry in the same novel (composite foreign key `(novel_id, target_entry_id)` referencing `entries(novel_id, id)`).
- A unique constraint prevents duplicate targets within a revision, and a database check/trigger prevents self-links (`entry_revisions.entry_id != target_entry_id`).

Links are resolved against non-archived visible target revisions at read time. A relationship never reveals a hidden or archived target's current or future name.

### `source_excerpts`

- `id`: UUID primary key.
- `novel_id`: owning novel.
- `chapter_number`: chapter associated with the supplied text.
- `content`: complete supplied excerpt, stored only when accepted changes are saved.
- `created_at`: timestamp.

An accepted AI revision references its source excerpt and exact supporting quote. The quote must be a verbatim substring of that excerpt. Manual revisions may omit both fields. Like `entry_revisions`, `source_excerpts` allows no client `UPDATE` or `DELETE` via RLS (cascading only on novel deletion).

### `ai_rate_limit_events`

- `id`: UUID primary key.
- `user_id`: authenticated user reference.
- `created_at`: timestamp.

Used by the Edge Function (via PostgreSQL) to enforce a sliding-window per-account rate limit across stateless Edge Function instances. Stores no excerpt text or model output.

## AI-assisted data flow

1. The reader submits an excerpt of at most 40,000 characters, its chapter number, and the novel ID. Inputs beyond the limit are rejected, never silently truncated.
2. The server verifies ownership, chapter validity (`0 <= excerpt.chapter_number <= novel.current_chapter`), input size, and the per-account rate limit in `ai_rate_limit_events`.
3. The server loads non-archived revisions visible **at `excerpt.chapter_number`** (not `current_chapter`, so later revisions between `excerpt.chapter_number` and `current_chapter` cannot bleed into an earlier-chapter snapshot). To keep prompts bounded as a glossary grows, the server selects update candidates by matching visible names/aliases/search terms against the excerpt plus recently active entries, supplying full `details` only for matched candidates up to a configured context budget while keeping unmatched entries compact or excluded.
4. The server asks the model for structured create/update suggestions within an explicit timeout budget. The prompt requires use of only the supplied excerpt, complete replacement revisions, stable entry IDs for updates, temporary draft IDs for same-batch links to newly proposed entries, and an exact supporting quote for every suggestion.
5. The server validates the JSON schema, entry ownership, categories, chapter values, links (including valid draft IDs and no self-links), and supporting quotes. Quote verification normalizes whitespace, line breaks, and smart punctuation to locate the quote in the supplied excerpt and stores the exact verbatim substring from the original excerpt. If individual suggestions fail quote or link validation while other suggestions are valid, the server drops only the invalid suggestions and notifies the review UI; if the payload is malformed or no valid suggestions remain, it returns a retryable error with no glossary changes.
6. The active Android or web client renders editable diffs. AI output is treated as untrusted input until reviewed. Rejecting a draft entry removes any pending links pointing to it.
7. The reader submits accepted suggestions with their original `base_revision_id` values where applicable.
8. The server invokes a PostgreSQL RPC that repeats validation, confirms that each `base_revision_id` is still the latest revision at or before `excerpt.chapter_number`, resolves temporary draft IDs to newly created `entries.id` UUIDs, and saves accepted entries, revisions, relationships, and the source excerpt in one database transaction.

If an entry changed after suggestions were generated, the transaction rolls back and returns a conflict response identifying the conflicted entries. The client reloads those entries' latest revisions as of `excerpt.chapter_number` for review while preserving the reader's unsaved edits to non-conflicting suggestions. The first release does not attempt automatic three-way merging.

## Spoiler and search rules

Spoiler filtering is a database-query concern, enforced through RLS policies and PostgreSQL views/RPCs rather than client-side filtering.

- All entry reads select the latest visible revision of non-archived entries using the owning novel's current chapter.
- Search queries resolve the latest visible revision per non-archived entry before evaluating per-revision `search_vector` / trigram matches; no mutable entry-level search table may retain content beyond current progress.
- Names, aliases, categories, summaries, details, quotes, related-entry labels, activity text, and result counts obey the same rule.
- Hidden or archived entries do not produce "hidden result" hints or contribute to visible counts.
- AI update candidates contain only non-archived revisions at or before `excerpt.chapter_number` (which is itself at or before `current_chapter`).
- A chapter value above current progress is rejected when adding an excerpt or revision.
- Reducing current progress changes visibility only; no revisions or sources are deleted. Saving a revision while rewound writes a snapshot at the rewound chapter without disclosing whether future revisions exist; advancing progress later naturally restores higher-chapter revisions.
- Every database policy verifies novel ownership through the authenticated user.

## Error handling

- Empty excerpts, excerpts over 40,000 characters, invalid chapter values, invalid URL schemes, and malformed fields return actionable validation messages.
- Rate-limit violations return a clear retry-later message without modifying glossary data.
- AI timeouts and provider failures leave the excerpt in the active client's form for retry and write no glossary changes.
- Malformed AI responses or responses with zero quote-valid suggestions show a retryable generation error and write no glossary changes; individually invalid suggestions in an otherwise valid response are dropped with a non-blocking notice in the review UI.
- Unauthorized, archived, or spoiler-hidden resources return a generic not-found response.
- Stale updates return a conflict response, roll back the batch, reload the conflicted entries' latest revisions for the target chapter, and preserve unsaved edits to non-conflicting suggestions in the review form.
- Any failure while saving accepted changes rolls back the entire batch.
- Empty search results and empty glossaries explain the next available action without indicating that hidden entries exist.

## Security and privacy

- Require authentication for all library, entry, excerpt, search, and AI routes.
- Enable and test row-level security on every user-owned table, including forbidding client `UPDATE`/`DELETE` on `entry_revisions` and `source_excerpts`.
- Keep the AI API key in server-only environment configuration.
- Treat entry Markdown and AI-generated text as untrusted; render Markdown without raw HTML execution and restrict `novels.source_url` and Markdown links to `http://` and `https://`.
- Rate-limit AI generation per authenticated account using PostgreSQL-backed tracking in `ai_rate_limit_events` to reduce accidental cost.
- Do not log excerpt contents, model responses, or the AI key in application logs.

## Verification

### Unit and component tests

- Select the correct revision for progress before, at, and after revision chapters.
- Hide archived entries, entries with no visible revision, and links with invisible or archived targets.
- Verify that reducing progress hides later names, aliases, details, quotes, and activity.
- Validate structured AI output, normalize whitespace/smart-quote matches back to exact excerpt substrings, drop individually quote-invalid suggestions without discarding valid ones, and reject responses with zero valid suggestions.
- Prune pending same-batch links when their target draft entry is rejected during review, and preserve non-conflicting review edits after a conflict response.
- Render accessible add-novel, excerpt, review-diff, entry, and progress controls.
- Prevent raw HTML execution and non-`http(s)` links in Markdown and `source_url`.

### Database integration tests

- Enforce ownership, account isolation, and `entry_revisions`/`source_excerpts` immutability for every table.
- Return only visible non-archived revisions for reads, counts, activity, and full-text/trigram search.
- Verify that back-dated excerpts (`excerpt.chapter_number < current_chapter`) load candidates as of `excerpt.chapter_number` and do not leak later revisions into earlier chapters.
- Save accepted mixed create/update suggestions and same-batch draft links atomically via RPC.
- Roll back the complete batch when any accepted suggestion fails.
- Reject stale base revisions, self-links, and cross-novel links at the database level.
- Enforce per-account AI rate limits and cascade deletes cleanly when a novel is deleted.

### End-to-end Android and web tests

Run the primary workflow with Maestro on an Android emulator or device and with Playwright in a desktop browser (using a local mail catcher for magic-link / OTP sign-in in test environments):

1. Sign in through the platform-appropriate magic-link redirect or email OTP fallback and add an existing webnovel.
2. Set current progress and add an entry manually.
3. Paste an excerpt and receive deterministic fixture-backed AI suggestions (including same-batch links).
4. Edit, accept, and reject different suggestions, then verify accepted revisions and citations.
5. Search within one novel and across the library.
6. Move progress backward and confirm that later content disappears everywhere.
7. Move progress forward and confirm that the preserved revisions reappear.
8. Archive a mistaken entry and confirm it disappears from views, links, counts, and search.
9. Open the same account on the other client and verify synchronized data.

Use a deterministic fake AI provider in tests; provider credentials are not required for the normal test suite. Perform a manually verified provider smoke test on Android and desktop web before deployment with a real API key.

## Release criteria

The first release is ready when:

- All automated tests pass, the production web export succeeds, and the production Android build succeeds.
- The primary workflow succeeds in the Android app and desktop web app.
- Two novels can be maintained independently under one account synced between Android and desktop web.
- Accepted AI changes retain exact source citations.
- Spoiler-leak tests pass for direct URLs, search, counts, aliases, links, activity, and AI update candidates.
- A second authenticated account cannot access the first account's data.
- Deployment documentation identifies required environment variables, database migration and Edge Function deployment steps, Android build/signing configuration, both magic-link redirects, and static web hosting configuration.
