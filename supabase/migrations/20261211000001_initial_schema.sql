-- Webnovel Companion — Initial PostgreSQL Schema, RLS, Views, and Atomic RPCs
-- Enforces spoiler-safe visibility, revision immutability, same-novel link integrity,
-- per-revision search indexing, and PostgreSQL-backed AI rate limiting.

-- gen_random_uuid() is built into PostgreSQL 13+; only pg_trgm is required.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================================
-- 1. Tables
-- ============================================================================

CREATE TABLE public.novels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) > 0),
  author text,
  source_url text CHECK (source_url IS NULL OR source_url ~* '^https?://[^\s]+$'),
  current_chapter integer NOT NULL DEFAULT 0 CHECK (current_chapter >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_novels_user_id ON public.novels(user_id);

CREATE TABLE public.entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  novel_id uuid NOT NULL REFERENCES public.novels(id) ON DELETE CASCADE,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (novel_id, id)
);

CREATE INDEX idx_entries_novel_active ON public.entries(novel_id) WHERE archived_at IS NULL;

CREATE TABLE public.source_excerpts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  novel_id uuid NOT NULL REFERENCES public.novels(id) ON DELETE CASCADE,
  chapter_number integer NOT NULL CHECK (chapter_number >= 0),
  content text NOT NULL CHECK (char_length(content) > 0 AND char_length(content) <= 40000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (novel_id, id)
);

CREATE INDEX idx_source_excerpts_novel_chapter ON public.source_excerpts(novel_id, chapter_number);

