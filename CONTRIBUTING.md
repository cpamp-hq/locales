# Contributing translations

CPAMP core maintains only `zh-CN` and `en`. This repository accepts
Community Language Packs.

## Rules

1. Use a canonical BCP-47 locale identifier.
2. Do not add JavaScript, CSS, assets, remote URLs, executable hooks, routes, or menus through translation data.
3. Preserve interpolation variables such as `{{count}}`.
4. Rich-message components are allowed only when the active message contract explicitly lists them.
5. Do not include credentials, tokens, private URLs, or request contents.

## Publishable locale layout

`messageContractVersion: 1` is active. A publishable Community locale uses:

```text
locales/<locale>/
  manifest.json
  translations.json
```

Run:

```bash
npm run check
git diff --exit-code -- dist
```

Coverage below 100% is allowed because missing messages fall back to English.
Generated `dist/` output must not be hand-edited; always regenerate it via `npm run build` (or `npm run check`). Normal builds retain prior verified `dist/packs/<locale>/<sha256>.json` artifacts to keep open client dialogs working across updates.
