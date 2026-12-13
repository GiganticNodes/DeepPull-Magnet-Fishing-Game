# 0023: A 12 hour showcase season, both seasons deployed on December 13

- Status: accepted
- Date: 2026-12-13

## Context

The submission has two season instances (PRD sections 8.14, 17, and 18.3): the `showcase` season, which must be finished and fully revealed before submission so the judges can open the Verification page and call `verifyRecord` at once, and the `live` season, which runs 30 days for play and holds the judge wallets. The plan of PRD section 17 deployed the showcase season on December 3 (48 hours, ends December 5, revealed December 6) and the live season on December 9 (ends January 8, 2027).

Neither date was kept: on December 13, 2026, nothing is deployed on Sepolia yet (`packages/contracts/deployments/sepolia/` is empty). The submission deadline is December 14, 2026, 23:59 AOE, which is December 15, 11:59 UTC. A 48 hour showcase season deployed on December 13 would end on December 15 at the earliest, too close to the deadline (or past it), and the time before that is already taken by the Sepolia smoke season and its `test:sepolia` measurement (`docs/runbooks/sepolia-smoke.md`), the play of the season itself, and the reveal, which takes one `revealRecords` batch per 40 cast records and is resumed until it reports complete (`docs/runbooks/season-reveal.md`). A season length is a constructor argument and can never change once deployed, so the length had to be decided before the deployment.

## Decision

**Length.** `SHOWCASE_SEASON_SECONDS` in `packages/game-data/src/rules.ts` is 12 hours (43,200 s; it was 48 hours, 172,800 s). The deploy script reads it as before (`packages/contracts/tasks/season-window.ts`), and the codegen carries it into the generated JSON as `showcaseSeasonSeconds`. No contract code changed: the window is a constructor argument, so this is game data and a season that is not deployed yet.

**Dates.** The developer decided on 2026-12-13 to deploy both seasons that day. The showcase season ends 12 hours after its deployment and is revealed the same day or on December 14. The live season keeps its 30 days (`LIVE_SEASON_SECONDS`) and ends 30 days after its deployment, about January 12, 2027. It does not wait for the showcase reveal.

**Why 12 hours.** It is long enough for the demo bot and a few people to play a real round (the main progression takes about 3 h 43 at the median in the simulation of PRD section 9, so a player can reach the late game within the window) and to leave enough cast records for the Verification page to be worth inspecting. It is short enough that the season ends, the reveal runs, and a failed reveal step can be resumed with more than a day left before the deadline.

## Consequences

- The showcase season shows a shorter round than the 48 hours of the plan: fewer players reach the late game in it and it holds fewer records. It still runs the whole reveal and verification flow, which is what it exists for (PRD section 18.3).
- Fewer cast records also mean fewer `revealRecords` batches, so the reveal costs the season operations wallet less gas and finishes sooner.
- The judge wallets and the long play stay on the live season, as before.
- The old dates remain in historical records (the plans under `docs/superpowers/plans/` and earlier ADRs); the current dates are in PRD section 17 and `docs/runbooks/season-deploy.md`.
- Tests that pin the showcase length (`packages/contracts/test/tasks/season-window.test.ts`, `season-files.test.ts`) now expect 43,200 s.
