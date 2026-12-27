import type { ReactNode } from 'react';

export function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      className="ui-switch"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

/** A setting that is on or off: what it does, its state in words, the switch. */
export function SwitchSetting({
  title,
  help,
  label,
  checked,
  states = ['On', 'Off'],
  onChange,
}: {
  title: string;
  help: ReactNode;
  /** The switch's spoken name, when the title alone is not clear. */
  label?: string;
  checked: boolean;
  states?: readonly [on: string, off: string];
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="ui-setting">
      <div>
        <strong>{title}</strong>
        <p>{help}</p>
      </div>
      <div className="ui-switch-row">
        <span>{states[checked ? 0 : 1]}</span>
        <Switch checked={checked} label={label ?? title} onChange={onChange} />
      </div>
    </div>
  );
}
