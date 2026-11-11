import { NO_JUDGE_LINK, reloadOnJudgeFragment, takeJudgeLink, type JudgeLink } from './judge.ts';

/**
 * Takes the judge link out of the address bar as the page starts. `main.tsx` imports this
 * module first, so the key is gone from the URL before any other module of the client runs.
 *
 * Leaving the judge wallet reloads the page: the address no longer holds the key, so the new
 * page starts without it, and nothing the judge wallet signed or decrypted stays in memory.
 */
let captured: JudgeLink = takeJudgeLink(window);
reloadOnJudgeFragment(window);
if (captured.kind === 'judge') {
  captured.wallet.onForget(() => {
    window.location.reload();
  });
}

/** The judge link of this page load. It is handed out once; later calls get none. */
export function claimJudgeLink(): JudgeLink {
  const link = captured;
  captured = NO_JUDGE_LINK;
  return link;
}
