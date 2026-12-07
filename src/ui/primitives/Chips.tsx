export interface ChipsProps { label: string; options: Array<{ value: string; label: string }>; value: string; onChange(value: string): void }

/** Filter chips: a labelled group of toggle buttons. Replaces .filter-button. */
export function Chips({ label, options, value, onChange }: ChipsProps) {
  return (
    <fieldset className="lh-chips">
      <legend>{label}</legend>
      <div className="lh-chips-list">
        {options.map((option) => (
          <button key={option.value} type="button" className="lh-chip" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
        ))}
      </div>
    </fieldset>
  );
}
