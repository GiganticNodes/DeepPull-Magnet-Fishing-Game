import { buildSeasonModule } from '../season-module.ts';

/**
 * Deploys one season instance: the logic libraries, the game, and the leaf handles of all 12
 * lake zone tables. Parameters under `DeepPullGame`: `seasonStart`, `seasonEnd`, `playerCap`.
 */
export default buildSeasonModule('DeepPullGame', 'DeepPullGame');
