# Message contract

The Language Pack envelope and the CPAMP message contract are versioned separately.

- `schemaVersion` versions the JSON pack envelope.
- `messageContractVersion` versions message shapes, interpolation variables,
  plural families, and allowed rich-message components.

`messageContractVersion: 1` is active. `contract/message-contract-v1.json` holds
the canonical v1 contract synced from `cpamp-hq/cpamp`, and
`contract/status.json` tracks the active status and upstream baseline ref.
