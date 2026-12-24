import { execFileSync } from 'node:child_process';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LANGUAGE_PACK_SCHEMA_VERSION,
  MAX_CATALOG_BYTES,
  MAX_PACK_BYTES,
  ROOT,
  SUPPORTED_MESSAGE_CONTRACT_VERSION,
  computeCoverage,
  flattenStrings,
  localeDirectories,
  readJson,
  sha256,
  stableJson,
  validateCatalogDocument,
  validateLanguagePackDocument,
} from './lib.mjs';
import { validateRepository } from './validate.mjs';

const PACK_FILENAME_RE = /^([a-f0-9]{64})\.json$/;
const PRUNED_PACK_PATH_RE = /^packs\/([^/]+)\/([a-f0-9]{64})\.json$/;
const ROOT_NOTICE_FILES = ['LICENSE', 'NOTICE.md'];
const exists = async (file) => access(file).then(() => true, () => false);

function readGitBytesAtRef(rootDir, gitRef, repoRelativePath) {
  try {
    return execFileSync('git', ['show', `${gitRef}:${repoRelativePath}`], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const stderr = String(error?.stderr ?? '');
    if (
      stderr.includes('does not exist') ||
      stderr.includes('exists on disk, but not in') ||
      stderr.includes('Not a valid object name')
    ) {
      return null;
    }
    throw error;
  }
}

function listGitPathsAtRef(rootDir, gitRef, repoSubdir) {
  try {
    const raw = execFileSync('git', ['ls-tree', '-r', '--name-only', gitRef, '--', repoSubdir], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .sort();
  } catch (error) {
    const stderr = String(error?.stderr ?? '');
    if (stderr.includes('Not a valid object name')) {
      return [];
    }
    throw error;
  }
}

async function readPrunedPackAllowlist(rootDir) {
  const filePath = path.join(rootDir, 'contract', 'pruned-packs.json');
  if (!(await exists(filePath))) return new Set();
  const parsed = await readJson(filePath);
  if (!Array.isArray(parsed)) {
    throw new Error('contract/pruned-packs.json must be a JSON array of packs/<locale>/<sha256>.json paths');
  }
  const allowlist = new Set();
  for (const entry of parsed) {
    if (typeof entry !== 'string' || !PRUNED_PACK_PATH_RE.test(entry)) {
      throw new Error(`contract/pruned-packs.json contains invalid pack path: ${String(entry)}`);
    }
    allowlist.add(entry);
  }
  return allowlist;
}

async function enforceBaseRefPackRetention(rootDir, distDir, baseRef, candidateCatalog) {
  const baseCatalogBytes = readGitBytesAtRef(rootDir, baseRef, 'dist/catalog.json');
  const basePackRepoPaths = listGitPathsAtRef(rootDir, baseRef, 'dist/packs');
  const prunedAllowlist = await readPrunedPackAllowlist(rootDir);

  const candidateActiveArtifacts = new Set(
    (candidateCatalog?.languages ?? []).map((entry) => entry.artifact)
  );
  const baseActiveArtifacts = new Set();
  if (baseCatalogBytes) {
    const baseCatalog = JSON.parse(baseCatalogBytes.toString('utf8'));
    for (const entry of baseCatalog?.languages ?? []) {
      if (typeof entry?.artifact === 'string') {
        baseActiveArtifacts.add(entry.artifact);
      }
    }
  }

  for (const activeArtifact of baseActiveArtifacts) {
    if (prunedAllowlist.has(activeArtifact)) {
      throw new Error(
        `contract/pruned-packs.json cannot prune active pack ${activeArtifact} referenced by ${baseRef}:dist/catalog.json`
      );
    }
  }
  for (const activeArtifact of candidateActiveArtifacts) {
    if (prunedAllowlist.has(activeArtifact)) {
      throw new Error(
        `contract/pruned-packs.json cannot list current active pack ${activeArtifact}`
      );
    }
  }

  const requiredPackRelPaths = new Set();
  for (const activeArtifact of baseActiveArtifacts) {
    requiredPackRelPaths.add(activeArtifact);
  }
  for (const repoPath of basePackRepoPaths) {
    if (!repoPath.startsWith('dist/')) continue;
    const relPath = repoPath.slice('dist/'.length);
    if (baseActiveArtifacts.has(relPath) || !prunedAllowlist.has(relPath)) {
      requiredPackRelPaths.add(relPath);
    }
  }

  for (const relPath of [...requiredPackRelPaths].sort()) {
    const baseBytes = readGitBytesAtRef(rootDir, baseRef, `dist/${relPath}`);
    if (!baseBytes) {
      throw new Error(
        `base revision ${baseRef} references dist/${relPath} in catalog.json, but artifact is missing from ${baseRef}`
      );
    }
    const candidatePath = path.join(distDir, ...relPath.split('/'));
    let candidateBytes;
    try {
      candidateBytes = await readFile(candidatePath);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        const reason = baseActiveArtifacts.has(relPath)
          ? `is still referenced by ${baseRef}:dist/catalog.json and must be retained to prevent 404s for open clients`
          : `was present in ${baseRef} and is not listed in contract/pruned-packs.json`;
        throw new Error(`retention violation: dist/${relPath} was deleted (${reason})`);
      }
      throw error;
    }
    if (Buffer.compare(baseBytes, candidateBytes) !== 0) {
      throw new Error(
        `retention violation: immutable artifact dist/${relPath} differs from ${baseRef}`
      );
    }
  }
}

export async function enforceLiveCatalogRetention(
  rootDir,
  distDir,
  liveCatalogUrl,
  { maxPackBytes = MAX_PACK_BYTES, allowMissingLiveCatalog = false, fetchFn = globalThis.fetch } = {}
) {
  let parsedUrl;
  try {
    parsedUrl = new URL(liveCatalogUrl);
  } catch {
    throw new Error(`invalid --live-catalog-url: ${liveCatalogUrl}`);
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`--live-catalog-url must use HTTPS: ${liveCatalogUrl}`);
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch API is unavailable for live catalog retention check');
  }

  let response;
  try {
    response = await fetchFn(parsedUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'cpamp-hq-locales-ci' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`live catalog retention check failed fetching ${liveCatalogUrl}: ${detail}`);
  }

  if (response.status === 404 && allowMissingLiveCatalog) {
    return { checkedCount: 0, missingAllowed: true };
  }
  if (!response.ok) {
    throw new Error(
      `live catalog retention check failed: HTTP ${response.status} from ${liveCatalogUrl}`
    );
  }

  const rawBytes = new Uint8Array(await response.arrayBuffer());
  if (rawBytes.byteLength > MAX_CATALOG_BYTES) {
    throw new Error(
      `live catalog from ${liveCatalogUrl} exceeds ${MAX_CATALOG_BYTES} bytes (${rawBytes.byteLength})`
    );
  }

  let liveCatalog;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
    liveCatalog = JSON.parse(decoded);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`live catalog from ${liveCatalogUrl} is not valid UTF-8 JSON: ${detail}`);
  }

  validateCatalogDocument(liveCatalog, maxPackBytes);
  const prunedAllowlist = await readPrunedPackAllowlist(rootDir);

  for (const entry of liveCatalog.languages) {
    if (prunedAllowlist.has(entry.artifact)) {
      throw new Error(
        `contract/pruned-packs.json cannot prune live pack ${entry.artifact} currently served by ${liveCatalogUrl}`
      );
    }
    const candidatePath = path.join(distDir, ...entry.artifact.split('/'));
    let candidateBytes;
    try {
      candidateBytes = await readFile(candidatePath);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new Error(
          `retention violation: live catalog artifact dist/${entry.artifact} (served by ${liveCatalogUrl}) is missing from candidate dist/`
        );
      }
      throw error;
    }
    if (candidateBytes.byteLength !== entry.size) {
      throw new Error(
        `retention violation: live catalog artifact dist/${entry.artifact} size mismatch (live=${entry.size}, candidate=${candidateBytes.byteLength})`
      );
    }
    const actualDigest = sha256(candidateBytes);
    if (actualDigest !== entry.sha256) {
      throw new Error(
        `retention violation: live catalog artifact dist/${entry.artifact} SHA-256 mismatch (live=${entry.sha256}, candidate=${actualDigest})`
      );
    }
  }

  return { checkedCount: liveCatalog.languages.length, missingAllowed: false };
}

