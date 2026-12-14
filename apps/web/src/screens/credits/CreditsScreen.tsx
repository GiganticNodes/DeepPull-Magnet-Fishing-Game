import './credits.css';

import { Row, RowList, Sheet } from '@deeppull/ui';
import { Fragment, useMemo } from 'react';
import { create } from 'zustand';

import {
  creditsMarkdownFrom,
  licenseName,
  parseCredits,
  segmentText,
  type CreditSegment,
} from './credits.ts';

// CREDITS.md is not tracked in git, so a build from a fresh clone has no such file. A glob that
// matches nothing yields an empty object instead of failing the build; the sheet is then empty.
const creditsMarkdown = creditsMarkdownFrom(
  import.meta.glob<string>('../../../../../CREDITS.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);

interface CreditsState {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
}

/** Whether the credits sheet is open. Any screen may open it: `openCredits()`. */
export const useCreditsStore = create<CreditsState>()((set) => ({
  open: false,
  setOpen(open) {
    set({ open });
  },
}));

/** Opens the credits sheet. */
export function openCredits(): void {
  useCreditsStore.getState().setOpen(true);
}

function Segments({ segments }: { readonly segments: readonly CreditSegment[] }) {
  return segments.map((segment, index) => (
    <Fragment key={index}>
      {segment.kind === 'link' ? (
        <a href={segment.href} target="_blank" rel="noreferrer noopener">
          {segment.text}
        </a>
      ) : segment.kind === 'code' ? (
        <code>{segment.text}</code>
      ) : (
        segment.text
      )}
    </Fragment>
  ));
}

/**
 * The credits (PRD 14): every third party asset with its license, as rows: the asset, its
 * license under it, and its use and source behind the row. The rows come from `CREDITS.md`.
 */
export function CreditsScreen() {
  const open = useCreditsStore((state) => state.open);
  const setOpen = useCreditsStore((state) => state.setOpen);
  const credits = useMemo(() => parseCredits(creditsMarkdown), []);
  return (
    <Sheet
      open={open}
      title="Credits"
      className="dp-credits"
      onClose={() => {
        setOpen(false);
      }}
    >
      {credits.length === 0 ? (
        <p className="dp-credits__empty">The credits list is not part of this build.</p>
      ) : null}
      <RowList label="Third party assets">
        {credits.map((credit) => (
          <Row
            key={segmentText(credit.asset)}
            // The label and the line under it sit inside the row's button: plain text only.
            label={segmentText(credit.asset)}
            meta={licenseName(credit.license)}
            details={
              <dl className="dp-credits__details">
                <dt>License</dt>
                <dd>
                  <Segments segments={credit.license} />
                </dd>
                <dt>Used for</dt>
                <dd>
                  <Segments segments={credit.usedFor} />
                </dd>
                <dt>Source</dt>
                <dd>
                  <Segments segments={credit.source} />
                </dd>
              </dl>
            }
          />
        ))}
      </RowList>
    </Sheet>
  );
}
