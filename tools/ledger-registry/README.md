# ledger-registry: `RootRegistry.sol` (CF-LEDGER-12)

The contract is `packages/mcp-server/src/dataplane/features/ledger/RootRegistry.sol`; this folder tests and deploys it
with [Foundry](https://getfoundry.sh).

```sh
cd tools/ledger-registry
forge test
```

## Operator steps

The owner approves and deploys, to the testnet of the configured EVM leg. The constructor argument is the anchor
signer's address (`SUBSTRATE_EVM_ANCHOR_ADDRESS`); only that address can store roots.

```sh
forge create ../../packages/mcp-server/src/dataplane/features/ledger/RootRegistry.sol:RootRegistry \
  --root . --rpc-url "$RPC_URL" --keystore <owner keystore> --broadcast --constructor-args <anchor signer address>
```

Then, with the server's `SUBSTRATE_EVM_*` settings, `cast`, the anchor signer's keystore and password file in place:

1. As an operator, create a `CF-LEDGER-12` record with `chain_id`, `contract` and one `period_start`.
2. Run `deploy` on it. The server checks the code and the contract's signer. Later anchored hours register on their own.
