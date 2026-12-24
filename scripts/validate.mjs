import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LANGUAGE_PACK_SCHEMA_VERSION,
  MAX_PACK_BYTES,
  ROOT,
  SUPPORTED_MESSAGE_CONTRACT_VERSION,
  assertCompatibleBaselineUpgrade,
  computeCoverage,
  countLegacyArrays,
  flattenStrings,
  isPlainObject,
  localeDirectories,
  readJson,
  stableJson,
  validateLanguagePackDocument,
  validateManifestDocument,
  validateMessageContractDocument,
} from './lib.mjs';

const exists = async (file) => access(file).then(() => true, () => false);

function readGitJsonAtRef(rootDir, gitRef, repoRelativePath) {
  try {
    const raw = execFileSync('git', ['show', `${gitRef}:${repoRelativePath}`], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(raw);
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

export async function validateRepository(rootDir = ROOT, options = {}) {
  const { silent = false, baseRef = null } = options;
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  const status = await readJson(path.join(rootDir, 'contract', 'status.json'));
  if (!isPlainObject(status) || !['pending-i18n-a', 'active'].includes(status.status)) {
    throw new Error('contract/status.json status must be "pending-i18n-a" or "active"');
  }
  if (typeof status.publishable !== 'boolean') {
    throw new Error('contract/status.json publishable must be a boolean');
  }
  if (status.status === 'active') {
    if (!status.publishable) {
      throw new Error('contract/status.json active contract must set publishable: true');
    }
    if (status.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION) {
      throw new Error(
        `contract/status.json active contract requires messageContractVersion=${SUPPORTED_MESSAGE_CONTRACT_VERSION} (got ${String(status.messageContractVersion)})`
      );
    }
  } else if (status.publishable || status.messageContractVersion !== null) {
    throw new Error(
      'contract/status.json pending contract must set publishable: false and messageContractVersion: null'
    );
  }

  let activeSource = null;
  let activeContract = null;
  if (status.status === 'active') {
    const sourceFile = path.join(rootDir, 'source', 'en.json');
    const contractFile = path.join(
      rootDir,
      'contract',
      `message-contract-v${status.messageContractVersion}.json`
    );
    if (!(await exists(sourceFile))) throw new Error('source/en.json is missing while contract is active');
    if (!(await exists(contractFile))) {
      throw new Error(`contract/message-contract-v${status.messageContractVersion}.json is missing`);
    }
    activeContract = await readJson(contractFile);
    activeSource = flattenStrings(await readJson(sourceFile), activeContract.limits);
    validateMessageContractDocument(activeContract, activeSource);
    if (activeContract.messageContractVersion !== status.messageContractVersion) {
      throw new Error('contract/status.json messageContractVersion does not match contract file');
    }

    if (baseRef) {
      const baseEnglish = readGitJsonAtRef(rootDir, baseRef, 'source/en.json');
      const baseContract = readGitJsonAtRef(
        rootDir,
        baseRef,
        `contract/message-contract-v${status.messageContractVersion}.json`
      );
      if (baseEnglish && baseContract) {
        const baseSource = flattenStrings(baseEnglish, baseContract.limits);
        assertCompatibleBaselineUpgrade(baseSource, baseContract, activeSource, activeContract);
        log(`baseline compatibility check passed against ${baseRef}`);
      } else {
        log(`baseline compatibility check skipped (${baseRef} has no active v${status.messageContractVersion} baseline yet)`);
      }
    }
  }

  const dirs = await localeDirectories(rootDir);
  let publishableCount = 0;

  for (const dir of dirs) {
    const base = path.join(rootDir, 'locales', dir);
    const manifest = await readJson(path.join(base, 'manifest.json'));
    validateManifestDocument(manifest, dir);

    if (!manifest.publishable) {
      const legacyFile = path.join(base, 'legacy.json');
      if (!(await exists(legacyFile))) {
        throw new Error(`${dir}: non-publishable legacy seed requires legacy.json`);
      }
      const legacy = await readJson(legacyFile);
      if (!isPlainObject(legacy)) throw new Error(`${dir}: legacy root must be object`);
      log(`legacy seed ${dir}: preservation only; arrays=${countLegacyArrays(legacy)}`);
      continue;
    }

    publishableCount += 1;
    if (status.status !== 'active' || !activeSource || !activeContract) {
      throw new Error(`${dir}: publishable locale requires an active message contract`);
    }
    if (manifest.status !== 'community') {
      throw new Error(`${dir}: publishable locale must use status=community`);
    }
    if (manifest.messageContractVersion !== status.messageContractVersion) {
      throw new Error(
        `${dir}: manifest messageContractVersion (${manifest.messageContractVersion}) must match active contract (${status.messageContractVersion})`
      );
    }
    if (manifest.direction !== 'ltr') {
      throw new Error(`${dir}: RTL is not production-supported yet`);
    }

    const translationsFile = path.join(base, 'translations.json');
    if (!(await exists(translationsFile))) throw new Error(`${dir}: translations.json required`);

    const translations = await readJson(translationsFile);
    const pack = {
      schemaVersion: LANGUAGE_PACK_SCHEMA_VERSION,
      messageContractVersion: manifest.messageContractVersion,
      locale: manifest.locale,
      nativeName: manifest.nativeName,
      direction: manifest.direction,
      translations,
    };
    const packBody = stableJson(pack) + '\n';
    const packBytes = Buffer.byteLength(packBody, 'utf8');
    const maxPackBytes = activeContract.limits?.maxPackBytes ?? MAX_PACK_BYTES;
    const flattened = validateLanguagePackDocument(pack, activeSource, activeContract, packBytes);
    if (packBytes > maxPackBytes) {
      throw new Error(`${dir}: wrapped language pack (${packBytes} bytes) exceeds ${maxPackBytes} bytes`);
    }

    const coverage = computeCoverage(activeSource, flattened.messages);
    const covered = [...activeSource.keys()].filter((key) => flattened.messages.has(key)).length;
    log(
      `publishable ${dir}: ${flattened.messages.size} messages, exact-key coverage ${covered}/${activeSource.size} (${(coverage * 100).toFixed(2)}%), artifact ${packBytes} bytes`
    );
  }

  if (publishableCount > 0 && status.status !== 'active') {
    throw new Error('publishable locales exist while message contract is inactive');
  }

  log(`validation complete: ${dirs.length} locale directories, ${publishableCount} publishable`);
  return { dirs, publishableCount, status, activeSource, activeContract };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf('--base-ref');
  const baseRef = baseIdx >= 0 ? args[baseIdx + 1]?.trim() || null : null;
  await validateRepository(ROOT, { baseRef });
}
