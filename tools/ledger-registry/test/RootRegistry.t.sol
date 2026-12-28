// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {RootRegistry} from "../../../packages/mcp-server/src/dataplane/features/ledger/RootRegistry.sol";

/// The two forge cheatcodes these tests use.
interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
}

/// CF-LEDGER-12. This contract is the registry's signer.
contract RootRegistryTest {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint64 private constant PERIOD = 1798452000;
    bytes32 private constant ROOT = keccak256("root");
    bytes32 private constant OTHER = keccak256("other");

    RootRegistry private registry = new RootRegistry(address(this));

    function test_sameRootAgainChangesNothing() public {
        registry.store(PERIOD, ROOT);
        VM.recordLogs();
        registry.store(PERIOD, ROOT);
        require(VM.getRecordedLogs().length == 0, "stored again");
        require(registry.roots(PERIOD) == ROOT, "root changed");
    }

    function test_differentRootForAPeriodReverts() public {
        registry.store(PERIOD, ROOT);
        try registry.store(PERIOD, OTHER) {
            revert("accepted a second root");
        } catch (bytes memory reason) {
            require(
                keccak256(reason) == keccak256(abi.encodeWithSelector(RootRegistry.Conflict.selector, PERIOD, ROOT, OTHER)),
                "another error"
            );
        }
        require(registry.roots(PERIOD) == ROOT, "root changed");
    }

    function test_onlyTheSignerStores() public {
        RootRegistry foreign = new RootRegistry(address(1));
        try foreign.store(PERIOD, ROOT) {
            revert("accepted another sender");
        } catch (bytes memory reason) {
            require(bytes4(reason) == RootRegistry.NotSigner.selector, "another error");
        }
    }
}
