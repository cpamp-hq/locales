import { createHash } from 'node:crypto';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LANGUAGE_PACK_SCHEMA_VERSION = 1;
export const SUPPORTED_MESSAGE_CONTRACT_VERSION = 1;
export const BUILTIN_LOCALES = new Set(['zh-CN', 'en']);
export const RESERVED_LOCALE_IDS = new Set(['cimode']);
export const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
export const MIN_LOCALE_LENGTH = 2;
export const MAX_LOCALE_LENGTH = 64;
export const MAX_PACK_BYTES = 2 * 1024 * 1024;
export const MAX_CATALOG_BYTES = 1024 * 1024;
export const MAX_CATALOG_LANGUAGES = 500;
export const MAX_DEPTH = 8;
export const MAX_MESSAGES = 20_000;

export const FROZEN_V1_CONTRACT_RULES = Object.freeze({
  schemaVersion: LANGUAGE_PACK_SCHEMA_VERSION,
  messageContractVersion: SUPPORTED_MESSAGE_CONTRACT_VERSION,
  limits: Object.freeze({
    maxPackBytes: MAX_PACK_BYTES,
    maxPackBytesScope: 'artifact',
    maxDepth: MAX_DEPTH,
    maxMessages: MAX_MESSAGES,
  }),
  forbiddenKeys: Object.freeze(['__proto__', 'prototype', 'constructor']),
  keyRules: Object.freeze({
    forbidDottedKeys: true,
  }),
  placeholderRules: Object.freeze({
    doubleBrace: true,
    singleBrace: true,
    validatePluralVariantPlaceholders: true,
  }),
  allowedRichTags: Object.freeze(['code']),
  richTagRules: Object.freeze({
    pairedOnly: true,
    forbidAttributes: true,
    forbidSelfClosing: true,
    forbidNumericTags: true,
  }),
  richMessages: Object.freeze({
    'oauth_model_alias.delete_alias_confirm': Object.freeze({
      components: Object.freeze(['code']),
    }),
    'oauth_model_alias.delete_link_confirm': Object.freeze({
      components: Object.freeze(['code']),
    }),
  }),
});

/**
 * Frozen set of object namespace paths present in the shipped CPAMP v1 client
 * English baseline (`cpamp-hq/cpamp@d004803476f5ef2e9de6b201b81d978f5cbdc2c8`).
 * Existing CPAMP v1 clients reject any Language Pack containing an object path
 * outside their bundled English `sourceParentPaths`, so v1 updates may add
 * string leaves under these existing namespaces but cannot introduce new
 * namespace objects without a coordinated contract version migration.
 */
export const FROZEN_V1_CLIENT_NAMESPACE_PATHS = Object.freeze([
  'accountPolicy',
  'account_actions',
  'accounts',
  'ai_providers',
  'antigravity_quota',
  'antigravity_subscription',
  'api_keys',
  'app_footer_license',
  'auth_files',
  'auth_login',
  'auto_login',
  'basic_settings',
  'bootstrap_discovery',
  'bootstrap_journey',
  'claude_quota',
  'claude_reset',
  'codex_quota',
  'codex_reauth',
  'common',
  'config_management',
  'config_management.diff',
  'config_management.manager',
  'config_management.tabs',
  'config_management.visual',
  'config_management.visual.api_keys',
  'config_management.visual.common',
  'config_management.visual.payload_rules',
  'config_management.visual.sections',
  'config_management.visual.sections.auth',
  'config_management.visual.sections.headers',
  'config_management.visual.sections.network',
  'config_management.visual.sections.payload',
  'config_management.visual.sections.quota',
  'config_management.visual.sections.remote',
  'config_management.visual.sections.server',
  'config_management.visual.sections.streaming',
  'config_management.visual.sections.system',
  'config_management.visual.sections.tls',
  'config_management.visual.validation',
  'configuration_reference',
  'configuration_workspace',
  'connection',
  'console_shell',
  'console_workspace',
  'cpa_updates',
  'cpa_updates.failures',
  'cpa_updates.flow',
  'dashboard',
  'database_maintenance',
  'footer',
  'fresh_access_info',
  'fresh_adopt',
  'fresh_adopt.blockers',
  'fresh_adopt.copy',
  'fresh_adopt.reasons',
  'fresh_adopt.resources',
  'fresh_artifact',
  'fresh_bootstrap',
  'fresh_external',
  'fresh_key_workspace',
  'fullweb',
  'header',
  'kimi_quota',
  'language',
  'language_manager',
  'login',
  'logs',
  'manager_updates',
  'model_prices',
  'monitoring',
  'monitoring.drilldown_chip',
  'nav',
  'notification',
  'oauth_excluded',
  'oauth_model_alias',
  'plans',
  'plans.antigravity',
  'plans.claude',
  'plans.codex',
  'plans.codex.business_premium_5x',
  'plans.codex.business_usage_based',
  'plans.codex.edu',
  'plans.codex.edu_plus',
  'plans.codex.edu_pro',
  'plans.codex.enterprise_automation',
  'plans.codex.enterprise_usage_based',
  'plugin_management',
  'plugin_resource',
  'plugin_store',
  'runtime_status',
  'service_health',
  'sidebar',
  'siwc',
  'stats',
  'status_bar',
  'system_info',
  'theme',
  'title',
  'upgrade_entry',
  'upgrade_wizard',
  'upgrade_wizard.execution',
  'upgrade_wizard.main',
  'usage_analytics',
  'usage_analytics.client_category',
  'usage_maintenance',
  'usage_service_errors',
  'usage_stats',
  'usage_time_range',
  'vertex_import',
  'visual_effects',
  'xai_quota',
]);
export const FROZEN_V1_CLIENT_NAMESPACE_SET = new Set(FROZEN_V1_CLIENT_NAMESPACE_PATHS);

