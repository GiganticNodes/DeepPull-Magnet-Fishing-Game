import { runSeasonDeployment } from './deploy-season.ts';

/**
 * Deploys the showcase season: 12 hours, revealed before the submission (PRD sections 8.14 and
 * 17, ADR 0023). `hardhat run` passes no arguments to a script, so each season has its own
 * entry:
 *
 *   pnpm --filter @deeppull/contracts deploy:showcase     (Sepolia)
 *   pnpm --filter @deeppull/contracts rehearse:showcase   (a local node)
 *
 * The procedure is docs/runbooks/season-deploy.md.
 */
await runSeasonDeployment('showcase');
