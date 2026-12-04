import { createContext, useContext, useId, useState, type ReactNode } from 'react';

import { ChevronIcon } from './icons/index.tsx';

/** True inside a RowList: each Row is then a list item. */
const InRowList = createContext(false);

export interface RowListProps {
  /** Names the list for assistive technology when no heading names it. */
  readonly label?: string | undefined;
  readonly children: ReactNode;
}

/** A list of rows: the content of most sheets. */
export function RowList({ label, children }: RowListProps) {
  return (
    <InRowList value={true}>
      <ul className="dp-lines" aria-label={label}>
        {children}
      </ul>
    </InRowList>
  );
}

export interface RowProps {
  /** What the row is: `Cargo`, `Royal Crown`, `Coil detector`. */
  readonly label: ReactNode;
  /** The value, right aligned in tabular figures: `1.2 / 15`. */
  readonly value?: ReactNode;
  /** The unit after the value, quieter: `kg`. */
  readonly unit?: string | undefined;
  /** One icon of the set before the label. It is decorative. */
  readonly icon?: ReactNode;
  /** A picture of the thing before the label: a `Thumb`. */
  readonly media?: ReactNode;
  /** A short second line under the label, quieter: a tier mark, a place. */
  readonly meta?: ReactNode;
  /** One control at the end of the row, outside the part that expands: a quiet Button. */
  readonly action?: ReactNode;
  /** What shows when the row is expanded. Without it the row does not expand. */
  readonly details?: ReactNode;
  readonly defaultExpanded?: boolean | undefined;
}

function isShown(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

/**
 * One line of a sheet: label on the left, value on the right. With `details` the row is a
 * disclosure button that shows them below.
 */
export function Row({
  label,
  value,
  unit,
  icon,
  media,
  meta,
  action,
  details,
  defaultExpanded = false,
}: RowProps) {
  const inList = useContext(InRowList);
  const detailsId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const Element = inList ? 'li' : 'div';
  const expandable = isShown(details);

  const content = (
    <>
      {isShown(media) ? <span className="dp-line__media">{media}</span> : null}
      {isShown(icon) ? (
        <span className="dp-line__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="dp-line__text">
        <span className="dp-line__label">{label}</span>
        {isShown(meta) ? <span className="dp-line__meta">{meta}</span> : null}
      </span>
      {isShown(value) ? (
        <span className="dp-line__value">
          {value}
          {unit === undefined ? null : <span className="dp-line__unit">{unit}</span>}
        </span>
      ) : null}
    </>
  );

  return (
    <Element className="dp-line">
      {expandable ? (
        <button
          type="button"
          className="dp-line__main"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => {
            setExpanded((shown) => !shown);
          }}
        >
          {content}
          <span className="dp-line__chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
        </button>
      ) : (
        <div className="dp-line__main">{content}</div>
      )}
      {isShown(action) ? <div className="dp-line__action">{action}</div> : null}
      {expandable ? (
        <div id={detailsId} className="dp-line__details" hidden={!expanded}>
          {details}
        </div>
      ) : null}
    </Element>
  );
}