async function listRegularFilesStrict(baseDir, relPrefix = '') {
  const entries = await readdir(baseDir);
  entries.sort();
  const files = [];
  for (const name of entries) {
    const fullPath = path.join(baseDir, name);
    const relPath = relPrefix ? `${relPrefix}/${name}` : name;
    const stat = await lstat(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`symlink is forbidden in dist/: ${relPath}`);
    }
    if (stat.isDirectory()) {
      files.push(...(await listRegularFilesStrict(fullPath, relPath)));
    } else if (stat.isFile()) {
      files.push(relPath);
    } else {
      throw new Error(`unsupported filesystem entry in dist/: ${relPath}`);
    }
  }
  return files;
}

async function collectVerifiedPriorPacks({
  existingPacksDir,
  publishableLocales,
  currentDigests,
  sourceFlat,
  contract,
  maxPackBytes,
}) {
  const retained = new Map();
  let existingStat;
  try {
    existingStat = await lstat(existingPacksDir);
  } catch (error) {
    if (error?.code === 'ENOENT') return retained;
    throw error;
  }
  if (existingStat.isSymbolicLink() || !existingStat.isDirectory()) {
    throw new Error('dist/packs must be a real directory (not a symlink)');
  }

  const localeDirs = (await readdir(existingPacksDir)).sort();
  for (const locale of localeDirs) {
    const localeDir = path.join(existingPacksDir, locale);
    const localeStat = await lstat(localeDir);
    if (localeStat.isSymbolicLink() || !localeStat.isDirectory()) {
      throw new Error(`dist/packs/${locale} must be a real directory`);
    }
    if (!publishableLocales.has(locale)) {
      throw new Error(
        `dist/packs/${locale} does not belong to a publishable locale; run build with --prune-retired to remove retired packs`
      );
    }
    const files = (await readdir(localeDir)).sort();
    for (const fileName of files) {
      const match = PACK_FILENAME_RE.exec(fileName);
      if (!match) {
        throw new Error(`unexpected file in dist/packs/${locale}: ${fileName}`);
      }
      const expectedDigest = match[1];
      if (currentDigests.get(locale) === expectedDigest) continue;

      const filePath = path.join(localeDir, fileName);
      const fileStat = await lstat(filePath);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
        throw new Error(`dist/packs/${locale}/${fileName} must be a regular file`);
      }
      const rawBytes = await readFile(filePath);
      if (rawBytes.byteLength === 0 || rawBytes.byteLength > maxPackBytes) {
        throw new Error(
          `retained pack dist/packs/${locale}/${fileName} has invalid byte size ${rawBytes.byteLength}`
        );
      }
      const actualDigest = sha256(rawBytes);
      if (actualDigest !== expectedDigest) {
        throw new Error(
          `retained pack dist/packs/${locale}/${fileName} failed SHA-256 verification (actual ${actualDigest})`
        );
      }
      const parsed = JSON.parse(rawBytes.toString('utf8'));
      if (parsed.locale !== locale) {
        throw new Error(
          `retained pack dist/packs/${locale}/${fileName} locale mismatch (${parsed.locale})`
        );
      }
      if (parsed.direction !== 'ltr') {
        throw new Error(
          `retained pack dist/packs/${locale}/${fileName} uses unsupported direction (${parsed.direction})`
        );
      }
      validateLanguagePackDocument(parsed, sourceFlat, contract, rawBytes.byteLength);
      retained.set(`packs/${locale}/${fileName}`, rawBytes);
    }
  }
  return retained;
}

