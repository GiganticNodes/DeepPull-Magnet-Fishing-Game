// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {ContainerTables} from "../generated/ContainerTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {FheLookup} from "../libraries/FheLookup.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Container opening
/// @notice Rolls the content of a caught container (PRD 8.6). Runs through delegatecall from
/// `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Constant work: the same FHE operations run for a container, for any other catch, and for
/// a record without an outcome. Whether the record held a container never becomes public; the
/// player learns it from the content code.
library ContainerLogic {
    /// @notice Opens one cast record of the player with fresh random rolls.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param recordId The cast record to open.
    function openContainer(GameTypes.State storage s, address wallet, uint256 recordId) external {
        // The variant bound is a power of two, so the bounded draw has no bias.
        openWith(s, wallet, recordId, FHE.randEuint8(), FHE.randEuint8(Catalog.CONTENT_VARIANT_COUNT));
    }

    /// @notice Opens one cast record with a given tier roll and variant.
    /// @dev Internal, so that the test harness can open a record with chosen rolls. The game only
    /// reaches it through `openContainer`.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param recordId The cast record to open.
    /// @param tierRoll Encrypted roll over 0 to 255 that picks the content tier.
    /// @param variant Encrypted roll over 0 to 3 that picks one of the four contents of the tier.
    function openWith(
        GameTypes.State storage s,
        address wallet,
        uint256 recordId,
        euint8 tierRoll,
        euint8 variant
    ) internal {
        GameTypes.CastRecord storage record = _unopenedRecord(s, wallet, recordId);

        euint8 code = FHE.asEuint8(record.outcome);
        ebool isContainer = FHE.and(
            FHE.ge(code, Catalog.FIRST_CONTAINER_CODE),
            FHE.le(code, Catalog.LAST_CONTAINER_CODE)
        );
        (euint8 contentCode, euint64 value) = _content(s, code, tierRoll, variant);
        _settle(s, wallet, record.vehicleClass - 1, isContainer, contentCode, value);

        euint16 stored = FHE.select(isContainer, FHE.asEuint16(contentCode), s.zero16);
        record.contentCode = stored;
        FHE.allowThis(stored);
        FHE.allow(stored, wallet);

        emit IDeepPullGame.ContainerOpened(wallet, recordId);
    }

    /// @dev Public rules: the record exists, is still in the cargo, and was not opened. Marks it
    /// as opened.
    function _unopenedRecord(
        GameTypes.State storage s,
        address wallet,
        uint256 recordId
    ) private returns (GameTypes.CastRecord storage record) {
        GameTypes.CastRecord[] storage records = s.records[wallet];
        if (recordId >= records.length) revert IDeepPullGame.UnknownRecord(recordId);
        record = records[recordId];
        // A sale of the whole hold moves the cargo epoch on, a sale of the record alone marks it:
        // either way the record is no longer in the hold.
        if (record.sold || record.cargoEpoch != s.players[wallet].cargoEpoch[record.vehicleClass - 1]) {
            revert IDeepPullGame.RecordSold(recordId);
        }
        if (record.opened) revert IDeepPullGame.AlreadyOpened(recordId);
        record.opened = true;
    }

    /// @dev Adds the content to the cargo value, or a Torn Treasure Map to the map counter. Both
    /// are written whatever the record held.
    function _settle(
        GameTypes.State storage s,
        address wallet,
        uint8 slot,
        ebool isContainer,
        euint8 contentCode,
        euint64 value
    ) private {
        ebool isMap = FHE.and(isContainer, FHE.eq(contentCode, Catalog.TREASURE_MAP_CODE));
        // A map is always a container content, so the exclusive or is "container and not a map".
        ebool addsCoins = FHE.xor(isContainer, isMap);

        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        euint64 cargoValue = FHE.add(secret.cargoValue[slot], FHE.select(addsCoins, value, s.zero64));
        secret.cargoValue[slot] = cargoValue;
        FHE.allowThis(cargoValue);
        FHE.allow(cargoValue, wallet);

        // The map has no coin value: it raises the map counter.
        euint8 mapCount = FHE.add(secret.mapCount, FHE.asEuint8(isMap));
        secret.mapCount = mapCount;
        FHE.allowThis(mapCount);
        FHE.allow(mapCount, wallet);
    }

    /// @dev Content code and coin value for an item code, a tier roll, and a variant (PRD 12.4).
    /// A code that is no container still selects some row; the caller discards the result.
    function _content(
        GameTypes.State storage s,
        euint8 code,
        euint8 tierRoll,
        euint8 variant
    ) private returns (euint8 contentCode, euint64 value) {
        // The five cumulative thresholds of the container, packed into one word.
        euint64 packed = FheLookup.lookup(FHE.asEuint16(code), ContainerTables.lowerBounds(), s.containerLeaves);

        // The tier is the number of thresholds the roll has reached.
        euint16 roll = FHE.asEuint16(tierRoll);
        ebool[] memory reached = new ebool[](ContainerTables.THRESHOLD_COUNT);
        for (uint8 index = 0; index < ContainerTables.THRESHOLD_COUNT; ++index) {
            euint64 shifted = index == 0 ? packed : FHE.shr(packed, index * ContainerTables.THRESHOLD_BITS);
            reached[index] = FHE.ge(roll, FHE.and(FHE.asEuint16(shifted), ContainerTables.THRESHOLD_MASK));
        }

        // One word per tier: the coin value above the first content code of the tier.
        euint64 tierWord = FheLookup.selectByFlags(reached, s.tierLeaves);
        contentCode = FHE.add(FHE.asEuint8(tierWord), variant);
        value = FHE.shr(tierWord, ContainerTables.TIER_VALUE_SHIFT);
    }
}
