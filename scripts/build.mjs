import {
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
const ROOT_NOTICE_FILES = ['LICENSE', 'NOTICE.md'];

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
  const { verify = false, pruneRetired = false, silent = false } = options;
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
      log(
        `verified dist/ inventory: ${expectedFiles.length} allowlisted file(s) (${languages.length} current, ${retainedCount} retained prior pack(s))`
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
  await buildRegistry(ROOT, { verify, pruneRetired });
}
