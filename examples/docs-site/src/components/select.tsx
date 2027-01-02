/**
 * Select: pick one value from a list, in Graft's own menu instead of the
 * browser's.
 *
 * This is the markup alone, rendered to static HTML with the first option
 * chosen. `setUpSelect` in scripts/select.ts runs it. It follows the ARIA
 * select-only combobox pattern: focus stays on the button, and
 * `aria-activedescendant` names the option the keys have reached.
 */
import { Check, ChevronDown } from "lucide-react";

export interface SelectProps {
  /** Unique on the page: the list and its options take their ids from it. */
  id: string;
  /** What is being chosen, for a screen reader. */
  label: string;
  options: { value: string; label: string }[];
}

export function Select({ id, label, options }: SelectProps) {
  const listId = `${id}-list`;
  return (
    <div className="select" data-select>
      <button
        type="button"
        role="combobox"
        className="select-button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded="false"
        aria-controls={listId}
      >
        <span data-select-value>{options[0]?.label}</span>
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <div className="select-menu" data-select-menu hidden>
        <div className="select-list" role="listbox" id={listId} aria-label={label}>
          {options.map((option, index) => (
            <div
              key={option.value}
              className="select-option"
              role="option"
              id={`${id}-option-${index}`}
              aria-selected={index === 0}
              data-value={option.value}
            >
              {option.label}
              <Check size={16} strokeWidth={1.75} aria-hidden="true" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
