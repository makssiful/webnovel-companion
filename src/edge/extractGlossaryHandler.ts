import { AI_SUGGESTIONS_JSON_SCHEMA, validateAISuggestionsPayload } from '../domain/aiSchema';
import {
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_WINDOW_SECONDS,
  EntryCategory,
} from '../domain/constants';
import { selectAICandidates } from '../domain/revisions';
import {
  AICandidate,
  AIExtractionResult,
  RateLimitError,
  ValidationError,
} from '../domain/types';
import { validateExcerpt } from '../domain/validation';

export interface ExtractGlossaryRequest {
  novelId: string;
  excerptChapter: number;
  excerpt: string;
}

export interface ExtractGlossaryDeps {
  getNovelCurrentChapter: (novelId: string) => Promise<number | null>;
  consumeRateLimit: (maxRequests: number, windowSeconds: number) => Promise<boolean>;
  getCandidatesAtChapter: (novelId: string, excerptChapter: number) => Promise<AICandidate[]>;
  provider: 'openai' | 'fake';
  openAiApiKey?: string;
  openAiModel?: string;
  timeoutMs?: number;
  rateLimitMax?: number;
  rateLimitWindowSeconds?: number;
  fetchImpl?: typeof fetch;
}

export function buildSystemPrompt(): string {
  return [
    'You are a strict spoiler-safe webnovel glossary extraction assistant.',
    'Rules:',
    '1. Extract or update glossary entries using ONLY facts explicitly stated in the supplied excerpt.',
    '2. NEVER use outside knowledge, prior webnovel lore, or speculation beyond the supplied excerpt and provided existing entries.',
    '3. For existing entries being updated, return a COMPLETE replacement revision preserving still-valid prior details plus new facts from the excerpt, and use the exact provided entry_id.',
    '4. For newly introduced entries, set action="create", entry_id=null, and assign a short unique temp_id (e.g., "draft_1").',
    '5. You may link entries via related_entry_ids (existing entry UUIDs) and related_temp_ids (other new entries in this same batch). Never link an entry to itself.',
    '6. Every suggestion MUST include an exact verbatim supporting quote copied directly from the supplied excerpt in source_quote.',
    '7. Allowed categories: character, faction, place, ability, item, concept, event.',
  ].join('\n');
}

export function buildUserPrompt(params: {
  excerptChapter: number;
  excerpt: string;
  candidates: AICandidate[];
}): string {
  const { fullCandidates, compactCandidates } = selectAICandidates(
    params.candidates,
    params.excerpt
  );

  return JSON.stringify(
    {
      chapter_number: params.excerptChapter,
      existing_entries_full: fullCandidates.map((c) => ({
        entry_id: c.entryId,
        name: c.name,
        aliases: c.aliases,
        category: c.category,
        summary: c.summary,
        details: c.details,
        related_entry_ids: c.relatedEntryIds,
      })),
      existing_entries_index: compactCandidates.map((c) => ({
        entry_id: c.entryId,
        name: c.name,
        aliases: c.aliases,
        category: c.category,
        summary: c.summary,
      })),
      excerpt: params.excerpt,
    },
    null,
    2
  );
}

/**
 * Deterministic fixture-backed provider for automated unit & E2E tests.
 * Always produces exact verbatim quotes from the supplied excerpt and supports
 * both updates to existing candidates and same-batch cross-linked new entries.
 */
