# Meson Protocol (Phase 0)

## Evidence and contract

The verified Meson proxy on Conflux eSpace is
`0x25ab3efd52e6470681ce037cd546dc60726948d3`. Official Meson documentation,
Explorer data, verified eSpace receipts, bytecode, and the EIP-1967 slot support
the lifecycle and encoding below.

The deployment evidence is the interval `(0x34a0000, 0x34b0000]`: code is empty
at the lower probe and deployed at the upper probe. This is a
`deployment_block_interval`, not a fixture window or a promise about historical
analytics.

## Lifecycle and decoding

The lifecycle events are `SwapPosted`, `SwapBonded`, `SwapLocked`,
`SwapReleased`, `SwapExecuted`, `SwapUnlocked`, and `SwapCancelled`. The MVP
uses the verified `SwapReleased` and `SwapExecuted` topics for completed
analytics facts.

`encodedSwap` is decoded as:

```text
version:uint8 | amount:uint40 | salt:uint80 | fee:uint40 | expireTs:uint40 |
outChain:bytes2 | outToken:uint8 | inChain:bytes2 | inToken:uint8
```

The logical swap identity is derived from `encodedSwap` and the initiator.
For supported version-1 stablecoins, `amount` is a six-decimal protocol amount,
not necessarily the ERC20 smallest-unit amount. Token identity includes chain and token index; token
amounts are never combined across identities.

`inChain` is the source chain and `outChain` is the destination chain. A
Conflux eSpace `inChain` is outbound; a Conflux eSpace `outChain` is inbound.
Explorer initiator and lifecycle caller fields remain protocol evidence and are
not treated as real-user identity.

## Implementation compatibility

The current MVP sync path uses the static Meson decoder and selects completed
business events only. It does not switch decoders on Upgraded events or perform
end-of-round implementation storage reconciliation. Compatibility components
exist separately but are not wired into the production sync path.

## Initial sync and fixtures

The initial `sync` starts at the verified deployment boundary (or resumes at
`last_committed_block + 1`) and scans plain eSpace `scanLogs` through one frozen
`latest_finalized` height. The fixture samples below prove semantics only; they
do not define a coverage status or analytics range:

| fixture | direction | lifecycle event |
| --- | --- | --- |
| `outbound_001` | Conflux -> external chain | `SwapExecuted` |
| `inbound_001` | external chain -> Conflux | `SwapReleased` |

The sync checkpoint's `start_block`, `last_synced_block`, and `data_as_of`
describe the actual processed boundary. MCP responses do not expose a separate
coverage or complete/partial field.

## Gate status

Meson deployment, lifecycle semantics, encoded layout, direction semantics, and
recent implementation compatibility are confirmed. The executable sync job
discovers deployment through ConfluxScan getcontractcreation followed by a
verified creation receipt, caches the result, and scans finalized Confura pages.
The indexer resolves address roles from calldata and historical chain evidence.
Each completion log has its own operation identity. The order ID and the remote
address can be absent when the local evidence identifies the operation.
Unsupported or ambiguous operations enter `unresolved_bridge_events` for retry.

`executeSwap(uint256,bytes32,bytes32,address,bool)` (selector `0x827c87cc`)
does not carry the initiator. For that method and its historical separate-v
layout, sync reads `getPostedSwap(encodedSwap)` at the preceding block and uses
the returned nonzero initiator with the calldata recipient. Latest state cannot
be substituted because execution clears the posted identity. This requires
historical `eth_call` support. Same-block posting/execution with no preceding
identity remains an explicit error rather than using the executor as sender.

Verified example: transaction
`0x13de3ddda367e3da98a197e67109e4d1f8b436bfc8562bbadb4db69f237ee3e1`
at block `0x4599f1c`; pre-state call at `0x4599f1b` returns initiator
`0x5855f7a48b93bbc842589060f26bcb231c8138aa`. Calldata names the same recipient;
the executor is `0x666d6b8a44d226150ca9058beebafe0e3ac065a2` and is not the
normalized source. The transaction, receipt and pre-state were re-fetched from
the official eSpace RPC on 2026-09-27 and captured as regression constants in
`internal/protocol/meson/posted_execution_test.go`.
The posted identity clearing semantics are also described in the
[official Meson audit, section 15](https://static.meson.fi/MesonFi-Audit-Report-R4-2022Oct.pdf).

The deployment lookup follows the approved change to SPEC section 24's discovery
approach; calldata enrichment replaces the previously specified Explorer lookup.
See [production readiness](../PRODUCTION_READINESS.md) for accepted MVP
simplifications and remaining asset mapping limitations.

## Asset resolution and preflight

Production resolves the Conflux-side token index (`inToken` outbound,
`outToken` inbound) through `tokenForIndex(uint8)` at the event block, then
reads that token's historical symbol and decimals. Stablecoin amount conversion
is `encoded amount * 10^(decimals - 6)`. This measures gross requested swap
volume. Version 1 ERC20 conversion uses the protocol index range and historical
decimals. It can discover new assets without a symbol list. The indexer records
an amount issue when it cannot apply a verified conversion rule.

For a zero registry entry or the native sentinel, the indexer checks the proxy's
historical `_isCoreToken` result. It records native CFX under
`espace:0x0000000000000000000000000000000000000001`. Version 1 native amounts
require `_amountFactor` to return 10^12 at the event block. Three index-49
executions in blocks 161278465 through 161284575 have matching successful
posting transactions whose native values corroborate that factor.

Historical UCT is a separate reviewed convention: index 255 at
`0xd955a8279a7a96cf6c7d11a3a6fb25f415c5139c`, symbol UCT and 4 decimals,
uses protocol raw units directly. Protocol amount 1,000,000 means ERC20 raw
1,000,000, displayed as 100 UCT, not 1 UCT. No division by 100 is applied.
Evidence: the Transfer in posting transaction
`0x0e02360b6520c8e9b594e83a1a53efe1f10f2f8460dd7ef28c5b32bc089f0644`
at `0x45e9e4f` records raw 1,000,000 for that encoded amount; historical
`tokenForIndex(255)` at execution block `0x45e9e81` resolves the same address.
Live integration covers execution `0xb5d82ce67837557ddab0afc611d7a3730866496f51f24dd7a3b64e2b04aae863`.
This exception does not automatically allow other 4-decimal tokens or indexes.

Read-only registry checks on 2026-09-27 returned:

| Index | Address | Symbol |
| --- | --- | --- |
| 2 | `0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff` | USDT0 |
| 32 | `0xdd3d867db5ca13e5f055dd4484648fdddf3248eb` | PoD |
| 33 | `0x6963efed0ab40f6c3d7bda44a05dcf1437c44372` | USDC |
| 34 | `0xfe97e85d13abd9c1c33384e796f10b73905637ce` | USDT |
| 191 | native sentinel `0x0000000000000000000000000000000000000001` | CFX |

No USD0 registration was present in this snapshot. The resolver does not hardcode
this snapshot: historical registrations are read at their own block.

`cmd/meson-audit` inventories all topic0 values and completion transaction
selectors in a fixed finalized range, reports unsupported selectors, indirect
targets, and Conflux-side token indexes, and never writes checkpoints. It does
not stop at an unknown selector. See `docs/PERFORMANCE.md` for usage. A full
range audit can collect historical gaps in one run; it cannot guarantee future
upgrades or prove arbitrary indirect calls are decodable. Only a single-block
smoke audit has been executed in this change, not the full deployment history.

Compact release (`0x1145b3fe`) and execution (`0x264849e7`) use the successful
receipt and registered token transfer to identify the local endpoint.
