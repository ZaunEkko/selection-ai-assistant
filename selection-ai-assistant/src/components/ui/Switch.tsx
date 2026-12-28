type Props = {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

export function Switch({ id, label, description, checked, disabled = false, onChange }: Props) {
  const descriptionId = `${id}-description`;

  return (
    <div className="switch-field">
      <div className="switch-field-copy">
        <label htmlFor={id}>{label}</label>
        {description && (
          <p id={descriptionId} className="field-help">
            {description}
          </p>
        )}
      </div>
      <input
        id={id}
        className="ui-switch"
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? descriptionId : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}
