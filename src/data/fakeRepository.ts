import { EntryCategory, MAX_EXCERPT_LENGTH } from '../domain/constants';
import { selectVisibleRevision } from '../domain/revisions';
import {
  ActivityItem,
  AICandidate,
  AIExtractionResult,
  CommitResult,
  CommitSuggestionPayload,
  ConflictError,
  EntryDetail,
  NotFoundError,
  Novel,
  NovelInput,
  RevisionOrigin,
  UserSession,
  ValidationError,
  VisibleEntry,
} from '../domain/types';
import { validateEntryInput, validateNovelInput } from '../domain/validation';
import { handleExtractGlossary } from '../edge/extractGlossaryHandler';
import { AuthInboxMessage, GlossaryRepository } from './repository';

interface StoredEntry {
  id: string;
  novelId: string;
  archivedAt: string | null;
  createdAt: string;
}

interface StoredRevision {
  id: string;
  novelId: string;
  entryId: string;
  chapterNumber: number;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  sourceExcerptId: string | null;
  sourceQuote: string | null;
  baseRevisionId: string | null;
  origin: RevisionOrigin;
  createdAt: string;
}

interface StoredLink {
  novelId: string;
  revisionId: string;
  targetEntryId: string;
}

interface StoredExcerpt {
  id: string;
  novelId: string;
  chapterNumber: number;
  content: string;
  createdAt: string;
}

interface StoredRateLimitEvent {
  userId: string;
  createdAt: number;
}

interface PersistedState {
  novels: Novel[];
  entries: StoredEntry[];
  revisions: StoredRevision[];
  links: StoredLink[];
  excerpts: StoredExcerpt[];
  rateLimitEvents: StoredRateLimitEvent[];
  inbox: Record<string, AuthInboxMessage>;
  seq: number;
}

const STORAGE_KEY_DB = 'webnovel_companion_test_db_v1';
const STORAGE_KEY_SESSION = 'webnovel_companion_test_session_v1';

function hasWebStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function emptyState(): PersistedState {
  return {
    novels: [],
    entries: [],
    revisions: [],
    links: [],
    excerpts: [],
    rateLimitEvents: [],
    inbox: {},
    seq: 1,
  };
}

function deterministicUserId(email: string): string {
  const clean = email.trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `00000000-0000-4000-8000-${hex}0000`;
}

/**
 * Deterministic test/demo repository mirroring all PostgreSQL RLS, spoiler-filtering,
 * immutability, concurrency, and atomic rollback semantics. Persists to localStorage
 * on web so reloads and simulated multi-client tabs observe synchronized state.
 */
export class FakeRepository implements GlossaryRepository {
  readonly mode = 'test' as const;
  private memoryState: PersistedState = emptyState();
  private memorySession: UserSession | null = null;
  private listeners = new Set<(session: UserSession | null) => void>();
  private persistToStorage: boolean;

  constructor(options?: { persistToStorage?: boolean }) {
    this.persistToStorage = options?.persistToStorage ?? hasWebStorage();
  }

  private readState(): PersistedState {
    if (this.persistToStorage && hasWebStorage()) {
      const raw = window.localStorage.getItem(STORAGE_KEY_DB);
      if (raw) {
        try {
          return JSON.parse(raw) as PersistedState;
        } catch {
          // fall back to fresh state
        }
      }
    }
    return this.memoryState;
  }

  private writeState(next: PersistedState): void {
    this.memoryState = next;
    if (this.persistToStorage && hasWebStorage()) {
      window.localStorage.setItem(STORAGE_KEY_DB, JSON.stringify(next));
    }
  }

  private nextId(state: PersistedState, prefix: string): string {
    const n = state.seq++;
    const tail = String(n).padStart(12, '0');
    const group = prefix.padEnd(8, '0').slice(0, 8);
    return `${group}-0000-4000-8000-${tail}`;
  }

  private nextTimestamp(state: PersistedState): string {
    // Strictly monotonic timestamp for deterministic tie-breaking in tests
    const base = Date.now() + state.seq;
    return new Date(base).toISOString();
  }

  private requireUser(): UserSession {
    const session = this.readSessionSync();
    if (!session) {
      throw new Error('Authentication required');
    }
    return session;
  }

  private readSessionSync(): UserSession | null {
    if (this.persistToStorage && hasWebStorage()) {
      const raw = window.localStorage.getItem(STORAGE_KEY_SESSION);
      if (raw) {
        try {
          return JSON.parse(raw) as UserSession;
        } catch {
          return null;
        }
      }
      return null;
    }
    return this.memorySession;
  }

