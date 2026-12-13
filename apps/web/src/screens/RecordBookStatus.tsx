import { Button, Notice, Spinner } from '@deeppull/ui';

/** The load flags of the record book. */
export interface RecordBookFlags {
  readonly ready: boolean;
  readonly failed: boolean;
  /** True when the last failure was the Zama network not answering in time. */
  readonly slow?: boolean;
  /** Tries again now. Without it, the notice says the loader tries again by itself. */
  readonly retryNow?: () => void;
}

/** The notice of a failed read, with a button to try again now when the book offers one. */
function FailedRead({ book, line }: { readonly book: RecordBookFlags; readonly line: string }) {
  const tone = book.ready ? 'warning' : 'error';
  return (
    <>
      <Notice tone={book.slow === true ? 'warning' : tone}>
        {book.slow === true ? 'The Zama network is slow right now. ' : ''}
        {line}
      </Notice>
      {book.retryNow === undefined ? null : (
        <Button tone="quiet" onClick={book.retryNow}>
          Try again
        </Button>
      )}
    </>
  );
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
    <FailedRead book={book} line={`${subject} could not be read yet. Trying again.`} />
  ) : (
    <Spinner label={reading} />
  );
}

/** Shown above a loaded screen when newer records could not be read: it may be behind. */
export function RecordBookLag({ book }: { readonly book: RecordBookFlags }) {
  return book.ready && book.failed ? (
    <FailedRead book={book} line="Your newest catches could not be read yet. Trying again." />
  ) : null;
}