export const FULLWEB_MODULE_NAMESPACES = [
  'app_footer_license',
  'bootstrap_discovery',
  'bootstrap_journey',
  'configuration_reference',
  'configuration_workspace',
  'console_shell',
  'console_workspace',
  'fresh_access_info',
  'fresh_adopt',
  'fresh_artifact',
  'fresh_bootstrap',
  'fresh_external',
  'fresh_key_workspace',
  'upgrade_entry',
  'upgrade_wizard',
];

export const PLURAL_SUFFIXES = ['_zero', '_one', '_two', '_few', '_many', '_other'];
const RUNTIME_PLURAL_SUFFIX_RE = /(?:_ordinal)?_(?:zero|one|two|few|many|other)$/;
const RICH_TAG_TOKEN_RE = /<[/!?A-Za-z][^<>]*>|<\/?[0-9]+(?:\s[^<>]*|\/)?>/g;
const STRICT_PAIRED_TAG_RE = /^<(\/)?([A-Za-z][A-Za-z0-9_-]*)>$/;
const UNCLOSED_TAG_RE = /<[/!?A-Za-z]|<\/?[0-9]+(?:\s|$)/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const SOURCE_REVISION_RE = /^sha256:[a-f0-9]{64}$/;
const CATALOG_ARTIFACT_RE = /^packs\/([^/]+)\/([a-f0-9]{64})\.json$/;

const MANIFEST_KEYS = new Set([
  'schemaVersion',
  'locale',
  'nativeName',
  'direction',
  'status',
  'publishable',
  'messageContractVersion',
  'provenance',
]);
const PROVENANCE_KEYS = new Set(['repository', 'ref', 'path', 'license']);
const PACK_TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'messageContractVersion',
  'locale',
  'nativeName',
  'direction',
  'translations',
]);
const CATALOG_TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'messageContractVersion',
  'sourceRevision',
  'languages',
]);
const CATALOG_ENTRY_KEYS = new Set([
  'locale',
  'nativeName',
  'direction',
  'coverage',
  'messageContractVersion',
  'sourceRevision',
  'artifact',
  'sha256',
  'size',
]);

export const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isReservedLocale(locale) {
  return typeof locale === 'string' && RESERVED_LOCALE_IDS.has(locale.trim().toLowerCase());
}

export function canonicalLocale(locale) {
  if (typeof locale !== 'string') throw new Error(`invalid locale: ${String(locale)}`);
  const trimmed = locale.trim();
  if (trimmed.length < MIN_LOCALE_LENGTH || trimmed.length > MAX_LOCALE_LENGTH) {
    throw new Error(`invalid locale length: ${locale}`);
  }
  if (isReservedLocale(trimmed)) {
    throw new Error(`reserved locale is forbidden: ${locale}`);
  }
  const values = Intl.getCanonicalLocales(trimmed);
  if (
    values.length !== 1 ||
    values[0].length < MIN_LOCALE_LENGTH ||
    values[0].length > MAX_LOCALE_LENGTH
  ) {
    throw new Error(`invalid locale: ${locale}`);
  }
  return values[0];
}

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.getOwnPropertyNames(value).sort()) {
      if (DANGEROUS_KEYS.has(key)) {
        throw new Error(`dangerous key is forbidden during canonical serialization: ${key}`);
      }
      out[key] = stable(value[key]);
    }
    return out;
  }
  return value;
}

