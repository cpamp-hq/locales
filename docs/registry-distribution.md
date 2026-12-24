# Registry distribution

The CPAMP Community Language Registry has two outputs from every accepted
`main` revision.

## 1. Auditable Actions artifact

Every push to `main` validates and deterministically builds `dist/`, then
uploads an Actions artifact named:

```text
cpamp-locales-registry-<commit-sha>
```

The artifact is retained for 90 days and is intended for acceptance review,
debugging, and audit. It is **not** the runtime download endpoint.

## 2. Production GitHub Pages Registry

The same already-validated `dist/` directory is uploaded as a GitHub Pages
artifact and deployed through the protected `github-pages` environment.

Expected production paths:

```text
https://cpamp-hq.github.io/locales/catalog.json
https://cpamp-hq.github.io/locales/packs/<locale>/<sha256>.json
```

Only manifests with `publishable: true` are emitted into the catalog. With
`messageContractVersion: 1` active, `zh-TW` and `ru` are published as the
initial Community Language Pack v1 artifacts.

## Repository setup requirement

GitHub Pages must be enabled once in repository settings with:

```text
Settings → Pages → Build and deployment → Source: GitHub Actions
```

No personal access token or deployment secret is required. The deployment job
uses GitHub's OIDC flow with `pages: write` and `id-token: write`.

## Release model and pack retention

Locale wording changes do not create GitHub Releases. A merge to `main`
creates a new Registry deployment.

Pack artifacts are content-addressed:

```text
packs/<locale>/<sha256>.json
```

A changed pack gets a new path. Existing SHA-addressed pack paths are immutable.
The mutable entry point is only `catalog.json`, which points clients to the
current immutable pack artifact.

To prevent 404 errors for clients that fetched `catalog.json` shortly before a
registry update, `npm run build` retains previously published, verified
`packs/<locale>/<sha256>.json` artifacts alongside the new artifact. Each
retained pack is re-verified for SHA-256 integrity, size bounds, and Language
Pack v1 compatibility during every build and CI check. CI enforces retention
against both the Git base revision (`--base-ref`) and the live GitHub Pages
catalog (`--live-catalog-url https://cpamp-hq.github.io/locales/catalog.json`,
failing closed on fetch or schema errors): artifacts still referenced by either
the live or base `dist/catalog.json` cannot be deleted, and older retired hashes
can be pruned only when explicitly reviewed in `contract/pruned-packs.json`
alongside `npm run build -- --prune-retired`.

Every published `dist/` bundle also includes `LICENSE` and `NOTICE.md` alongside
`catalog.json` and `packs/` to preserve MIT license and provenance notices
without modifying the strict Language Pack JSON envelope.

## Runtime trust boundary

SHA-256 verifies that a downloaded pack matches the catalog. It is an integrity
check, not an independent signature. Repository governance, required CI, and
the fixed Registry origin are the trust root.

Before CPAMP enables the production Registry endpoint, acceptance must verify
from a real browser origin that GitHub Pages serves `catalog.json` and pack
JSON with CORS behavior compatible with both Full Web and Panel Lite.
