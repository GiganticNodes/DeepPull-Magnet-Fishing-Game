// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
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

    /// @notice Puts a player at a location with a vehicle, arrived, whatever the roads allow.
    /// @param player The wallet address.
    /// @param location 0 Town, 1 to 4 lakes.
    /// @param vehicleClass Vehicle the player stands there with, 1 to 4.
    function setPosition(address player, uint8 location, uint8 vehicleClass) external {
        _s.players[player].location = location;
        _s.players[player].vehicleClass = vehicleClass;
        _s.players[player].arrivalTime = 0;
    }

    /// @notice Grants a lake permit.
    /// @param player The wallet address.
    /// @param lakeId Lake, 1 to 4.
    function grantPermit(address player, uint8 lakeId) external {
        _s.players[player].lakePermits |= uint8(1 << (lakeId - 1));
    }

    /// @notice Sets whether the player owns the Bomb Disposal Kit.
    /// @param player The wallet address.
    /// @param owned Whether the kit is owned.
    function setBombKit(address player, bool owned) external {
        _s.players[player].bombKit = owned;
    }

    /// @notice Puts a chosen roll into a lakebed cell and clears its cooldown.
    /// @param owner The player for a private lake, the zero address for the shared lake.
    /// @param lakeId Lake, 1 to 4.
    /// @param cellIndex Cell, `y * 12 + x`.
    /// @param plainRoll The roll, which decides what the cell holds.
    function setCellRoll(address owner, uint8 lakeId, uint16 cellIndex, uint16 plainRoll) external {
        euint16 roll = FHE.asEuint16(plainRoll);
        _s.cells[owner][lakeId][cellIndex].roll = roll;
        _s.cells[owner][lakeId][cellIndex].generated = true;
        _s.cells[owner][lakeId][cellIndex].lastCastAt = 0;
        FHE.allowThis(roll);
    }

    /// @notice Handle of a cell roll. Nobody can decrypt it; tests read it from the cleartext mock.
    /// @param owner The player for a private lake, the zero address for the shared lake.
    /// @param lakeId Lake, 1 to 4.
    /// @param cellIndex Cell, `y * 12 + x`.
    /// @return roll The roll handle.
    function cellRollOf(address owner, uint8 lakeId, uint16 cellIndex) external view returns (euint16 roll) {
        return _s.cells[owner][lakeId][cellIndex].roll;
    }

    /// @notice Sets the cargo of one vehicle, with the grants of the ACL matrix.
    /// @param player The wallet address.
    /// @param vehicleClass Vehicle, 1 to 4.
    /// @param grams Cargo weight.
    /// @param value Cargo value.
    function setCargo(address player, uint8 vehicleClass, uint32 grams, uint64 value) external {
        euint32 cargoGrams = FHE.asEuint32(grams);
        euint64 cargoValue = FHE.asEuint64(value);
        _s.secrets[player].cargoGrams[vehicleClass - 1] = cargoGrams;
        _s.secrets[player].cargoValue[vehicleClass - 1] = cargoValue;
        FHE.allowThis(cargoGrams);
        FHE.allow(cargoGrams, player);
        FHE.allowThis(cargoValue);
        FHE.allow(cargoValue, player);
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
