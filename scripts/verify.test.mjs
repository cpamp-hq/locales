import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  FROZEN_V1_CONTRACT_RULES,
  ROOT,
  assertCompatibleBaselineUpgrade,
  canonicalLocale,
  extractPlaceholders,
  flattenStrings,
  readJson,
  sha256,
  validateCatalogDocument,
  validateLanguagePackDocument,
  validateMessageContractDocument,
  validateRichMessageValue,
  validateTranslationsAgainstBaseline,
  writeFilesTransactionally,
} from './lib.mjs';
import { buildRegistry } from './build.mjs';
import { validateRepository } from './validate.mjs';

async function createTempRepoFixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cpamp-locales-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await mkdir(path.join(dir, 'contract'), { recursive: true });
  await mkdir(path.join(dir, 'source'), { recursive: true });
  await mkdir(path.join(dir, 'locales', 'ru'), { recursive: true });

  await copyFile(path.join(ROOT, 'LICENSE'), path.join(dir, 'LICENSE'));
  await copyFile(path.join(ROOT, 'NOTICE.md'), path.join(dir, 'NOTICE.md'));

  const sourceEn = {
    common: {
      save: 'Save',
      greeting: 'Hello {{name}}',
      single_ph: 'Count: {count}',
    },
    database_maintenance: {
      query_index_count_one: '{{count}} index',
      query_index_count_other: '{{count}} indexes',
    },
    oauth_model_alias: {
      delete_alias_confirm: 'Delete alias <code>{{alias}}</code>?',
      delete_link_confirm: 'Delete link <code>{{link}}</code>?',
    },
  };
  const contract = {
    ...FROZEN_V1_CONTRACT_RULES,
    pluralFamilies: ['database_maintenance.query_index_count'],
  };
  const status = {
    status: 'active',
    messageContractVersion: 1,
    publishable: true,
    upstream: {
      repository: 'cpamp-hq/cpamp',
      ref: 'd004803476f5ef2e9de6b201b81d978f5cbdc2c8',
    },
  };
  const manifest = {
    schemaVersion: 1,
    locale: 'ru',
    nativeName: 'Русский',
    direction: 'ltr',
    status: 'community',
    publishable: true,
    messageContractVersion: 1,
    provenance: {
      repository: 'cpamp-hq/cpamp',
      ref: 'd004803476f5ef2e9de6b201b81d978f5cbdc2c8',
      path: 'apps/web/src/i18n/locales/ru.json',
      license: 'MIT',
    },
  };
  const translationsV1 = {
    common: {
      save: 'Сохранить',
      greeting: 'Привет, {{name}}',
      single_ph: 'Количество: {count}',
    },
    database_maintenance: {
      query_index_count_one: '{{count}} индекс',
      query_index_count_few: '{{count}} индекса',
      query_index_count_many: '{{count}} индексов',
      query_index_count_other: '{{count}} индекса',
    },
    oauth_model_alias: {
      delete_alias_confirm: 'Удалить псевдоним <code>{{alias}}</code>?',
      delete_link_confirm: 'Удалить связь <code>{{link}}</code>?',
    },
  };

  await writeFile(path.join(dir, 'source', 'en.json'), JSON.stringify(sourceEn, null, 2) + '\n');
  await writeFile(
    path.join(dir, 'contract', 'message-contract-v1.json'),
    JSON.stringify(contract, null, 2) + '\n'
  );
  await writeFile(
    path.join(dir, 'contract', 'status.json'),
    JSON.stringify(status, null, 2) + '\n'
  );
  await writeFile(
    path.join(dir, 'locales', 'ru', 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );
  await writeFile(
    path.join(dir, 'locales', 'ru', 'translations.json'),
    JSON.stringify(translationsV1, null, 2) + '\n'
  );

  return { dir, sourceEn, contract, translationsV1 };
}

