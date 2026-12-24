import { access, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ROOT,
  SUPPORTED_MESSAGE_CONTRACT_VERSION,
  assertCompatibleBaselineUpgrade,
  countLegacyArrays,
  flattenStrings,
  readJson,
  sha256,
  stableJson,
  validateMessageContractDocument,
} from './lib.mjs';

const exists = async (file) => access(file).then(() => true, () => false);
const COMMIT_SHA_RE = /^[a-f0-9]{40}$/;

const args = process.argv.slice(2);
const i = args.indexOf('--ref');
const requestedRef = i >= 0 ? args[i + 1]?.trim() : null;
if (!requestedRef) {
  console.error('usage: node scripts/sync-upstream.mjs --ref <explicit CPAMP tag/commit/ref>');
  process.exit(2);
}

const status = await readJson(path.join(ROOT, 'contract', 'status.json'));
const repository = status?.upstream?.repository || 'cpamp-hq/cpamp';
const contractVersion = status?.messageContractVersion ?? SUPPORTED_MESSAGE_CONTRACT_VERSION;
if (contractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION) {
  throw new Error(
    `active messageContractVersion (${contractVersion}) is not supported; expected ${SUPPORTED_MESSAGE_CONTRACT_VERSION}`
  );
}
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';

function buildHeaders(accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': 'cpamp-hq-locales-sync',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function resolveUpstreamCommitSha(ref) {
  const api = new URL(
    `https://api.github.com/repos/${repository}/commits/${encodeURIComponent(ref)}`
  );
  const response = await fetch(api, { headers: buildHeaders('application/vnd.github.sha') });
  if (!response.ok) {
    throw new Error(`failed to resolve upstream ref "${ref}": HTTP ${response.status}`);
  }
  const sha = (await response.text()).trim();
  if (!COMMIT_SHA_RE.test(sha)) {
    throw new Error(`unexpected commit SHA returned for ref "${ref}": ${sha}`);
  }
  return sha;
}

async function fetchUpstreamJsonAtSha(repoPath, commitSha) {
  const api = new URL(`https://api.github.com/repos/${repository}/contents/${repoPath}`);
  api.searchParams.set('ref', commitSha);
  const response = await fetch(api, { headers: buildHeaders() });
  if (!response.ok) {
    throw new Error(`upstream fetch failed for ${repoPath}@${commitSha}: HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (!payload.content || payload.encoding !== 'base64') {
    throw new Error(`unexpected GitHub contents response for ${repoPath}`);
  }
  const raw = Buffer.from(payload.content.replace(/\n/g, ''), 'base64').toString('utf8');
  return JSON.parse(raw);
}

async function writeFilesAtomically(entries) {
  const staged = [];
  try {
    for (const { target, content } of entries) {
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(tmp, content);
      staged.push({ tmp, target });
    }
    for (const { tmp, target } of staged) {
      await rename(tmp, target);
    }
  } catch (error) {
    for (const { tmp } of staged) {
      await rm(tmp, { force: true }).catch(() => {});
    }
    throw error;
  }
}

const resolvedSha = await resolveUpstreamCommitSha(requestedRef);
const parsedEnglish = await fetchUpstreamJsonAtSha('apps/web/src/i18n/locales/en.json', resolvedSha);
const arrays = countLegacyArrays(parsedEnglish);
if (arrays > 0) {
  throw new Error(
    `upstream English still contains ${arrays} array-valued message(s); I18N-A is not complete`
  );
}

const parsedContract = await fetchUpstreamJsonAtSha(
  `apps/web/src/i18n/message-contract-v${contractVersion}.json`,
  resolvedSha
);
if (parsedContract.messageContractVersion !== SUPPORTED_MESSAGE_CONTRACT_VERSION) {
  throw new Error(
    `upstream messageContractVersion (${parsedContract.messageContractVersion}) differs from supported contract (${SUPPORTED_MESSAGE_CONTRACT_VERSION}); coordinated migration required`
  );
}

const nextSourceMessages = flattenStrings(parsedEnglish, parsedContract.limits);
validateMessageContractDocument(parsedContract, nextSourceMessages);

const sourcePath = path.join(ROOT, 'source', 'en.json');
const contractPath = path.join(ROOT, 'contract', `message-contract-v${contractVersion}.json`);
const statusPath = path.join(ROOT, 'contract', 'status.json');

if ((await exists(sourcePath)) && (await exists(contractPath))) {
  const currentContract = await readJson(contractPath);
  const currentSource = flattenStrings(await readJson(sourcePath), currentContract.limits);
  assertCompatibleBaselineUpgrade(currentSource, currentContract, nextSourceMessages, parsedContract);
}

const nextStatus = {
  ...status,
  upstream: {
    ...(status.upstream ?? {}),
    repository,
    ref: resolvedSha,
  },
};

await writeFilesAtomically([
  { target: sourcePath, content: JSON.stringify(parsedEnglish, null, 2) + '\n' },
  { target: contractPath, content: JSON.stringify(parsedContract, null, 2) + '\n' },
  { target: statusPath, content: JSON.stringify(nextStatus, null, 2) + '\n' },
]);

console.log(
  `synced English source and message-contract-v${contractVersion} from ${repository}@${resolvedSha} (requested ${requestedRef}); revision=sha256:${sha256(stableJson(parsedEnglish))}`
);
