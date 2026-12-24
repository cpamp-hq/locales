# Locale source layout

Each locale owns one directory under `locales/`.

## Publishable Community locale

```text
locales/<locale>/
  manifest.json
  translations.json
```

A publishable locale (`status: "community"`, `publishable: true`) must satisfy
Language Pack v1 and the active `messageContractVersion: 1` contract. CPAMP v2
initially publishes only LTR Community packs (`direction: "ltr"`); RTL metadata
is reserved for later UI acceptance.

Initial Community locales `zh-TW` and `ru` are published in this layout.

## Non-publishable seed / draft locale

```text
locales/<locale>/
  manifest.json
  legacy.json
```

A non-publishable seed uses `publishable: false` and is never emitted into
`dist/catalog.json`.
