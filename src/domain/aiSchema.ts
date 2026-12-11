import { ENTRY_CATEGORIES } from './constants';
import { findVerbatimQuoteInExcerpt } from './quotes';
import {
  AICandidate,
  DroppedSuggestionNotice,
  ValidatedAISuggestion,
} from './types';
import { isValidCategory } from './validation';

/**
 * JSON Schema supplied to the OpenAI Responses API (`text.format.json_schema`).
 */
export const AI_SUGGESTIONS_JSON_SCHEMA = {
  name: 'glossary_suggestions',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['suggestions'],
    properties: {
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'action',
            'temp_id',
            'entry_id',
            'name',
            'aliases',
            'category',
            'summary',
            'details',
            'source_quote',
            'related_entry_ids',
            'related_temp_ids',
          ],
          properties: {
            action: { type: 'string', enum: ['create', 'update'] },
            temp_id: { type: ['string', 'null'] },
            entry_id: { type: ['string', 'null'] },
            name: { type: 'string', minLength: 1 },
            aliases: { type: 'array', items: { type: 'string' } },
            category: { type: 'string', enum: [...ENTRY_CATEGORIES] },
            summary: { type: 'string' },
            details: { type: 'string' },
            source_quote: { type: 'string', minLength: 1 },
            related_entry_ids: { type: 'array', items: { type: 'string' } },
            related_temp_ids: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
} as const;

export interface RawAISuggestion {
  action?: unknown;
  temp_id?: unknown;
  entry_id?: unknown;
  name?: unknown;
  aliases?: unknown;
  category?: unknown;
  summary?: unknown;
  details?: unknown;
  source_quote?: unknown;
  related_entry_ids?: unknown;
  related_temp_ids?: unknown;
}

export interface ValidateAIPayloadResult {
  ok: true;
  suggestions: ValidatedAISuggestion[];
  droppedNotices: DroppedSuggestionNotice[];
}

export interface ValidateAIPayloadFailure {
  ok: false;
  error: string;
  droppedNotices: DroppedSuggestionNotice[];
}

export function validateAISuggestionsPayload(
  rawPayload: unknown,
  context: {
    excerpt: string;
    candidatesByEntryId: Record<string, AICandidate>;
  }
): ValidateAIPayloadResult | ValidateAIPayloadFailure {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return {
      ok: false,
      error: 'AI response was malformed. Please retry generation.',
      droppedNotices: [],
    };
  }

  const rawList = (rawPayload as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(rawList)) {
    return {
      ok: false,
      error: 'AI response did not contain a valid suggestions list. Please retry generation.',
      droppedNotices: [],
    };
  }

  if (rawList.length === 0) {
    return {
      ok: true,
      suggestions: [],
      droppedNotices: [],
    };
  }

  const validSuggestions: ValidatedAISuggestion[] = [];
  const droppedNotices: DroppedSuggestionNotice[] = [];
  const seenUpdateIds = new Set<string>();
  const seenTempIds = new Set<string>();

  // First pass: validate each suggestion independently (quotes, fields, ownership)
  rawList.forEach((rawItem, idx) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      droppedNotices.push({
        index: idx,
        name: `Suggestion #${idx + 1}`,
        reason: 'Malformed suggestion object.',
      });
      return;
    }

    const item = rawItem as RawAISuggestion;
    const rawName = typeof item.name === 'string' ? item.name.trim() : '';
    const displayName = rawName || `Suggestion #${idx + 1}`;

    if (item.action !== 'create' && item.action !== 'update') {
      droppedNotices.push({
        index: idx,
        name: displayName,
        reason: 'Unsupported action type.',
      });
      return;
    }

    if (!rawName) {
      droppedNotices.push({
        index: idx,
        name: displayName,
        reason: 'Missing entry name.',
      });
      return;
    }

    if (!isValidCategory(item.category)) {
      droppedNotices.push({
        index: idx,
        name: displayName,
        reason: `Invalid category "${String(item.category)}".`,
      });
      return;
    }

    if (typeof item.source_quote !== 'string' || !item.source_quote.trim()) {
      droppedNotices.push({
        index: idx,
        name: displayName,
        reason: 'Missing supporting source quote.',
      });
      return;
    }

    const exactQuote = findVerbatimQuoteInExcerpt(context.excerpt, item.source_quote);
    if (!exactQuote) {
      droppedNotices.push({
        index: idx,
        name: displayName,
        reason: 'Supporting quote was not found verbatim in the supplied excerpt.',
      });
      return;
    }

    const aliases = Array.isArray(item.aliases)
      ? Array.from(
          new Set(
            item.aliases
              .filter((a): a is string => typeof a === 'string')
              .map((a) => a.trim())
              .filter(Boolean)
          )
        )
      : [];

    const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
    const details = typeof item.details === 'string' ? item.details.trim() : '';

    const rawRelatedEntries = Array.isArray(item.related_entry_ids)
      ? item.related_entry_ids.filter((id): id is string => typeof id === 'string')
      : [];

    const rawRelatedTemps = Array.isArray(item.related_temp_ids)
      ? item.related_temp_ids.filter((id): id is string => typeof id === 'string')
      : [];

    if (item.action === 'update') {
      const entryId = typeof item.entry_id === 'string' ? item.entry_id.trim() : '';
      const candidate = context.candidatesByEntryId[entryId];
      if (!candidate) {
        droppedNotices.push({
          index: idx,
          name: displayName,
          reason: 'Referenced an unknown or spoiler-hidden entry ID.',
        });
        return;
      }
      if (seenUpdateIds.has(entryId)) {
        droppedNotices.push({
          index: idx,
          name: displayName,
          reason: 'Duplicate update for the same entry in one batch.',
        });
        return;
      }
      seenUpdateIds.add(entryId);

      // Keep only valid same-novel visible existing links, rejecting self-links
      const relatedEntryIds = Array.from(
        new Set(
          rawRelatedEntries.filter(
            (id) => id !== entryId && Boolean(context.candidatesByEntryId[id])
          )
        )
      );

      validSuggestions.push({
        action: 'update',
        entryId,
        baseRevisionId: candidate.revisionId,
        name: rawName,
        aliases,
        category: item.category,
        summary,
        details,
        sourceQuote: exactQuote,
        relatedEntryIds,
        relatedTempIds: Array.from(new Set(rawRelatedTemps)),
      });
    } else {
      const rawTempId =
        typeof item.temp_id === 'string' && item.temp_id.trim()
          ? item.temp_id.trim()
          : `draft_${idx + 1}`;
      const tempId = seenTempIds.has(rawTempId) ? `${rawTempId}_${idx + 1}` : rawTempId;
      seenTempIds.add(tempId);

      const relatedEntryIds = Array.from(
        new Set(rawRelatedEntries.filter((id) => Boolean(context.candidatesByEntryId[id])))
      );

      validSuggestions.push({
        action: 'create',
        tempId,
        name: rawName,
        aliases,
        category: item.category,
        summary,
        details,
        sourceQuote: exactQuote,
        relatedEntryIds,
        relatedTempIds: Array.from(new Set(rawRelatedTemps.filter((t) => t !== tempId))),
      });
    }
  });

  // Second pass: resolve relatedTempIds strictly against surviving create drafts
  const survivingTempIds = new Set(
    validSuggestions
      .filter((s): s is Extract<ValidatedAISuggestion, { action: 'create' }> => s.action === 'create')
      .map((s) => s.tempId)
  );

  const cleaned = validSuggestions.map((s) => ({
    ...s,
    relatedTempIds: s.relatedTempIds.filter(
      (tid) => survivingTempIds.has(tid) && (s.action !== 'create' || tid !== s.tempId)
    ),
  }));

  if (cleaned.length === 0) {
    return {
      ok: false,
      error:
        'None of the AI suggestions passed quote and schema verification. Please retry generation.',
      droppedNotices,
    };
  }

  return {
    ok: true,
    suggestions: cleaned,
    droppedNotices,
  };
}
