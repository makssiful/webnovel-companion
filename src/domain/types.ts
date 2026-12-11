import { EntryCategory } from './constants';

export type RevisionOrigin = 'manual' | 'ai_assisted';

export interface UserSession {
  userId: string;
  email: string;
  accessToken?: string;
}

export interface Novel {
  id: string;
  userId: string;
  title: string;
  author: string | null;
  sourceUrl: string | null;
  currentChapter: number;
  createdAt: string;
  updatedAt: string;
}

export interface NovelInput {
  title: string;
  author?: string | null;
  sourceUrl?: string | null;
  currentChapter?: number;
}

export interface VisibleEntry {
  entryId: string;
  revisionId: string;
  novelId: string;
  novelTitle: string;
  novelCurrentChapter: number;
  chapterNumber: number;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  sourceExcerptId: string | null;
  sourceQuote: string | null;
  origin: RevisionOrigin;
  createdAt: string;
}

export interface RelatedEntrySummary {
  entryId: string;
  name: string;
  category: EntryCategory;
  summary: string;
}

export interface EntryDetail extends VisibleEntry {
  baseRevisionId: string | null;
  relatedEntries: RelatedEntrySummary[];
}

export interface ActivityItem {
  revisionId: string;
  entryId: string;
  novelId: string;
  novelTitle: string;
  entryName: string;
  category: EntryCategory;
  chapterNumber: number;
  origin: RevisionOrigin;
  createdAt: string;
}

export interface AICandidate {
  entryId: string;
  revisionId: string;
  chapterNumber: number;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  createdAt: string;
  relatedEntryIds: string[];
}

export interface CompactCandidate {
  entryId: string;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
}

export interface AISuggestionBase {
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  sourceQuote: string;
  relatedEntryIds: string[];
  relatedTempIds: string[];
}

export interface AICreateSuggestion extends AISuggestionBase {
  action: 'create';
  tempId: string;
}

export interface AIUpdateSuggestion extends AISuggestionBase {
  action: 'update';
  entryId: string;
  baseRevisionId: string;
}

export type ValidatedAISuggestion = AICreateSuggestion | AIUpdateSuggestion;

export interface DroppedSuggestionNotice {
  index: number;
  name: string;
  reason: string;
}

export interface AIExtractionResult {
  excerptChapter: number;
  suggestions: ValidatedAISuggestion[];
  droppedNotices: DroppedSuggestionNotice[];
  candidatesByEntryId: Record<string, AICandidate>;
}

export type ReviewDecision = 'accepted' | 'rejected';

export interface ReviewDraft {
  draftKey: string;
  action: 'create' | 'update';
  decision: ReviewDecision;
  tempId?: string;
  entryId?: string;
  baseRevisionId?: string;
  previousRevision?: AICandidate | null;
  newerVisibleChapter?: number | null;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  sourceQuote: string;
  relatedEntryIds: string[];
  relatedTempIds: string[];
  prunedLinkNames: string[];
}

export interface CommitSuggestionPayload {
  action: 'create' | 'update';
  temp_id?: string;
  entry_id?: string;
  base_revision_id?: string;
  name: string;
  aliases: string[];
  category: EntryCategory;
  summary: string;
  details: string;
  source_quote: string;
  related_entry_ids: string[];
  related_temp_ids: string[];
}

export interface CommitResult {
  sourceExcerptId: string;
  created: Array<{ entryId: string; revisionId: string }>;
  updated: Array<{ entryId: string; revisionId: string }>;
}

export class ConflictError extends Error {
  readonly conflictedEntryIds: string[];

  constructor(conflictedEntryIds: string[], message?: string) {
    super(message ?? `Stale revisions detected for entries: ${conflictedEntryIds.join(', ')}`);
    this.name = 'ConflictError';
    this.conflictedEntryIds = conflictedEntryIds;
  }
}

export class RateLimitError extends Error {
  constructor(message = 'AI generation rate limit reached. Please wait a few minutes and try again.') {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'The requested resource could not be found.') {
    super(message);
    this.name = 'NotFoundError';
  }
}
