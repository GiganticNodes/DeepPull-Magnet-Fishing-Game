import { Dialog, IconButton, InfoIcon } from '@deeppull/ui';

import { GAS_MONEY_INFO_LABEL, gasMoneyLines, type GasMoneyFacts } from './gas-money-text.ts';

/** The small "i" tile beside the setup cost. It opens `GasMoneyDialog`. */
export function GasMoneyInfoButton({
  onOpen,
}: {
  /** Called with the button, so the focus can go back to it when the dialog closes. */
  readonly onOpen: (opener: HTMLElement) => void;
}) {
  return (
    <IconButton
      label={GAS_MONEY_INFO_LABEL}
      icon={<InfoIcon />}
      tooltipSide="left"
      aria-haspopup="dialog"
      onClick={(event) => {
        onOpen(event.currentTarget);
      }}
    />
  );
}

/**
 * Why setting up a session takes ETH, in a dialog like the secret lakebed tiles of the title
 * screen. The numbers are the ones the funds check shows.
 */
export function GasMoneyDialog({
  opener,
  onClose,
  facts,
}: {
  /** The button that opened it, while it is open. */
  readonly opener: HTMLElement | undefined;
  readonly onClose: () => void;
  readonly facts: GasMoneyFacts;
}) {
  return (
    <Dialog open={opener !== undefined} title="Why ETH" onClose={onClose} returnFocus={opener}>
      <ul className="dp-gas-info">
        {gasMoneyLines(facts).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Dialog>
  );
}
