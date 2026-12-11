import {
  DEFAULT_AI_CANDIDATE_CHAR_BUDGET,
  DEFAULT_MAX_FULL_CANDIDATES,
} from './constants';
import { AICandidate, CompactCandidate, ReviewDraft, VisibleEntry } from './types';

export interface RevisionLike {
  id: string;
  chapterNumber: number;
  createdAt: string;
}

/**
 * Selects the latest revision at or before `chapterLimit`, breaking ties by
 * `createdAt` descending and then `id` descending (matching the PostgreSQL rule).
 */
export function selectVisibleRevision<T extends RevisionLike>(
  revisions: readonly T[],
  chapterLimit: number
): T | null {
  let best: T | null = null;
  for (const rev of revisions) {
    if (rev.chapterNumber > chapterLimit) continue;
    if (!best) {
      best = rev;
      continue;
    }
    if (rev.chapterNumber > best.chapterNumber) {
      best = rev;
    } else if (rev.chapterNumber === best.chapterNumber) {
      const revTime = Date.parse(rev.createdAt);
      const bestTime = Date.parse(best.createdAt);
      if (revTime > bestTime) {
        best = rev;
      } else if (revTime === bestTime && rev.id > best.id) {
        best = rev;
      }
    }
  }
  return best;
}

export interface CandidateSelection {
  fullCandidates: AICandidate[];
  compactCandidates: CompactCandidate[];
}

/**
 * Keeps AI prompts bounded as a glossary grows:
 * 1. Scores candidates by exact name/alias occurrence in the excerpt, token overlap,
 *    and recency.
 * 2. Gives full `details` to top matched/recent candidates up to `maxFullCandidates`
 *    and `charBudget`.
 * 3. Includes remaining entries in a compact catalog (name/aliases/category/summary)
 *    up to a secondary cap so the model still avoids creating duplicates.
 */
export function selectAICandidates(
  candidates: readonly AICandidate[],
  excerpt: string,
  options?: {
    maxFullCandidates?: number;
    charBudget?: number;
    maxCompactCandidates?: number;
  }
): CandidateSelection {
  const maxFull = options?.maxFullCandidates ?? DEFAULT_MAX_FULL_CANDIDATES;
  const charBudget = options?.charBudget ?? DEFAULT_AI_CANDIDATE_CHAR_BUDGET;
  const maxCompact = options?.maxCompactCandidates ?? 120;

  const lowerExcerpt = excerpt.toLowerCase();

  const scored = candidates.map((candidate) => {
    let score = 0;
    const lowerName = candidate.name.toLowerCase();
    if (lowerName.length >= 2 && lowerExcerpt.includes(lowerName)) {
      score += 100;
    }
    for (const alias of candidate.aliases) {
      const lowerAlias = alias.toLowerCase();
      if (lowerAlias.length >= 2 && lowerExcerpt.includes(lowerAlias)) {
        score += 80;
      }
    }
    // Partial word match on multi-word names (e.g., surname or title)
    const tokens = lowerName.split(/\s+/).filter((t) => t.length >= 3);
    for (const token of tokens) {
      if (lowerExcerpt.includes(token)) {
        score += 20;
      }
    }
    return { candidate, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const bTime = Date.parse(b.candidate.createdAt);
    const aTime = Date.parse(a.candidate.createdAt);
    if (bTime !== aTime) return bTime - aTime;
    return a.candidate.name.localeCompare(b.candidate.name);
  });

  const fullCandidates: AICandidate[] = [];
  const compactCandidates: CompactCandidate[] = [];
  let usedChars = 0;

  for (const { candidate, score } of scored) {
    const estimatedChars =
      candidate.name.length +
      candidate.aliases.join(', ').length +
      candidate.summary.length +
      candidate.details.length +
      80;

    const shouldBeFull =
      fullCandidates.length < maxFull &&
      usedChars + estimatedChars <= charBudget &&
      (score > 0 || fullCandidates.length < Math.min(10, maxFull));

    if (shouldBeFull) {
      fullCandidates.push(candidate);
      usedChars += estimatedChars;
    } else if (compactCandidates.length < maxCompact) {
      compactCandidates.push({
        entryId: candidate.entryId,
        name: candidate.name,
        aliases: candidate.aliases,
        category: candidate.category,
        summary: candidate.summary,
      });
    }
  }

  return { fullCandidates, compactCandidates };
}

/**
 * When a user rejects a `create` draft entry during review, automatically prune any
 * pending `relatedTempIds` referencing it from all other drafts and record the
 * removed draft's display name for UI feedback.
 */
export function pruneRejectedDraftLinks(drafts: readonly ReviewDraft[]): ReviewDraft[] {
  const acceptedTempIds = new Set<string>();
  const tempNameById = new Map<string, string>();

  for (const draft of drafts) {
    if (draft.action === 'create' && draft.tempId) {
      tempNameById.set(draft.tempId, draft.name || draft.tempId);
      if (draft.decision === 'accepted') {
        acceptedTempIds.add(draft.tempId);
      }
    }
  }

  return drafts.map((draft) => {
    const keptTempIds: string[] = [];
    const prunedNames: string[] = [];

    for (const tid of draft.relatedTempIds) {
      if (acceptedTempIds.has(tid) && tid !== draft.tempId) {
        keptTempIds.push(tid);
      } else if (tid !== draft.tempId) {
        prunedNames.push(tempNameById.get(tid) ?? tid);
      }
    }

    return {
      ...draft,
      relatedTempIds: keptTempIds,
      prunedLinkNames: prunedNames,
    };
  });
}

/**
 * Detects whether an entry already has a visible revision newer than `excerptChapter`
 * (up to `currentChapter`) so the review UI can explain chapter precedence.
 */
export function findNewerVisibleChapter(
  entryId: string,
  excerptChapter: number,
  visibleEntriesAtCurrentProgress: readonly VisibleEntry[]
): number | null {
  const match = visibleEntriesAtCurrentProgress.find((e) => e.entryId === entryId);
  if (!match) return null;
  return match.chapterNumber > excerptChapter ? match.chapterNumber : null;
}