export function runFakeAIProvider(
  excerpt: string,
  candidates: AICandidate[]
): { suggestions: Array<Record<string, unknown>> } {
  const sentences = excerpt
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  const fallbackQuote = sentences[0] ?? excerpt.trim().slice(0, 120);

  const findSentenceMentioning = (terms: string[]): string => {
    for (const s of sentences) {
      const lower = s.toLowerCase();
      if (terms.some((t) => t.length >= 2 && lower.includes(t.toLowerCase()))) {
        return s;
      }
    }
    return fallbackQuote;
  };

  const suggestions: Array<Record<string, unknown>> = [];
  const lowerExcerpt = excerpt.toLowerCase();
  const matchedExistingIds: string[] = [];

  // 1. Propose updates for existing visible candidates mentioned in the excerpt
  for (const cand of candidates) {
    const terms = [cand.name, ...cand.aliases];
    const mentioned = terms.some(
      (t) => t.trim().length >= 2 && lowerExcerpt.includes(t.trim().toLowerCase())
    );
    if (!mentioned) continue;

    const quote = findSentenceMentioning(terms);
    matchedExistingIds.push(cand.entryId);
    const updatedDetails = cand.details
      ? `${cand.details}\n\n- Chapter update: ${quote}`
      : `Observed in chapter excerpt: ${quote}`;

    suggestions.push({
      action: 'update',
      temp_id: null,
      entry_id: cand.entryId,
      name: cand.name,
      aliases: cand.aliases,
      category: cand.category,
      summary: cand.summary ? `${cand.summary} (updated)` : quote.slice(0, 120),
      details: updatedDetails,
      source_quote: quote,
      related_entry_ids: cand.relatedEntryIds,
      related_temp_ids: [],
    });
  }

  // 2. Detect newly introduced named entities from capitalized phrases in the excerpt
  const knownLower = new Set(
    candidates.flatMap((c) => [c.name.toLowerCase(), ...c.aliases.map((a) => a.toLowerCase())])
  );
  const phraseMatches = excerpt.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}\b/g) ?? [];
  const stopStarts = new Set(['The', 'When', 'After', 'Before', 'Inside', 'Outside', 'Chapter', 'During']);

  const discovered: Array<{ name: string; category: EntryCategory; quote: string; tempId: string }> = [];
  const seenNames = new Set<string>();

  for (const rawPhrase of phraseMatches) {
    const phrase = rawPhrase.trim();
    const firstWord = phrase.split(/\s+/)[0] ?? '';
    if (stopStarts.has(firstWord)) continue;
    const lower = phrase.toLowerCase();
    if (knownLower.has(lower) || seenNames.has(lower)) continue;
    seenNames.add(lower);

    let category: EntryCategory = 'character';
    if (/(sect|clan|guild|order|empire|alliance|pavilion|court)/i.test(phrase)) {
      category = 'faction';
    } else if (/(valley|mountain|peak|city|tower|realm|forest|palace|hall)/i.test(phrase)) {
      category = 'place';
    } else if (/(technique|art|step|palm|sword|formation|spell|breath|dao)/i.test(phrase)) {
      category = 'ability';
    } else if (/(blade|jade|ring|scroll|pill|cauldron|artifact|talisman)/i.test(phrase)) {
      category = 'item';
    } else if (/(tribulation|tournament|war|trial|awakening|ceremony)/i.test(phrase)) {
      category = 'event';
    }

    discovered.push({
      name: phrase,
      category,
      quote: findSentenceMentioning([phrase]),
      tempId: `draft_${discovered.length + 1}`,
    });

    if (discovered.length >= 3) break;
  }

  // Cross-link discovered new entries (e.g., character -> faction/place/ability) & existing entries
  discovered.forEach((item, idx) => {
    const relatedTempIds = discovered
      .filter((_, otherIdx) => otherIdx !== idx && (idx === 0 || otherIdx === 0))
      .map((d) => d.tempId);

    suggestions.push({
      action: 'create',
      temp_id: item.tempId,
      entry_id: null,
      name: item.name,
      aliases: [],
      category: item.category,
      summary: `${item.name} introduced in this chapter.`,
      details: `**Excerpt context:** ${item.quote}`,
      source_quote: item.quote,
      related_entry_ids: matchedExistingIds.slice(0, 2),
      related_temp_ids: relatedTempIds,
    });
  });

  // Also link the first updated existing entry to the first newly created draft if present
  if (suggestions.length > 0 && discovered.length > 0) {
    const firstUpdate = suggestions.find((s) => s.action === 'update');
    if (firstUpdate) {
      firstUpdate.related_temp_ids = [discovered[0]!.tempId];
    }
  }

  // Fallback: if nothing matched, create a single event entry from the excerpt
  if (suggestions.length === 0) {
    suggestions.push({
      action: 'create',
      temp_id: 'draft_1',
      entry_id: null,
      name: 'Chapter Event',
      aliases: [],
      category: 'event',
      summary: fallbackQuote.slice(0, 120),
      details: fallbackQuote,
      source_quote: fallbackQuote,
      related_entry_ids: [],
      related_temp_ids: [],
    });
  }

  return { suggestions };
}

