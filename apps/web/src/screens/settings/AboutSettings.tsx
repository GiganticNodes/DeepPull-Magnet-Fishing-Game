import { Button, Row, RowList } from '@deeppull/ui';
import { useId } from 'react';

import { openCredits } from '../credits/CreditsScreen.tsx';
import './settings-sections.css';

/**
 * The way to the credits (PRD 14: every third party asset with its license). The credits sheet
 * sits under the panels, so the settings sheet closes first.
 */
export function AboutSettings({ onLeave }: { readonly onLeave: () => void }) {
  const titleId = useId();
  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        About
      </h3>
      <RowList>
        <Row
          label="Credits"
          meta="Models, textures, sounds, and music by others"
          action={
            <Button
              tone="quiet"
              aria-label="Open the credits"
              onClick={() => {
                onLeave();
                openCredits();
              }}
            >
              Open
            </Button>
          }
        />
      </RowList>
    </section>
  );
}
