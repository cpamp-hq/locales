# Canonical English source

Publishable Community Language Packs are validated and measured for coverage
against `source/en.json`, synced from an explicitly reviewed `cpamp-hq/cpamp`
commit SHA.

## Local CLI refresh

1. Run `npm run sync:upstream -- --ref <explicit tag/commit/ref>` (resolves the ref to one immutable commit SHA, fetches both `en.json` and `message-contract-v1.json` at that SHA, and rejects breaking v1 placeholder/shape changes).
2. Review the updated `source/en.json`, `contract/message-contract-v1.json`, and `contract/status.json`.
3. Run `npm run check` (`validate`, `build`, `verify:dist`, and publisher regression tests) and commit the updated files including `dist/`.

## GitHub Actions dispatch workflow

Maintainers can also trigger **Actions → Sync CPAMP English source** (`workflow_dispatch`) with an explicit `ref`.

- Repository settings must enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests**.
- Pull requests opened with `GITHUB_TOKEN` do not automatically trigger `pull_request` CI runs; review the diff and push a follow-up commit or close/reopen the PR (or approve workflow runs) so required CI executes before merge.
