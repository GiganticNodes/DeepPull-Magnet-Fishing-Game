import './title.css';

import { LockIcon } from '@deeppull/ui';

import { SeasonPicker } from './SeasonPicker.tsx';
import { SeasonProblem } from './SeasonProblem.tsx';
import { SecretLakebed } from './SecretLakebed.tsx';
import { TitleLogo } from './TitleLogo.tsx';
import { WalletPicker } from './WalletPicker.tsx';

/**
 * The landing screen (PRD 8.19 and 14), drawn as the title screen of the game: the stone logo
 * under the pastel sky, one line of pitch on a dark slab, the one sand plank that opens the wallet
 * popup (`WalletPicker`), the local test wallet as a quiet plank on a local node only, the season
 * selector, and how the secret lakebed works.
 */
export function ConnectScreen() {
  return (
    <div className="dp-title-screen">
      <SeasonProblem />
      <TitleLogo />
      <p className="dp-title-screen__pitch dp-slab dp-slab--md dp-stone--stone">
        <span className="dp-title-screen__lock dp-slab dp-slab--sm dp-stone--pebble">
          <LockIcon />
        </span>
        Magnet fishing on a lakebed nobody can see, not even the game.
      </p>
      <WalletPicker />
      <SeasonPicker />
      <SecretLakebed />
    </div>
  );
}