test('two-release retention keeps release A pack downloadable and hash-verified after release B', async (t) => {
  const { dir, translationsV1 } = await createTempRepoFixture(t);

  // Release A
  const buildA = await buildRegistry(dir, { silent: true });
  const entryA = buildA.catalog.languages.find((l) => l.locale === 'ru');
  assert.ok(entryA);
  const bytesA = await readFile(path.join(dir, 'dist', entryA.artifact));
  assert.equal(sha256(bytesA), entryA.sha256);

  // Verify MIT notice files are published in dist/
  const distLicense = await readFile(path.join(dir, 'dist', 'LICENSE'), 'utf8');
  const distNotice = await readFile(path.join(dir, 'dist', 'NOTICE.md'), 'utf8');
  assert.ok(distLicense.includes('MIT License'));
  assert.ok(distNotice.includes('MIT License'));

  // Release B (wording update)
  const translationsV2 = structuredClone(translationsV1);
  translationsV2.common.save = 'Сохранить изменения';
  await writeFile(
    path.join(dir, 'locales', 'ru', 'translations.json'),
    JSON.stringify(translationsV2, null, 2) + '\n'
  );

  const buildB = await buildRegistry(dir, { silent: true });
  const entryB = buildB.catalog.languages.find((l) => l.locale === 'ru');
  assert.ok(entryB);
  assert.notEqual(entryB.sha256, entryA.sha256);
  assert.equal(buildB.retainedCount, 1);

  // Release A's content-addressed artifact MUST still exist and verify byte-for-byte
  const retainedBytesA = await readFile(path.join(dir, 'dist', entryA.artifact));
  assert.equal(Buffer.compare(retainedBytesA, bytesA), 0);
  assert.equal(sha256(retainedBytesA), entryA.sha256);

  // Release B's artifact is also present and valid
  const bytesB = await readFile(path.join(dir, 'dist', entryB.artifact));
  assert.equal(sha256(bytesB), entryB.sha256);

  // Strict verify mode passes with both A (retained) and B (current)
  const verified = await buildRegistry(dir, { verify: true, silent: true });
  assert.equal(verified.retainedCount, 1);

  // Explicit --prune-retired removes release A and keeps release B
  const pruned = await buildRegistry(dir, { pruneRetired: true, silent: true });
  assert.equal(pruned.retainedCount, 0);
  await assert.rejects(() => readFile(path.join(dir, 'dist', entryA.artifact)));
  assert.equal(sha256(await readFile(path.join(dir, 'dist', entryB.artifact))), entryB.sha256);
});

test('dist verification rejects stray files, ignored files, tampered packs, and symlinks', async (t) => {
  const { dir } = await createTempRepoFixture(t);
  const { catalog } = await buildRegistry(dir, { silent: true });
  const entry = catalog.languages[0];

  // Stray root file
  await writeFile(path.join(dir, 'dist', 'unexpected.txt'), 'stray');
  await assert.rejects(() => buildRegistry(dir, { verify: true, silent: true }), /inventory mismatch/);
  await rm(path.join(dir, 'dist', 'unexpected.txt'));

  // Symlink inside dist/
  await symlink(path.join(dir, 'LICENSE'), path.join(dir, 'dist', 'link.txt'));
  await assert.rejects(() => buildRegistry(dir, { verify: true, silent: true }), /symlink is forbidden/);
  await rm(path.join(dir, 'dist', 'link.txt'));

  // Tampered pack bytes
  const packPath = path.join(dir, 'dist', entry.artifact);
  const original = await readFile(packPath);
  await writeFile(packPath, Buffer.concat([original, Buffer.from(' ')]));
  await assert.rejects(() => buildRegistry(dir, { verify: true, silent: true }), /differs from deterministic build/);
});

test('v1 runtime gate rejects messageContractVersion 2 and descriptor drift', async (t) => {
  const { dir, sourceEn, contract } = await createTempRepoFixture(t);
  const enFlat = flattenStrings(sourceEn);

  // Reject v2 contract descriptor
  assert.throws(
    () => validateMessageContractDocument({ ...contract, messageContractVersion: 2 }, enFlat),
    /unsupported messageContractVersion 2/
  );

  // Reject weakened allowedRichTags
  assert.throws(
    () => validateMessageContractDocument({ ...contract, allowedRichTags: ['code', 'script'] }, enFlat),
    /allowedRichTags drifted/
  );

  // Reject v2 in catalog
  assert.throws(
    () =>
      validateCatalogDocument({
        schemaVersion: 1,
        messageContractVersion: 2,
        sourceRevision: 'sha256:' + 'a'.repeat(64),
        languages: [],
      }),
    /catalog messageContractVersion must be 1 or null/
  );

  // Reject v2 in status.json
  await writeFile(
    path.join(dir, 'contract', 'status.json'),
    JSON.stringify({ status: 'active', messageContractVersion: 2, publishable: true }, null, 2)
  );
  await assert.rejects(() => validateRepository(dir, { silent: true }), /requires messageContractVersion=1/);
});

