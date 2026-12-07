// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Catalog} from "../generated/Catalog.sol";
import {ContainerTables} from "../generated/ContainerTables.sol";
import {LakeTables} from "../generated/LakeTables.sol";
import {IDeepPullGame} from "../interfaces/IDeepPullGame.sol";
import {FheLookup} from "../libraries/FheLookup.sol";
import {GameTypes} from "../libraries/GameTypes.sol";
import {CastLogic} from "../logic/CastLogic.sol";
import {ContainerLogic} from "../logic/ContainerLogic.sol";
import {LakebedLogic} from "../logic/LakebedLogic.sol";
import {MuseumLogic} from "../logic/MuseumLogic.sol";
import {PlayerLogic} from "../logic/PlayerLogic.sol";
import {RevealLogic} from "../logic/RevealLogic.sol";
import {ShopLogic} from "../logic/ShopLogic.sol";
import {TownLogic} from "../logic/TownLogic.sol";

/// @title Deep Pull: one season instance
/// @notice Holds the storage and the external API of a season. Large bodies live in deployed logic
/// libraries that run through delegatecall. The season start, end, and player cap are fixed at
/// deployment, and the contract is not upgradeable: a new season is a new deployment.
/// @dev The owner can pause and unpause new gameplay actions and nothing else. The owner cannot
/// mint coins, read encrypted data, change odds or prices, or change the season.
contract DeepPullGame is ZamaEthereumConfig, Ownable2Step, IDeepPullGame {
    GameTypes.State internal _s;

    /// @dev New gameplay actions need a running season that is not paused.
    modifier whenRunning() {
        if (_s.paused) revert GamePaused();
        _requireSeason();
        _;
    }

    /// @dev Selling needs a running season and ignores the pause. The owner can therefore never
    /// keep a cargo out of the standings, and lifetime earnings are final when the season ends.
    modifier duringSeason() {
        _requireSeason();
        _;
    }

    /// @param seasonStart First second of the season.
    /// @param seasonEnd First second after the season.
    /// @param playerCap Registered players the season accepts.
    constructor(uint64 seasonStart, uint64 seasonEnd, uint16 playerCap) Ownable(msg.sender) {
        if (seasonEnd <= seasonStart || playerCap == 0) revert InvalidSeason();
        _s.seasonStart = seasonStart;
        _s.seasonEnd = seasonEnd;
        _s.playerCap = playerCap;

        // Public constants the encrypted logic selects between. Storing the handles once is
        // cheaper than encrypting them on every cast.
        for (uint8 code = 0; code < GameTypes.RESULT_COUNT; ++code) {
            euint8 handle = FHE.asEuint8(code);
            FHE.allowThis(handle);
            _s.resultCodes[code] = handle;
        }
        euint64 zero = FHE.asEuint64(0);
        FHE.allowThis(zero);
        _s.zero64 = zero;
        euint32 zero32 = FHE.asEuint32(0);
        FHE.allowThis(zero32);
        _s.zero32 = zero32;
        euint16 zero16 = FHE.asEuint16(0);
        FHE.allowThis(zero16);
        _s.zero16 = zero16;

        // The container tables are small: their leaves are stored here, not by a later call.
        FheLookup.storeLeaves(ContainerTables.thresholdWords(), _s.containerLeaves);
        FheLookup.storeLeaves(ContainerTables.tierWords(), _s.tierLeaves);
        FheLookup.storeLeaves(ContainerTables.contentValueWords(), _s.contentValueLeaves);
    }

    /// @inheritdoc IDeepPullGame
    function initLakeZone(uint8 lakeId, uint8 zone) external {
        FheLookup.storeLeaves(LakeTables.words(lakeId, zone), _s.leaves[lakeId][zone]);
        _s.tablesInitialized += 1;
        emit LakeZoneInitialized(lakeId, zone);
    }

    /// @inheritdoc IDeepPullGame
    function register(address sessionKey, uint64 sessionExpiry) external payable {
        PlayerLogic.register(_s, sessionKey, sessionExpiry, msg.value);
    }

    /// @inheritdoc IDeepPullGame
    function setSession(address sessionKey, uint64 sessionExpiry) external payable {
        PlayerLogic.setSession(_s, sessionKey, sessionExpiry, msg.value);
    }

    /// @inheritdoc IDeepPullGame
    function travel(uint8 destination, uint8 vehicleClass) external whenRunning {
        PlayerLogic.travel(_s, _player(), destination, vehicleClass);
    }

    /// @inheritdoc IDeepPullGame
    function towToTown() external whenRunning {
        PlayerLogic.towToTown(_s, _player());
    }

    /// @inheritdoc IDeepPullGame
    function cast(uint16 cellIndex, uint8 toolClass, uint16 anchorCell) external whenRunning {
        CastLogic.cast(_s, _player(), cellIndex, toolClass, anchorCell);
    }

    /// @inheritdoc IDeepPullGame
    function openContainer(uint256 recordId) external whenRunning {
        ContainerLogic.openContainer(_s, _player(), recordId);
    }

    /// @inheritdoc IDeepPullGame
    function mapCountOf(address player) external view returns (euint8 maps) {
        return _s.secrets[player].mapCount;
    }

    /// @inheritdoc IDeepPullGame
    function scan(uint16 centerCell) external whenRunning {
        LakebedLogic.scan(_s, _player(), centerCell);
    }

    /// @inheritdoc IDeepPullGame
    function scanCount(address player) external view returns (uint256 count) {
        return _s.scans[player].length;
    }

    /// @inheritdoc IDeepPullGame
    function getScan(address player, uint256 scanId) external view returns (GameTypes.ScanRecord memory scanRecord) {
        return _s.scans[player][scanId];
    }

    /// @inheritdoc IDeepPullGame
    function scanChargesOf(address player) external view returns (uint8 charges, uint64 nextChargeAt) {
        GameTypes.PlayerPublic storage profile = _s.players[player];
        uint64 since;
        (charges, since) = LakebedLogic.charges(profile);
        uint8 level = profile.detectorLevel;
        if (level != 0 && charges < Catalog.detectorMaxCharges(level)) {
            nextChargeAt = since + Catalog.detectorRechargeSeconds(level);
        }
    }

    /// @inheritdoc IDeepPullGame
    function useTreasureMap(uint16 cellIndex, uint16 anchorCell) external whenRunning {
        LakebedLogic.useTreasureMap(_s, _player(), cellIndex, anchorCell);
    }

    /// @inheritdoc IDeepPullGame
    function claimMission(uint32 day, uint8 index) external whenRunning {
        TownLogic.claimMission(_s, _player(), day, index);
    }

    /// @inheritdoc IDeepPullGame
    function daySnapshotOf(address player) external view returns (GameTypes.DaySnapshot memory snapshot) {
        return _s.daySnapshot[player];
    }

    /// @inheritdoc IDeepPullGame
    function missionClaimedOf(address player, uint32 day) external view returns (uint8 claimedMask) {
        return _s.missionClaimed[player][day];
    }

    /// @inheritdoc IDeepPullGame
    function equipCosmetic(uint8 slot, uint8 cosmeticId) external whenRunning {
        TownLogic.equipCosmetic(_s, _player(), slot, cosmeticId);
    }

    /// @inheritdoc IDeepPullGame
    function exhibit(uint256 recordId) external {
        // A new gameplay action, so a pause stops it. The season end does not.
        if (_s.paused) revert GamePaused();
        MuseumLogic.exhibit(_s, _player(), recordId);
    }

    /// @inheritdoc IDeepPullGame
    function finalizeExhibit(
        address player,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        MuseumLogic.finalizeExhibit(_s, player, recordId, abiEncodedCleartexts, decryptionProof);
    }

    /// @inheritdoc IDeepPullGame
    function museumOf(address player) external view returns (GameTypes.Museum memory museum) {
        return _s.museum[player];
    }

    /// @inheritdoc IDeepPullGame
    function firstFinderOf(uint8 code) external view returns (address player) {
        return _s.firstFinder[code];
    }

    /// @inheritdoc IDeepPullGame
    function sellCargo(uint8 vehicleClass) external duringSeason {
        ShopLogic.sellCargo(_s, _player(), vehicleClass);
    }

    /// @inheritdoc IDeepPullGame
    function sellItems(uint8 vehicleClass, uint256[] calldata recordIds) external duringSeason {
        ShopLogic.sellItems(_s, _player(), vehicleClass, recordIds);
    }

    /// @inheritdoc IDeepPullGame
    function requestPurchase(uint16 sku, uint16 quantity) external whenRunning {
        ShopLogic.requestPurchase(_s, _player(), sku, quantity);
    }

    /// @inheritdoc IDeepPullGame
    function finalizePurchase(
        address player,
        uint256 purchaseId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        ShopLogic.finalizePurchase(_s, player, purchaseId, abiEncodedCleartexts, decryptionProof);
    }

    /// @inheritdoc IDeepPullGame
    function pendingPurchaseOf(
        address player
    ) external view returns (bool exists, uint64 purchaseId, uint16 sku, uint16 quantity, ebool ok) {
        GameTypes.PendingPurchase storage pending = _s.pendingPurchase[player];
        return (pending.exists, pending.id, pending.sku, pending.quantity, pending.ok);
    }

    /// @inheritdoc IDeepPullGame
    function recordCount(address player) external view returns (uint256 count) {
        return _s.records[player].length;
    }

    /// @inheritdoc IDeepPullGame
    function getRecord(address player, uint256 recordId) external view returns (GameTypes.CastRecord memory record) {
        return _s.records[player][recordId];
    }

    /// @inheritdoc IDeepPullGame
    function cellStatus(address owner, uint8 lakeId, uint16 cellIndex) external view returns (bool generated) {
        return _s.cells[owner][lakeId][cellIndex].generated;
    }

    /// @inheritdoc IDeepPullGame
    function revealScores() external {
        RevealLogic.revealScores(_s);
    }

    /// @inheritdoc IDeepPullGame
    function publishScores(bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external {
        RevealLogic.publishScores(_s, abiEncodedCleartexts, decryptionProof);
    }

    /// @inheritdoc IDeepPullGame
    function revealRecords(address player, uint256 fromRecord, uint16 count) external {
        RevealLogic.revealRecords(_s, player, fromRecord, count);
    }

    /// @inheritdoc IDeepPullGame
    function verifyRecord(
        address player,
        uint256 recordId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        RevealLogic.verifyRecord(_s, player, recordId, abiEncodedCleartexts, decryptionProof);
    }

    /// @inheritdoc IDeepPullGame
    function revealState() external view returns (bool scoresRevealed, bool scoresPublished) {
        return (_s.scoresRevealed, _s.scoresPublished);
    }

    /// @inheritdoc IDeepPullGame
    function finalEarningsOf(address player) external view returns (uint64 earnings) {
        return _s.finalEarnings[player];
    }

    /// @inheritdoc IDeepPullGame
    function recordsRevealedOf(address player) external view returns (uint256 count) {
        return _s.recordsRevealed[player];
    }

    /// @inheritdoc IDeepPullGame
    function pause() external onlyOwner {
        _s.paused = true;
        emit Paused();
    }

    /// @inheritdoc IDeepPullGame
    function unpause() external onlyOwner {
        _s.paused = false;
        emit Unpaused();
    }

    /// @inheritdoc IDeepPullGame
    function tablesReady() external view returns (bool ready) {
        return _s.tablesInitialized == GameTypes.TABLE_COUNT;
    }

    /// @inheritdoc IDeepPullGame
    function season() external view returns (uint64 seasonStart, uint64 seasonEnd, uint16 playerCap, bool paused) {
        return (_s.seasonStart, _s.seasonEnd, _s.playerCap, _s.paused);
    }

    /// @inheritdoc IDeepPullGame
    function playerCount() external view returns (uint256 count) {
        return _s.playerList.length;
    }

    /// @inheritdoc IDeepPullGame
    function playerAt(uint256 index) external view returns (address player) {
        return _s.playerList[index];
    }

    /// @inheritdoc IDeepPullGame
    function getPlayer(address player) external view returns (GameTypes.PlayerPublic memory profile) {
        return _s.players[player];
    }

    /// @inheritdoc IDeepPullGame
    function coinsOf(address player) external view returns (euint64 coins) {
        return _s.secrets[player].coins;
    }

    /// @inheritdoc IDeepPullGame
    function cargoOf(address player, uint8 vehicleClass) external view returns (euint32 grams, euint64 value) {
        GameTypes.PlayerSecret storage secret = _s.secrets[player];
        return (secret.cargoGrams[vehicleClass - 1], secret.cargoValue[vehicleClass - 1]);
    }

    /// @inheritdoc IDeepPullGame
    function lifetimeEarningsOf(address player) external view returns (euint64 earnings) {
        return _s.secrets[player].lifetimeEarnings;
    }

    /// @dev Reverts outside the season.
    function _requireSeason() internal view {
        if (block.timestamp < _s.seasonStart) revert SeasonNotStarted();
        if (block.timestamp >= _s.seasonEnd) revert SeasonEnded();
    }

    /// @dev The player a call acts for: the wallet itself, or the wallet whose active, unexpired
    /// session key is the caller.
    function _player() internal view returns (address wallet) {
        if (_s.players[msg.sender].registered) return msg.sender;
        wallet = _s.sessionOwner[msg.sender];
        if (wallet == address(0)) revert NotAPlayer();
        GameTypes.PlayerPublic storage player = _s.players[wallet];
        if (player.sessionKey != msg.sender || block.timestamp >= player.sessionExpiry) revert NotAPlayer();
    }
}
