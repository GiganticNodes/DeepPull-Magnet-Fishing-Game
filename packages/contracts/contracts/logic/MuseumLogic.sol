// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Museum registry
/// @notice The public face of a private game (PRD 8.13): a player may reveal one of their casts
/// and have it certified. Runs through delegatecall from `DeepPullGame`, so storage and ACL
/// ownership stay there.
/// @dev The two step reveal. `exhibit` marks the outcome word of a cast record, and its content
/// code when the record was opened, as publicly decryptable. `finalizeExhibit` verifies the KMS
/// proof against the handles it reads from storage and updates the public collection. Only an
/// item that left the lakebed has a non zero outcome, so nothing about a live cell is revealed.
library MuseumLogic {
    /// @notice Asks for the public reveal of one cast record of the player.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param recordId The cast record to reveal.
    function exhibit(GameTypes.State storage s, address wallet, uint256 recordId) external {
        GameTypes.CastRecord storage record = _recordOf(s, wallet, recordId);
        if (record.exhibitState != GameTypes.EXHIBIT_NONE) revert IDeepPullGame.AlreadyExhibited(recordId);

        // ACL matrix: outcome and content code become public on exhibit, and nothing else does.
        FHE.makePubliclyDecryptable(record.outcome);
        if (record.opened) {
            FHE.makePubliclyDecryptable(record.contentCode);
            record.exhibitState = GameTypes.EXHIBIT_REQUESTED_WITH_CONTENT;
        } else {
            // The request fixes what the proof covers: opening the record later changes nothing.
            record.exhibitState = GameTypes.EXHIBIT_REQUESTED;
        }
        emit IDeepPullGame.ExhibitRequested(wallet, recordId);
    }

    /// @notice Verifies the KMS proof of a requested reveal and registers the find. Anyone may
    /// call it, once per record.
    /// @param s The game storage.
    /// @param wallet The player whose record is registered.
    /// @param recordId The cast record.
    /// @param abiEncodedCleartexts The outcome word, followed by the content code when the reveal
    /// was requested for an opened record, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function finalizeExhibit(
        GameTypes.State storage s,
        address wallet,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        GameTypes.CastRecord storage record = _recordOf(s, wallet, recordId);
        uint8 state = record.exhibitState;
        if (state != GameTypes.EXHIBIT_REQUESTED && state != GameTypes.EXHIBIT_REQUESTED_WITH_CONTENT) {
            revert IDeepPullGame.ExhibitNotRequested(recordId);
        }
        (uint8 code, uint8 content) = _provenFind(
            record,
            state == GameTypes.EXHIBIT_REQUESTED_WITH_CONTENT,
            abiEncodedCleartexts,
            decryptionProof
        );
        record.exhibitState = GameTypes.EXHIBIT_FINALIZED;

        (uint32 points, bool firstDiscovery) = _registerFind(s, wallet, code, content);
        emit IDeepPullGame.Exhibited(wallet, recordId, code, content, points, firstDiscovery);
    }

    /// @dev Verifies the KMS proof and returns the proven item code and content code. The item
    /// code is the low byte of the outcome word; zero means nothing left the lakebed.
    function _provenFind(
        GameTypes.CastRecord storage record,
        bool withContent,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) private returns (uint8 code, uint8 content) {
        // The handles come from storage, in a fixed order, never from the caller.
        bytes32[] memory handles = new bytes32[](withContent ? 2 : 1);
        handles[0] = FHE.toBytes32(record.outcome);
        if (withContent) handles[1] = FHE.toBytes32(record.contentCode);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        if (withContent) {
            (uint64 outcome, uint16 contentCode) = abi.decode(abiEncodedCleartexts, (uint64, uint16));
            return (uint8(outcome), uint8(contentCode));
        }
        return (uint8(abi.decode(abiEncodedCleartexts, (uint64))), 0);
    }

    function _recordOf(
        GameTypes.State storage s,
        address wallet,
        uint256 recordId
    ) private view returns (GameTypes.CastRecord storage record) {
        GameTypes.CastRecord[] storage records = s.records[wallet];
        if (recordId >= records.length) revert IDeepPullGame.UnknownRecord(recordId);
        return records[recordId];
    }

    /// @dev Adds a proven item code, and its content code, to the collection of the player.
    function _registerFind(
        GameTypes.State storage s,
        address wallet,
        uint8 code,
        uint8 content
    ) private returns (uint32 points, bool firstDiscovery) {
        if (code == 0) return (0, false);

        // A real catch counts for the daily mission, new to the collection or not.
        DayCounters.touch(s, wallet);
        s.players[wallet].exhibits += 1;

        GameTypes.Museum storage museum = s.museum[wallet];
        (points, firstDiscovery) = _registerCode(s, museum, wallet, code);
        if (content != 0) {
            (uint32 contentPoints, bool contentFirst) = _registerCode(s, museum, wallet, content);
            points += contentPoints;
            firstDiscovery = firstDiscovery || contentFirst;
        }
        if (points != 0) {
            museum.points += points;
            museum.pointsReachedAt = uint64(block.timestamp);
        }
    }

    /// @dev Points for one code. A code counts once per player; its first discovery in the season
    /// pays the entry points a second time; the last direct item of a tier pays the set bonus.
    function _registerCode(
        GameTypes.State storage s,
        GameTypes.Museum storage museum,
        address wallet,
        uint8 code
    ) private returns (uint32 points, bool firstDiscovery) {
        uint32 entryPoints = Catalog.museumPoints(code);
        if (entryPoints == 0) return (0, false);

        if (code < Catalog.FIRST_CONTENT_CODE) {
            uint128 bit = uint128(1) << code;
            if (museum.itemMask & bit != 0) return (0, false);
            museum.itemMask |= bit;
            points = entryPoints + _setBonus(museum.itemMask, bit);
        } else {
            uint32 bit = uint32(1) << (code - Catalog.FIRST_CONTENT_CODE);
            if (museum.contentMask & bit != 0) return (0, false);
            museum.contentMask |= bit;
            points = entryPoints;
        }

        if (s.firstFinder[code] == address(0)) {
            s.firstFinder[code] = wallet;
            points += entryPoints;
            firstDiscovery = true;
        }
    }

    /// @dev The set bonus of the tier a newly registered direct item completes, or zero.
    function _setBonus(uint128 itemMask, uint128 bit) private pure returns (uint32) {
        for (uint8 tier = 0; tier < Catalog.TIER_COUNT; ++tier) {
            uint128 tierMask = Catalog.tierItemMask(tier);
            if (tierMask & bit != 0) {
                return itemMask & tierMask == tierMask ? Catalog.tierSetBonus(tier) : 0;
            }
        }
        return 0;
    }
}