test('same-version breaking baseline placeholder or shape changes are rejected', async (t) => {
  const { sourceEn, contract } = await createTempRepoFixture(t);
  const currentFlat = flattenStrings(sourceEn);

  // Additive key is compatible
  const additiveEn = structuredClone(sourceEn);
  additiveEn.common.new_label = 'New label';
  assert.doesNotThrow(() =>
    assertCompatibleBaselineUpgrade(currentFlat, contract, flattenStrings(additiveEn), contract)
  );

  // Changing placeholder under v1 is rejected
  const brokenPlaceholderEn = structuredClone(sourceEn);
  brokenPlaceholderEn.common.greeting = 'Hello {{username}}';
  assert.throws(
    () =>
      assertCompatibleBaselineUpgrade(
        currentFlat,
        contract,
        flattenStrings(brokenPlaceholderEn),
        contract
      ),
    /breaking v1 placeholder change/
  );

  // Turning a string key into an object under v1 is rejected
  const brokenShapeEn = structuredClone(sourceEn);
  brokenShapeEn.common.save = { label: 'Save' };
  assert.throws(
    () =>
      assertCompatibleBaselineUpgrade(
        currentFlat,
        contract,
        flattenStrings(brokenShapeEn),
        contract
      ),
    /breaking v1 (baseline change|namespace object)/
  );

  // Turning an existing namespace object into a string leaf under v1 is rejected
  const collapsedNsEn = structuredClone(sourceEn);
  collapsedNsEn.common = 'Collapsed';
  assert.throws(
    () =>
      assertCompatibleBaselineUpgrade(
        currentFlat,
        contract,
        flattenStrings(collapsedNsEn),
        contract
      ),
    /breaking v1 string leaf at frozen namespace path "common"/
  );

  // Introducing a brand-new namespace object under v1 is rejected (breaks pinned v1 clients)
  const newNamespaceEn = structuredClone(sourceEn);
  newNamespaceEn.brand_new_feature = { title: 'New feature' };
  assert.throws(
    () =>
      assertCompatibleBaselineUpgrade(
        currentFlat,
        contract,
        flattenStrings(newNamespaceEn),
        contract
      ),
    /breaking v1 namespace object/
  );
  assert.throws(
    () => validateMessageContractDocument(contract, flattenStrings(newNamespaceEn)),
    /breaking v1 namespace object/
  );
});
test('validator enforces strict Language Pack v1 negative cases', async () => {
  const contract = await readJson(path.join(ROOT, 'contract', 'message-contract-v1.json'));
  const enFlat = flattenStrings(await readJson(path.join(ROOT, 'source', 'en.json')));

  assert.throws(
    () => validateTranslationsAgainstBaseline('ja', enFlat, { common: { 'a.b': 'x' } }, contract),
    /dotted translation key/
  );
  assert.throws(
    () =>
      validateTranslationsAgainstBaseline(
        'ja',
        enFlat,
        JSON.parse('{"__proto__":{"x":"y"}}'),
        contract
      ),
    /dangerous key/
  );
  assert.throws(
    () => validateTranslationsAgainstBaseline('ja', enFlat, { common: { save: ['a'] } }, contract),
    /array-valued message/
  );
  assert.throws(
    () =>
      validateTranslationsAgainstBaseline(
        'ja',
        enFlat,
        { unknown_namespace: { key: 'val' } },
        contract
      ),
    /outside frozen v1 client namespace paths/
  );
  assert.throws(
    () =>
      validateTranslationsAgainstBaseline(
        'ja',
        enFlat,
        { fullweb: { upgrade_wizard: { a: 'b' } } },
        contract
      ),
    /reserved Full Web module namespace/
  );
  assert.throws(
    () =>
      validateRichMessageValue(
        'oauth_model_alias.delete_alias_confirm',
        '<code class="x">a</code>',
        ['code'],
        ['code']
      ),
    /malformed, numeric, or attributed tag/
  );
  assert.throws(
    () =>
      validateRichMessageValue(
        'oauth_model_alias.delete_alias_confirm',
        '<0>a</0>',
        ['code'],
        ['code']
      ),
    /malformed, numeric, or attributed tag/
  );
  assert.throws(() => canonicalLocale('cimode'), /reserved locale/);
  assert.throws(
    () =>
      validateLanguagePackDocument(
        {
          schemaVersion: 1,
          messageContractVersion: 1,
          locale: 'ja',
          nativeName: '日本語',
          direction: 'ltr',
          translations: {},
        },
        enFlat,
        contract,
        2 * 1024 * 1024 + 1
      ),
    /exceeds 2097152 bytes/
  );
  assert.deepEqual(extractPlaceholders('Hello {{name}} and {count}'), {
    double: ['name'],
    single: ['count'],
  });
});

