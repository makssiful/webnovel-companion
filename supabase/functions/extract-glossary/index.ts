// Supabase Edge Function (Deno runtime): extract-glossary
// Security invariants:
// - Requires authenticated Supabase JWT (verified via user-scoped client).
// - Enforces per-account sliding-window rate limit via PostgreSQL RPC.
// - Loads AI candidates strictly as of excerptChapter (<= current_chapter).
// - Never logs excerpt contents, model responses, or the AI API key.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { handleExtractGlossary } from '../../../src/edge/extractGlossaryHandler.ts';
import {
  AICandidate,
  RateLimitError,
  ValidationError,
} from '../../../src/domain/types.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  let payload: { novelId?: string; excerptChapter?: number; excerpt?: string };
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  try {
    const providerEnv = (Deno.env.get('AI_PROVIDER') ?? 'openai').toLowerCase();
    const result = await handleExtractGlossary(
      {
        novelId: String(payload.novelId ?? ''),
        excerptChapter: Number(payload.excerptChapter),
        excerpt: String(payload.excerpt ?? ''),
      },
      {
        provider: providerEnv === 'fake' ? 'fake' : 'openai',
        openAiApiKey: Deno.env.get('OPENAI_API_KEY') ?? undefined,
        openAiModel: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini',
        timeoutMs: Number(Deno.env.get('AI_TIMEOUT_MS') ?? 45000),
        rateLimitMax: Number(Deno.env.get('AI_RATE_LIMIT_MAX_REQUESTS') ?? 10),
        rateLimitWindowSeconds: Number(Deno.env.get('AI_RATE_LIMIT_WINDOW_SECONDS') ?? 300),
        getNovelCurrentChapter: async (novelId) => {
          const { data, error } = await supabase
            .from('novels')
            .select('current_chapter')
            .eq('id', novelId)
            .maybeSingle();
          if (error || !data) return null;
          return data.current_chapter as number;
        },
        consumeRateLimit: async (maxRequests, windowSeconds) => {
          const { data, error } = await supabase.rpc('consume_ai_rate_limit', {
            p_max_requests: maxRequests,
            p_window_seconds: windowSeconds,
          });
          if (error) throw new Error('Failed to check AI rate limit');
          return Boolean(data);
        },
        getCandidatesAtChapter: async (novelId, excerptChapter) => {
          const { data, error } = await supabase.rpc('get_ai_update_candidates', {
            p_novel_id: novelId,
            p_excerpt_chapter: excerptChapter,
          });
          if (error) throw new Error('Failed to load update candidates');
          return ((data ?? []) as Array<Record<string, unknown>>).map(
            (row): AICandidate => ({
              entryId: String(row.entry_id),
              revisionId: String(row.revision_id),
              chapterNumber: Number(row.chapter_number),
              name: String(row.name),
              aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : [],
              category: row.category as AICandidate['category'],
              summary: String(row.summary ?? ''),
              details: String(row.details ?? ''),
              createdAt: String(row.created_at),
              relatedEntryIds: Array.isArray(row.related_entry_ids)
                ? row.related_entry_ids.map(String)
                : [],
            })
          );
        },
      }
    );

    return jsonResponse(result, 200);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return jsonResponse({ error: err.message }, 429);
    }
    if (err instanceof ValidationError) {
      return jsonResponse({ error: err.message }, 400);
    }
    // Never log excerpt content, model responses, or secrets
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'AI generation failed. Please retry.' },
      502
    );
  }
});