export const stableJson = (value) => JSON.stringify(stable(value));
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function flattenTranslationTree(value, options = {}) {
  const maxDepthLimit = options.maxDepth ?? MAX_DEPTH;
  const maxMessagesLimit = options.maxMessages ?? MAX_MESSAGES;
  if (!isPlainObject(value)) {
    throw new Error('translations root must be a plain object');
  }
  const messages = new Map();
  const objectPaths = new Set();
  let maxDepth = 0;

  const walk = (node, keyPath, depth) => {
    if (depth > maxDepth) maxDepth = depth;
    if (depth > maxDepthLimit) {
      throw new Error(`translation depth exceeds ${maxDepthLimit}: ${keyPath || '<root>'}`);
    }
    for (const key of Object.getOwnPropertyNames(node)) {
      const next = keyPath ? `${keyPath}.${key}` : key;
      if (DANGEROUS_KEYS.has(key)) {
        throw new Error(`dangerous key is forbidden: ${next}`);
      }
      if (key.length === 0) {
        throw new Error(`empty translation key is forbidden at ${keyPath || '<root>'}`);
      }
      if (key.includes('.')) {
        throw new Error(`dotted translation key is forbidden: ${next}`);
      }
      const child = node[key];
      if (typeof child === 'string') {
        if (messages.has(next)) {
          throw new Error(`duplicate translation key path is forbidden: ${next}`);
        }
        if (messages.size >= maxMessagesLimit) {
          throw new Error(`message count exceeds ${maxMessagesLimit}`);
        }
        messages.set(next, child);
      } else if (Array.isArray(child)) {
        throw new Error(`array-valued message is forbidden: ${next}`);
      } else if (isPlainObject(child)) {
        objectPaths.add(next);
        walk(child, next, depth + 1);
      } else {
        throw new Error(`Language Pack v1 allows only object/string values: ${next} (${typeof child})`);
      }
    }
  };

  walk(value, '', 1);
  return { messages, objectPaths, maxDepth };
}

export function flattenStrings(value, options = {}) {
  return flattenTranslationTree(value, options).messages;
}

export function collectParentObjectPaths(messages) {
  const parents = new Set();
  for (const key of messages.keys()) {
    let idx = key.indexOf('.');
    while (idx !== -1) {
      parents.add(key.slice(0, idx));
      idx = key.indexOf('.', idx + 1);
    }
  }
  return parents;
}

export function extractPlaceholders(message) {
  const doubleVars = new Set();
  for (const match of message.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
    const name = match[1].split(',')[0].trim();
    if (name) doubleVars.add(name);
  }
  const withoutDouble = message.replace(/\{\{[^{}]*?\}\}/g, '');
  const singleVars = new Set();
  for (const match of withoutDouble.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
    singleVars.add(match[1]);
  }
  return {
    double: [...doubleVars].sort(),
    single: [...singleVars].sort(),
  };
}

const sameArray = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function extractEnglishPluralFamilies(sourceMessages) {
  const families = [];
  for (const key of sourceMessages.keys()) {
    if (key.endsWith('_one')) {
      const base = key.slice(0, -4);
      if (sourceMessages.has(`${base}_other`)) {
        families.push(base);
      }
    }
  }
  return families.sort();
}

export function validateRichMessageValue(key, message, allowedComponents, globalAllowedTags) {
  const allowed = new Set(allowedComponents ?? []);
  const globalAllowed = new Set(globalAllowedTags ?? allowedComponents ?? []);
  const stack = [];

  for (const match of message.matchAll(RICH_TAG_TOKEN_RE)) {
    const raw = match[0];
    const parsed = STRICT_PAIRED_TAG_RE.exec(raw);
    if (!parsed) {
      throw new Error(`rich message ${key} contains malformed, numeric, or attributed tag: ${raw}`);
    }
    const isClosing = parsed[1] === '/';
    const tagName = parsed[2];
    if (!globalAllowed.has(tagName) || !allowed.has(tagName)) {
      throw new Error(`rich component <${tagName}> is not allowed at ${key}`);
    }
    if (isClosing) {
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error(`unbalanced rich component </${tagName}> at ${key}`);
      }
    } else {
      stack.push(tagName);
    }
  }

  const stripped = message.replace(RICH_TAG_TOKEN_RE, '');
  if (UNCLOSED_TAG_RE.test(stripped)) {
    throw new Error(`rich message ${key} contains unclosed tag syntax`);
  }
  if (stack.length > 0) {
    throw new Error(`unbalanced rich component <${stack[0]}> at ${key}`);
  }
}