test('base-ref retention check rejects deleting previous catalog pack and gates retired pruning on contract/pruned-packs.json', async (t) => {
  const { dir, translationsV1 } = await createTempRepoFixture(t);
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');

  git('init');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');

  // Release A committed as base
  const buildA = await buildRegistry(dir, { silent: true });
  const entryA = buildA.catalog.languages[0];
  git('add', '.');
  git('commit', '-m', 'release A');

  // Release B updates translations
  const translationsV2 = structuredClone(translationsV1);
  translationsV2.common.save = 'Сохранить изменения';
  await writeFile(
    path.join(dir, 'locales', 'ru', 'translations.json'),
    JSON.stringify(translationsV2, null, 2) + '\n'
  );
  const buildB = await buildRegistry(dir, { silent: true });
  const entryB = buildB.catalog.languages[0];
  assert.notEqual(entryB.sha256, entryA.sha256);

  // Retaining A alongside B passes verify --base-ref HEAD
  await buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true });

  // Deleting A while HEAD's catalog still references A MUST fail verify --base-ref HEAD
  await rm(path.join(dir, 'dist', entryA.artifact));
  await assert.rejects(
    () => buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true }),
    /retention violation: dist\/packs\/ru\/.*was deleted/
  );

  // Listing active base catalog pack A in contract/pruned-packs.json MUST still fail
  await writeFile(
    path.join(dir, 'contract', 'pruned-packs.json'),
    JSON.stringify([entryA.artifact], null, 2) + '\n'
  );
  await assert.rejects(
    () => buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true }),
    /cannot prune active pack/
  );
  await rm(path.join(dir, 'contract', 'pruned-packs.json'));

  // Restore A via git checkout, commit release B (retaining A + B)
  git('checkout', 'HEAD', '--', `dist/${entryA.artifact}`);
  await buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true });
  git('add', '.');
  git('commit', '-m', 'release B');

  // Now in Release C, HEAD's catalog points to B (so A is an older retired pack).
  // Deleting A without listing it in contract/pruned-packs.json fails:
  await rm(path.join(dir, 'dist', entryA.artifact));
  await assert.rejects(
    () => buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true }),
    /not listed in contract\/pruned-packs\.json/
  );

  // Explicitly authorizing A in contract/pruned-packs.json allows pruning A when checking only HEAD (B):
  await writeFile(
    path.join(dir, 'contract', 'pruned-packs.json'),
    JSON.stringify([entryA.artifact], null, 2) + '\n'
  );
  await buildRegistry(dir, { verify: true, baseRef: 'HEAD', silent: true });

  // If release B was skipped on Pages and release A (HEAD~1) is still live, multi-base retention MUST reject pruning A:
  const shaA = git('rev-parse', 'HEAD~1').trim();
  await assert.rejects(
    () => buildRegistry(dir, { verify: true, baseRefs: ['HEAD', shaA], silent: true }),
    /cannot prune active pack/
  );
});
test('writeFilesTransactionally rolls back all updated files when a later rename fails', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cpamp-locales-tx-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const f1 = path.join(dir, 'en.json');
  const f2 = path.join(dir, 'contract.json');
  const f3 = path.join(dir, 'status.json');

  await writeFile(f1, '{"v":1}\n');
  await writeFile(f2, '{"c":1}\n');
  await writeFile(f3, '{"ref":"old"}\n');

  let calls = 0;
  const failingRename = async (src, dst) => {
    calls += 1;
    if (calls === 3) {
      throw new Error('injected failure on third rename');
    }
    return rename(src, dst);
  };

  await assert.rejects(
    () =>
      writeFilesTransactionally(
        [
          { target: f1, content: '{"v":2}\n' },
          { target: f2, content: '{"c":2}\n' },
          { target: f3, content: '{"ref":"new"}\n' },
        ],
        { renameFn: failingRename }
      ),
    /injected failure on third rename/
  );

  // All three files must remain at their original contents
  assert.equal(await readFile(f1, 'utf8'), '{"v":1}\n');
  assert.equal(await readFile(f2, 'utf8'), '{"c":1}\n');
  assert.equal(await readFile(f3, 'utf8'), '{"ref":"old"}\n');
});

