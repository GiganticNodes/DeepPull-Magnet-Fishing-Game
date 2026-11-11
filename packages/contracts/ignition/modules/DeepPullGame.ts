import { LAKE_IDS, ZONE_IDS } from '@deeppull/game-data';
import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys one season instance: the logic libraries, the game, and the leaf handles of all 12
 * lake zone tables, after which the season accepts registrations.
 *
 * Parameters, all required and fixed for the life of the instance:
 * - `seasonStart`: first second of the season, Unix time.
 * - `seasonEnd`: first second after the season, Unix time.
 * - `playerCap`: registered players the season accepts.
 */
export default buildModule('DeepPullGame', (m) => {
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

  const game = m.contract('DeepPullGame', [seasonStart, seasonEnd, playerCap], {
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
    for (const zone of ZONE_IDS) {
      m.call(game, 'initLakeZone', [lakeId, zone], {
        id: `initLake${String(lakeId)}Zone${String(zone)}`,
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
