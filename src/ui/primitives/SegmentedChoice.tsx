export interface SegmentedChoiceProps {
  legend: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange(value: string): void;
  name: string;
  /** Hides the legend visually; it stays in the accessibility tree. */
  legendHidden?: boolean;
}

export function SegmentedChoice({ legend, options, value, onChange, name, legendHidden }: SegmentedChoiceProps) {
  return (
    <fieldset className="lh-segmented">
      <legend className={legendHidden ? "sr-only" : undefined}>{legend}</legend>
      <div className="lh-segmented-options">
        {options.map((option) => (
          <label className="lh-segment" key={option.value}>
            <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