export function validateMessageContractDocument(contract, sourceMessages) {
  if (!isPlainObject(contract)) throw new Error('message contract must be a plain object');
  const frozen = FROZEN_V1_CONTRACT_RULES;
  if (contract.schemaVersion !== frozen.schemaVersion) {
    throw new Error(`message contract schemaVersion must be ${frozen.schemaVersion}`);
  }
  if (contract.messageContractVersion !== frozen.messageContractVersion) {
    throw new Error(
      `unsupported messageContractVersion ${String(contract.messageContractVersion)}; CPAMP v1 runtime requires ${frozen.messageContractVersion}`
    );
  }

  if (stableJson(contract.limits) !== stableJson(frozen.limits)) {
    throw new Error('message contract limits drifted from frozen v1 runtime contract');
  }
  if (!Array.isArray(contract.forbiddenKeys) || !sameArray(contract.forbiddenKeys, frozen.forbiddenKeys)) {
    throw new Error('message contract forbiddenKeys drifted from frozen v1 runtime contract');
  }
  if (stableJson(contract.keyRules) !== stableJson(frozen.keyRules)) {
    throw new Error('message contract keyRules drifted from frozen v1 runtime contract');
  }
  if (stableJson(contract.placeholderRules) !== stableJson(frozen.placeholderRules)) {
    throw new Error('message contract placeholderRules drifted from frozen v1 runtime contract');
  }
  if (!Array.isArray(contract.allowedRichTags) || !sameArray(contract.allowedRichTags, frozen.allowedRichTags)) {
    throw new Error('message contract allowedRichTags drifted from frozen v1 runtime contract');
  }
  if (stableJson(contract.richTagRules) !== stableJson(frozen.richTagRules)) {
    throw new Error('message contract richTagRules drifted from frozen v1 runtime contract');
  }
  if (stableJson(contract.richMessages) !== stableJson(frozen.richMessages)) {
    throw new Error('message contract richMessages drifted from frozen v1 runtime contract');
  }

  for (const [key, spec] of Object.entries(contract.richMessages)) {
    const sourceMessage = sourceMessages.get(key);
    if (sourceMessage === undefined) {
      throw new Error(`rich message key missing from English baseline: ${key}`);
    }
    validateRichMessageValue(key, sourceMessage, spec.components, contract.allowedRichTags);
  }

  const expectedPlurals = extractEnglishPluralFamilies(sourceMessages);
  if (!Array.isArray(contract.pluralFamilies) || !sameArray(contract.pluralFamilies, expectedPlurals)) {
    throw new Error(
      `message contract pluralFamilies mismatch with source/en.json: contract=[${contract.pluralFamilies}] source=[${expectedPlurals}]`
    );
  }

  const sourceParents = collectParentObjectPaths(sourceMessages);
  for (const parentPath of sourceParents) {
    if (!FROZEN_V1_CLIENT_NAMESPACE_SET.has(parentPath)) {
      throw new Error(
        `breaking v1 namespace object "${parentPath}" in source/en.json is unknown to frozen CPAMP v1 clients; coordinated contract version migration required`
      );
    }
  }
  for (const key of sourceMessages.keys()) {
    if (FROZEN_V1_CLIENT_NAMESPACE_SET.has(key)) {
      throw new Error(
        `breaking v1 string leaf at frozen namespace path "${key}" in source/en.json; coordinated contract version migration required`
      );
    }
  }
}