CREATE TABLE public.entry_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  novel_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  chapter_number integer NOT NULL CHECK (chapter_number >= 0),
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  aliases text[] NOT NULL DEFAULT '{}'::text[],
  aliases_text text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('character', 'faction', 'place', 'ability', 'item', 'concept', 'event')),
  summary text NOT NULL DEFAULT '',
  details text NOT NULL DEFAULT '',
  search_vector tsvector,
  source_excerpt_id uuid,
  source_quote text,
  base_revision_id uuid REFERENCES public.entry_revisions(id),
  origin text NOT NULL CHECK (origin IN ('manual', 'ai_assisted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (novel_id, id),
  FOREIGN KEY (novel_id, entry_id) REFERENCES public.entries(novel_id, id) ON DELETE CASCADE,
  FOREIGN KEY (novel_id, source_excerpt_id) REFERENCES public.source_excerpts(novel_id, id) ON DELETE CASCADE,
  CHECK (
    (origin = 'manual')
    OR (source_excerpt_id IS NOT NULL AND source_quote IS NOT NULL AND char_length(source_quote) > 0)
  )
);

CREATE INDEX idx_entry_revisions_lookup
  ON public.entry_revisions(entry_id, chapter_number DESC, created_at DESC, id DESC);
CREATE INDEX idx_entry_revisions_novel_chapter
  ON public.entry_revisions(novel_id, chapter_number DESC, created_at DESC, id DESC);
CREATE INDEX idx_entry_revisions_search_vector
  ON public.entry_revisions USING GIN (search_vector);
CREATE INDEX idx_entry_revisions_name_trgm
  ON public.entry_revisions USING GIN (name gin_trgm_ops);
CREATE INDEX idx_entry_revisions_aliases_trgm
  ON public.entry_revisions USING GIN (aliases_text gin_trgm_ops);

CREATE TABLE public.entry_revision_links (
  novel_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  target_entry_id uuid NOT NULL,
  PRIMARY KEY (revision_id, target_entry_id),
  FOREIGN KEY (novel_id, revision_id) REFERENCES public.entry_revisions(novel_id, id) ON DELETE CASCADE,
  FOREIGN KEY (novel_id, target_entry_id) REFERENCES public.entries(novel_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_entry_revision_links_target ON public.entry_revision_links(target_entry_id);

CREATE TABLE public.ai_rate_limit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_rate_limit_user_created ON public.ai_rate_limit_events(user_id, created_at DESC);

-- ============================================================================
-- 2. Triggers (timestamps, spoiler guards, verbatim quotes, search vectors, links)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER novels_set_updated_at
  BEFORE UPDATE ON public.novels
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_set_updated_at();

CREATE OR REPLACE FUNCTION public.trg_source_excerpts_validate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_chapter integer;
BEGIN
  SELECT n.current_chapter INTO v_current_chapter
  FROM public.novels n
  WHERE n.id = NEW.novel_id;

  IF v_current_chapter IS NULL THEN
    RAISE EXCEPTION 'Novel not found';
  END IF;

  IF NEW.chapter_number > v_current_chapter THEN
    RAISE EXCEPTION 'Chapter number % exceeds novel current chapter %', NEW.chapter_number, v_current_chapter;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER source_excerpts_before_insert
  BEFORE INSERT ON public.source_excerpts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_source_excerpts_validate();

CREATE OR REPLACE FUNCTION public.trg_entry_revisions_before_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_chapter integer;
  v_archived_at timestamptz;
  v_excerpt_content text;
BEGIN
  SELECT n.current_chapter, e.archived_at
  INTO v_current_chapter, v_archived_at
  FROM public.novels n
  JOIN public.entries e ON e.novel_id = n.id AND e.id = NEW.entry_id
  WHERE n.id = NEW.novel_id;

  IF v_current_chapter IS NULL THEN
    RAISE EXCEPTION 'Entry or novel not found';
  END IF;

  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot add revision to archived entry';
  END IF;

  IF NEW.chapter_number > v_current_chapter THEN
    RAISE EXCEPTION 'Chapter number % exceeds novel current chapter %', NEW.chapter_number, v_current_chapter;
  END IF;

  IF NEW.source_excerpt_id IS NOT NULL THEN
    SELECT se.content INTO v_excerpt_content
    FROM public.source_excerpts se
    WHERE se.id = NEW.source_excerpt_id AND se.novel_id = NEW.novel_id;

    IF v_excerpt_content IS NULL THEN
      RAISE EXCEPTION 'Source excerpt not found in novel';
    END IF;

    IF NEW.source_quote IS NULL OR position(NEW.source_quote in v_excerpt_content) = 0 THEN
      RAISE EXCEPTION 'Source quote must be an exact verbatim substring of the source excerpt';
    END IF;
  END IF;

  NEW.aliases := coalesce(NEW.aliases, '{}'::text[]);
  NEW.aliases_text := array_to_string(NEW.aliases, ' ');
  NEW.search_vector :=
    setweight(to_tsvector('simple', coalesce(NEW.name, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.aliases_text, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.summary, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(NEW.details, '')), 'C');

  RETURN NEW;
END;
$$;

CREATE TRIGGER entry_revisions_before_insert
  BEFORE INSERT ON public.entry_revisions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_entry_revisions_before_insert();

CREATE OR REPLACE FUNCTION public.trg_entry_revision_links_validate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_source_entry_id uuid;
  v_target_archived timestamptz;
BEGIN
  SELECT r.entry_id INTO v_source_entry_id
  FROM public.entry_revisions r
  WHERE r.id = NEW.revision_id AND r.novel_id = NEW.novel_id;

  IF v_source_entry_id IS NULL THEN
    RAISE EXCEPTION 'Revision not found in novel';
  END IF;

  IF v_source_entry_id = NEW.target_entry_id THEN
    RAISE EXCEPTION 'Self-links are not allowed';
  END IF;

  SELECT e.archived_at INTO v_target_archived
  FROM public.entries e
  WHERE e.id = NEW.target_entry_id AND e.novel_id = NEW.novel_id;

  IF v_target_archived IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot link to an archived entry';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER entry_revision_links_before_insert
  BEFORE INSERT ON public.entry_revision_links
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_entry_revision_links_validate();

-- ============================================================================
-- 3. Row-Level Security (RLS)
-- ============================================================================

ALTER TABLE public.novels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entry_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entry_revision_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_excerpts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_rate_limit_events ENABLE ROW LEVEL SECURITY;

-- novels: full CRUD for owner only
CREATE POLICY novels_select_own ON public.novels
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY novels_insert_own ON public.novels
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY novels_update_own ON public.novels
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY novels_delete_own ON public.novels
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Helper functions (SECURITY DEFINER) to evaluate visibility without mutual RLS recursion
CREATE OR REPLACE FUNCTION public.is_entry_visible_to_user(
  p_entry_id uuid,
  p_novel_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.novels n
    JOIN public.entries e
      ON e.id = p_entry_id
     AND e.novel_id = n.id
     AND e.archived_at IS NULL
    JOIN public.entry_revisions r
      ON r.entry_id = e.id
     AND r.novel_id = n.id
     AND r.chapter_number <= n.current_chapter
    WHERE n.id = p_novel_id
      AND n.user_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_entry_active_for_user(
  p_entry_id uuid,
  p_novel_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.novels n
    JOIN public.entries e
      ON e.id = p_entry_id
     AND e.novel_id = n.id
     AND e.archived_at IS NULL
    WHERE n.id = p_novel_id
      AND n.user_id = p_user_id
  );
$$;

-- entries: SELECT only visible, non-archived entries owned by user
CREATE POLICY entries_select_visible ON public.entries
  FOR SELECT TO authenticated
  USING (public.is_entry_visible_to_user(id, novel_id, auth.uid()));

-- entry_revisions: SELECT visible non-archived only; INSERT allowed within progress; NO UPDATE/DELETE
CREATE POLICY entry_revisions_select_visible ON public.entry_revisions
  FOR SELECT TO authenticated
  USING (
    public.is_entry_active_for_user(entry_id, novel_id, auth.uid())
    AND chapter_number <= (SELECT n.current_chapter FROM public.novels n WHERE n.id = entry_revisions.novel_id)
  );

CREATE POLICY entry_revisions_insert_own ON public.entry_revisions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_entry_active_for_user(entry_id, novel_id, auth.uid())
    AND chapter_number <= (SELECT n.current_chapter FROM public.novels n WHERE n.id = entry_revisions.novel_id)
  );

-- entry_revision_links: SELECT only when BOTH source revision and target entry are visible & non-archived
CREATE POLICY entry_revision_links_select_visible ON public.entry_revision_links
  FOR SELECT TO authenticated
  USING (
    public.is_entry_visible_to_user(target_entry_id, novel_id, auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.entry_revisions sr
      JOIN public.novels n ON n.id = sr.novel_id
      WHERE sr.id = entry_revision_links.revision_id
        AND sr.novel_id = entry_revision_links.novel_id
        AND n.user_id = auth.uid()
        AND sr.chapter_number <= n.current_chapter
        AND public.is_entry_active_for_user(sr.entry_id, sr.novel_id, auth.uid())
    )
  );

-- source_excerpts: SELECT visible only; INSERT within progress; NO UPDATE/DELETE
CREATE POLICY source_excerpts_select_visible ON public.source_excerpts
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.novels n
      WHERE n.id = source_excerpts.novel_id
        AND n.user_id = auth.uid()
        AND source_excerpts.chapter_number <= n.current_chapter
    )
  );

CREATE POLICY source_excerpts_insert_own ON public.source_excerpts
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.novels n
      WHERE n.id = source_excerpts.novel_id
        AND n.user_id = auth.uid()
        AND source_excerpts.chapter_number <= n.current_chapter
    )
  );

