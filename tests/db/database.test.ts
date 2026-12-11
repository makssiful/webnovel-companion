import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import fs from 'fs';
import path from 'path';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

async function createMigratedDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pg_trgm } });

  // Bootstrap minimal Supabase auth schema and roles matching production Supabase
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY
    );
    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
    END$$;

    GRANT USAGE ON SCHEMA auth TO authenticated, anon;
    GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
  `);

  await db.query(`INSERT INTO auth.users (id) VALUES ($1), ($2)`, [USER_A, USER_B]);

  const migrationPath = path.resolve(
    __dirname,
    '../../supabase/migrations/20261211000001_initial_schema.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');
  await db.exec(sql);

  return db;
}

async function asUser<T>(
  db: PGlite,
  userId: string,
  fn: (tx: {
    query: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }>;
  }) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE authenticated;`);
    await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    return fn(tx as never);
  });
}

describe('PostgreSQL schema, RLS, spoiler-safety, and atomic RPCs', () => {
  let db: PGlite;

  beforeEach(async () => {
    db = await createMigratedDb();
  });

  afterEach(async () => {
    if (db) await db.close();
  });

  it('enforces multi-account isolation and revision/excerpt immutability via RLS', async () => {
    // User A creates a novel and an entry
    const novelA = await asUser(db, USER_A, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Lord of the Mysteries', 10) RETURNING id`,
        [USER_A]
      );
      return res.rows[0]!.id;
    });

    const created = await asUser(db, USER_A, async (tx) => {
      const res = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 5, 'Klein Moretti', ARRAY['Zhou Mingrui'], 'character', 'Protagonist', 'Lives in Tingen', '{}'::uuid[])`,
        [novelA]
      );
      return res.rows[0]!.create_manual_entry;
    });

    // User B cannot see User A's novel, entries, revisions, search results, or activity
    await asUser(db, USER_B, async (tx) => {
      const novels = await tx.query(`SELECT * FROM public.novels`);
      expect(novels.rows).toHaveLength(0);

      const entries = await tx.query(`SELECT * FROM public.entries`);
      expect(entries.rows).toHaveLength(0);

      const revs = await tx.query(`SELECT * FROM public.entry_revisions`);
      expect(revs.rows).toHaveLength(0);

      const visible = await tx.query(`SELECT * FROM public.get_visible_entries(NULL, NULL, 'Klein')`);
      expect(visible.rows).toHaveLength(0);

      const detail = await tx.query<{ get_visible_entry_detail: unknown }>(
        `SELECT public.get_visible_entry_detail($1)`,
        [created.entry_id]
      );
      expect(detail.rows[0]?.get_visible_entry_detail).toBeNull();
    });

    // User A cannot UPDATE or DELETE entry_revisions directly (immutable history enforced by GRANT + RLS)
    await expect(
      asUser(db, USER_A, async (tx) => {
        await tx.query(
          `UPDATE public.entry_revisions SET name = 'Tampered' WHERE id = $1`,
          [created.revision_id]
        );
      })
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asUser(db, USER_A, async (tx) => {
        await tx.query(`DELETE FROM public.entry_revisions WHERE id = $1`, [created.revision_id]);
      })
    ).rejects.toThrow(/permission denied/i);
  });

  it('hides future revisions everywhere on rewind (reads, search, links, counts, activity) and restores on advance', async () => {
    const novelId = await asUser(db, USER_A, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Shadow Slave', 20) RETURNING id`,
        [USER_A]
      );
      return res.rows[0]!.id;
    });

    // Create Sunny at Ch. 5 and Nephis at Ch. 15; update Sunny at Ch. 18 linking to Nephis
    const sunny = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 5, 'Sunny', ARRAY['Sunless'], 'character', 'Outskirts kid', 'Early details', '{}'::uuid[])`,
        [novelId]
      );
      return r.rows[0]!.create_manual_entry;
    });

    const nephis = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 15, 'Nephis', ARRAY['Changing Star'], 'character', 'Fire Aspect', 'Ch 15 arrival', '{}'::uuid[])`,
        [novelId]
      );
      return r.rows[0]!.create_manual_entry;
    });

    await asUser(db, USER_A, async (tx) => {
      await tx.query(
        `SELECT public.update_manual_entry($1, 18, $2, 'Sunny', ARRAY['Sunless', 'Lost from Light'], 'character', 'Shadow Aspect Awakened', 'Ch 18 spoiler details', ARRAY[$3]::uuid[])`,
        [sunny.entry_id, sunny.revision_id, nephis.entry_id]
      );
    });

    // At Ch. 20 both entries, Ch. 18 alias, and link are visible
    await asUser(db, USER_A, async (tx) => {
      const searchCh20 = await tx.query<{ name: string }>(
        `SELECT name FROM public.get_visible_entries($1, NULL, 'Lost from Light')`,
        [novelId]
      );
      expect(searchCh20.rows).toHaveLength(1);

      const detail = await tx.query<{ get_visible_entry_detail: { related_entries: unknown[] } }>(
        `SELECT public.get_visible_entry_detail($1)`,
        [sunny.entry_id]
      );
      expect(detail.rows[0]!.get_visible_entry_detail.related_entries).toHaveLength(1);
    });

    // Rewind progress to Chapter 10: Nephis and Sunny's Ch. 18 revision must disappear everywhere!
    await asUser(db, USER_A, async (tx) => {
      await tx.query(`UPDATE public.novels SET current_chapter = 10 WHERE id = $1`, [novelId]);

      const rawEntries = await tx.query(`SELECT id FROM public.entries`);
      expect(rawEntries.rows).toHaveLength(1);

      const visible = await tx.query<{ name: string; summary: string }>(
        `SELECT name, summary FROM public.get_visible_entries($1, NULL, NULL)`,
        [novelId]
      );
      expect(visible.rows).toHaveLength(1);
      expect(visible.rows[0]?.summary).toBe('Outskirts kid');

      // Searching for Ch. 18 alias or Ch. 15 character returns 0 results
      const spoilerSearch = await tx.query(
        `SELECT * FROM public.get_visible_entries($1, NULL, 'Lost from Light')`,
        [novelId]
      );
      expect(spoilerSearch.rows).toHaveLength(0);

      const nephisSearch = await tx.query(
        `SELECT * FROM public.get_visible_entries($1, NULL, 'Nephis')`,
        [novelId]
      );
      expect(nephisSearch.rows).toHaveLength(0);

      // Direct detail URL for Nephis returns NULL (generic not-found)
      const nephisDetail = await tx.query<{ get_visible_entry_detail: unknown }>(
        `SELECT public.get_visible_entry_detail($1)`,
        [nephis.entry_id]
      );
      expect(nephisDetail.rows[0]?.get_visible_entry_detail).toBeNull();

      // Activity only shows Ch. 5 revision
      const activity = await tx.query<{ chapter_number: number }>(
        `SELECT chapter_number FROM public.get_recent_visible_activity($1, 20)`,
        [novelId]
      );
      expect(activity.rows.every((r) => r.chapter_number <= 10)).toBe(true);
    });

    // Advance back to Chapter 20: preserved revisions reappear intact!
    await asUser(db, USER_A, async (tx) => {
      await tx.query(`UPDATE public.novels SET current_chapter = 20 WHERE id = $1`, [novelId]);
      const visible = await tx.query(`SELECT * FROM public.get_visible_entries($1, NULL, NULL)`, [
        novelId,
      ]);
      expect(visible.rows).toHaveLength(2);
    });
  });

  it('loads back-dated AI candidates strictly as of excerpt_chapter (not current_chapter)', async () => {
    const novelId = await asUser(db, USER_A, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Backdate Novel', 100) RETURNING id`,
        [USER_A]
      );
      return res.rows[0]!.id;
    });

    const hero = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 10, 'Lin Feng', '{}'::text[], 'character', 'Ch 10 mortal', 'Ch 10 details', '{}'::uuid[])`,
        [novelId]
      );
      return r.rows[0]!.create_manual_entry;
    });

    await asUser(db, USER_A, async (tx) => {
      await tx.query(
        `SELECT public.update_manual_entry($1, 95, $2, 'Lin Feng', ARRAY['Immortal Emperor'], 'character', 'Ch 95 Ascended', 'Ch 95 secret', '{}'::uuid[])`,
        [hero.entry_id, hero.revision_id]
      );

      // Request candidates for a back-dated Ch. 50 excerpt while current_chapter is 100
      const candidates = await tx.query<{ chapter_number: number; summary: string }>(
        `SELECT chapter_number, summary FROM public.get_ai_update_candidates($1, 50)`,
        [novelId]
      );
      expect(candidates.rows).toHaveLength(1);
      expect(candidates.rows[0]?.chapter_number).toBe(10);
      expect(candidates.rows[0]?.summary).toBe('Ch 10 mortal');
    });
  });

  it('commits mixed AI creates/updates with same-batch draft links atomically and rolls back on failure/conflict', async () => {
    const [novelA, novelB] = await asUser(db, USER_A, async (tx) => {
      const a = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Novel A', 15) RETURNING id`,
        [USER_A]
      );
      const b = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Novel B', 15) RETURNING id`,
        [USER_A]
      );
      return [a.rows[0]!.id, b.rows[0]!.id];
    });

    const existing = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 5, 'Han Li', '{}'::text[], 'character', 'Village boy', 'Starts out', '{}'::uuid[])`,
        [novelA]
      );
      return r.rows[0]!.create_manual_entry;
    });

    const crossNovelEntry = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string; revision_id: string } }>(
        `SELECT public.create_manual_entry($1, 5, 'Other Book Hero', '{}'::text[], 'character', 'Other novel', '', '{}'::uuid[])`,
        [novelB]
      );
      return r.rows[0]!.create_manual_entry;
    });

    const excerpt = 'Han Li joined Yellow Maple Valley and received the Green Spirit Blade.';

    // 1. Cross-novel link in batch must fail and roll back everything (no source_excerpt written)
    await expect(
      asUser(db, USER_A, async (tx) => {
        await tx.query(`SELECT public.commit_ai_suggestions($1, 10, $2, $3::jsonb)`, [
          novelA,
          excerpt,
          JSON.stringify([
            {
              action: 'create',
              temp_id: 'd1',
              name: 'Yellow Maple Valley',
              aliases: [],
              category: 'faction',
              summary: 'Sect',
              details: '',
              source_quote: 'Han Li joined Yellow Maple Valley',
              related_entry_ids: [crossNovelEntry.entry_id],
              related_temp_ids: [],
            },
          ]),
        ]);
      })
    ).rejects.toThrow();

    await asUser(db, USER_A, async (tx) => {
      const excerpts = await tx.query(`SELECT * FROM public.source_excerpts`);
      expect(excerpts.rows).toHaveLength(0);
    });

    // 2. Self-link must fail and roll back
    await expect(
      asUser(db, USER_A, async (tx) => {
        await tx.query(`SELECT public.commit_ai_suggestions($1, 10, $2, $3::jsonb)`, [
          novelA,
          excerpt,
          JSON.stringify([
            {
              action: 'update',
              entry_id: existing.entry_id,
              base_revision_id: existing.revision_id,
              name: 'Han Li',
              aliases: [],
              category: 'character',
              summary: 'Joined sect',
              details: '',
              source_quote: 'Han Li joined Yellow Maple Valley',
              related_entry_ids: [existing.entry_id],
              related_temp_ids: [],
            },
          ]),
        ]);
      })
    ).rejects.toThrow(/Self-links/i);

    // 3. Valid mixed update + 2 cross-linked creates succeeds atomically
    const commitRes = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{
        commit_ai_suggestions: {
          source_excerpt_id: string;
          created: Array<{ entry_id: string }>;
          updated: Array<{ entry_id: string }>;
        };
      }>(`SELECT public.commit_ai_suggestions($1, 10, $2, $3::jsonb)`, [
        novelA,
        excerpt,
        JSON.stringify([
          {
            action: 'update',
            entry_id: existing.entry_id,
            base_revision_id: existing.revision_id,
            name: 'Han Li',
            aliases: ['Junior Brother Han'],
            category: 'character',
            summary: 'Yellow Maple disciple',
            details: 'Joined the sect.',
            source_quote: 'Han Li joined Yellow Maple Valley',
            related_entry_ids: [],
            related_temp_ids: ['draft_sect', 'draft_blade'],
          },
          {
            action: 'create',
            temp_id: 'draft_sect',
            name: 'Yellow Maple Valley',
            aliases: [],
            category: 'faction',
            summary: 'Cultivation sect',
            details: '',
            source_quote: 'Han Li joined Yellow Maple Valley',
            related_entry_ids: [existing.entry_id],
            related_temp_ids: ['draft_blade'],
          },
          {
            action: 'create',
            temp_id: 'draft_blade',
            name: 'Green Spirit Blade',
            aliases: [],
            category: 'item',
            summary: 'Spirit weapon',
            details: '',
            source_quote: 'received the Green Spirit Blade.',
            related_entry_ids: [existing.entry_id],
            related_temp_ids: [],
          },
        ]),
      ]);
      return r.rows[0]!.commit_ai_suggestions;
    });

    expect(commitRes.created).toHaveLength(2);
    expect(commitRes.updated).toHaveLength(1);

    // Verify stale base_revision_id now triggers CONFLICT:<entry_id>
    await expect(
      asUser(db, USER_A, async (tx) => {
        await tx.query(`SELECT public.commit_ai_suggestions($1, 10, $2, $3::jsonb)`, [
          novelA,
          excerpt,
          JSON.stringify([
            {
              action: 'update',
              entry_id: existing.entry_id,
              base_revision_id: existing.revision_id, // stale!
              name: 'Han Li',
              aliases: [],
              category: 'character',
              summary: 'Stale update',
              details: '',
              source_quote: 'Han Li joined Yellow Maple Valley',
              related_entry_ids: [],
              related_temp_ids: [],
            },
          ]),
        ]);
      })
    ).rejects.toThrow(new RegExp(`CONFLICT:${existing.entry_id}`));
  });

  it('archives entries without mutating revisions, enforces rate limits, and cascades novel deletes', async () => {
    const novelId = await asUser(db, USER_A, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO public.novels (user_id, title, current_chapter) VALUES ($1, 'Archive Test', 5) RETURNING id`,
        [USER_A]
      );
      return res.rows[0]!.id;
    });

    const entry = await asUser(db, USER_A, async (tx) => {
      const r = await tx.query<{ create_manual_entry: { entry_id: string } }>(
        `SELECT public.create_manual_entry($1, 2, 'Mistaken Entry', '{}'::text[], 'item', 'Typo', '', '{}'::uuid[])`,
        [novelId]
      );
      return r.rows[0]!.create_manual_entry;
    });

    // Archive entry -> hidden everywhere
    await asUser(db, USER_A, async (tx) => {
      await tx.query(`SELECT public.archive_entry($1)`, [entry.entry_id]);
      const visible = await tx.query(`SELECT * FROM public.get_visible_entries($1, NULL, NULL)`, [
        novelId,
      ]);
      expect(visible.rows).toHaveLength(0);
      const detail = await tx.query<{ get_visible_entry_detail: unknown }>(
        `SELECT public.get_visible_entry_detail($1)`,
        [entry.entry_id]
      );
      expect(detail.rows[0]?.get_visible_entry_detail).toBeNull();
    });

    // Rate limit enforcement: allow 2 requests, block 3rd
    await asUser(db, USER_A, async (tx) => {
      const r1 = await tx.query<{ consume_ai_rate_limit: boolean }>(
        `SELECT public.consume_ai_rate_limit(2, 300)`
      );
      const r2 = await tx.query<{ consume_ai_rate_limit: boolean }>(
        `SELECT public.consume_ai_rate_limit(2, 300)`
      );
      const r3 = await tx.query<{ consume_ai_rate_limit: boolean }>(
        `SELECT public.consume_ai_rate_limit(2, 300)`
      );
      expect(r1.rows[0]?.consume_ai_rate_limit).toBe(true);
      expect(r2.rows[0]?.consume_ai_rate_limit).toBe(true);
      expect(r3.rows[0]?.consume_ai_rate_limit).toBe(false);
    });

    // Cascade delete novel removes entries & revisions cleanly
    await asUser(db, USER_A, async (tx) => {
      await tx.query(`DELETE FROM public.novels WHERE id = $1`, [novelId]);
    });
    const remainingRevs = await db.query(`SELECT count(*)::int AS cnt FROM public.entry_revisions`);
    expect((remainingRevs.rows[0] as { cnt: number }).cnt).toBe(0);
  });
});
