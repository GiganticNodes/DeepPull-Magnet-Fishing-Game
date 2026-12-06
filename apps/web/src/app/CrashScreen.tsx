import { useId } from 'react';

/**
 * What the player sees when the interface crashed: a short explanation and a reload button. It
 * is built from plain elements with the shared class names, so it still renders when a shared
 * component is the part that broke. It never shows the error itself: an error may hold values
 * the player decrypted.
 */
export function CrashScreen() {
  const titleId = useId();
  return (
    <section className="dp-panel dp-crash" role="alert" aria-labelledby={titleId}>
      <h2 id={titleId} className="dp-panel__title">
        Something broke
      </h2>
      <div className="dp-panel__body">
        <p className="dp-crash__text">
          The game hit an error it could not recover from. Your progress is safe on chain.
        </p>
      </div>
      <div className="dp-panel__actions">
        <button
          type="button"
          className="dp-button dp-button--primary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload the game
        </button>
      </div>
    </section>
  );
}
