// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// The anchor signer stores one root per hour; a period can never be given a different root (CF-LEDGER-12).
contract RootRegistry {
    address public immutable signer;
    mapping(uint64 => bytes32) public roots;

    event RootStored(uint64 indexed periodStart, bytes32 root);
    error NotSigner();
    error Conflict(uint64 periodStart, bytes32 stored, bytes32 offered);

    constructor(address anchorSigner) {
        signer = anchorSigner;
    }

    function store(uint64 periodStart, bytes32 root) external {
        if (msg.sender != signer) revert NotSigner();
        bytes32 stored = roots[periodStart];
        if (stored == root) return;
        if (stored != bytes32(0) || root == bytes32(0)) revert Conflict(periodStart, stored, root);
        roots[periodStart] = root;
        emit RootStored(periodStart, root);
    }
}