export function assertCompatibleBaselineUpgrade(
  currentSourceMessages,
  currentContract,
  nextSourceMessages,
  nextContract
) {
  validateMessageContractDocument(nextContract, nextSourceMessages);

  const currentParents = collectParentObjectPaths(currentSourceMessages);
  const nextParents = collectParentObjectPaths(nextSourceMessages);

  for (const parentPath of nextParents) {
    if (!currentParents.has(parentPath) || !FROZEN_V1_CLIENT_NAMESPACE_SET.has(parentPath)) {
      throw new Error(
        `breaking v1 namespace addition at ${parentPath}: existing v1 clients reject object paths absent from their bundled English baseline; coordinated contract version migration required`
      );
    }
  }

  for (const [key, currentMessage] of currentSourceMessages.entries()) {
    if (nextParents.has(key)) {
      throw new Error(
        `breaking v1 baseline change at ${key}: string message became namespace object; coordinated contract version migration required`
      );
    }
    const nextMessage = nextSourceMessages.get(key);
    if (nextMessage === undefined) continue;
    const prevPh = extractPlaceholders(currentMessage);
    const nextPh = extractPlaceholders(nextMessage);
    if (!sameArray(prevPh.double, nextPh.double) || !sameArray(prevPh.single, nextPh.single)) {
      throw new Error(
        `breaking v1 placeholder change at ${key}: previous={{${prevPh.double.join(',')}}}|{${prevPh.single.join(',')}} next={{${nextPh.double.join(',')}}}|{${nextPh.single.join(',')}}; coordinated contract version migration required`
      );
    }
  }

  for (const parentPath of currentParents) {
    if (nextSourceMessages.has(parentPath)) {
      throw new Error(
        `breaking v1 baseline change at ${parentPath}: namespace object became string leaf; coordinated contract version migration required`
      );
    }
  }

  const nextPluralSet = new Set(nextContract.pluralFamilies ?? []);
  for (const family of currentContract?.pluralFamilies ?? []) {
    if (!nextPluralSet.has(family)) {
      throw new Error(
        `breaking v1 plural family removal at ${family}; coordinated contract version migration required`
      );
    }
  }
}

export function validateLanguagePackDocument(pack, sourceMessages, contract, rawByteLength) {
  const maxPackBytes = contract?.limits?.maxPackBytes ?? MAX_PACK_BYTES;
  if (typeof rawByteLength === 'number' && rawByteLength > maxPackBytes) {
    throw new Error(`language pack (${rawByteLength} bytes) exceeds ${maxPackBytes} bytes`);
  }
  if (!isPlainObject(pack)) {
    throw new Error('language pack root must be a plain object');
  }
  for (const key of Object.getOwnPropertyNames(pack)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`dangerous top-level pack key is forbidden: ${key}`);
    if (!PACK_TOP_LEVEL_KEYS.has(key)) throw new Error(`unexpected top-level pack property: ${key}`);
  }
  if (pack.schemaVersion !== LANGUAGE_PACK_SCHEMA_VERSION) {
    throw new Error(`pack schemaVersion must be ${LANGUAGE_PACK_SCHEMA_VERSION}`);
  }
  if (pack.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION) {
    throw new Error(
      `pack messageContractVersion must be ${SUPPORTED_MESSAGE_CONTRACT_VERSION} (got ${String(pack.messageContractVersion)})`
    );
  }
  const canonical = canonicalLocale(pack.locale);
  if (canonical !== pack.locale) throw new Error(`pack locale must be canonical (${canonical})`);
  if (BUILTIN_LOCALES.has(canonical)) {
    throw new Error(`built-in locale "${canonical}" cannot be provided as an external pack`);
  }
  if (
    typeof pack.nativeName !== 'string' ||
    !pack.nativeName.trim() ||
    pack.nativeName.length > 128 ||
    pack.nativeName !== pack.nativeName.trim()
  ) {
    throw new Error('pack nativeName must be a trimmed non-empty string up to 128 characters');
  }
  if (!['ltr', 'rtl'].includes(pack.direction)) {
    throw new Error('pack direction must be "ltr" or "rtl"');
  }
  return validateTranslationsAgainstBaseline(pack.locale, sourceMessages, pack.translations, contract);
}