  private writeSessionSync(session: UserSession | null): void {
    this.memorySession = session;
    if (this.persistToStorage && hasWebStorage()) {
      if (session) {
        window.localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(STORAGE_KEY_SESSION);
      }
    }
    for (const listener of this.listeners) {
      listener(session);
    }
  }

  async getSession(): Promise<UserSession | null> {
    return this.readSessionSync();
  }

  onAuthStateChange(listener: (session: UserSession | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async requestMagicLink(email: string, redirectUrl: string): Promise<{ otpHint?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new ValidationError('Please enter a valid email address.');
    }
    const state = this.readState();
    const otpCode = '482910';
    const sep = redirectUrl.includes('?') ? '&' : '?';
    const magicLinkUrl = `${redirectUrl}${sep}email=${encodeURIComponent(cleanEmail)}&token=${otpCode}`;
    state.inbox[cleanEmail] = {
      email: cleanEmail,
      otpCode,
      magicLinkUrl,
      sentAt: new Date().toISOString(),
    };
    this.writeState(state);
    return { otpHint: otpCode };
  }

  getTestInbox(email: string): AuthInboxMessage | null {
    const state = this.readState();
    return state.inbox[email.trim().toLowerCase()] ?? null;
  }

  async verifyEmailOtp(email: string, token: string): Promise<UserSession> {
    const cleanEmail = email.trim().toLowerCase();
    const state = this.readState();
    const msg = state.inbox[cleanEmail];
    if (!msg || msg.otpCode !== token.trim()) {
      throw new ValidationError('Invalid or expired verification code.');
    }
    const session: UserSession = {
      userId: deterministicUserId(cleanEmail),
      email: cleanEmail,
      accessToken: `test-token-${cleanEmail}`,
    };
    this.writeSessionSync(session);
    return session;
  }

  async completeMagicLinkCallback(url: string): Promise<UserSession | null> {
    try {
      const parsed = new URL(url);
      const email = parsed.searchParams.get('email');
      const token = parsed.searchParams.get('token');
      if (email && token) {
        return await this.verifyEmailOtp(email, token);
      }
    } catch {
      return null;
    }
    return this.getSession();
  }

  async signOut(): Promise<void> {
    this.writeSessionSync(null);
  }

  async listNovels(): Promise<Novel[]> {
    const user = this.requireUser();
    const state = this.readState();
    return state.novels
      .filter((n) => n.userId === user.userId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  async getNovel(novelId: string): Promise<Novel | null> {
    const user = this.requireUser();
    const state = this.readState();
    return state.novels.find((n) => n.id === novelId && n.userId === user.userId) ?? null;
  }

  async createNovel(input: NovelInput): Promise<Novel> {
    const user = this.requireUser();
    const err = validateNovelInput(input);
    if (err) throw new ValidationError(err);

    const state = this.readState();
    const now = this.nextTimestamp(state);
    const novel: Novel = {
      id: this.nextId(state, '10000000'),
      userId: user.userId,
      title: input.title.trim(),
      author: input.author?.trim() || null,
      sourceUrl: input.sourceUrl?.trim() || null,
      currentChapter: input.currentChapter ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    state.novels.push(novel);
    this.writeState(state);
    return novel;
  }

  async updateNovel(novelId: string, patch: Partial<NovelInput>): Promise<Novel> {
    const user = this.requireUser();
    const state = this.readState();
    const novel = state.novels.find((n) => n.id === novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();

    const nextTitle = patch.title !== undefined ? patch.title : novel.title;
    const nextSourceUrl = patch.sourceUrl !== undefined ? patch.sourceUrl : novel.sourceUrl;
    const nextChapter = patch.currentChapter !== undefined ? patch.currentChapter : novel.currentChapter;
    const err = validateNovelInput({
      title: nextTitle,
      sourceUrl: nextSourceUrl,
      currentChapter: nextChapter,
    });
    if (err) throw new ValidationError(err);

    novel.title = nextTitle.trim();
    if (patch.author !== undefined) novel.author = patch.author?.trim() || null;
    novel.sourceUrl = nextSourceUrl?.trim() || null;
    novel.currentChapter = nextChapter;
    novel.updatedAt = this.nextTimestamp(state);
    this.writeState(state);
    return { ...novel };
  }

  async deleteNovel(novelId: string): Promise<void> {
    const user = this.requireUser();
    const state = this.readState();
    const exists = state.novels.some((n) => n.id === novelId && n.userId === user.userId);
    if (!exists) return;

    state.novels = state.novels.filter((n) => n.id !== novelId);
    state.entries = state.entries.filter((e) => e.novelId !== novelId);
    state.revisions = state.revisions.filter((r) => r.novelId !== novelId);
    state.links = state.links.filter((l) => l.novelId !== novelId);
    state.excerpts = state.excerpts.filter((ex) => ex.novelId !== novelId);
    this.writeState(state);
  }

  async getVisibleEntries(params?: {
    novelId?: string;
    category?: EntryCategory | null;
    query?: string;
  }): Promise<VisibleEntry[]> {
    const user = this.requireUser();
    const state = this.readState();
    const ownedNovels = state.novels.filter(
      (n) => n.userId === user.userId && (!params?.novelId || n.id === params.novelId)
    );
    const novelById = new Map(ownedNovels.map((n) => [n.id, n]));

    const results: VisibleEntry[] = [];
    for (const entry of state.entries) {
      if (entry.archivedAt !== null) continue;
      const novel = novelById.get(entry.novelId);
      if (!novel) continue;

      const revs = state.revisions.filter((r) => r.entryId === entry.id);
      const visible = selectVisibleRevision(revs, novel.currentChapter);
      if (!visible) continue;

      if (params?.category && visible.category !== params.category) continue;

      const q = params?.query?.trim().toLowerCase();
      if (q) {
        const haystack = [
          visible.name,
          ...visible.aliases,
          visible.summary,
          visible.details,
        ]
          .join(' ')
          .toLowerCase();
        const tokens = q.split(/\s+/).filter(Boolean);
        if (!tokens.every((t) => haystack.includes(t))) continue;
      }

      results.push({
        entryId: entry.id,
        revisionId: visible.id,
        novelId: novel.id,
        novelTitle: novel.title,
        novelCurrentChapter: novel.currentChapter,
        chapterNumber: visible.chapterNumber,
        name: visible.name,
        aliases: [...visible.aliases],
        category: visible.category,
        summary: visible.summary,
        details: visible.details,
        sourceExcerptId: visible.sourceExcerptId,
        sourceQuote: visible.sourceQuote,
        origin: visible.origin,
        createdAt: visible.createdAt,
      });
    }

    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getEntryDetail(entryId: string): Promise<EntryDetail | null> {
    const user = this.requireUser();
    const state = this.readState();
    const entry = state.entries.find((e) => e.id === entryId && e.archivedAt === null);
    if (!entry) return null;

    const novel = state.novels.find((n) => n.id === entry.novelId && n.userId === user.userId);
    if (!novel) return null;

    const revs = state.revisions.filter((r) => r.entryId === entry.id);
    const visible = selectVisibleRevision(revs, novel.currentChapter);
    if (!visible) return null;

    const linkRows = state.links.filter(
      (l) => l.revisionId === visible.id && l.novelId === novel.id
    );
    const relatedEntries: EntryDetail['relatedEntries'] = [];
    for (const l of linkRows) {
      const targetEntry = state.entries.find(
        (e) => e.id === l.targetEntryId && e.novelId === novel.id && e.archivedAt === null
      );
      if (!targetEntry) continue;
      const targetRev = selectVisibleRevision(
        state.revisions.filter((r) => r.entryId === targetEntry.id),
        novel.currentChapter
      );
      if (!targetRev) continue;
      relatedEntries.push({
        entryId: targetEntry.id,
        name: targetRev.name,
        category: targetRev.category,
        summary: targetRev.summary,
      });
    }
    relatedEntries.sort((a, b) => a.name.localeCompare(b.name));

    return {
      entryId: entry.id,
      revisionId: visible.id,
      novelId: novel.id,
      novelTitle: novel.title,
      novelCurrentChapter: novel.currentChapter,
      chapterNumber: visible.chapterNumber,
      name: visible.name,
      aliases: [...visible.aliases],
      category: visible.category,
      summary: visible.summary,
      details: visible.details,
      sourceExcerptId: visible.sourceExcerptId,
      sourceQuote: visible.sourceQuote,
      baseRevisionId: visible.baseRevisionId,
      origin: visible.origin,
      createdAt: visible.createdAt,
      relatedEntries,
    };
  }

  async getRecentActivity(params?: { novelId?: string; limit?: number }): Promise<ActivityItem[]> {
    const user = this.requireUser();
    const state = this.readState();
    const novelById = new Map(
      state.novels
        .filter((n) => n.userId === user.userId && (!params?.novelId || n.id === params.novelId))
        .map((n) => [n.id, n])
    );
    const activeEntries = new Set(
      state.entries.filter((e) => e.archivedAt === null).map((e) => e.id)
    );

    const items: ActivityItem[] = [];
    for (const rev of state.revisions) {
      const novel = novelById.get(rev.novelId);
      if (!novel) continue;
      if (!activeEntries.has(rev.entryId)) continue;
      if (rev.chapterNumber > novel.currentChapter) continue;

      items.push({
        revisionId: rev.id,
        entryId: rev.entryId,
        novelId: novel.id,
        novelTitle: novel.title,
        entryName: rev.name,
        category: rev.category,
        chapterNumber: rev.chapterNumber,
        origin: rev.origin,
        createdAt: rev.createdAt,
      });
    }

    items.sort((a, b) => {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return diff !== 0 ? diff : b.revisionId.localeCompare(a.revisionId);
    });

    return items.slice(0, params?.limit ?? 20);
  }

  async getCandidatesAtChapter(novelId: string, excerptChapter: number): Promise<AICandidate[]> {
    const user = this.requireUser();
    const state = this.readState();
    const novel = state.novels.find((n) => n.id === novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();
    if (excerptChapter < 0 || excerptChapter > novel.currentChapter) {
      throw new ValidationError('Excerpt chapter exceeds current reading progress.');
    }

    const activeIdsAtChapter = new Set<string>();
    const chosen: Array<{ entry: StoredEntry; rev: StoredRevision }> = [];

    for (const entry of state.entries) {
      if (entry.novelId !== novelId || entry.archivedAt !== null) continue;
      const rev = selectVisibleRevision(
        state.revisions.filter((r) => r.entryId === entry.id),
        excerptChapter
      );
      if (!rev) continue;
      activeIdsAtChapter.add(entry.id);
      chosen.push({ entry, rev });
    }

    return chosen.map(({ entry, rev }) => ({
      entryId: entry.id,
      revisionId: rev.id,
      chapterNumber: rev.chapterNumber,
      name: rev.name,
      aliases: [...rev.aliases],
      category: rev.category,
      summary: rev.summary,
      details: rev.details,
      createdAt: rev.createdAt,
      relatedEntryIds: state.links
        .filter((l) => l.revisionId === rev.id && activeIdsAtChapter.has(l.targetEntryId))
        .map((l) => l.targetEntryId),
    }));
  }

  async createManualEntry(input: {
    novelId: string;
    chapterNumber: number;
    name: string;
    aliases: string[];
    category: EntryCategory;
    summary: string;
    details: string;
    relatedEntryIds: string[];
  }): Promise<{ entryId: string; revisionId: string }> {
    const user = this.requireUser();
    const state = this.readState();
    const novel = state.novels.find((n) => n.id === input.novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();

    const err = validateEntryInput({
      name: input.name,
      category: input.category,
      chapterNumber: input.chapterNumber,
      currentChapter: novel.currentChapter,
    });
    if (err) throw new ValidationError(err);

    // Validate related targets belong to same novel & non-archived
    for (const targetId of input.relatedEntryIds) {
      const target = state.entries.find(
        (e) => e.id === targetId && e.novelId === novel.id && e.archivedAt === null
      );
      if (!target) throw new ValidationError('Invalid cross-novel or archived related entry.');
    }

    const now = this.nextTimestamp(state);
    const entryId = this.nextId(state, '20000000');
    const revisionId = this.nextId(state, '30000000');

    state.entries.push({
      id: entryId,
      novelId: novel.id,
      archivedAt: null,
      createdAt: now,
    });

    state.revisions.push({
      id: revisionId,
      novelId: novel.id,
      entryId,
      chapterNumber: input.chapterNumber,
      name: input.name.trim(),
      aliases: input.aliases,
      category: input.category,
      summary: input.summary.trim(),
      details: input.details.trim(),
      sourceExcerptId: null,
      sourceQuote: null,
      baseRevisionId: null,
      origin: 'manual',
      createdAt: now,
    });

    const uniqueTargets = Array.from(new Set(input.relatedEntryIds));
    for (const targetId of uniqueTargets) {
      if (targetId === entryId) throw new ValidationError('Self-links are not allowed.');
      state.links.push({ novelId: novel.id, revisionId, targetEntryId: targetId });
    }

    novel.updatedAt = now;
    this.writeState(state);
    return { entryId, revisionId };
  }

  async updateManualEntry(input: {
    entryId: string;
    chapterNumber: number;
    baseRevisionId: string;
    name: string;
    aliases: string[];
    category: EntryCategory;
    summary: string;
    details: string;
    relatedEntryIds: string[];
  }): Promise<{ entryId: string; revisionId: string }> {
    const user = this.requireUser();
    const state = this.readState();
    const entry = state.entries.find((e) => e.id === input.entryId && e.archivedAt === null);
    if (!entry) throw new NotFoundError();

    const novel = state.novels.find((n) => n.id === entry.novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();

    const err = validateEntryInput({
      name: input.name,
      category: input.category,
      chapterNumber: input.chapterNumber,
      currentChapter: novel.currentChapter,
    });
    if (err) throw new ValidationError(err);

    const latestAtChapter = selectVisibleRevision(
      state.revisions.filter((r) => r.entryId === entry.id),
      input.chapterNumber
    );
    if ((latestAtChapter?.id ?? null) !== input.baseRevisionId) {
      throw new ConflictError([entry.id]);
    }

    for (const targetId of input.relatedEntryIds) {
      if (targetId === entry.id) throw new ValidationError('Self-links are not allowed.');
      const target = state.entries.find(
        (e) => e.id === targetId && e.novelId === novel.id && e.archivedAt === null
      );
      if (!target) throw new ValidationError('Invalid cross-novel or archived related entry.');
    }

    const now = this.nextTimestamp(state);
    const revisionId = this.nextId(state, '30000000');
    state.revisions.push({
      id: revisionId,
      novelId: novel.id,
      entryId: entry.id,
      chapterNumber: input.chapterNumber,
      name: input.name.trim(),
      aliases: input.aliases,
      category: input.category,
      summary: input.summary.trim(),
      details: input.details.trim(),
      sourceExcerptId: null,
      sourceQuote: null,
      baseRevisionId: input.baseRevisionId,
      origin: 'manual',
      createdAt: now,
    });

    for (const targetId of Array.from(new Set(input.relatedEntryIds))) {
      state.links.push({ novelId: novel.id, revisionId, targetEntryId: targetId });
    }

    novel.updatedAt = now;
    this.writeState(state);
    return { entryId: entry.id, revisionId };
  }

  async archiveEntry(entryId: string): Promise<void> {
    const user = this.requireUser();
    const state = this.readState();
    const entry = state.entries.find((e) => e.id === entryId && e.archivedAt === null);
    if (!entry) throw new NotFoundError();
    const novel = state.novels.find((n) => n.id === entry.novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();

    entry.archivedAt = this.nextTimestamp(state);
    this.writeState(state);
  }

  async extractSuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerpt: string;
  }): Promise<AIExtractionResult> {
    const user = this.requireUser();
    return handleExtractGlossary(input, {
      provider: 'fake',
      getNovelCurrentChapter: async (novelId) => {
        const novel = await this.getNovel(novelId);
        return novel ? novel.currentChapter : null;
      },
      consumeRateLimit: async (maxRequests, windowSeconds) => {
        const state = this.readState();
        const cutoff = Date.now() - windowSeconds * 1000;
        const recent = state.rateLimitEvents.filter(
          (e) => e.userId === user.userId && e.createdAt >= cutoff
        );
        if (recent.length >= maxRequests) return false;
        state.rateLimitEvents.push({ userId: user.userId, createdAt: Date.now() });
        this.writeState(state);
        return true;
      },
      getCandidatesAtChapter: (novelId, excerptChapter) =>
        this.getCandidatesAtChapter(novelId, excerptChapter),
    });
  }

  async commitAISuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerptContent: string;
    suggestions: CommitSuggestionPayload[];
  }): Promise<CommitResult> {
    const user = this.requireUser();
    // Work on a deep clone so any failure rolls back atomically
    const snapshot = JSON.parse(JSON.stringify(this.readState())) as PersistedState;

    const novel = snapshot.novels.find((n) => n.id === input.novelId && n.userId === user.userId);
    if (!novel) throw new NotFoundError();

    if (input.excerptChapter < 0 || input.excerptChapter > novel.currentChapter) {
      throw new ValidationError('Excerpt chapter exceeds current reading progress.');
    }
    if (!input.excerptContent || input.excerptContent.length > MAX_EXCERPT_LENGTH) {
      throw new ValidationError('Invalid excerpt length.');
    }
    if (input.suggestions.length === 0) {
      throw new ValidationError('At least one accepted suggestion is required.');
    }

    // Pass 0: Optimistic concurrency check on all updates
    const conflicts: string[] = [];
    for (const s of input.suggestions) {
      if (s.action === 'update') {
        const entry = snapshot.entries.find(
          (e) => e.id === s.entry_id && e.novelId === novel.id && e.archivedAt === null
        );
        if (!entry) throw new ValidationError('Target entry not found in novel.');
        const latest = selectVisibleRevision(
          snapshot.revisions.filter((r) => r.entryId === entry.id),
          input.excerptChapter
        );
        if ((latest?.id ?? null) !== (s.base_revision_id ?? null)) {
          conflicts.push(entry.id);
        }
      }
    }
    if (conflicts.length > 0) {
      throw new ConflictError(conflicts);
    }

    const now = this.nextTimestamp(snapshot);
    const sourceExcerptId = this.nextId(snapshot, '40000000');
    snapshot.excerpts.push({
      id: sourceExcerptId,
      novelId: novel.id,
      chapterNumber: input.excerptChapter,
      content: input.excerptContent,
      createdAt: now,
    });

    const tempMap = new Map<string, string>();
    const entryIds: string[] = [];
    const created: Array<{ entryId: string; revisionId: string }> = [];
    const updated: Array<{ entryId: string; revisionId: string }> = [];

    // Pass 1: Create entries
    for (const s of input.suggestions) {
      if (s.action === 'create') {
        const newEntryId = this.nextId(snapshot, '20000000');
        snapshot.entries.push({
          id: newEntryId,
          novelId: novel.id,
          archivedAt: null,
          createdAt: now,
        });
        if (s.temp_id) {
          tempMap.set(s.temp_id, newEntryId);
        }
        entryIds.push(newEntryId);
      } else {
        entryIds.push(s.entry_id!);
      }
    }

    // Pass 2: Insert revisions (validating exact verbatim quote)
    const revIds: string[] = [];
    for (let i = 0; i < input.suggestions.length; i += 1) {
      const s = input.suggestions[i]!;
      const entryId = entryIds[i]!;

      if (!s.name || !s.name.trim()) {
        throw new ValidationError('Entry name is required.');
      }
      if (!s.source_quote || !input.excerptContent.includes(s.source_quote)) {
        throw new ValidationError('Source quote must be an exact verbatim substring of the excerpt.');
      }

      const revId = this.nextId(snapshot, '30000000');
      snapshot.revisions.push({
        id: revId,
        novelId: novel.id,
        entryId,
        chapterNumber: input.excerptChapter,
        name: s.name.trim(),
        aliases: s.aliases,
        category: s.category,
        summary: s.summary.trim(),
        details: s.details.trim(),
        sourceExcerptId,
        sourceQuote: s.source_quote,
        baseRevisionId: s.action === 'update' ? (s.base_revision_id ?? null) : null,
        origin: 'ai_assisted',
        createdAt: this.nextTimestamp(snapshot),
      });
      revIds.push(revId);

      if (s.action === 'create') {
        created.push({ entryId, revisionId: revId });
      } else {
        updated.push({ entryId, revisionId: revId });
      }
    }

    // Pass 3: Resolve and insert links
    for (let i = 0; i < input.suggestions.length; i += 1) {
      const s = input.suggestions[i]!;
      const entryId = entryIds[i]!;
      const revId = revIds[i]!;

      const resolvedTargets = new Set<string>();
      for (const existingTarget of s.related_entry_ids) {
        const exists = snapshot.entries.some(
          (e) => e.id === existingTarget && e.novelId === novel.id && e.archivedAt === null
        );
        if (!exists) throw new ValidationError('Cross-novel or archived link target rejected.');
        resolvedTargets.add(existingTarget);
      }
      for (const tid of s.related_temp_ids) {
        const mapped = tempMap.get(tid);
        if (!mapped) throw new ValidationError(`Unresolved draft link temp_id: ${tid}`);
        resolvedTargets.add(mapped);
      }

      for (const targetEntryId of resolvedTargets) {
        if (targetEntryId === entryId) {
          throw new ValidationError('Self-links are not allowed.');
        }
        snapshot.links.push({ novelId: novel.id, revisionId: revId, targetEntryId });
      }
    }

    novel.updatedAt = this.nextTimestamp(snapshot);
    this.writeState(snapshot);

    return { sourceExcerptId, created, updated };
  }
}
