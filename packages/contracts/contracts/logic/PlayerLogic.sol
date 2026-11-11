// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Catalog} from "../generated/Catalog.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {DayCounters} from "../libraries/DayCounters.sol";
import {GameTypes} from "../libraries/GameTypes.sol";

/// @title Registration, session keys, travel, and towing
/// @notice Runs through delegatecall from `DeepPullGame`, so storage and ACL ownership stay there.
/// @dev Every check reads public state only. The single encrypted effect is the tow fee.
library PlayerLogic {
    uint256 private constant METERS_PER_KM = 1000;

    /// @notice Creates the player profile of PRD 8.1 for the calling wallet.
    /// @param s The game storage.
    /// @param sessionKey Session key to authorize, or the zero address for none.
    /// @param sessionExpiry Timestamp at which the session key stops working.
    /// @param gasMoney ETH to forward to the session key.
    function register(
        GameTypes.State storage s,
        address sessionKey,
        uint64 sessionExpiry,
        uint256 gasMoney
    ) external {
        address wallet = msg.sender;
        if (s.tablesInitialized != GameTypes.TABLE_COUNT) revert IDeepPullGame.TablesNotReady();
        if (block.timestamp >= s.seasonEnd) revert IDeepPullGame.SeasonEnded();
        GameTypes.PlayerPublic storage player = s.players[wallet];
        if (player.registered) revert IDeepPullGame.AlreadyRegistered();
        // An address that plays for someone else cannot also be a player.
        if (s.sessionOwner[wallet] != address(0)) revert IDeepPullGame.InvalidSessionKey();
        if (s.playerList.length >= s.playerCap) revert IDeepPullGame.PlayerCapReached();

        player.registered = true;
        player.location = Catalog.TOWN;
        player.vehicleClass = 1;
        player.arrivalTime = uint64(block.timestamp);
        player.cableLevel = 1;
        player.lakePermits = 1; // Village Pond
        player.magnetLevel[0] = 1;
        for (uint256 vehicle = 0; vehicle < Catalog.CLASS_COUNT; ++vehicle) {
            player.cargoLevel[vehicle] = 1;
        }
        s.playerList.push(wallet);

        // The starting balance is public knowledge, so trivial encryption leaks nothing.
        euint64 coins = FHE.asEuint64(Catalog.STARTING_COINS);
        s.secrets[wallet].coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);

        emit IDeepPullGame.PlayerRegistered(wallet, sessionKey);
        _setSession(s, wallet, sessionKey, sessionExpiry, gasMoney);
    }

    /// @notice Replaces or revokes the session key of the calling wallet.
    /// @param s The game storage.
    /// @param sessionKey The new session key, or the zero address to revoke.
    /// @param sessionExpiry Timestamp at which the new key stops working.
    /// @param gasMoney ETH to forward to the new session key.
    function setSession(
        GameTypes.State storage s,
        address sessionKey,
        uint64 sessionExpiry,
        uint256 gasMoney
    ) external {
        if (!s.players[msg.sender].registered) revert IDeepPullGame.WalletOnly();
        _setSession(s, msg.sender, sessionKey, sessionExpiry, gasMoney);
    }

    /// @notice Moves a player between Town and the lakes (PRD 8.3).
    /// @param s The game storage.
    /// @param wallet The player.
    /// @param destination 0 Town, 1 to 4 lakes.
    /// @param vehicleClass Vehicle to drive, 1 to 4.
    function travel(GameTypes.State storage s, address wallet, uint8 destination, uint8 vehicleClass) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        if (block.timestamp < player.arrivalTime) revert IDeepPullGame.NotArrived(player.arrivalTime);
        if (destination > Catalog.LAKE_COUNT) revert IDeepPullGame.UnknownLocation(destination);
        uint8 from = player.location;
        if (destination == from) revert IDeepPullGame.SameLocation();
        if (vehicleClass == 0 || vehicleClass > Catalog.CLASS_COUNT || player.magnetLevel[vehicleClass - 1] == 0) {
            revert IDeepPullGame.VehicleNotOwned(vehicleClass);
        }
        if (vehicleClass != player.vehicleClass && from != Catalog.TOWN) {
            revert IDeepPullGame.VehicleChangeOutsideTown();
        }
        if (destination != Catalog.TOWN) {
            if (player.lakePermits & (1 << (destination - 1)) == 0) revert IDeepPullGame.PermitMissing(destination);
            if (Catalog.toolMask(destination) & (1 << (vehicleClass - 1)) == 0) {
                revert IDeepPullGame.VehicleNotAllowed(destination, vehicleClass);
            }
        }

        // All roads meet at the town junction, so a trip is the sum of both distances from Town.
        uint256 meters = uint256(Catalog.distanceMeters(from)) + Catalog.distanceMeters(destination);
        uint256 fuelNeeded = (meters * Catalog.fuelPerKm(vehicleClass)) / METERS_PER_KM;
        uint256 tank = player.fuel[vehicleClass - 1];
        if (tank < fuelNeeded) revert IDeepPullGame.NotEnoughFuel(fuelNeeded, tank);

        uint64 arrivalTime = uint64(block.timestamp + (meters * Catalog.TRAVEL_SECONDS_PER_KM) / METERS_PER_KM);
        player.fuel[vehicleClass - 1] = uint16(tank - fuelNeeded);
        player.location = destination;
        player.vehicleClass = vehicleClass;
        player.arrivalTime = arrivalTime;
        // A round trip is complete when the player is back in Town.
        if (destination == Catalog.TOWN) {
            // The trip counter is about to change: keep what it was at the start of the day.
            DayCounters.touch(s, wallet);
            player.trips += 1;
        }

        emit IDeepPullGame.Traveled(wallet, from, destination, vehicleClass, arrivalTime);
    }

    /// @notice Tows a stranded vehicle back to Town and charges the fee (PRD 8.3).
    /// @param s The game storage.
    /// @param wallet The player.
    function towToTown(GameTypes.State storage s, address wallet) external {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        uint8 from = player.location;
        if (from == Catalog.TOWN) revert IDeepPullGame.NotAtLake();
        if (block.timestamp < player.arrivalTime) revert IDeepPullGame.NotArrived(player.arrivalTime);

        uint8 vehicleClass = player.vehicleClass;
        uint256 meters = Catalog.distanceMeters(from);
        uint256 fuelNeeded = (meters * Catalog.fuelPerKm(vehicleClass)) / METERS_PER_KM;
        // The starter car needs no fuel, so it is never towed.
        if (player.fuel[vehicleClass - 1] >= fuelNeeded) revert IDeepPullGame.TowNotNeeded();

        player.location = Catalog.TOWN;
        player.arrivalTime = uint64(
            block.timestamp + Catalog.TOW_TIME_FACTOR * ((meters * Catalog.TRAVEL_SECONDS_PER_KM) / METERS_PER_KM)
        );

        // The fee is public, the balance is not: subtract with saturation at zero.
        uint64 fee = Catalog.towFee(vehicleClass);
        GameTypes.PlayerSecret storage secret = s.secrets[wallet];
        euint64 coins = FHE.select(FHE.ge(secret.coins, fee), FHE.sub(secret.coins, fee), s.zero64);
        secret.coins = coins;
        FHE.allowThis(coins);
        FHE.allow(coins, wallet);

        emit IDeepPullGame.Towed(wallet, vehicleClass);
    }

    function _setSession(
        GameTypes.State storage s,
        address wallet,
        address sessionKey,
        uint64 sessionExpiry,
        uint256 gasMoney
    ) private {
        GameTypes.PlayerPublic storage player = s.players[wallet];
        address previous = player.sessionKey;
        if (previous != address(0)) delete s.sessionOwner[previous];

        if (sessionKey == address(0)) {
            // Revocation. There is no key to forward gas money to.
            if (gasMoney != 0) revert IDeepPullGame.InvalidSessionKey();
            player.sessionKey = address(0);
            player.sessionExpiry = 0;
        } else {
            if (
                sessionKey == wallet || s.players[sessionKey].registered || s.sessionOwner[sessionKey] != address(0)
            ) {
                revert IDeepPullGame.InvalidSessionKey();
            }
            if (sessionExpiry <= block.timestamp || sessionExpiry > block.timestamp + Catalog.SESSION_MAX_SECONDS) {
                revert IDeepPullGame.InvalidSessionExpiry();
            }
            s.sessionOwner[sessionKey] = wallet;
            player.sessionKey = sessionKey;
            player.sessionExpiry = sessionExpiry;
        }
        emit IDeepPullGame.SessionChanged(wallet, sessionKey, player.sessionExpiry);

        if (gasMoney != 0) {
            // The session key holds gas money only. It never receives a decryption grant.
            (bool sent, ) = sessionKey.call{value: gasMoney}("");
            if (!sent) revert IDeepPullGame.GasForwardFailed();
        }
    }
}
