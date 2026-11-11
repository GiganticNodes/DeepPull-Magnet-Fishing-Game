export interface SpinnerProps {
  /** What is being waited for. It is read out and shown next to the spinner. */
  readonly label: string;
}

/** A waiting indicator that says what it waits for. */
export function Spinner({ label }: SpinnerProps) {
  return (
    <span className="dp-spinner" role="status">
      <span className="dp-spinner__ring" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