export function validateTranslationsAgainstBaseline(locale, sourceMessages, targetRoot, contract) {
  const canonical = canonicalLocale(locale);
  if (canonical !== locale) {
    throw new Error(`locale must be canonical (${canonical})`);
  }
  const limits = contract?.limits ?? {
    maxDepth: MAX_DEPTH,
    maxMessages: MAX_MESSAGES,
  };
  const flattened = flattenTranslationTree(targetRoot, limits);
  const target = flattened.messages;
  const pluralFamilies = contract?.pluralFamilies ?? extractEnglishPluralFamilies(sourceMessages);
  const pluralBaseSet = new Set(pluralFamilies);
  const pluralVariantSet = new Set();
  for (const base of pluralFamilies) {
    for (const suffix of PLURAL_SUFFIXES) {
      pluralVariantSet.add(`${base}${suffix}`);
    }
  }
  const reservedFullWebPrefixes = FULLWEB_MODULE_NAMESPACES.map((ns) => `fullweb.${ns}`);
  const isReservedFullWebPath = (keyPath) =>
    reservedFullWebPrefixes.some((prefix) => keyPath === prefix || keyPath.startsWith(`${prefix}.`));
  const sourceParentPaths = collectParentObjectPaths(sourceMessages);

  for (const objectPath of flattened.objectPaths) {
    if (sourceMessages.has(objectPath)) {
      throw new Error(`object value is forbidden where English defines a string message: ${objectPath}`);
    }
    if (pluralBaseSet.has(objectPath) || pluralVariantSet.has(objectPath)) {
      throw new Error(`object value is forbidden at plural message path: ${objectPath}`);
    }
    if (isReservedFullWebPath(objectPath)) {
      throw new Error(`reserved Full Web module namespace cannot be nested under fullweb: ${objectPath}`);
    }
    if (!sourceParentPaths.has(objectPath) || !FROZEN_V1_CLIENT_NAMESPACE_SET.has(objectPath)) {
      throw new Error(`object value is forbidden outside frozen v1 client namespace paths: ${objectPath}`);
    }
  }

  for (const key of target.keys()) {
    if (sourceParentPaths.has(key) || FROZEN_V1_CLIENT_NAMESPACE_SET.has(key)) {
      throw new Error(`string value is forbidden where frozen v1 client defines a namespace object: ${key}`);
    }
    if (pluralBaseSet.has(key) && !sourceMessages.has(key)) {
      throw new Error(`non-plural string value is forbidden at plural family base: ${key}`);
    }
    if (isReservedFullWebPath(key)) {
      throw new Error(`reserved Full Web module namespace cannot be nested under fullweb: ${key}`);
    }
  }

  const richMessages = contract?.richMessages ?? {};
  const globalAllowedTags = contract?.allowedRichTags ?? [];

  for (const [key, targetMessage] of target.entries()) {
    let sourceKey;
    if (sourceMessages.has(key)) {
      sourceKey = key;
    } else if (RUNTIME_PLURAL_SUFFIX_RE.test(key)) {
      const unsuffixed = key.replace(RUNTIME_PLURAL_SUFFIX_RE, '');
      if (sourceMessages.has(unsuffixed)) {
        sourceKey = unsuffixed;
      } else if (pluralBaseSet.has(unsuffixed) && sourceMessages.has(`${unsuffixed}_other`)) {
        sourceKey = `${unsuffixed}_other`;
      }
    }
    if (sourceKey === undefined) continue;

    const sourceMessage = sourceMessages.get(sourceKey);
    if (sourceMessage !== undefined) {
      const expected = extractPlaceholders(sourceMessage);
      const actual = extractPlaceholders(targetMessage);
      if (!sameArray(expected.double, actual.double) || !sameArray(expected.single, actual.single)) {
        throw new Error(
          `interpolation mismatch at ${key}: source={{${expected.double.join(',')}}}|{${expected.single.join(',')}} target={{${actual.double.join(',')}}}|{${actual.single.join(',')}}`
        );
      }
    }

    if (Object.prototype.hasOwnProperty.call(richMessages, sourceKey)) {
      validateRichMessageValue(
        key,
        targetMessage,
        richMessages[sourceKey].components,
        globalAllowedTags
      );
    }
  }

  const intlCandidates = canonical === 'en' ? 'en' : [canonical, 'en'];
  const requiredCategories = new Intl.PluralRules(intlCandidates).resolvedOptions().pluralCategories;
  for (const base of pluralFamilies) {
    const targetHasAny = PLURAL_SUFFIXES.some((suffix) => target.has(`${base}${suffix}`));
    if (!targetHasAny) continue;
    for (const category of requiredCategories) {
      if (!target.has(`${base}_${category}`)) {
        throw new Error(`plural family ${base} is partial for ${canonical}; missing _${category}`);
      }
    }
  }

  return flattened;
}

export function computeCoverage(sourceMessages, targetMessages) {
  if (sourceMessages.size === 0) return 0;
  let covered = 0;
  for (const key of sourceMessages.keys()) {
    if (targetMessages.has(key)) covered += 1;
  }
  return Number((covered / sourceMessages.size).toFixed(6));
}

