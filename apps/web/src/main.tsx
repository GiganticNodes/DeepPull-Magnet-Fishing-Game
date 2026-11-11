// First import: the key of a judge link leaves the address bar before any other module runs.
import { claimJudgeLink } from './app/judge-capture.ts';

import '@deeppull/ui/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element.');

const judgeLink = claimJudgeLink();

createRoot(root).render(
  <StrictMode>
    <App judgeLink={judgeLink} />
  </StrictMode>,
);
