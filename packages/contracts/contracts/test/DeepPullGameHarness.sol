// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {DeepPullGame} from "../core/DeepPullGame.sol";

/// @title Test harness for DeepPullGame
/// @notice Adds setters that put a player into a chosen public or encrypted state, so that a test
/// can reach a situation without playing up to it. For tests only: never deploy it to a network.
contract DeepPullGameHarness is DeepPullGame {
    /// @param seasonStart First second of the season.
    /// @param seasonEnd First second after the season.
    /// @param playerCap Registered players the season accepts.
    constructor(
        uint64 seasonStart,
        uint64 seasonEnd,
        uint16 playerCap
    ) DeepPullGame(seasonStart, seasonEnd, playerCap) {}

    /// @notice Sets a magnet level, which also decides whether the vehicle is owned.
    /// @param player The wallet address.
    /// @param toolClass Tool class, 1 to 4.
    /// @param level Magnet level, 0 for not owned.
    function setMagnetLevel(address player, uint8 toolClass, uint8 level) external {
        _s.players[player].magnetLevel[toolClass - 1] = level;
    }

    /// @notice Sets the fuel of one vehicle.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle, 1 to 4.
    /// @param units Fuel units.
    function setFuel(address player, uint8 vehicleClass, uint16 units) external {
        _s.players[player].fuel[vehicleClass - 1] = units;
    }

    /// @notice Grants a lake permit.
    /// @param player The wallet address.
    /// @param lakeId Lake, 1 to 4.
    function grantPermit(address player, uint8 lakeId) external {
        _s.players[player].lakePermits |= uint8(1 << (lakeId - 1));
    }

    /// @notice Sets the coin balance, with the grants of the ACL matrix.
    /// @param player The wallet address.
    /// @param amount The new balance.
    function setCoins(address player, uint64 amount) external {
        euint64 coins = FHE.asEuint64(amount);
        _s.secrets[player].coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, player);
    }
}
