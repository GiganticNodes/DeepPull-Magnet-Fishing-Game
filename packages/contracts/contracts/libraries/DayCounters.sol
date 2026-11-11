// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Catalog} from "../generated/Catalog.sol";
import {GameTypes} from "./GameTypes.sol";

/// @title Daily snapshot of the public counters
/// @notice Daily missions count what a player did during one day (PRD 8.17). The contract keeps
/// the counters of a player as they were before their first action of the day; progress is the
/// difference to the current counters.
/// @dev Everything here is public state. Every function that changes a counter calls `touch`
/// first, so a snapshot always holds the counters from before the day's first change.
library DayCounters {
    /// @notice The mission day of the current block: whole days since the Unix epoch.
    /// @return day The day number.
    function today() internal view returns (uint32 day) {
        return uint32(block.timestamp / Catalog.MISSION_DAY_SECONDS);
    }

    /// @notice Number of casts a player has made outside the Shore zone.
    /// @param player The public profile of the player.
    /// @return count Casts in the Mid and Deep zones.
    function castsMidOrDeep(GameTypes.PlayerPublic storage player) internal view returns (uint32 count) {
        for (uint256 zone = 1; zone < Catalog.ZONE_COUNT; ++zone) {
            count += player.castsPerZone[zone];
        }
    }

    /// @notice Takes today's snapshot of a player's counters unless it exists.
    /// @param s The game storage.
    /// @param wallet The player.
    function touch(GameTypes.State storage s, address wallet) internal {
        GameTypes.DaySnapshot storage snapshot = s.daySnapshot[wallet];
        uint32 day = today();
        if (snapshot.day == day) return;

        GameTypes.PlayerPublic storage player = s.players[wallet];
        snapshot.day = day;
        snapshot.casts = player.casts;
        snapshot.castsMidOrDeep = castsMidOrDeep(player);
        snapshot.trips = player.trips;
        snapshot.purchases = player.purchases;
        snapshot.exhibits = player.exhibits;
        for (uint256 lake = 0; lake < Catalog.LAKE_COUNT; ++lake) {
            snapshot.castsPerLake[lake] = player.castsPerLake[lake];
        }
    }
}
