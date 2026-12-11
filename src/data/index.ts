import { FakeRepository } from './fakeRepository';
import { GlossaryRepository } from './repository';
import { getSupabaseConfig } from './supabaseClient';
import { SupabaseRepository } from './supabaseRepository';

let singletonRepo: GlossaryRepository | null = null;

export function getRepository(): GlossaryRepository {
  if (singletonRepo) return singletonRepo;

  const mode = process.env.EXPO_PUBLIC_APP_MODE?.trim().toLowerCase();
  if (mode === 'test' || !getSupabaseConfig()) {
    singletonRepo = new FakeRepository();
  } else {
    singletonRepo = new SupabaseRepository();
  }
  return singletonRepo;
}

export function setRepositoryForTesting(repo: GlossaryRepository | null): void {
  singletonRepo = repo;
}
