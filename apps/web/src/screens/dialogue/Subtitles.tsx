import { CHARACTERS } from '@deeppull/game-data';
import { useEffect } from 'react';

import {
  currentSubtitle,
  readingMs,
  useSubtitleStore,
} from '../../systems/interaction/subtitles.ts';
import { useTutorialStore } from '../../systems/tutorial/tutorial-store.ts';

/**
 * What the characters say, one line at a time near the bottom of the screen with the speaker's
 * name (PRD 5.4, accessibility of PRD 19). A tap on the line or the interact key dismisses it;
 * small talk also leaves by itself after its reading time, and a tutorial line offers to skip
 * its step. Screen readers hear every line through the live region.
 */
export function Subtitles() {
  const line = useSubtitleStore((state) => state.queue[0]);
  const advance = useSubtitleStore((state) => state.advance);
  const skip = useTutorialStore((state) => state.skip);

  useEffect(() => {
    if (line === undefined || line.hold) return;
    const timer = setTimeout(() => {
      if (currentSubtitle()?.key === line.key) advance();
    }, readingMs(line.text));
    return () => {
      clearTimeout(timer);
    };
  }, [line, advance]);

  const step = line?.step;
  return (
    <div className="dp-subtitles" role="status" aria-live="polite">
      {line === undefined ? null : (
        <div key={line.key} className="dp-subtitle">
          <button type="button" className="dp-subtitle__line" onClick={advance}>
            <span className="dp-subtitle__speaker">{CHARACTERS[line.speaker].name}</span>
            <span className="dp-subtitle__text">{line.text}</span>
          </button>
          {step === undefined ? null : (
            <button
              type="button"
              className="dp-subtitle__skip"
              onClick={() => {
                skip(step);
              }}
            >
              Skip
            </button>
          )}
        </div>
      )}
    </div>
  );
}