test('two-step deletion then reuse of a frozen v1 namespace as a string leaf is rejected', async (t) => {
  const { sourceEn, contract } = await createTempRepoFixture(t);
  // Even when `language_manager` is absent from sourceEn (as after an earlier deletion),
  // reusing `language_manager` as a string leaf breaks pinned v1 clients.
  const reusedInSource = structuredClone(sourceEn);
  reusedInSource.language_manager = 'Language Manager';
  assert.throws(
    () => validateMessageContractDocument(contract, flattenStrings(reusedInSource)),
    /breaking v1 string leaf at frozen namespace path "language_manager"/
  );

  assert.throws(
    () =>
      validateTranslationsAgainstBaseline(
        'ru',
        flattenStrings(sourceEn),
        { language_manager: 'Менеджер языков' },
        contract
      ),
    /string value is forbidden where frozen v1 client defines a namespace object: language_manager/
  );
});

test('live catalog URL retention check protects actual served catalog and fails closed on errors', async (t) => {
  const { dir, translationsV1 } = await createTempRepoFixture(t);
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
  git('init');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');

  // Release A is actually served live on Pages
  const buildA = await buildRegistry(dir, { silent: true });
  const liveCatalogBytes = await readFile(path.join(dir, 'dist', 'catalog.json'));
  const entryA = buildA.catalog.languages[0];
  git('add', '.');
  git('commit', '-m', 'release A');

  // Release B updates translations and commits to Git (suppose Pages deploy for B was skipped)
  const translationsV2 = structuredClone(translationsV1);
  translationsV2.common.save = 'Сохранить изменения';
  await writeFile(
    path.join(dir, 'locales', 'ru', 'translations.json'),
    JSON.stringify(translationsV2, null, 2) + '\n'
  );
  await buildRegistry(dir, { silent: true });
  git('add', '.');
  git('commit', '-m', 'release B');

  const liveUrl = 'https://cpamp-hq.github.io/locales/catalog.json';
  const mockOkFetch = async () =>
    new Response(liveCatalogBytes, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  // Retaining A alongside B passes live catalog check
  await buildRegistry(dir, {
    verify: true,
    baseRef: 'HEAD',
    liveCatalogUrl: liveUrl,
    fetchFn: mockOkFetch,
    silent: true,
  });

  // Release C tries to prune A (even listed in contract/pruned-packs.json): MUST FAIL because live catalog still serves A!
  await rm(path.join(dir, 'dist', entryA.artifact));
  await writeFile(
    path.join(dir, 'contract', 'pruned-packs.json'),
    JSON.stringify([entryA.artifact], null, 2) + '\n'
  );
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        baseRef: 'HEAD',
        liveCatalogUrl: liveUrl,
        fetchFn: mockOkFetch,
        silent: true,
      }),
    /cannot prune live pack/
  );

  // Restore A and remove pruned-packs.json, then verify fail-closed error paths
  await rm(path.join(dir, 'contract', 'pruned-packs.json'));
  git('checkout', 'HEAD', '--', `dist/${entryA.artifact}`);

  // HTTP 500 fails closed
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        liveCatalogUrl: liveUrl,
        fetchFn: async () => new Response('error', { status: 500 }),
        silent: true,
      }),
    /HTTP 500/
  );

  // Network failure fails closed
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        liveCatalogUrl: liveUrl,
        fetchFn: async () => {
          throw new Error('network down');
        },
        silent: true,
      }),
    /network down/
  );

  // HTTP 404 fails closed unless allowMissingLiveCatalog is explicitly set
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        liveCatalogUrl: liveUrl,
        fetchFn: async () => new Response('not found', { status: 404 }),
        silent: true,
      }),
    /HTTP 404/
  );
  await buildRegistry(dir, {
    verify: true,
    liveCatalogUrl: liveUrl,
    allowMissingLiveCatalog: true,
    fetchFn: async () => new Response('not found', { status: 404 }),
    silent: true,
  });

  // Malformed JSON or invalid schema fails closed
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        liveCatalogUrl: liveUrl,
        fetchFn: async () => new Response('{"bad":true}', { status: 200 }),
        silent: true,
      }),
    /unexpected catalog property/
  );

  // Non-HTTPS URL fails closed
  await assert.rejects(
    () =>
      buildRegistry(dir, {
        verify: true,
        liveCatalogUrl: 'http://cpamp-hq.github.io/locales/catalog.json',
        fetchFn: mockOkFetch,
        silent: true,
      }),
    /must use HTTPS/
  );
});
