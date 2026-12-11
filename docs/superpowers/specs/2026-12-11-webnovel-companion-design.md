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
- **Sign-in:** email magic link with an Android deep-link redirect and a separate web redirect.
- **Database access:** user-scoped Supabase access with row-level security; server-only secrets never reach either client.
- **Search:** PostgreSQL full-text search over the latest visible revision of each entry.
- **AI:** a Supabase Edge Function that calls the OpenAI Responses API with structured JSON output. The API key and model name come from server-only environment variables.
- **Styling:** shared responsive React Native components with accessible labels, keyboard operation on web, visible focus, Android back navigation, and mobile-friendly touch targets.
- **Testing:** Jest with `jest-expo` and React Native Testing Library, database integration tests for security and transactions, Playwright for desktop web workflows, and Maestro for Android workflows.

No separate search service, background worker, vector database, general provider-abstraction layer, or independent desktop interface is needed for the first release.

## Interface

### Library

The library lists existing webnovels being read, their current chapter, and recent glossary activity. It provides the add-novel form and navigation to each novel. Empty and loading states use the same page structure and do not expose entries from other accounts.

### Novel dashboard

The dashboard provides:

- Novel title and current-chapter controls.
- Search and category filters.
- A visible entry list with names and summaries appropriate to current progress.
- Actions to add an entry manually and paste a chapter excerpt.
- Recent visible glossary activity.

Changing chapter progress updates the dashboard and all entry results. Moving backward hides newer content without deleting it.

### Entry page

An entry page shows the latest revision at or before the novel's current chapter:

- Display name and aliases.
- Category.
- Summary and longer details.
- Related entries rendered as wiki-style links.
- Revision chapter and supporting source quote, when present.
- Manual edit action.

Entries with no revision at or before current progress do not appear and return the same not-found response as nonexistent entries. Related links are omitted unless their target is also visible at current progress.

### AI review

The review view receives an excerpt and its chapter number. It presents each suggestion as a new entry or an update to a specific existing entry. Updates show the current visible revision beside the proposed full replacement revision.

The reader can accept, edit, or reject each suggestion. Saving applies only accepted suggestions in one transaction. Rejected suggestions are discarded. The application never auto-accepts a suggestion.

## Domain model and storage

All content is scoped to an account and a novel.

### `novels`

- `id`: UUID primary key.
- `user_id`: owner reference.
- `title`: required title of the existing webnovel.
- `author`: optional author name.
- `source_url`: optional reading/reference link.
- `current_chapter`: nonnegative integer, initially zero.
- `created_at` and `updated_at`: timestamps.

### `entries`

An entry is a stable identity within one novel, not a container for spoiler-visible display content.

- `id`: UUID primary key.
- `novel_id`: owning novel.
- `created_at`: timestamp.

### `entry_revisions`

Every manual or AI-assisted create/edit operation writes a complete revision snapshot.

- `id`: UUID primary key.
- `entry_id`: stable entry identity.
- `chapter_number`: nonnegative integer no greater than the novel's current chapter when saved.
- `name`: display name for this revision.
- `aliases`: text array for this revision.
- `category`: character, faction, place, ability, item, concept, or event.
- `summary`: short plain-text summary.
- `details`: longer Markdown details.
- `source_excerpt_id`: nullable source reference.
- `source_quote`: nullable exact quote from the source excerpt.
- `base_revision_id`: nullable previous revision used for concurrency checks.
- `origin`: manual or AI-assisted.
- `created_at`: timestamp.

The visible revision is the row with the greatest `chapter_number` at or before current progress, breaking ties by `created_at` and then `id`. An entry with no qualifying revision is invisible. A later revision cannot overwrite or mutate an earlier one.

### `entry_revision_links`

- `revision_id`: revision containing the relationship.
- `target_entry_id`: related entry in the same novel.
- A unique constraint prevents duplicate targets within a revision.

Links are resolved against visible target revisions at read time. A relationship never reveals a hidden target's current or future name.

### `source_excerpts`

- `id`: UUID primary key.
- `novel_id`: owning novel.
- `chapter_number`: chapter associated with the supplied text.
- `content`: complete supplied excerpt, stored only when accepted changes are saved.
- `created_at`: timestamp.

