import { useEffect, useRef } from 'react';

import { CheckIcon } from './icons/index.tsx';

export interface CheckboxProps {
  readonly checked: boolean;
  /** Some but not all of what it stands for is checked: it shows a dash. */
  readonly indeterminate?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onChange: (checked: boolean) => void;
  /** Names the box when no visible label wraps it. */
  readonly label?: string | undefined;
}

/**
 * A check box: a native input, so keyboard and assistive technology work as usual, drawn as a
 * square that fills with brass when checked. Inside a `label` the whole label toggles it.
 */
export function Checkbox({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  label,
}: CheckboxProps) {
  const input = useRef<HTMLInputElement>(null);
  // `indeterminate` is a property of the element, not an attribute React can set.
  useEffect(() => {
    if (input.current !== null) input.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <span className="dp-check">
      <input
        ref={input}
        type="checkbox"
        className="dp-check__input"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => {
          onChange(event.currentTarget.checked);
        }}
      />
      <span className="dp-check__box" aria-hidden="true">
        <CheckIcon className="dp-check__mark" />
        <span className="dp-check__dash" />
      </span>
    </span>
  );
}
