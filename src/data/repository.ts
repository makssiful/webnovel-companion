import { EntryCategory } from '../domain/constants';
import {
  ActivityItem,
  AICandidate,
  AIExtractionResult,
  CommitResult,
  CommitSuggestionPayload,
  EntryDetail,
  Novel,
  NovelInput,
  UserSession,
  VisibleEntry,
} from '../domain/types';

export interface AuthInboxMessage {
  email: string;
  otpCode: string;
  magicLinkUrl: string;
  sentAt: string;
}

export interface GlossaryRepository {
  readonly mode: 'supabase' | 'test';

  // Auth
  getSession(): Promise<UserSession | null>;
  onAuthStateChange(listener: (session: UserSession | null) => void): () => void;
  requestMagicLink(email: string, redirectUrl: string): Promise<{ otpHint?: string }>;
  verifyEmailOtp(email: string, token: string): Promise<UserSession>;
  completeMagicLinkCallback(url: string): Promise<UserSession | null>;
  signOut(): Promise<void>;
  getTestInbox?(email: string): AuthInboxMessage | null;

  // Novels
  listNovels(): Promise<Novel[]>;
  getNovel(novelId: string): Promise<Novel | null>;
  createNovel(input: NovelInput): Promise<Novel>;
  updateNovel(novelId: string, patch: Partial<NovelInput>): Promise<Novel>;
  deleteNovel(novelId: string): Promise<void>;

  // Entries & Revisions (strictly spoiler-filtered)
  getVisibleEntries(params?: {
    novelId?: string;
    category?: EntryCategory | null;
    query?: string;
  }): Promise<VisibleEntry[]>;
  getEntryDetail(entryId: string): Promise<EntryDetail | null>;
  getRecentActivity(params?: { novelId?: string; limit?: number }): Promise<ActivityItem[]>;
  getCandidatesAtChapter(novelId: string, excerptChapter: number): Promise<AICandidate[]>;

  createManualEntry(input: {
    novelId: string;
    chapterNumber: number;
    name: string;
    aliases: string[];
    category: EntryCategory;
    summary: string;
    details: string;
    relatedEntryIds: string[];
  }): Promise<{ entryId: string; revisionId: string }>;

  updateManualEntry(input: {
    entryId: string;
    chapterNumber: number;
    baseRevisionId: string;
    name: string;
    aliases: string[];
    category: EntryCategory;
    summary: string;
    details: string;
    relatedEntryIds: string[];
  }): Promise<{ entryId: string; revisionId: string }>;

  archiveEntry(entryId: string): Promise<void>;

  // AI workflow
  extractSuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerpt: string;
  }): Promise<AIExtractionResult>;

  commitAISuggestions(input: {
    novelId: string;
    excerptChapter: number;
    excerptContent: string;
    suggestions: CommitSuggestionPayload[];
  }): Promise<CommitResult>;
}