export async function callOpenAIResponsesAPI(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const response = await params.fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: params.model,
        input: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: AI_SUGGESTIONS_JSON_SCHEMA.name,
            strict: AI_SUGGESTIONS_JSON_SCHEMA.strict,
            schema: AI_SUGGESTIONS_JSON_SCHEMA.schema,
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`AI provider request failed with status ${response.status}`);
    }

    const data = (await response.json()) as {
      output_text?: string;
      output?: Array<{
        content?: Array<{ type?: string; text?: string }>;
      }>;
    };

    const jsonText =
      data.output_text ??
      data.output
        ?.flatMap((item) => item.content ?? [])
        .find((c) => typeof c.text === 'string')?.text;

    if (!jsonText) {
      throw new Error('AI provider returned an empty response');
    }

    return JSON.parse(jsonText);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('AI generation timed out. Your excerpt is preserved—please retry.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleExtractGlossary(
  req: ExtractGlossaryRequest,
  deps: ExtractGlossaryDeps
): Promise<AIExtractionResult> {
  if (!req.novelId || typeof req.novelId !== 'string') {
    throw new ValidationError('Novel ID is required.');
  }

  const currentChapter = await deps.getNovelCurrentChapter(req.novelId);
  if (currentChapter === null) {
    throw new ValidationError('Novel not found.');
  }

  const validationError = validateExcerpt(req.excerpt, req.excerptChapter, currentChapter);
  if (validationError) {
    throw new ValidationError(validationError);
  }

  const allowed = await deps.consumeRateLimit(
    deps.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX,
    deps.rateLimitWindowSeconds ?? DEFAULT_RATE_LIMIT_WINDOW_SECONDS
  );
  if (!allowed) {
    throw new RateLimitError();
  }

  // Strictly load revisions visible at excerptChapter (NEVER currentChapter)
  const candidates = await deps.getCandidatesAtChapter(req.novelId, req.excerptChapter);
  const candidatesByEntryId: Record<string, AICandidate> = {};
  for (const c of candidates) {
    candidatesByEntryId[c.entryId] = c;
  }

  let rawModelOutput: unknown;
  if (deps.provider === 'fake') {
    rawModelOutput = runFakeAIProvider(req.excerpt, candidates);
  } else {
    if (!deps.openAiApiKey) {
      throw new Error('Server AI configuration is incomplete.');
    }
    rawModelOutput = await callOpenAIResponsesAPI({
      apiKey: deps.openAiApiKey,
      model: deps.openAiModel || 'gpt-4.1-mini',
      systemPrompt: buildSystemPrompt(),
      userPrompt: buildUserPrompt({
        excerptChapter: req.excerptChapter,
        excerpt: req.excerpt,
        candidates,
      }),
      timeoutMs: deps.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS,
      fetchImpl: deps.fetchImpl ?? fetch,
    });
  }

  const validated = validateAISuggestionsPayload(rawModelOutput, {
    excerpt: req.excerpt,
    candidatesByEntryId,
  });

  if (!validated.ok) {
    throw new ValidationError(validated.error);
  }

  return {
    excerptChapter: req.excerptChapter,
    suggestions: validated.suggestions,
    droppedNotices: validated.droppedNotices,
    candidatesByEntryId,
  };
}
