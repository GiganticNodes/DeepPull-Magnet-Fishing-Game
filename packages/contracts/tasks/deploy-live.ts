import { runSeasonDeployment } from './deploy-season.ts';

/**
 * Deploys the live season: 30 days, the season judges and competitors play (PRD sections 8.14 and
 * 17). `hardhat run` passes no arguments to a script, so each season has its own entry:
 *
 *   pnpm --filter @deeppull/contracts deploy:live     (Sepolia)
 *   pnpm --filter @deeppull/contracts rehearse:live   (a local node)
 *
 * The procedure is docs/runbooks/season-deploy.md.
 */
await runSeasonDeployment('live');
