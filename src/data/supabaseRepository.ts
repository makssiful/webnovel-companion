import { SupabaseClient } from '@supabase/supabase-js';
import { EntryCategory } from '../domain/constants';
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
  RateLimitError,
  UserSession,
  ValidationError,
  VisibleEntry,
} from '../domain/types';
import { parseConflictMessage, validateNovelInput } from '../domain/validation';
import { GlossaryRepository } from './repository';
import { getSupabaseClient } from './supabaseClient';

function mapNovelRow(row: Record<string, unknown>): Novel {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    author: row.author ? String(row.author) : null,
    sourceUrl: row.source_url ? String(row.source_url) : null,
    currentChapter: Number(row.current_chapter ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapVisibleEntryRow(row: Record<string, unknown>): VisibleEntry {
  return {
    entryId: String(row.entry_id),
    revisionId: String(row.revision_id),
    novelId: String(row.novel_id),
    novelTitle: String(row.novel_title),
    novelCurrentChapter: Number(row.novel_current_chapter ?? 0),
    chapterNumber: Number(row.chapter_number ?? 0),
    name: String(row.name),
    aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : [],
    category: row.category as EntryCategory,
    summary: String(row.summary ?? ''),
    details: String(row.details ?? ''),
    sourceExcerptId: row.source_excerpt_id ? String(row.source_excerpt_id) : null,
    sourceQuote: row.source_quote ? String(row.source_quote) : null,
    origin: row.origin === 'ai_assisted' ? 'ai_assisted' : 'manual',
    createdAt: String(row.created_at),
  };
}

function handleRpcError(err: { message?: string }): never {
  const msg = err.message ?? 'Database operation failed.';
  const conflicts = parseConflictMessage(msg);
  if (conflicts) {
    throw new ConflictError(conflicts);
  }
  if (/not found/i.test(msg)) {
    throw new NotFoundError();
  }
  throw new ValidationError(msg);
}

export class SupabaseRepository implements GlossaryRepository {
  readonly mode = 'supabase' as const;
  private client: SupabaseClient;

  constructor(client?: SupabaseClient) {
    this.client = client ?? getSupabaseClient();
  }

  async getSession(): Promise<UserSession | null> {
    const { data } = await this.client.auth.getSession();
    const s = data.session;
    if (!s?.user) return null;
    return {
      userId: s.user.id,
      email: s.user.email ?? '',
      accessToken: s.access_token,
    };
  }

  onAuthStateChange(listener: (session: UserSession | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        listener(null);
      } else {
        listener({
          userId: session.user.id,
          email: session.user.email ?? '',
          accessToken: session.access_token,
        });
      }
    });
    return () => data.subscription.unsubscribe();
  }

  async requestMagicLink(email: string, redirectUrl: string): Promise<{ otpHint?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new ValidationError('Please enter a valid email address.');
    }
    const { error } = await this.client.auth.signInWithOtp({
      email: cleanEmail,
      options: { emailRedirectTo: redirectUrl },
    });
    if (error) {
      throw new ValidationError(error.message);
    }
    return {};
  }

  async verifyEmailOtp(email: string, token: string): Promise<UserSession> {
    const { data, error } = await this.client.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: token.trim(),
      type: 'email',
    });
    if (error || !data.session?.user) {
      throw new ValidationError(error?.message ?? 'Invalid or expired verification code.');
    }
    return {
      userId: data.session.user.id,
      email: data.session.user.email ?? '',
      accessToken: data.session.access_token,
    };
  }

  async completeMagicLinkCallback(url: string): Promise<UserSession | null> {
    try {
      const parsed = new URL(url);
      const code = parsed.searchParams.get('code');
      if (code) {
        const { data, error } = await this.client.auth.exchangeCodeForSession(code);
        if (error || !data.session?.user) return null;
        return {
          userId: data.session.user.id,
          email: data.session.user.email ?? '',
          accessToken: data.session.access_token,
        };
      }
      // Implicit hash tokens (#access_token=...&refresh_token=...)
      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token');
      if (accessToken && refreshToken) {
        const { data, error } = await this.client.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (error || !data.session?.user) return null;
        return {
          userId: data.session.user.id,
          email: data.session.user.email ?? '',
          accessToken: data.session.access_token,
        };
      }
    } catch {
      return null;
    }
    return this.getSession();
  }

  async signOut(): Promise<void> {
    await this.client.auth.signOut();
  }

  async listNovels(): Promise<Novel[]> {
    const { data, error } = await this.client
      .from('novels')
      .select('*')
      .order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => mapNovelRow(row as Record<string, unknown>));
  }

  async getNovel(novelId: string): Promise<Novel | null> {
    const { data, error } = await this.client
      .from('novels')
      .select('*')
      .eq('id', novelId)
      .maybeSingle();
    if (error || !data) return null;
    return mapNovelRow(data as Record<string, unknown>);
  }

  async createNovel(input: NovelInput): Promise<Novel> {
    const validationErr = validateNovelInput(input);
    if (validationErr) throw new ValidationError(validationErr);

    const session = await this.getSession();
    if (!session) throw new Error('Authentication required');

    const { data, error } = await this.client
      .from('novels')
      .insert({
        user_id: session.userId,
        title: input.title.trim(),
        author: input.author?.trim() || null,
        source_url: input.sourceUrl?.trim() || null,
        current_chapter: input.currentChapter ?? 0,
      })
      .select('*')
      .single();

    if (error || !data) throw new ValidationError(error?.message ?? 'Could not create novel.');
    return mapNovelRow(data as Record<string, unknown>);
  }

  async updateNovel(novelId: string, patch: Partial<NovelInput>): Promise<Novel> {
    if (patch.title !== undefined || patch.sourceUrl !== undefined || patch.currentChapter !== undefined) {
      const err = validateNovelInput({
        title: patch.title ?? 'placeholder',
        sourceUrl: patch.sourceUrl,
        currentChapter: patch.currentChapter,
      });
      if (err) throw new ValidationError(err);
    }

    const updatePayload: Record<string, unknown> = {};
    if (patch.title !== undefined) updatePayload.title = patch.title.trim();
    if (patch.author !== undefined) updatePayload.author = patch.author?.trim() || null;
    if (patch.sourceUrl !== undefined) updatePayload.source_url = patch.sourceUrl?.trim() || null;
    if (patch.currentChapter !== undefined) updatePayload.current_chapter = patch.currentChapter;

    const { data, error } = await this.client
      .from('novels')
      .update(updatePayload)
      .eq('id', novelId)
      .select('*')
      .maybeSingle();

    if (error) throw new ValidationError(error.message);
    if (!data) throw new NotFoundError();
    return mapNovelRow(data as Record<string, unknown>);
  }

  async deleteNovel(novelId: string): Promise<void> {
    const { error } = await this.client.from('novels').delete().eq('id', novelId);
    if (error) throw new Error(error.message);
  }

  async getVisibleEntries(params?: {
    novelId?: string;
    category?: EntryCategory | null;
    query?: string;
  }): Promise<VisibleEntry[]> {
    const { data, error } = await this.client.rpc('get_visible_entries', {
      p_novel_id: params?.novelId ?? null,
      p_category: params?.category ?? null,
      p_query: params?.query?.trim() || null,
    });
    if (error) handleRpcError(error);
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapVisibleEntryRow);
  }

  async getEntryDetail(entryId: string): Promise<EntryDetail | null> {
    const { data, error } = await this.client.rpc('get_visible_entry_detail', {
      p_entry_id: entryId,
    });
    if (error) handleRpcError(error);
    if (!data) return null;

    const row = data as Record<string, unknown>;
    const relatedRaw = Array.isArray(row.related_entries)
      ? (row.related_entries as Array<Record<string, unknown>>)
      : [];

    return {
      ...mapVisibleEntryRow(row),
      baseRevisionId: row.base_revision_id ? String(row.base_revision_id) : null,
      relatedEntries: relatedRaw.map((r) => ({
        entryId: String(r.entry_id),
        name: String(r.name),
        category: r.category as EntryCategory,
        summary: String(r.summary ?? ''),
      })),
    };
  }

  async getRecentActivity(params?: { novelId?: string; limit?: number }): Promise<ActivityItem[]> {
    const { data, error } = await this.client.rpc('get_recent_visible_activity', {
      p_novel_id: params?.novelId ?? null,
      p_limit: params?.limit ?? 20,
    });
    if (error) handleRpcError(error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      revisionId: String(row.revision_id),
      entryId: String(row.entry_id),
      novelId: String(row.novel_id),
      novelTitle: String(row.novel_title),
      entryName: String(row.entry_name),
      category: row.category as EntryCategory,
      chapterNumber: Number(row.chapter_number ?? 0),
      origin: row.origin === 'ai_assisted' ? 'ai_assisted' : 'manual',
      createdAt: String(row.created_at),
    }));
  }

  async getCandidatesAtChapter(novelId: string, excerptChapter: number): Promise<AICandidate[]> {
    const { data, error } = await this.client.rpc('get_ai_update_candidates', {
      p_novel_id: novelId,
      p_excerpt_chapter: excerptChapter,
    });
    if (error) handleRpcError(error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      entryId: String(row.entry_id),
      revisionId: String(row.revision_id),
      chapterNumber: Number(row.chapter_number ?? 0),
      name: String(row.name),
      aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : [],
      category: row.category as EntryCategory,
      summary: String(row.summary ?? ''),
      details: String(row.details ?? ''),
      createdAt: String(row.created_at),
      relatedEntryIds: Array.isArray(row.related_entry_ids)
        ? row.related_entry_ids.map(String)
        : [],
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
    const { data, error } = await this.client.rpc('create_manual_entry', {
      p_novel_id: input.novelId,
      p_chapter_number: input.chapterNumber,
      p_name: input.name,
      p_aliases: input.aliases,
      p_category: input.category,
      p_summary: input.summary,
      p_details: input.details,
      p_related_entry_ids: input.relatedEntryIds,
    });
    if (error) handleRpcError(error);
    const res = data as Record<string, unknown>;
    return {
      entryId: String(res.entry_id),
      revisionId: String(res.revision_id),
    };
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
    const { data, error } = await this.client.rpc('update_manual_entry', {
      p_entry_id: input.entryId,
      p_chapter_number: input.chapterNumber,
      p_base_revision_id: input.baseRevisionId,
      p_name: input.name,
      p_aliases: input.aliases,
      p_category: input.category,
      p_summary: input.summary,
      p_details: input.details,
      p_related_entry_ids: input.relatedEntryIds,
    });
    if (error) handleRpcError(error);
    const res = data as Record<string, unknown>;
    return {
      entryId: String(res.entry_id),
      revisionId: String(res.revision_id),
    };
  }

  async archiveEntry(entryId: string): Promise<void> {
    const { error } = await this.client.rpc('archive_entry', { p_entry_id: entryId });
    if (error) handleRpcError(error);
  }

  async extractSuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerpt: string;
  }): Promise<AIExtractionResult> {
    const { data, error } = await this.client.functions.invoke('extract-glossary', {
      body: input,
    });

    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status;
      if (status === 429) {
        throw new RateLimitError();
      }
      throw new ValidationError(error.message || 'AI suggestion generation failed. Please retry.');
    }

    return data as AIExtractionResult;
  }

  async commitAISuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerptContent: string;
    suggestions: CommitSuggestionPayload[];
  }): Promise<CommitResult> {
    const { data, error } = await this.client.rpc('commit_ai_suggestions', {
      p_novel_id: input.novelId,
      p_excerpt_chapter: input.excerptChapter,
      p_excerpt_content: input.excerptContent,
      p_suggestions: input.suggestions,
    });
    if (error) handleRpcError(error);

    const res = data as {
      source_excerpt_id: string;
      created: Array<{ entry_id: string; revision_id: string }>;
      updated: Array<{ entry_id: string; revision_id: string }>;
    };

    return {
      sourceExcerptId: res.source_excerpt_id,
      created: (res.created ?? []).map((c) => ({
        entryId: c.entry_id,
        revisionId: c.revision_id,
      })),
      updated: (res.updated ?? []).map((u) => ({
        entryId: u.entry_id,
        revisionId: u.revision_id,
      })),
    };
  }
}
