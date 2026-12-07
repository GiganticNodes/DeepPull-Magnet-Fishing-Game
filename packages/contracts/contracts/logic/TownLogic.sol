// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Daily missions and cosmetics
/// @notice The notice board and the wardrobe (PRD 8.17 and 8.18). Runs through delegatecall from
/// `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Missions are verified against public counters only. The one encrypted operation is the
/// addition of the public reward to the coin balance.
library TownLogic {
    /// @notice Claims one of the three missions of the current day.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param day The mission day, which must be the current day.
    /// @param index Position of the mission among the three of the day, 0 to 2.
    function claimMission(GameTypes.State storage s, address wallet, uint32 day, uint8 index) external {
        // The progress of an earlier day is gone once the snapshot moved on.
        if (day != DayCounters.today()) revert IDeepPullGame.WrongMissionDay(day);
        if (index >= Catalog.MISSIONS_PER_DAY) revert IDeepPullGame.UnknownMission(index);
        uint8 bit = uint8(1 << index);
        if (s.missionClaimed[wallet][day] & bit != 0) revert IDeepPullGame.MissionAlreadyClaimed(day, index);

        // A claim as the first action of a day finds no progress.
        DayCounters.touch(s, wallet);
        uint8 missionId = uint8((uint256(day) + uint256(Catalog.MISSION_ID_STEP) * index) % Catalog.MISSION_COUNT);
        uint32 target = Catalog.missionTarget(missionId);
        uint32 progress = _progress(s, wallet, Catalog.missionCounter(missionId));
        if (progress < target) revert IDeepPullGame.MissionNotComplete(progress, target);
        s.missionClaimed[wallet][day] |= bit;

        // The reward is public, the balance is not. It does not count as lifetime earnings.
        uint64 reward = Catalog.missionRewardUnits(missionId) *
            Catalog.missionRewardUnit(_highestVehicle(s.players[wallet]));
        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        euint64 coins = FHE.add(secret.coins, reward);
        secret.coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);

        emit IDeepPullGame.MissionClaimed(wallet, day, index, reward);
    }

    /// @notice Puts an owned cosmetic into one of the equip slots, or empties the slot.
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param slot Equip slot, 0 to 11.
    /// @param cosmeticId Cosmetic to show there, 0 for none.
    function equipCosmetic(GameTypes.State storage s, address wallet, uint8 slot, uint8 cosmeticId) external {
        if (slot >= Catalog.COSMETIC_SLOT_COUNT) revert IDeepPullGame.UnknownCosmeticSlot(slot);
        GameTypes.PlayerPublic storage player = s.players[wallet];
        if (cosmeticId != 0) {
            if (cosmeticId > Catalog.COSMETIC_COUNT || player.cosmeticsOwned & (uint64(1) << cosmeticId) == 0) {
                revert IDeepPullGame.CosmeticNotOwned(cosmeticId);
            }
            if (Catalog.cosmeticSlotMask(cosmeticId) & (1 << slot) == 0) {
                revert IDeepPullGame.CosmeticDoesNotFit(slot, cosmeticId);
            }
        }

        // Twelve slots of five bits: the shift is at most 55.
        uint8 shift = slot * Catalog.COSMETIC_SLOT_BITS;
        uint64 slotMask = uint64((1 << Catalog.COSMETIC_SLOT_BITS) - 1) << shift;
        player.cosmeticsEquipped = (player.cosmeticsEquipped & ~slotMask) | (uint64(cosmeticId) << shift);
        emit IDeepPullGame.CosmeticEquipped(wallet, slot, cosmeticId);
    }

    /// @dev What the player did today for one kind of counter.
    function _progress(GameTypes.State storage s, address wallet, uint8 counter) private view returns (uint32) {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        GameTypes.DaySnapshot storage snapshot = s.daySnapshot[wallet];
        if (counter == Catalog.MISSION_COUNTER_CASTS) return player.casts - snapshot.casts;
        if (counter == Catalog.MISSION_COUNTER_CASTS_MID_OR_DEEP) {
            return DayCounters.castsMidOrDeep(player) - snapshot.castsMidOrDeep;
        }
        if (counter == Catalog.MISSION_COUNTER_TRIPS) return player.trips - snapshot.trips;
        if (counter == Catalog.MISSION_COUNTER_PURCHASES) return player.purchases - snapshot.purchases;
        if (counter == Catalog.MISSION_COUNTER_EXHIBITS) return player.exhibits - snapshot.exhibits;

        // MISSION_COUNTER_LAKES_CAST: lakes with at least one cast today.
        uint32 lakes = 0;
        for (uint256 lake = 0; lake < Catalog.LAKE_COUNT; ++lake) {
            if (player.castsPerLake[lake] > snapshot.castsPerLake[lake]) ++lakes;
        }
        return lakes;
    }

    /// @dev The highest vehicle class the player owns. Every player owns the starter car.
    function _highestVehicle(GameTypes.PlayerPublic storage player) private view returns (uint8 vehicleClass) {
        vehicleClass = 1;
        for (uint8 candidate = Catalog.CLASS_COUNT; candidate > 1; --candidate) {
            if (player.magnetLevel[candidate - 1] != 0) return candidate;
        }
    }
}
