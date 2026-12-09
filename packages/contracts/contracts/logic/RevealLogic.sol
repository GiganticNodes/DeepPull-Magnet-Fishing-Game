// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {ContainerTables} from "../generated/ContainerTables.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Season reveal and record verification
/// @notice After the season ends, the scores and every cast record become public and any cast
/// can be checked against the published tables (PRD 8.14). Runs through delegatecall from
/// `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Anyone may call these functions. Each one that takes cleartexts builds its handle list
/// from storage, in a fixed order.
library RevealLogic {
    /// @dev Result codes of a cast, as `CastLogic` writes them.
    uint8 private constant RESULT_EMPTY = 0;
    uint8 private constant RESULT_CAUGHT = 1;
    uint8 private constant RESULT_HAZARD = 2;
    uint8 private constant RESULT_CARGO_FULL = 3;
    uint8 private constant RESULT_ALMOST = 4;
    uint8 private constant RESULT_HEAVY = 5;
    uint8 private constant RESULT_IMMOVABLE = 6;

    uint256 private constant WORD_BYTES = 32;

    /// @notice Marks the lifetime earnings of every player as publicly decryptable.
    /// @dev Earnings change only in `sellCargo`, which closes with the season, so the handles are
    /// final. A player who never sold has no handle: their earnings are zero.
    /// @param s The game storage.
    function revealScores(GameTypes.State storage s) external {
        _requireSeasonOver(s);
        if (s.scoresRevealed) revert IDeepPullGame.ScoresAlreadyRevealed();
        s.scoresRevealed = true;

        uint256 count = s.playerList.length;
        for (uint256 index = 0; index < count; ++index) {
            euint64 earnings = s.secrets[s.playerList[index]].lifetimeEarnings;
            // ACL matrix: lifetime earnings become public after the season end.
            if (FHE.isInitialized(earnings)) FHE.makePubliclyDecryptable(earnings);
        }
        emit IDeepPullGame.ScoresRevealed();
    }

    /// @notice Verifies the decrypted lifetime earnings and stores them as the final scores.
    /// @param s The game storage.
    /// @param abiEncodedCleartexts The earnings of the players who sold at least once, in
    /// registration order, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function publishScores(
        GameTypes.State storage s,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        if (!s.scoresRevealed) revert IDeepPullGame.ScoresNotRevealed();
        if (s.scoresPublished) revert IDeepPullGame.ScoresAlreadyPublished();
        s.scoresPublished = true;

        // The handles come from storage, in registration order, never from the caller.
        uint256 count = s.playerList.length;
        bytes32[] memory handles = new bytes32[](count);
        address[] memory sellers = new address[](count);
        uint256 sold = 0;
        for (uint256 index = 0; index < count; ++index) {
            address player = s.playerList[index];
            euint64 earnings = s.secrets[player].lifetimeEarnings;
            if (FHE.isInitialized(earnings)) {
                handles[sold] = FHE.toBytes32(earnings);
                sellers[sold] = player;
                ++sold;
            }
        }

        if (sold != 0) {
            assembly ("memory-safe") {
                mstore(handles, sold)
            }
            FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
            // Static values encode as one 32 byte word each.
            for (uint256 index = 0; index < sold; ++index) {
                uint256 offset = index * WORD_BYTES;
                s.finalEarnings[sellers[index]] = uint64(
                    uint256(bytes32(abiEncodedCleartexts[offset:offset + WORD_BYTES]))
                );
            }
        }
        emit IDeepPullGame.ScoresPublished();
    }

    /// @notice Marks the roll, result, outcome, and content code of the next cast records of a
    /// player as publicly decryptable.
    /// @param s The game storage.
    /// @param player The player whose records are revealed.
    /// @param fromRecord First record of the batch: the number of records already revealed.
    /// @param count Records to reveal, at most 40. The batch ends with the last record.
    function revealRecords(GameTypes.State storage s, address player, uint256 fromRecord, uint16 count) external {
        _requireSeasonOver(s);
        if (count == 0 || count > Catalog.RECORD_REVEAL_BATCH_MAX) revert IDeepPullGame.InvalidRevealBatch(count);
        uint256 revealed = s.recordsRevealed[player];
        if (fromRecord != revealed) revert IDeepPullGame.RevealOutOfOrder(revealed);

        GameTypes.CastRecord[] storage records = s.records[player];
        uint256 end = fromRecord + count;
        if (end > records.length) end = records.length;
        if (end == fromRecord) revert IDeepPullGame.NothingToReveal();

        for (uint256 recordId = fromRecord; recordId < end; ++recordId) {
            GameTypes.CastRecord storage record = records[recordId];
            // ACL matrix: all four become public after the season end, and only then.
            FHE.makePubliclyDecryptable(record.roll);
            FHE.makePubliclyDecryptable(record.result);
            FHE.makePubliclyDecryptable(record.outcome);
            if (record.opened) FHE.makePubliclyDecryptable(record.contentCode);
        }
        s.recordsRevealed[player] = end;
        emit IDeepPullGame.RecordsRevealed(player, fromRecord, uint16(end - fromRecord));
    }

    /// @notice Verifies the KMS proof of one revealed cast record and checks the record against
    /// the published tables.
    /// @param s The game storage.
    /// @param player The player who cast.
    /// @param recordId The cast record.
    /// @param abiEncodedCleartexts Roll, result, and outcome word, followed by the content code
    /// when the record was opened, ABI encoded.
    /// @param decryptionProof The KMS signatures for those cleartexts.
    function verifyRecord(
        GameTypes.State storage s,
        address player,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        if (recordId >= s.recordsRevealed[player]) revert IDeepPullGame.RecordNotRevealed(recordId);
        GameTypes.CastRecord storage record = s.records[player][recordId];

        // The handles come from storage, in a fixed order, never from the caller. The season is
        // over, so `opened` can no longer change.
        bool opened = record.opened;
        bytes32[] memory handles = new bytes32[](opened ? 4 : 3);
        handles[0] = FHE.toBytes32(record.roll);
        handles[1] = FHE.toBytes32(record.result);
        handles[2] = FHE.toBytes32(record.outcome);
        if (opened) handles[3] = FHE.toBytes32(record.contentCode);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        emit IDeepPullGame.RecordVerified(player, recordId, _consistent(record, opened, abiEncodedCleartexts));
    }

    function _requireSeasonOver(GameTypes.State storage s) private view {
        if (block.timestamp < s.seasonEnd) revert IDeepPullGame.SeasonNotOver();
    }

    /// @dev True when result, outcome, and content code are what the roll and the capacity
    /// snapshot of the record allow.
    function _consistent(
        GameTypes.CastRecord storage record,
        bool opened,
        bytes calldata abiEncodedCleartexts
    ) private view returns (bool) {
        uint16 roll;
        uint8 result;
        uint64 outcome;
        uint16 content;
        if (opened) {
            (roll, result, outcome, content) = abi.decode(abiEncodedCleartexts, (uint16, uint8, uint64, uint16));
        } else {
            (roll, result, outcome) = abi.decode(abiEncodedCleartexts, (uint16, uint8, uint64));
        }

        // The hooked flag tells which object the magnet met (ADR 0015). The coin behind it is not
        // stored, so any result may carry it; the roll the record keeps decides the rest. A
        // beginner cast (ADR 0017) draws no coin and never carries the flag.
        if (result >= Catalog.HOOKED_RESULT_FLAG) {
            if (record.beginnerLuck) return false;
            result -= Catalog.HOOKED_RESULT_FLAG;
        }
        if (result > RESULT_IMMOVABLE) return false;

        // What the public table says the magnet met: the zone of the cell, or the beginner table.
        uint8 slot = record.beginnerLuck ? Catalog.BEGINNER_TABLE : Catalog.zoneOfCell(record.cellIndex);
        uint64 word = LakeTables.lookupPlain(record.lakeId, slot, roll);
        if (!_castConsistent(word, record.capacityGrams, result, outcome)) return false;
        if (!opened) return true;

        // A content exists only for a caught container, and only of a tier that container holds.
        uint8 code = uint8(word);
        bool caughtContainer =
            result == RESULT_CAUGHT && code >= Catalog.FIRST_CONTAINER_CODE && code <= Catalog.LAST_CONTAINER_CODE;
        return caughtContainer ? _contentPossible(code, content) : content == 0;
    }

    /// @dev The rules of PRD 8.4 on cleartext. An item that fits the magnet is Caught or, when
    /// the cargo had no room, Cargo Full: the cargo weight of that moment is not public, so both
    /// are consistent.
    function _castConsistent(uint64 word, uint32 capacity, uint8 result, uint64 outcome) private pure returns (bool) {
        uint8 code = uint8(word);
        if (code == 0) return result == RESULT_EMPTY && outcome == 0;

        uint32 grams = uint32(word >> 8) & 0xFFFFFF;
        if (grams > capacity) {
            uint8 strain = RESULT_IMMOVABLE;
            if (grams <= Catalog.STRAIN_ALMOST_FACTOR * capacity) strain = RESULT_ALMOST;
            else if (grams <= Catalog.STRAIN_HEAVY_FACTOR * capacity) strain = RESULT_HEAVY;
            return result == strain && outcome == 0;
        }
        if (code >= Catalog.FIRST_HAZARD_CODE && code <= Catalog.LAST_HAZARD_CODE) {
            return result == RESULT_HAZARD && outcome == word;
        }
        return (result == RESULT_CAUGHT && outcome == word) || (result == RESULT_CARGO_FULL && outcome == 0);
    }

    /// @dev True when `content` is a content code of a tier the container has a weight for.
    function _contentPossible(uint8 code, uint16 content) private pure returns (bool) {
        if (content < Catalog.FIRST_CONTENT_CODE || content > Catalog.LAST_CONTENT_CODE) return false;
        uint256 tier = (content - Catalog.FIRST_CONTENT_CODE) / Catalog.CONTENT_VARIANT_COUNT;
        uint16[5] memory thresholds = ContainerTables.thresholdsOf(code);
        uint16 from = tier == 0 ? 0 : thresholds[tier - 1];
        uint16 to = tier == ContainerTables.THRESHOLD_COUNT ? ContainerTables.TIER_ROLL_VALUES : thresholds[tier];
        return to > from;
    }
}