An accepted AI revision references its source excerpt and exact supporting quote. The quote must be a verbatim substring of that excerpt. Manual revisions may omit both fields.

## AI-assisted data flow

1. The reader submits an excerpt of at most 40,000 characters, its chapter number, and the novel ID. Inputs beyond the limit are rejected, never silently truncated.
2. The server verifies ownership, chapter validity, and input size.
3. The server loads only revisions visible at current progress and supplies them as update candidates.
4. The server asks the model for structured create/update suggestions. The prompt requires use of only the supplied excerpt, complete replacement revisions, stable entry IDs for updates, and an exact supporting quote for every suggestion.
5. The server validates the JSON schema, entry ownership, categories, chapter values, links, and exact quotes. Invalid output produces no glossary changes.
6. The active Android or web client renders editable diffs. AI output is treated as untrusted input until reviewed.
7. The reader submits accepted suggestions with their original `base_revision_id` values where applicable.
8. The server repeats validation, confirms that each base revision is still current, and saves accepted entries, revisions, relationships, and source excerpts in one transaction.

If an entry changed after suggestions were generated, the server returns a conflict response and requires the reader to review against the latest visible revision. The first release does not attempt automatic three-way merging.

## Spoiler and search rules

Spoiler filtering is a database-query concern, not only a CSS or client-side rule.

- All entry reads select the latest visible revision using the owning novel's current chapter.
- Search queries compute searchable text only from visible revisions; no stored search document may retain content beyond current progress.
- Names, aliases, categories, summaries, details, quotes, related-entry labels, activity text, and result counts obey the same rule.
- Hidden entries do not produce "hidden result" hints or contribute to visible counts.
- AI update candidates contain no future revisions.
- A chapter value above current progress is rejected when adding an excerpt or revision.
- Reducing current progress changes visibility only; no revisions or sources are deleted.
- Every database policy verifies novel ownership through the authenticated user.

## Error handling

- Empty excerpts, excerpts over 40,000 characters, invalid chapter values, and malformed fields return actionable validation messages.
- AI timeouts and provider failures leave the excerpt in the active client's form for retry and write no glossary changes.
- Malformed or quote-invalid AI responses show a retryable generation error and write no glossary changes.
- Unauthorized or spoiler-hidden resources return a generic not-found response.
- Stale updates return a conflict response and reload the latest visible revision for review.
- Any failure while saving accepted changes rolls back the entire batch.
- Empty search results and empty glossaries explain the next available action without indicating that hidden entries exist.

## Security and privacy

- Require authentication for all library, entry, excerpt, search, and AI routes.
- Enable and test row-level security on every user-owned table.
- Keep the AI API key in server-only environment configuration.
- Treat entry Markdown and AI-generated text as untrusted; render Markdown without raw HTML execution.
- Rate-limit AI generation per authenticated account to reduce accidental cost.
- Do not log excerpt contents, model responses, or the AI key in application logs.

## Verification

### Unit and component tests

- Select the correct revision for progress before, at, and after revision chapters.
- Hide entries with no visible revision and links with invisible targets.
- Verify that reducing progress hides later names, aliases, details, quotes, and activity.
- Validate structured AI output and reject non-verbatim quotes.
- Render accessible add-novel, excerpt, review-diff, entry, and progress controls.
- Prevent raw HTML in Markdown from executing.

### Database integration tests

- Enforce ownership and account isolation for every table.
- Return only visible revisions for reads, counts, and full-text search.
- Save accepted mixed create/update suggestions atomically.
- Roll back the complete batch when any accepted suggestion fails.
- Reject stale base revisions and cross-novel links.

### End-to-end Android and web tests

Run the primary workflow with Maestro on an Android emulator or device and with Playwright in a desktop browser:

1. Sign in through the platform-appropriate magic-link redirect and add an existing webnovel.
2. Set current progress and add an entry manually.
3. Paste an excerpt and receive deterministic fixture-backed AI suggestions.
4. Edit, accept, and reject different suggestions, then verify accepted revisions and citations.
5. Search within one novel and across the library.
6. Move progress backward and confirm that later content disappears everywhere.
7. Move progress forward and confirm that the preserved revisions reappear.
8. Open the same account on the other client and verify synchronized data.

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
