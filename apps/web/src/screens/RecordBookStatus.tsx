import { Notice, Spinner } from '@deeppull/ui';

/** The load flags of the record book. */
export interface RecordBookFlags {
  readonly ready: boolean;
  readonly failed: boolean;
}

/**
 * Shown in place of a screen built on the record book while the book is not loaded yet: a
 * spinner, or a notice while the loader waits to try again after a failure.
 */
export function RecordBookPending({
  book,
  reading,
  subject,
}: {
  readonly book: RecordBookFlags;
  /** Spinner label, for example "Reading your journal". */
  readonly reading: string;
  /** What could not be read, for example "Your journal". */
  readonly subject: string;
}) {
  return book.failed ? (
    <Notice tone="error">{subject} could not be read. The game tries again in a moment.</Notice>
  ) : (
    <Spinner label={reading} />
  );
}

/** Shown above a loaded screen when newer records could not be read: it may be behind. */
export function RecordBookLag({ book }: { readonly book: RecordBookFlags }) {
  return book.ready && book.failed ? (
    <Notice tone="warning">
      Your newest catches could not be read yet. The game tries again in a moment.
    </Notice>
  ) : null;
}
