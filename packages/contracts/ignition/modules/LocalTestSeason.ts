import { buildSeasonModule } from '../season-module.ts';

/**
 * A development season for a local Hardhat node with test controls: the game is the test
 * harness, whose setters give a test wallet coins or maps so that a developer can reach any
 * screen without playing up to it. Never deploy it to a public network: the setters have no
 * access control. Parameters under `LocalTestSeason`: `seasonStart`, `seasonEnd`, `playerCap`.
 */
export default buildSeasonModule('LocalTestSeason', 'DeepPullGameHarness');
