// First import: the key of a judge link leaves the address bar before any other module runs.
import { claimJudgeLink } from './app/judge-capture.ts';

import '@deeppull/ui/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App.tsx';
import { markClientStarted, reportClientFailure } from './app/boot.ts';
import { crashReport, ErrorBoundary } from './app/ErrorBoundary.tsx';

// Every module of the start loaded and ran: from here the error boundaries own every crash.
markClientStarted(window);

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element.');

const judgeLink = claimJudgeLink();

createRoot(root, {
  // A crash past the last boundary (the crash screen itself broke, for example two copies of
  // React from an outdated cached file): React unmounted the game, so the boot guard reloads once
  // or shows its failed screen again instead of an empty page.
  onUncaughtError(error) {
    console.error('Deep Pull: the game crashed.', crashReport(error, import.meta.env.DEV));
    reportClientFailure(window, error, import.meta.env.DEV);
  },
}).render(
  <StrictMode>
    {/* The last net: a crash of the page frame itself shows the crash screen, never a blank page. */}
    <ErrorBoundary>
      <App judgeLink={judgeLink} />
    </ErrorBoundary>
  </StrictMode>,
);