async function copyTree(srcDir, dstDir) {
  await mkdir(dstDir, { recursive: true });
  const entries = (await readdir(srcDir)).sort();
  for (const name of entries) {
    const srcPath = path.join(srcDir, name);
    const dstPath = path.join(dstDir, name);
    const stat = await lstat(srcPath);
    if (stat.isDirectory()) {
      await copyTree(srcPath, dstPath);
    } else if (stat.isFile()) {
      await copyFile(srcPath, dstPath);
    }
  }
}

export async function buildRegistry(rootDir = ROOT, options = {}) {
  const {
    verify = false,
    pruneRetired = false,
    baseRef = null,
    baseRefs = null,
    liveCatalogUrl = null,
    allowMissingLiveCatalog = false,
    fetchFn = globalThis.fetch,
    silent = false,
  } = options;
  const effectiveBaseRefs = [
    ...(Array.isArray(baseRefs) ? baseRefs : []),
    ...(baseRef ? [baseRef] : []),
  ].filter((ref, idx, arr) => Boolean(ref) && arr.indexOf(ref) === idx);
  const log = (...args) => {
    if (!silent) console.log(...args);
  };
  await validateRepository(rootDir, { silent });

  const status = await readJson(path.join(rootDir, 'contract', 'status.json'));
  const manifests = [];
  for (const dir of await localeDirectories(rootDir)) {
    const manifest = await readJson(path.join(rootDir, 'locales', dir, 'manifest.json'));
    if (manifest.publishable) manifests.push(manifest);
  }

  let sourceFlat = null;
  let sourceRevision = null;
  let messageContractVersion = null;
  let activeContract = null;
  let maxPackBytes = MAX_PACK_BYTES;

  if (status.status === 'active') {
    activeContract = await readJson(
      path.join(rootDir, 'contract', `message-contract-v${status.messageContractVersion}.json`)
    );
    maxPackBytes = activeContract.limits?.maxPackBytes ?? MAX_PACK_BYTES;
    const source = await readJson(path.join(rootDir, 'source', 'en.json'));
    sourceFlat = flattenStrings(source, activeContract.limits);
    sourceRevision = 'sha256:' + sha256(stableJson(source));
    messageContractVersion = status.messageContractVersion;
  }

  if (manifests.length > 0) {
    const versions = new Set(manifests.map((m) => m.messageContractVersion));
    if (
      versions.size !== 1 ||
      ![...versions].includes(SUPPORTED_MESSAGE_CONTRACT_VERSION) ||
      messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION
    ) {
      throw new Error(
        `Registry build requires all publishable locales and active contract to use messageContractVersion=${SUPPORTED_MESSAGE_CONTRACT_VERSION}`
      );
    }
  }

  const distDir = path.join(rootDir, 'dist');
  const stageDir = await mkdtemp(path.join(os.tmpdir(), 'cpamp-locales-stage-'));

  try {
    for (const noticeFile of ROOT_NOTICE_FILES) {
      await copyFile(path.join(rootDir, noticeFile), path.join(stageDir, noticeFile));
    }

    const languages = [];
    const publishableLocales = new Set();
    const currentDigests = new Map();

    for (const manifest of manifests.sort((a, b) => a.locale.localeCompare(b.locale))) {
      publishableLocales.add(manifest.locale);
      const translations = await readJson(
        path.join(rootDir, 'locales', manifest.locale, 'translations.json')
      );
      const pack = {
        schemaVersion: LANGUAGE_PACK_SCHEMA_VERSION,
        messageContractVersion: manifest.messageContractVersion,
        locale: manifest.locale,
        nativeName: manifest.nativeName,
        direction: manifest.direction,
        translations,
      };
      const body = stableJson(pack) + '\n';
      const size = Buffer.byteLength(body, 'utf8');
      validateLanguagePackDocument(pack, sourceFlat, activeContract, size);

      const digest = sha256(body);
      currentDigests.set(manifest.locale, digest);
      const relative = `packs/${manifest.locale}/${digest}.json`;
      const output = path.join(stageDir, ...relative.split('/'));
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, body);

      const targetFlat = flattenStrings(translations, activeContract?.limits);
      languages.push({
        locale: manifest.locale,
        nativeName: manifest.nativeName,
        direction: manifest.direction,
        coverage: computeCoverage(sourceFlat, targetFlat),
        messageContractVersion: manifest.messageContractVersion,
        sourceRevision,
        artifact: relative,
        sha256: digest,
        size,
      });
    }

    let retainedCount = 0;
    if (!pruneRetired && activeContract && sourceFlat && publishableLocales.size > 0) {
      const retained = await collectVerifiedPriorPacks({
        existingPacksDir: path.join(distDir, 'packs'),
        publishableLocales,
        currentDigests,
        sourceFlat,
        contract: activeContract,
        maxPackBytes,
      });
      for (const [relative, rawBytes] of retained.entries()) {
        const output = path.join(stageDir, ...relative.split('/'));
        await mkdir(path.dirname(output), { recursive: true });
        await writeFile(output, rawBytes);
        retainedCount += 1;
      }
    }

    const catalog = {
      schemaVersion: LANGUAGE_PACK_SCHEMA_VERSION,
      messageContractVersion,
      sourceRevision,
      languages,
    };
    validateCatalogDocument(catalog, maxPackBytes);

    const catalogBody = JSON.stringify(catalog, null, 2) + '\n';
    if (Buffer.byteLength(catalogBody, 'utf8') > MAX_CATALOG_BYTES) {
      throw new Error(`catalog.json exceeds ${MAX_CATALOG_BYTES} bytes`);
    }
    await writeFile(path.join(stageDir, 'catalog.json'), catalogBody);

    if (verify) {
      const expectedFiles = await listRegularFilesStrict(stageDir);
      let actualFiles;
      try {
        const distStat = await lstat(distDir);
        if (distStat.isSymbolicLink() || !distStat.isDirectory()) {
          throw new Error('dist/ must be a real directory');
        }
        actualFiles = await listRegularFilesStrict(distDir);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          throw new Error('dist/ directory is missing; run npm run build');
        }
        throw error;
      }

      const expectedSet = new Set(expectedFiles);
      const actualSet = new Set(actualFiles);
      const missing = expectedFiles.filter((f) => !actualSet.has(f));
      const unexpected = actualFiles.filter((f) => !expectedSet.has(f));
      if (missing.length > 0 || unexpected.length > 0) {
        throw new Error(
          `dist/ inventory mismatch; missing=[${missing.join(', ')}] unexpected=[${unexpected.join(', ')}]`
        );
      }

      for (const relPath of expectedFiles) {
        const expectedBytes = await readFile(path.join(stageDir, relPath));
        const actualBytes = await readFile(path.join(distDir, relPath));
        if (Buffer.compare(expectedBytes, actualBytes) !== 0) {
          throw new Error(`dist/${relPath} differs from deterministic build output; run npm run build`);
        }
      }
      for (const ref of effectiveBaseRefs) {
        await enforceBaseRefPackRetention(rootDir, distDir, ref, catalog);
      }
      if (liveCatalogUrl) {
        await enforceLiveCatalogRetention(rootDir, distDir, liveCatalogUrl, {
          maxPackBytes,
          allowMissingLiveCatalog,
          fetchFn,
        });
      }
      const retentionNotes = [
        ...(effectiveBaseRefs.length > 0 ? [`git=[${effectiveBaseRefs.join(', ')}]`] : []),
        ...(liveCatalogUrl ? [`live=${liveCatalogUrl}`] : []),
      ];
      log(
        `verified dist/ inventory: ${expectedFiles.length} allowlisted file(s) (${languages.length} current, ${retainedCount} retained prior pack(s))${retentionNotes.length > 0 ? `; retention verified against ${retentionNotes.join(' ')}` : ''}`
      );
      return { catalog, expectedFiles, retainedCount };
    }
    await rm(distDir, { recursive: true, force: true });
    await copyTree(stageDir, distDir);
    log(
      `built Registry catalog with ${languages.length} publishable locale(s) (${retainedCount} retained prior pack(s))`
    );
    return { catalog, retainedCount };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const verify = args.includes('--verify');
  const pruneRetired = args.includes('--prune-retired');
  const allowMissingLiveCatalog = args.includes('--allow-missing-live-catalog');
  const baseRefs = [];
  let liveCatalogUrl = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--base-ref' && args[i + 1]?.trim()) {
      baseRefs.push(args[i + 1].trim());
      i += 1;
    } else if (args[i] === '--live-catalog-url' && args[i + 1]?.trim()) {
      liveCatalogUrl = args[i + 1].trim();
      i += 1;
    }
  }
  await buildRegistry(ROOT, {
    verify,
    pruneRetired,
    baseRefs,
    liveCatalogUrl,
    allowMissingLiveCatalog,
  });
}
