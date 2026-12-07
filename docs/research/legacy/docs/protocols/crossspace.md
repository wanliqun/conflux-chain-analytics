# CrossSpace Discovery (Phase 0)

## Evidence

CFX semantics are grounded in [CIP-90/CrossSpaceCall](https://doc.confluxnetwork.org/docs/core/core-space-basics/internal-contracts/crossSpaceCall/), the [eSpace bridge guide](https://doc.confluxnetwork.org/docs/espace/build/cross-space-bridge/), and the [phantom transaction documentation](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/#phantom-transactions).

Token semantics are grounded in the official [conflux-evm-bridge repository](https://github.com/Conflux-Chain/conflux-evm-bridge) at commit `40c6935cdfbf85ba77c8ff11e70228bc9dd71e29` (2024-11-12). The relevant evidence is `README.md`, `bridge.md`, `contractAddressMainnet.json`, `contracts/ConfluxSide.sol`, `contracts/EvmSide.sol`, `contracts/interfaces/IConfluxSide.sol`, and `contracts/interfaces/IEvmSide.sol`. Four real mainnet receipts are preserved under `testdata/crossspace/`.

## Contract architecture and registry

The bridge uses a Core-space `ConfluxSide` beacon proxy and an eSpace `EvmSide` beacon proxy. The official mainnet registry identifies these log-scan targets and their current implementation/beacon values:

| side | proxy (scan target) | implementation | beacon |
| --- | --- | --- | --- |
| Core `ConfluxSide` | `cfx:acfcrckktgx99scxwr6jtjx81yhm4ggsfatprwzb3x` | `cfx:acg69m9cxw14rdfj6958p4ngrruz2swfdu8gcj9a26` | `cfx:acfgr02jjn6dhn6g29ye4038vbmmj5fphem7z1zbsa` |
| eSpace `EvmSide` | `0x4f9e3186513224cf152016ccd86019e7b9a3c809` | `0xe254a9637a4cb07777fa07a6eb4892eb07e2db94` | `0xbe445bb5e4b4f4cbf0479605c4ef2adb26972090` |

The implementation address is not a scan target. The registry supplies the
current implementation and beacon values as reference metadata. Runtime sync
uses the static crossspace-v1 business decoder and performs no implementation
upgrade preflight or historical implementation boundary checks.

## Confirmed CFX semantics

- Core Space and eSpace are separate spaces. The CrossSpaceCall internal contract is Core address `0x0888000000000000000000000000000000000006` (`cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv`).
- Core -> eSpace CFX is a Core transaction calling `transferEVM(bytes20 to)` with CFX as transaction value. The `Call` event's `receiver` is the eSpace destination and `value` is the raw amount. Its `sender` is the mapped eSpace address of the Core transaction origin: CIP-90 defines the mapped address as the last 160 bits of `keccak256(core_address)`.
- Core RPC may return the transaction origin in CIP-37 base32Check form; the decoder converts the verified 21-byte body (version byte plus 20-byte address) to the canonical hex-qualified `core:0x...` identity before persistence. The original RPC address remains provenance metadata.
- eSpace -> Core CFX is a two-step operation: CFX is sent to the eSpace mapped address and the Core account calls `withdrawFromMapped(uint256)`. The `Withdraw` event identifies mapped eSpace sender, Core receiver, value, and nonce.
- State-changing CrossSpaceCall creates eSpace phantom/virtual transactions. Phantom hashes are derived and are not ledger transactions; canonical provenance retains the originating Core transaction/epoch and receipt event.
- `Outcome(bool success)` is required success evidence. A failed outcome is never a completed transfer fact.

The verified ABI topics used by the fixtures are:

```text
Call(bytes20,bytes20,uint256,uint256,bytes):
  0x124d1efd3ac32fa6aadb7a06e066c113471e0411fb56a5079cedbc3cdf7796e4
Withdraw(bytes20,address,uint256,uint256):
  0x31328e08abcc622b23d8be96d45b371b10e42989dafc8ac56c85b33bb3584b92
Outcome(bool):
  0xbc11eabb6efd378a0a489b58a574c6e0d0403060e8a8c7b8eab45db47900edfe
```

## Confirmed token bridge semantics

The Core-side contract emits the final business events after the corresponding token operation succeeds:

| event | direction | token semantics | source | destination |
| --- | --- | --- | --- | --- |
| `CrossToEvm(token,cfxAccount,evmAccount,amount)` | Core -> eSpace | Core-native CRC20 is locked in `ConfluxSide`; mapped eSpace token is minted/transferred | `cfxAccount` | `evmAccount` |
| `WithdrawToEvm(evmToken,cfxAccount,evmAccount,amount)` | Core -> eSpace | Core-side mapped token is consumed; eSpace-native token is released | `cfxAccount` | `evmAccount` |
| `CrossFromEvm(evmToken,cfxAccount,evmAccount,amount)` | eSpace -> Core | eSpace-native ERC20 is consumed/locked; Core mapped token is minted/transferred | `evmAccount` | `cfxAccount` |
| `WithdrawFromEvm(token,cfxAccount,evmAccount,amount)` | eSpace -> Core | eSpace mapped token is burned/locked; Core-native CRC20 is returned | `evmAccount` | `cfxAccount` |

This direction mapping follows the function bodies in `ConfluxSide.sol`, not event names alone. The observed mainnet topics are:

```text
CrossToEvm:       0x469bcb9134c524610c46c07ed7c3d823f14648f34d017b7c38374a972025ec88
CrossFromEvm:     0xfe0d28219ef63ee77ddb4063e43622769b156f6ab6fee3975c47b7e6cee0d24e
WithdrawFromEvm:  0x41fe7916991bcfd814c1ac7159bbd7f85f8dbc4fd8f59a4ac2ac24797dc811fd
WithdrawToEvm:    0xff676b503ffa89902ea306cf352f9488648fce55bbcfa0dc236194c92ec1a227
```

For MVP analytics, the Core-side `ConfluxSide` business event is the canonical completed-transfer event. eSpace `LockedToken` and `LockedMappedToken` events are lifecycle evidence only; the MVP does not re-correlate them with the Core event. This is valid because each Core-side function emits its event after the cross-space call and local token operation return successfully, and each fixture has successful receipt outcome evidence.

## Normalization rules

- `protocol=cross_space`, `domain_type=cross_space`.
- Native CFX uses `asset_type=native`, no token address, and 18 decimals.
- Token facts retain the exact chain-qualified token identity and raw integer amount. Core/eSpace addresses in fixtures use `core:0x...` and `espace:0x...`; these qualify address space and do not claim real-user identity.
- For Core -> eSpace CFX, normalized source is the Core transaction `from`; the event `Call.sender` is retained as mapped-address evidence. For eSpace -> Core, normalized source is `Withdraw.sender` (the mapped eSpace account) and destination is `Withdraw.receiver`.
- Token source/destination and amount come from the canonical Core-side event fields.
- Fact idempotency includes protocol, event identity, direction, and source transaction provenance; `(tx_hash, log_index)` alone is not assumed sufficient.

## Real-chain fixtures

| fixture | canonical event | token decimals | result |
| --- | --- | ---: | --- |
| `cfx_core_to_espace` | `Call` | 18 | confirmed |
| `cfx_espace_to_core` | `Withdraw` | 18 | confirmed |
| `token_core_to_espace` | `CrossToEvm` | 18 | confirmed |
| `token_espace_to_core` | `CrossFromEvm` | 18 | confirmed |

The token decimals were read with `cfx_call(..., "latest_state")` from the official RPC. The fixture receipts retain only relevant logs, while the transaction hash, block hash, epoch, receipt status, topic, indexed fields, and raw event data are sufficient for independent re-fetch and verification.

## Sync compatibility contract

Before a sync round starts, it records the verified deployment/activation
boundary, the resolved `start_block`, and one frozen `fixed_end_block`. The job
uses the reviewed static event ABI. Decoder errors abort the page and retain
the prior checkpoint. This strategy assumes the business event semantics stay
compatible; ABI changes require updating the compiled protocol decoder.

## Gate status

CrossSpace protocol semantics and the required four real fixtures are confirmed.
The executable sync job performs a deployment-boundary check,
fixed-finalized Confura scan, checkpointed transactional
commit, and restart. CrossSpace CFX reconciliation is exposed by `indexer
reconcile` and compares exact raw values against ConfluxScan.
# Token symbol metadata

CrossSpace token statistics group by `space + token_address`. `token_symbol` is
the current value returned by the token contract's `symbol()` call, cached once
per address; it does not reconstruct historical symbol changes. Failed or
invalid calls leave the symbol absent while the address and decimals remain
available. Run migration `005_token_metadata.up.sql` before starting the token
indexer, then run `conflux-mcp-indexer backfill-token-symbols` to enrich existing
facts and daily statistics. The command is idempotent and retries failed
metadata lookups; normal sync retries them after one hour.

## Revised bridge accounting

Token facts preserve the bridge event integer. The indexer resolves decimals in the token contract space at the Core event epoch. Missing historical precision leaves decimals null. Native CFX carries 18 decimals.