export function validateManifestDocument(manifest, dir) {
  if (!isPlainObject(manifest)) throw new Error(`${dir}: manifest must be a plain object`);
  for (const key of Object.getOwnPropertyNames(manifest)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`${dir}: manifest contains dangerous key ${key}`);
    if (!MANIFEST_KEYS.has(key)) throw new Error(`${dir}: manifest contains unexpected key ${key}`);
  }
  if (manifest.schemaVersion !== LANGUAGE_PACK_SCHEMA_VERSION) {
    throw new Error(`${dir}: manifest schemaVersion must be ${LANGUAGE_PACK_SCHEMA_VERSION}`);
  }
  const canonical = canonicalLocale(manifest.locale);
  if (canonical !== manifest.locale) throw new Error(`${dir}: locale must be canonical (${canonical})`);
  if (manifest.locale !== dir) throw new Error(`${dir}: directory and manifest locale differ`);
  if (BUILTIN_LOCALES.has(manifest.locale)) throw new Error(`${dir}: built-in locale cannot be Community`);
  if (
    typeof manifest.nativeName !== 'string' ||
    !manifest.nativeName.trim() ||
    manifest.nativeName.length > 128 ||
    manifest.nativeName !== manifest.nativeName.trim()
  ) {
    throw new Error(`${dir}: nativeName must be a trimmed non-empty string up to 128 characters`);
  }
  if (!['ltr', 'rtl'].includes(manifest.direction)) throw new Error(`${dir}: invalid direction`);
  if (!['legacy-seed', 'community'].includes(manifest.status)) throw new Error(`${dir}: invalid status`);
  if (typeof manifest.publishable !== 'boolean') throw new Error(`${dir}: publishable must be boolean`);
  if (
    manifest.messageContractVersion !== undefined &&
    manifest.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION
  ) {
    throw new Error(`${dir}: messageContractVersion must be ${SUPPORTED_MESSAGE_CONTRACT_VERSION}`);
  }
  if (!isPlainObject(manifest.provenance)) throw new Error(`${dir}: provenance must be an object`);
  for (const key of Object.getOwnPropertyNames(manifest.provenance)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`${dir}: provenance contains dangerous key ${key}`);
    if (!PROVENANCE_KEYS.has(key)) throw new Error(`${dir}: provenance contains unexpected key ${key}`);
  }
  for (const field of PROVENANCE_KEYS) {
    if (typeof manifest.provenance[field] !== 'string' || !manifest.provenance[field].trim()) {
      throw new Error(`${dir}: provenance.${field} must be a non-empty string`);
    }
  }
}

