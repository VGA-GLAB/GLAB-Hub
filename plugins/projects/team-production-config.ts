import { z } from 'zod';

const webLink = z.url({ protocol: /^https$/ }).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password;
});
const repositoryLink = webLink.refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.hostname === 'github.com' && !url.port && !url.search && !url.hash
    && /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname);
});
const entrySchema = z.strictObject({
  projectRepo: repositoryLink,
  appId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
  praeforma: webLink.optional(),
  actio: webLink.optional(),
  notion: webLink.optional(),
  discord: webLink.optional(),
});

export type TeamProductionEntry = z.infer<typeof entrySchema>;

export function productionRepoKey(value: string | null): string | null {
  const repo = repositoryLink.safeParse(value);
  return repo.success ? new URL(repo.data).pathname.replace(/\/$/, '').replace(/\.git$/i, '').toLowerCase() : null;
}

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export function readTeamProductionEntries(value: string | undefined): ReadonlyMap<string, TeamProductionEntry> {
  const entries = new Map<string, TeamProductionEntry>();
  if (!value?.trim()) return entries;
  let input: unknown;
  try {
    input = JSON.parse(value);
  } catch {
    throw new Error('Invalid JSON in GLAB_TEAM_PRODUCTION_ENTRIES');
  }
  const parsed = z.array(entrySchema).safeParse(input);
  if (!parsed.success) throw new Error('Invalid GLAB_TEAM_PRODUCTION_ENTRIES');
  for (const entry of parsed.data) {
    const key = productionRepoKey(entry.projectRepo);
    if (!key || entries.has(key)) throw new Error('Duplicate repository in GLAB_TEAM_PRODUCTION_ENTRIES');
    entries.set(key, entry);
  }
  return entries;
}

export function runnerOrigin(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url && value.replace(/\/$/, '') === url.origin && (url.protocol === 'https:'
    || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) return url.origin;
  throw new Error('Invalid GLAB_TEAM_PRODUCTION_RUNNER_ORIGIN');
}
