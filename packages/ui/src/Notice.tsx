import type { ReactNode } from 'react';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export interface NoticeProps {
  readonly tone?: NoticeTone;
  readonly children: ReactNode;
}

/**
 * A message about what just happened. An error interrupts a screen reader; everything else
 * waits until it has finished speaking.
 */
export function Notice({ tone = 'info', children }: NoticeProps) {
  return (
    <p className={`dp-notice dp-notice--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}