export function validateCatalogDocument(catalog, maxPackBytes = MAX_PACK_BYTES) {
  if (!isPlainObject(catalog)) throw new Error('catalog root must be a plain object');
  for (const key of Object.getOwnPropertyNames(catalog)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`dangerous catalog key is forbidden: ${key}`);
    if (!CATALOG_TOP_LEVEL_KEYS.has(key)) throw new Error(`unexpected catalog property: ${key}`);
  }
  if (catalog.schemaVersion !== LANGUAGE_PACK_SCHEMA_VERSION) {
    throw new Error(`catalog schemaVersion must be ${LANGUAGE_PACK_SCHEMA_VERSION}`);
  }
  if (
    catalog.messageContractVersion !== null &&
    catalog.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION
  ) {
    throw new Error(
      `catalog messageContractVersion must be ${SUPPORTED_MESSAGE_CONTRACT_VERSION} or null`
    );
  }
  if (
    catalog.sourceRevision !== null &&
    (typeof catalog.sourceRevision !== 'string' || !SOURCE_REVISION_RE.test(catalog.sourceRevision))
  ) {
    throw new Error('catalog sourceRevision must match sha256:<64 hex> or be null');
  }
  if (!Array.isArray(catalog.languages) || catalog.languages.length > MAX_CATALOG_LANGUAGES) {
    throw new Error(`catalog languages must be an array of at most ${MAX_CATALOG_LANGUAGES} items`);
  }

  const seenLocales = new Set();
  for (let i = 0; i < catalog.languages.length; i += 1) {
    const entry = catalog.languages[i];
    const prefix = `catalog.languages[${i}]`;
    if (!isPlainObject(entry)) throw new Error(`${prefix} must be a plain object`);
    for (const key of Object.getOwnPropertyNames(entry)) {
      if (DANGEROUS_KEYS.has(key)) throw new Error(`${prefix} contains dangerous key: ${key}`);
      if (!CATALOG_ENTRY_KEYS.has(key)) throw new Error(`${prefix} contains unexpected property: ${key}`);
    }
    const canonical = canonicalLocale(entry.locale);
    if (canonical !== entry.locale) throw new Error(`${prefix}.locale must be canonical (${canonical})`);
    if (BUILTIN_LOCALES.has(canonical)) throw new Error(`${prefix}.locale cannot override built-in locale`);
    if (seenLocales.has(canonical)) throw new Error(`${prefix}.locale "${canonical}" is duplicated`);
    seenLocales.add(canonical);

    if (
      typeof entry.nativeName !== 'string' ||
      !entry.nativeName.trim() ||
      entry.nativeName.length > 128 ||
      entry.nativeName !== entry.nativeName.trim()
    ) {
      throw new Error(`${prefix}.nativeName is invalid`);
    }
    if (!['ltr', 'rtl'].includes(entry.direction)) throw new Error(`${prefix}.direction is invalid`);
    if (
      typeof entry.coverage !== 'number' ||
      !Number.isFinite(entry.coverage) ||
      entry.coverage < 0 ||
      entry.coverage > 1
    ) {
      throw new Error(`${prefix}.coverage is invalid`);
    }
    if (entry.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION) {
      throw new Error(
        `${prefix}.messageContractVersion must be ${SUPPORTED_MESSAGE_CONTRACT_VERSION}`
      );
    }
    if (typeof entry.sourceRevision !== 'string' || !SOURCE_REVISION_RE.test(entry.sourceRevision)) {
      throw new Error(`${prefix}.sourceRevision is invalid`);
    }
    if (typeof entry.sha256 !== 'string' || !SHA256_HEX_RE.test(entry.sha256)) {
      throw new Error(`${prefix}.sha256 is invalid`);
    }
    if (!Number.isInteger(entry.size) || entry.size < 1 || entry.size > maxPackBytes) {
      throw new Error(`${prefix}.size must be between 1 and ${maxPackBytes}`);
    }
    const match = typeof entry.artifact === 'string' ? CATALOG_ARTIFACT_RE.exec(entry.artifact) : null;
    if (!match) throw new Error(`${prefix}.artifact must match packs/<locale>/<sha256>.json`);
    const [, artifactLocale, artifactSha] = match;
    if (
      artifactLocale === '.' ||
      artifactLocale === '..' ||
      artifactLocale.includes('\\') ||
      artifactLocale.includes('%') ||
      artifactLocale !== canonical
    ) {
      throw new Error(`${prefix}.artifact locale segment mismatch`);
    }
    if (artifactSha !== entry.sha256) {
      throw new Error(`${prefix}.artifact digest does not match sha256`);
    }
  }
}

export async function localeDirectories(rootDir = ROOT) {
  const entries = await readdir(path.join(rootDir, 'locales'), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

export function countLegacyArrays(value) {
  let arrays = 0;
  const walk = (node) => {
    if (Array.isArray(node)) {
      arrays += 1;
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(walk);
    }
  };
  walk(value);
  return arrays;
}

export async function writeFilesTransactionally(entries, options = {}) {
  const renameFn = options.renameFn ?? rename;
  const staged = [];
  const backups = [];
  const completed = [];
  const stamp = `${process.pid}-${Date.now()}`;

  try {
    for (let idx = 0; idx < entries.length; idx += 1) {
      const { target, content } = entries[idx];
      const tmp = `${target}.tmp-${stamp}-${idx}`;
      await writeFile(tmp, content);
      staged.push({ tmp, target });
    }

    for (const { target } of staged) {
      try {
        const previous = await readFile(target);
        backups.push({ target, existed: true, previous });
      } catch (error) {
        if (error?.code === 'ENOENT') {
          backups.push({ target, existed: false, previous: null });
        } else {
          throw error;
        }
      }
    }

    for (let idx = 0; idx < staged.length; idx += 1) {
      const { tmp, target } = staged[idx];
      await renameFn(tmp, target);
      completed.push(idx);
    }
  } catch (error) {
    for (let i = completed.length - 1; i >= 0; i -= 1) {
      const idx = completed[i];
      const backup = backups[idx];
      if (!backup) continue;
      try {
        if (backup.existed) {
          const rollbackTmp = `${backup.target}.rollback-${stamp}-${idx}`;
          await writeFile(rollbackTmp, backup.previous);
          await rename(rollbackTmp, backup.target);
        } else {
          await rm(backup.target, { force: true });
        }
      } catch {
        // Best-effort rollback of remaining targets
      }
    }
    for (const { tmp } of staged) {
      await rm(tmp, { force: true }).catch(() => {});
    }
    throw error;
  }
}
