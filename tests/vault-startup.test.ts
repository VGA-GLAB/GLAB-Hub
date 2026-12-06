import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { requireInjectedEnvironment } from '../startup/environment.ts';
import contract from '../contracts/injected-environment.contract.ts';

const complete = {
  CERNERE_BASE_URL: 'https://auth.example.test',
  CERNERE_FRONTEND_URL: 'https://login.example.test',
  CERNERE_PROJECT_KEY: 'glab',
  CERNERE_PROJECT_CLIENT_ID: 'test-client',
  CERNERE_PROJECT_CLIENT_SECRET: 'test-secret-not-for-logs',
  CORPUS_PUBLIC_URL: 'https://hub.example.test',
  CORPUS_TOKEN_MODE: 'cernere-service-delegation',
  CORPUS_DELEGATION_AUDIENCES: '{}',
  GLAB_DATABASE_URL: 'postgresql://test:test@localhost/test',
};

test('Ex injection is sufficient and is not mutated', () => {
  const env = Object.freeze({ ...complete });
  assert.equal(requireInjectedEnvironment(env), undefined);
  assert.equal(contract.post(undefined, env), true);
});

test('malformed or ambiguous administrator audiences fail before runtime without exposing values', () => {
  for (const value of ['[]', '{"bibliotheca":"https://bb.example.test","bibliotheca":"https://other.example.test"}',
    '{"bibliotheca":"https://user:private@example.test/path"}', '{"bibliotheca":"https://bb.example.test/"}']) {
    assert.throws(() => requireInjectedEnvironment({ ...complete, CORPUS_DELEGATION_AUDIENCES: value }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /^CORPUS_DELEGATION_AUDIENCES /);
      assert.ok(!error.message.includes('private'));
      assert.ok(!error.message.includes('example.test'));
      return true;
    });
  }
});

test('each missing or blank required value fails without exposing other values', () => {
  for (const name of Object.keys(complete)) {
    for (const value of [undefined, '', ' \t ']) {
      const env = { ...complete, [name]: value };
      assert.throws(() => requireInjectedEnvironment(env), (error: unknown) => {
        assert.equal(contract.postThrow(error, env), true);
        assert.equal((error as Error).message, `Missing Excubitor-injected environment: ${name}`);
        return true;
      });
    }
  }
});

test('all missing keys are reported even when legacy credentials are present', () => {
  assert.throws(() => requireInjectedEnvironment({ INFISICAL_CLIENT_SECRET: 'legacy-secret' }), {
    message: `Missing Excubitor-injected environment: ${Object.keys(complete).join(', ')}`,
  });
});

test('launch configuration uses injected env and bypasses standalone secret bootstrap', () => {
  const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  // 事前コンパイルした JS だけで起動する (tsx の監視・実行時変換を常駐させない、neco 2026-10-12)。
  assert.equal(pkg.scripts.dev, undefined);
  assert.equal(pkg.scripts.start, 'node dist/server.js');
  assert.equal(Object.keys(pkg.scripts).some((key) => key.startsWith('env:')), false);
  assert.doesNotMatch(JSON.stringify(pkg.scripts), /env-file|dotenv|env-cli/);
  const launcher = read('server.ts');
  assert.match(launcher, /import\('\.\/corpus\/server\/index\.ts'\)/);
  assert.doesNotMatch(launcher, /import\('\.\/corpus\/server\/bootstrap\.ts'\)/);
  // Corpus は import だけでは listen しない (Corpus spec/feature/host-cleanup.md)。起動口を呼んで cleanup を保持する。
  assert.match(launcher, /const \{ startCorpus \} = await import\('\.\/corpus\/server\/index\.ts'\)/);
  // The host must install the membership gate and MCP policy when starting Corpus.
  assert.match(launcher, /import \{ memberAccessPolicy \} from '\.\/plugins\/access\/policy\.ts'/);
  assert.match(launcher, /import \{ glabMcpPolicy \} from '\.\/plugins\/access\/mcp-policy\.ts'/);
  assert.match(launcher, /import \{ createGlabPublicRoutes \} from '\.\/plugins\/public-routes\.ts'/);
  assert.match(launcher, /await startCorpus\(\{\s*operationPolicy:\s*glabOperationPolicy,\s*accessPolicy:\s*memberAccessPolicy,\s*mcpPolicy:\s*glabMcpPolicy,\s*publicReadRoutes:\s*db => createGlabPublicRoutes\(db, resolve\(ROOT, 'public\/legal'\), resolve\(ROOT, 'public\/client'\)\),?\s*\}\)/);
  // The public router retains quests while adding the fixed legal document routes.
  const publicRoutes = read('plugins/public-routes.ts');
  assert.match(publicRoutes, /router\.route\('\/', createPublicLegalRoutes\(legalDirectory\)\)/);
  assert.match(publicRoutes, /router\.route\('\/', createPublicQuestRoutes\(db\)\)/);
  assert.match(launcher, /await closeCorpus\(\);\s*await close\(\);/);
  assert.ok(launcher.indexOf('requireInjectedEnvironment(process.env)') < launcher.indexOf('await initializeEventStore'));
  assert.match(launcher, /installLogging\(\)/);
  const catalog = read('excubitor.catalog.yaml');
  assert.match(catalog, /^\s+command: node dist\/server\.js\s*$/m);
  assert.match(catalog, /^\s+build_command: npm run build\s*$/m);
  assert.match(catalog, /^\s+allow_hot_reload: false\s*$/m);
  for (const file of ['env-cli.config.ts', '.env.example']) {
    assert.equal(existsSync(new URL(`../${file}`, import.meta.url)), false);
  }
});
