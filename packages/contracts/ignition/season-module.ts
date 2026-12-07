import { LAKE_IDS, TABLE_SLOTS } from '@deeppull/game-data';
import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Builds the deployment of one season instance: the logic libraries, the game, and the leaf
 * handles of all 12 lake zone tables, after which the season accepts registrations.
 *
 * Parameters, all required and fixed for the life of the instance:
 * - `seasonStart`: first second of the season, Unix time.
 * - `seasonEnd`: first second after the season, Unix time.
 * - `playerCap`: registered players the season accepts.
 *
 * @param id The module id, under which the parameters are given.
 * @param contractName `DeepPullGame` for a real season. `DeepPullGameHarness` adds the test
 * setters and is deployed to a local development node only.
 */
export function buildSeasonModule(
  id: string,
  contractName: 'DeepPullGame' | 'DeepPullGameHarness',
) {
  return buildModule(id, (m) => {
    const seasonStart = m.getParameter<bigint>('seasonStart');
    const seasonEnd = m.getParameter<bigint>('seasonEnd');
    const playerCap = m.getParameter<number>('playerCap');

    const lakeTables = m.library('LakeTables');
    const playerLogic = m.library('PlayerLogic');
    const castLogic = m.library('CastLogic', { libraries: { LakeTables: lakeTables } });
    const shopLogic = m.library('ShopLogic');
    const containerLogic = m.library('ContainerLogic');
    const lakebedLogic = m.library('LakebedLogic', { libraries: { LakeTables: lakeTables } });
    const townLogic = m.library('TownLogic');
    const museumLogic = m.library('MuseumLogic');
    const revealLogic = m.library('RevealLogic', { libraries: { LakeTables: lakeTables } });

    const game = m.contract(contractName, [seasonStart, seasonEnd, playerCap], {
      id: 'DeepPullGame',
      libraries: {
        LakeTables: lakeTables,
        PlayerLogic: playerLogic,
        CastLogic: castLogic,
        ShopLogic: shopLogic,
        ContainerLogic: containerLogic,
        LakebedLogic: lakebedLogic,
        TownLogic: townLogic,
        MuseumLogic: museumLogic,
        RevealLogic: revealLogic,
      },
    });

    for (const lakeId of LAKE_IDS) {
      for (const slot of TABLE_SLOTS) {
        m.call(game, 'initLakeZone', [lakeId, slot], {
          id: `initLake${String(lakeId)}Zone${String(slot)}`,
        });
      }
    }

    return {
      game,
      lakeTables,
      playerLogic,
      castLogic,
      shopLogic,
      containerLogic,
      lakebedLogic,
      townLogic,
      museumLogic,
      revealLogic,
    };
  });
}
