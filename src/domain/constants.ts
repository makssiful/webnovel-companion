export const ENTRY_CATEGORIES = [
  'character',
  'faction',
  'place',
  'ability',
  'item',
  'concept',
  'event',
] as const;

export type EntryCategory = (typeof ENTRY_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<EntryCategory, string> = {
  character: 'Character',
  faction: 'Faction',
  place: 'Place',
  ability: 'Ability',
  item: 'Item',
  concept: 'Concept',
  event: 'Event',
};

export const MAX_EXCERPT_LENGTH = 40_000;
export const DEFAULT_MAX_FULL_CANDIDATES = 25;
export const DEFAULT_AI_CANDIDATE_CHAR_BUDGET = 24_000;
export const DEFAULT_AI_TIMEOUT_MS = 45_000;
export const DEFAULT_RATE_LIMIT_MAX = 10;
export const DEFAULT_RATE_LIMIT_WINDOW_SECONDS = 300;