-- ai_rate_limit_events: user-scoped SELECT/INSERT only
CREATE POLICY ai_rate_limit_select_own ON public.ai_rate_limit_events
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY ai_rate_limit_insert_own ON public.ai_rate_limit_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 4. Spoiler-Safe Read RPCs & Atomic Write RPCs
-- ============================================================================

-- 4.1 Latest visible revision per non-archived entry (within one novel or across library)
CREATE OR REPLACE FUNCTION public.get_visible_entries(
  p_novel_id uuid DEFAULT NULL,
  p_category text DEFAULT NULL,
  p_query text DEFAULT NULL
)
RETURNS TABLE (
  entry_id uuid,
  revision_id uuid,
  novel_id uuid,
  novel_title text,
  novel_current_chapter integer,
  chapter_number integer,
  name text,
  aliases text[],
  category text,
  summary text,
  details text,
  source_excerpt_id uuid,
  source_quote text,
  origin text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_query text := NULLIF(btrim(coalesce(p_query, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  RETURN QUERY
  WITH latest_visible AS (
    SELECT DISTINCT ON (e.id)
      e.id AS entry_id,
      r.id AS revision_id,
      n.id AS novel_id,
      n.title AS novel_title,
      n.current_chapter AS novel_current_chapter,
      r.chapter_number,
      r.name,
      r.aliases,
      r.aliases_text,
      r.category,
      r.summary,
      r.details,
      r.search_vector,
      r.source_excerpt_id,
      r.source_quote,
      r.origin,
      r.created_at
    FROM public.novels n
    JOIN public.entries e
      ON e.novel_id = n.id
     AND e.archived_at IS NULL
    JOIN public.entry_revisions r
      ON r.entry_id = e.id
     AND r.novel_id = n.id
     AND r.chapter_number <= n.current_chapter
    WHERE n.user_id = v_uid
      AND (p_novel_id IS NULL OR n.id = p_novel_id)
    ORDER BY e.id, r.chapter_number DESC, r.created_at DESC, r.id DESC
  )
  SELECT
    lv.entry_id,
    lv.revision_id,
    lv.novel_id,
    lv.novel_title,
    lv.novel_current_chapter,
    lv.chapter_number,
    lv.name,
    lv.aliases,
    lv.category,
    lv.summary,
    lv.details,
    lv.source_excerpt_id,
    lv.source_quote,
    lv.origin,
    lv.created_at
  FROM latest_visible lv
  WHERE (p_category IS NULL OR lv.category = p_category)
    AND (
      v_clean_query IS NULL
      OR lv.search_vector @@ websearch_to_tsquery('simple', v_clean_query)
      OR lv.name ILIKE '%' || v_clean_query || '%'
      OR lv.aliases_text ILIKE '%' || v_clean_query || '%'
      OR similarity(lv.name, v_clean_query) > 0.3
      OR similarity(lv.aliases_text, v_clean_query) > 0.3
    )
  ORDER BY
    CASE
      WHEN v_clean_query IS NULL THEN 0
      ELSE ts_rank_cd(lv.search_vector, websearch_to_tsquery('simple', v_clean_query))
        + GREATEST(similarity(lv.name, v_clean_query), similarity(lv.aliases_text, v_clean_query))
    END DESC,
    lower(lv.name) ASC;
END;
$$;

-- 4.2 Single visible entry detail + visible related links
CREATE OR REPLACE FUNCTION public.get_visible_entry_detail(p_entry_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rev record;
  v_links jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    e.id AS entry_id,
    r.id AS revision_id,
    n.id AS novel_id,
    n.title AS novel_title,
    n.current_chapter AS novel_current_chapter,
    r.chapter_number,
    r.name,
    r.aliases,
    r.category,
    r.summary,
    r.details,
    r.source_excerpt_id,
    r.source_quote,
    r.base_revision_id,
    r.origin,
    r.created_at
  INTO v_rev
  FROM public.novels n
  JOIN public.entries e
    ON e.novel_id = n.id
   AND e.id = p_entry_id
   AND e.archived_at IS NULL
  JOIN public.entry_revisions r
    ON r.entry_id = e.id
   AND r.novel_id = n.id
   AND r.chapter_number <= n.current_chapter
  WHERE n.user_id = v_uid
  ORDER BY r.chapter_number DESC, r.created_at DESC, r.id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'entry_id', t.entry_id,
        'name', t.name,
        'category', t.category,
        'summary', t.summary
      )
      ORDER BY lower(t.name)
    ),
    '[]'::jsonb
  )
  INTO v_links
  FROM (
    SELECT DISTINCT ON (te.id)
      te.id AS entry_id,
      tr.name,
      tr.category,
      tr.summary
    FROM public.entry_revision_links l
    JOIN public.entries te
      ON te.id = l.target_entry_id
     AND te.novel_id = l.novel_id
     AND te.archived_at IS NULL
    JOIN public.entry_revisions tr
      ON tr.entry_id = te.id
     AND tr.novel_id = l.novel_id
     AND tr.chapter_number <= v_rev.novel_current_chapter
    WHERE l.revision_id = v_rev.revision_id
      AND l.novel_id = v_rev.novel_id
    ORDER BY te.id, tr.chapter_number DESC, tr.created_at DESC, tr.id DESC
  ) t;

  RETURN jsonb_build_object(
    'entry_id', v_rev.entry_id,
    'revision_id', v_rev.revision_id,
    'novel_id', v_rev.novel_id,
    'novel_title', v_rev.novel_title,
    'novel_current_chapter', v_rev.novel_current_chapter,
    'chapter_number', v_rev.chapter_number,
    'name', v_rev.name,
    'aliases', to_jsonb(v_rev.aliases),
    'category', v_rev.category,
    'summary', v_rev.summary,
    'details', v_rev.details,
    'source_excerpt_id', v_rev.source_excerpt_id,
    'source_quote', v_rev.source_quote,
    'base_revision_id', v_rev.base_revision_id,
    'origin', v_rev.origin,
    'created_at', v_rev.created_at,
    'related_entries', v_links
  );
END;
$$;

-- 4.3 Recent visible glossary activity
CREATE OR REPLACE FUNCTION public.get_recent_visible_activity(
  p_novel_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  revision_id uuid,
  entry_id uuid,
  novel_id uuid,
  novel_title text,
  entry_name text,
  category text,
  chapter_number integer,
  origin text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  RETURN QUERY
  SELECT
    r.id AS revision_id,
    e.id AS entry_id,
    n.id AS novel_id,
    n.title AS novel_title,
    r.name AS entry_name,
    r.category,
    r.chapter_number,
    r.origin,
    r.created_at
  FROM public.novels n
  JOIN public.entries e
    ON e.novel_id = n.id
   AND e.archived_at IS NULL
  JOIN public.entry_revisions r
    ON r.entry_id = e.id
   AND r.novel_id = n.id
   AND r.chapter_number <= n.current_chapter
  WHERE n.user_id = v_uid
    AND (p_novel_id IS NULL OR n.id = p_novel_id)
  ORDER BY r.created_at DESC, r.id DESC
  LIMIT GREATEST(1, LEAST(coalesce(p_limit, 20), 100));
END;
$$;

-- 4.4 AI update candidates strictly as of excerpt.chapter_number (<= novel.current_chapter)
CREATE OR REPLACE FUNCTION public.get_ai_update_candidates(
  p_novel_id uuid,
  p_excerpt_chapter integer
)
RETURNS TABLE (
  entry_id uuid,
  revision_id uuid,
  chapter_number integer,
  name text,
  aliases text[],
  category text,
  summary text,
  details text,
  created_at timestamptz,
  related_entry_ids uuid[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_current_chapter integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT n.current_chapter INTO v_current_chapter
  FROM public.novels n
  WHERE n.id = p_novel_id AND n.user_id = v_uid;

  IF v_current_chapter IS NULL THEN
    RAISE EXCEPTION 'Novel not found';
  END IF;

  IF p_excerpt_chapter < 0 OR p_excerpt_chapter > v_current_chapter THEN
    RAISE EXCEPTION 'Excerpt chapter % is out of bounds for current chapter %', p_excerpt_chapter, v_current_chapter;
  END IF;

  RETURN QUERY
  WITH latest_at_excerpt AS (
    SELECT DISTINCT ON (e.id)
      e.id AS entry_id,
      r.id AS revision_id,
      r.chapter_number,
      r.name,
      r.aliases,
      r.category,
      r.summary,
      r.details,
      r.created_at
    FROM public.entries e
    JOIN public.entry_revisions r
      ON r.entry_id = e.id
     AND r.novel_id = e.novel_id
     AND r.chapter_number <= p_excerpt_chapter
    WHERE e.novel_id = p_novel_id
      AND e.archived_at IS NULL
    ORDER BY e.id, r.chapter_number DESC, r.created_at DESC, r.id DESC
  )
  SELECT
    lae.entry_id,
    lae.revision_id,
    lae.chapter_number,
    lae.name,
    lae.aliases,
    lae.category,
    lae.summary,
    lae.details,
    lae.created_at,
    coalesce(
      (
        SELECT array_agg(l.target_entry_id ORDER BY l.target_entry_id)
        FROM public.entry_revision_links l
        JOIN public.entries te ON te.id = l.target_entry_id AND te.archived_at IS NULL
        WHERE l.revision_id = lae.revision_id
          AND l.novel_id = p_novel_id
          AND EXISTS (
            SELECT 1 FROM public.entry_revisions tr
            WHERE tr.entry_id = te.id AND tr.novel_id = p_novel_id AND tr.chapter_number <= p_excerpt_chapter
          )
      ),
      '{}'::uuid[]
    ) AS related_entry_ids
  FROM latest_at_excerpt lae
  ORDER BY lae.created_at DESC, lower(lae.name) ASC;
END;
$$;

-- 4.5 Manual create entry (atomic entry + first revision + links)
CREATE OR REPLACE FUNCTION public.create_manual_entry(
  p_novel_id uuid,
  p_chapter_number integer,
  p_name text,
  p_aliases text[],
  p_category text,
  p_summary text,
  p_details text,
  p_related_entry_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_current_chapter integer;
  v_entry_id uuid;
  v_revision_id uuid;
  v_target uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT n.current_chapter INTO v_current_chapter
  FROM public.novels n
  WHERE n.id = p_novel_id AND n.user_id = v_uid;

  IF v_current_chapter IS NULL THEN
    RAISE EXCEPTION 'Novel not found';
  END IF;

  IF p_chapter_number < 0 OR p_chapter_number > v_current_chapter THEN
    RAISE EXCEPTION 'Chapter number % exceeds current chapter %', p_chapter_number, v_current_chapter;
  END IF;

  INSERT INTO public.entries (novel_id)
  VALUES (p_novel_id)
  RETURNING id INTO v_entry_id;

  INSERT INTO public.entry_revisions (
    novel_id, entry_id, chapter_number, name, aliases, category, summary, details, origin
  )
  VALUES (
    p_novel_id, v_entry_id, p_chapter_number, btrim(p_name), coalesce(p_aliases, '{}'::text[]),
    p_category, coalesce(p_summary, ''), coalesce(p_details, ''), 'manual'
  )
  RETURNING id INTO v_revision_id;

  FOREACH v_target IN ARRAY coalesce(p_related_entry_ids, '{}'::uuid[])
  LOOP
    INSERT INTO public.entry_revision_links (novel_id, revision_id, target_entry_id)
    VALUES (p_novel_id, v_revision_id, v_target)
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN jsonb_build_object('entry_id', v_entry_id, 'revision_id', v_revision_id);
END;
$$;

-- 4.6 Manual update entry (concurrency check + new revision snapshot + links)
CREATE OR REPLACE FUNCTION public.update_manual_entry(
  p_entry_id uuid,
  p_chapter_number integer,
  p_base_revision_id uuid,
  p_name text,
  p_aliases text[],
  p_category text,
  p_summary text,
  p_details text,
  p_related_entry_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_novel_id uuid;
  v_current_chapter integer;
  v_latest_rev_id uuid;
  v_revision_id uuid;
  v_target uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT e.novel_id, n.current_chapter
  INTO v_novel_id, v_current_chapter
  FROM public.entries e
  JOIN public.novels n ON n.id = e.novel_id
  WHERE e.id = p_entry_id
    AND n.user_id = v_uid
    AND e.archived_at IS NULL;

  IF v_novel_id IS NULL THEN
    RAISE EXCEPTION 'Entry not found';
  END IF;

  IF p_chapter_number < 0 OR p_chapter_number > v_current_chapter THEN
    RAISE EXCEPTION 'Chapter number % exceeds current chapter %', p_chapter_number, v_current_chapter;
  END IF;

  SELECT r.id INTO v_latest_rev_id
  FROM public.entry_revisions r
  WHERE r.entry_id = p_entry_id
    AND r.novel_id = v_novel_id
    AND r.chapter_number <= p_chapter_number
  ORDER BY r.chapter_number DESC, r.created_at DESC, r.id DESC
  LIMIT 1;

  IF v_latest_rev_id IS DISTINCT FROM p_base_revision_id THEN
    RAISE EXCEPTION 'CONFLICT:%', p_entry_id;
  END IF;

  INSERT INTO public.entry_revisions (
    novel_id, entry_id, chapter_number, name, aliases, category, summary, details,
    base_revision_id, origin
  )
  VALUES (
    v_novel_id, p_entry_id, p_chapter_number, btrim(p_name), coalesce(p_aliases, '{}'::text[]),
    p_category, coalesce(p_summary, ''), coalesce(p_details, ''),
    p_base_revision_id, 'manual'
  )
  RETURNING id INTO v_revision_id;

  FOREACH v_target IN ARRAY coalesce(p_related_entry_ids, '{}'::uuid[])
  LOOP
    INSERT INTO public.entry_revision_links (novel_id, revision_id, target_entry_id)
    VALUES (v_novel_id, v_revision_id, v_target)
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN jsonb_build_object('entry_id', p_entry_id, 'revision_id', v_revision_id);
END;
$$;

-- 4.7 Archive entry (soft-delete without mutating revision history)
CREATE OR REPLACE FUNCTION public.archive_entry(p_entry_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_updated integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.entries e
  SET archived_at = now()
  FROM public.novels n
  WHERE e.id = p_entry_id
    AND e.novel_id = n.id
    AND n.user_id = v_uid
    AND e.archived_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'Entry not found';
  END IF;

  RETURN true;
END;
$$;

-- 4.8 Atomic commit of accepted AI suggestions (single transaction)
CREATE OR REPLACE FUNCTION public.commit_ai_suggestions(
  p_novel_id uuid,
  p_excerpt_chapter integer,
  p_excerpt_content text,
  p_suggestions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_current_chapter integer;
  v_excerpt_id uuid;
  v_item jsonb;
  v_action text;
  v_entry_id uuid;
  v_revision_id uuid;
  v_base_rev_id uuid;
  v_latest_rev_id uuid;
  v_temp_id text;
  v_temp_map jsonb := '{}'::jsonb;
  v_rev_map jsonb := '[]'::jsonb;
  v_conflicts text[] := '{}'::text[];
  v_created jsonb := '[]'::jsonb;
  v_updated jsonb := '[]'::jsonb;
  v_aliases text[];
  v_target_text text;
  v_target_uuid uuid;
  v_idx integer;
  v_rev_item jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT n.current_chapter INTO v_current_chapter
  FROM public.novels n
  WHERE n.id = p_novel_id AND n.user_id = v_uid;

  IF v_current_chapter IS NULL THEN
    RAISE EXCEPTION 'Novel not found';
  END IF;

  IF p_excerpt_chapter < 0 OR p_excerpt_chapter > v_current_chapter THEN
    RAISE EXCEPTION 'Excerpt chapter % exceeds current chapter %', p_excerpt_chapter, v_current_chapter;
  END IF;

  IF p_excerpt_content IS NULL OR char_length(p_excerpt_content) = 0 OR char_length(p_excerpt_content) > 40000 THEN
    RAISE EXCEPTION 'Invalid excerpt length';
  END IF;

  IF p_suggestions IS NULL OR jsonb_typeof(p_suggestions) <> 'array' OR jsonb_array_length(p_suggestions) = 0 THEN
    RAISE EXCEPTION 'At least one accepted suggestion is required';
  END IF;

  -- Pass 0: Check ownership & optimistic concurrency on all updates first
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_suggestions)
  LOOP
    v_action := v_item ->> 'action';
    IF v_action = 'update' THEN
      v_entry_id := (v_item ->> 'entry_id')::uuid;
      v_base_rev_id := NULLIF(v_item ->> 'base_revision_id', '')::uuid;

      PERFORM 1
      FROM public.entries e
      WHERE e.id = v_entry_id
        AND e.novel_id = p_novel_id
        AND e.archived_at IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Target entry % not found in novel', v_entry_id;
      END IF;

      SELECT r.id INTO v_latest_rev_id
      FROM public.entry_revisions r
      WHERE r.entry_id = v_entry_id
        AND r.novel_id = p_novel_id
        AND r.chapter_number <= p_excerpt_chapter
      ORDER BY r.chapter_number DESC, r.created_at DESC, r.id DESC
      LIMIT 1;

      IF v_latest_rev_id IS DISTINCT FROM v_base_rev_id THEN
        v_conflicts := array_append(v_conflicts, v_entry_id::text);
      END IF;
    ELSIF v_action <> 'create' THEN
      RAISE EXCEPTION 'Invalid suggestion action: %', coalesce(v_action, 'null');
    END IF;
  END LOOP;

  IF array_length(v_conflicts, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'CONFLICT:%', array_to_string(v_conflicts, ',');
  END IF;

  -- Insert source excerpt once for the batch
  INSERT INTO public.source_excerpts (novel_id, chapter_number, content)
  VALUES (p_novel_id, p_excerpt_chapter, p_excerpt_content)
  RETURNING id INTO v_excerpt_id;

  -- Pass 1: Create new entries and record temp_id -> entry_id mapping
  v_idx := 0;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_suggestions)
  LOOP
    v_action := v_item ->> 'action';
    IF v_action = 'create' THEN
      INSERT INTO public.entries (novel_id)
      VALUES (p_novel_id)
      RETURNING id INTO v_entry_id;

      v_temp_id := NULLIF(btrim(coalesce(v_item ->> 'temp_id', '')), '');
      IF v_temp_id IS NOT NULL THEN
        v_temp_map := jsonb_set(v_temp_map, ARRAY[v_temp_id], to_jsonb(v_entry_id::text), true);
      END IF;
      v_rev_map := v_rev_map || jsonb_build_array(jsonb_build_object('idx', v_idx, 'entry_id', v_entry_id));
    ELSE
      v_rev_map := v_rev_map || jsonb_build_array(jsonb_build_object('idx', v_idx, 'entry_id', (v_item ->> 'entry_id')::uuid));
    END IF;
    v_idx := v_idx + 1;
  END LOOP;

  -- Pass 2: Insert entry_revisions
  FOR v_idx IN 0 .. jsonb_array_length(p_suggestions) - 1
  LOOP
    v_item := p_suggestions -> v_idx;
    v_action := v_item ->> 'action';
    v_entry_id := (v_rev_map -> v_idx ->> 'entry_id')::uuid;
    v_base_rev_id := CASE WHEN v_action = 'update' THEN NULLIF(v_item ->> 'base_revision_id', '')::uuid ELSE NULL END;

    SELECT coalesce(array_agg(a.val), '{}'::text[])
    INTO v_aliases
    FROM jsonb_array_elements_text(coalesce(v_item -> 'aliases', '[]'::jsonb)) AS a(val);

    INSERT INTO public.entry_revisions (
      novel_id, entry_id, chapter_number, name, aliases, category, summary, details,
      source_excerpt_id, source_quote, base_revision_id, origin
    )
    VALUES (
      p_novel_id,
      v_entry_id,
      p_excerpt_chapter,
      btrim(coalesce(v_item ->> 'name', '')),
      v_aliases,
      v_item ->> 'category',
      coalesce(v_item ->> 'summary', ''),
      coalesce(v_item ->> 'details', ''),
      v_excerpt_id,
      v_item ->> 'source_quote',
      v_base_rev_id,
      'ai_assisted'
    )
    RETURNING id INTO v_revision_id;

    v_rev_map := jsonb_set(
      v_rev_map,
      ARRAY[v_idx::text, 'revision_id'],
      to_jsonb(v_revision_id::text),
      true
    );

    IF v_action = 'create' THEN
      v_created := v_created || jsonb_build_array(jsonb_build_object('entry_id', v_entry_id, 'revision_id', v_revision_id));
    ELSE
      v_updated := v_updated || jsonb_build_array(jsonb_build_object('entry_id', v_entry_id, 'revision_id', v_revision_id));
    END IF;
  END LOOP;

  -- Pass 3: Insert entry_revision_links (existing target_entry_ids + resolved target_temp_ids)
  FOR v_idx IN 0 .. jsonb_array_length(p_suggestions) - 1
  LOOP
    v_item := p_suggestions -> v_idx;
    v_rev_item := v_rev_map -> v_idx;
    v_revision_id := (v_rev_item ->> 'revision_id')::uuid;

    FOR v_target_text IN
      SELECT val FROM jsonb_array_elements_text(coalesce(v_item -> 'related_entry_ids', '[]'::jsonb)) AS t(val)
    LOOP
      v_target_uuid := v_target_text::uuid;
      INSERT INTO public.entry_revision_links (novel_id, revision_id, target_entry_id)
      VALUES (p_novel_id, v_revision_id, v_target_uuid)
      ON CONFLICT DO NOTHING;
    END LOOP;

    FOR v_target_text IN
      SELECT val FROM jsonb_array_elements_text(coalesce(v_item -> 'related_temp_ids', '[]'::jsonb)) AS t(val)
    LOOP
      IF NOT (v_temp_map ? v_target_text) THEN
        RAISE EXCEPTION 'Unresolved draft link temp_id: %', v_target_text;
      END IF;
      v_target_uuid := (v_temp_map ->> v_target_text)::uuid;
      INSERT INTO public.entry_revision_links (novel_id, revision_id, target_entry_id)
      VALUES (p_novel_id, v_revision_id, v_target_uuid)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'source_excerpt_id', v_excerpt_id,
    'created', v_created,
    'updated', v_updated
  );
END;
$$;

-- 4.9 PostgreSQL-backed sliding-window AI rate limiter
CREATE OR REPLACE FUNCTION public.consume_ai_rate_limit(
  p_max_requests integer DEFAULT 10,
  p_window_seconds integer DEFAULT 300
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_recent_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT count(*)::integer INTO v_recent_count
  FROM public.ai_rate_limit_events
  WHERE user_id = v_uid
    AND created_at >= now() - make_interval(secs => GREATEST(1, p_window_seconds));

  IF v_recent_count >= GREATEST(1, p_max_requests) THEN
    RETURN false;
  END IF;

  INSERT INTO public.ai_rate_limit_events (user_id)
  VALUES (v_uid);

  RETURN true;
END;
$$;

-- Grant execution of RPCs to authenticated users
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.novels TO authenticated;
GRANT SELECT ON public.entries TO authenticated;
GRANT SELECT, INSERT ON public.entry_revisions TO authenticated;
GRANT SELECT ON public.entry_revision_links TO authenticated;
GRANT SELECT, INSERT ON public.source_excerpts TO authenticated;
GRANT SELECT, INSERT ON public.ai_rate_limit_events TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_visible_entries(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_visible_entry_detail(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_recent_visible_activity(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_update_candidates(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_manual_entry(uuid, integer, text, text[], text, text, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_manual_entry(uuid, integer, uuid, text, text[], text, text, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_entry(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.commit_ai_suggestions(uuid, integer, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_rate_limit(integer, integer) TO authenticated;
