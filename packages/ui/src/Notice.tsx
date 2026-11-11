import type { ReactNode } from 'react';

import { AlertIcon, CheckIcon, InfoIcon } from './icons/index.tsx';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export interface NoticeProps {
  readonly tone?: NoticeTone;
  readonly children: ReactNode;
}

const TONE_ICONS = {
  info: InfoIcon,
  success: CheckIcon,
  warning: AlertIcon,
  error: AlertIcon,
} as const;

/**
 * One sentence about an error or an action the player must take. An error interrupts a screen
 * reader; everything else waits until it has finished speaking.
 */
export function Notice({ tone = 'info', children }: NoticeProps) {
  const Icon = TONE_ICONS[tone];
  return (
    <p className={`dp-notice dp-notice--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon />
      <span>{children}</span>
    </p>
  );
}
