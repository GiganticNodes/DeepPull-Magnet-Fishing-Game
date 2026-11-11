// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {FheLookup} from "../libraries/FheLookup.sol";

/// @title Test harness for FheLookup
/// @notice Runs the encrypted lookup on a roll the test chooses. It encrypts that roll trivially,
/// which a real contract never does with a secret. For tests only: never deploy it to a network.
contract FheLookupHarness is ZamaEthereumConfig {
    mapping(uint8 lakeId => mapping(uint8 zone => euint64[] leaves)) private _leaves;

    euint16 private _roll;
    euint64 private _word;
    euint8 private _code;
    euint32 private _grams;
    euint64 private _value;
    euint64 private _difference;

    /// @notice Stores the leaf handles of one lake zone.
    /// @param lakeId Lake, 1 to 4.
    /// @param zone Zone, 0 to 2.
    function initLakeZone(uint8 lakeId, uint8 zone) external {
        FheLookup.storeLeaves(LakeTables.words(lakeId, zone), _leaves[lakeId][zone]);
    }

    /// @notice Looks up a roll chosen by the test.
    /// @param lakeId Lake, 1 to 4.
    /// @param zone Zone, 0 to 2.
    /// @param plainRoll The plaintext roll.
    function lookupRoll(uint8 lakeId, uint8 zone, uint16 plainRoll) external {
        _lookup(lakeId, zone, FHE.asEuint16(plainRoll));
    }

    /// @notice Looks up a fresh encrypted random roll.
    /// @param lakeId Lake, 1 to 4.
    /// @param zone Zone, 0 to 2.
    function lookupRandom(uint8 lakeId, uint8 zone) external {
        _lookup(lakeId, zone, FHE.randEuint16());
    }

    /// @notice Computes the saturating difference of two plaintext amounts.
    /// @param a The balance.
    /// @param b The amount to subtract.
    function saturatingSub(uint64 a, uint64 b) external {
        _difference = FheLookup.saturatingSub(FHE.asEuint64(a), FHE.asEuint64(b), FHE.asEuint64(0));
        FHE.allowThis(_difference);
    }

    /// @notice Handle of the last roll.
    /// @return The roll handle.
    function roll() external view returns (euint16) {
        return _roll;
    }

    /// @notice Handle of the last outcome word.
    /// @return The word handle.
    function word() external view returns (euint64) {
        return _word;
    }

    /// @notice Handle of the last unpacked item code.
    /// @return The code handle.
    function code() external view returns (euint8) {
        return _code;
    }

    /// @notice Handle of the last unpacked weight.
    /// @return The grams handle.
    function grams() external view returns (euint32) {
        return _grams;
    }

    /// @notice Handle of the last unpacked value.
    /// @return The value handle.
    function value() external view returns (euint64) {
        return _value;
    }

    /// @notice Handle of the last saturating difference.
    /// @return The difference handle.
    function difference() external view returns (euint64) {
        return _difference;
    }

    function _lookup(uint8 lakeId, uint8 zone, euint16 encryptedRoll) private {
        _roll = encryptedRoll;
        _word = FheLookup.lookup(encryptedRoll, LakeTables.lowerBounds(lakeId, zone), _leaves[lakeId][zone]);
        (_code, _grams, _value) = FheLookup.unpack(_word);
        FHE.allowThis(_roll);
        FHE.allowThis(_word);
        FHE.allowThis(_code);
        FHE.allowThis(_grams);
        FHE.allowThis(_value);
    }
}
