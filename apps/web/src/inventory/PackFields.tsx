import type { ReactNode } from 'react';
import { Field } from '../ui/Field';
import { unitWord } from './delivery-words';
import { packWord } from './stock-words';
import './pack-fields.css';

export type EnterBy = 'packs' | 'total';

export const ENTER_BY_LABELS: Record<EnterBy, string> = {
  packs: 'Packs',
  total: 'Total amount',
};

export const NOT_A_SIZE = 'Enter a whole number, 1 or more.';

export function Choice<Value extends string>({
  legend,
  name,
  options,
  value,
  disabled = false,
  onChange,
}: {
  legend: string;
  name: string;
  options: Record<Value, string>;
  value: Value;
  disabled?: boolean;
  onChange: (value: Value) => void;
}) {
  return (
    <fieldset className="delivery-choice">
      <legend>{legend}</legend>
      <div>
        {(Object.entries(options) as [Value, string][]).map(([key, label]) => (
          <label key={key}>
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              disabled={disabled}
              onChange={() => onChange(key)}
            />
            <span data-label={label}>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** How many packs, and what is in one, for a new entry and for a correction. */
export function PackFields({
  packName,
  unit,
  packs,
  packSize,
  fewest = 1,
  packsHelp,
  errors,
  disabled = false,
  onChange,
}: {
  /** Leave out for a pack without a known name. */
  packName?: string | null;
  /** What is counted inside one pack. */
  unit: string | undefined;
  packs: string;
  packSize: string;
  /** 0 when the entry can be a mistake. */
  fewest?: 0 | 1;
  packsHelp?: ReactNode;
  errors: { packs?: string; packSize?: string };
  disabled?: boolean;
  onChange: (patch: { packs?: string; packSize?: string }) => void;
}) {
  const onePack = packWord(packName, 1).toLowerCase();
  const control = {
    type: 'number',
    inputMode: 'numeric',
    step: '1',
    disabled,
  } as const;
  return (
    <>
      <Field
        label={`How many ${packWord(packName, 2).toLowerCase()}`}
        required
        help={packsHelp}
        error={errors.packs}
      >
        {(props) => (
          <input
            {...props}
            {...control}
            min={fewest}
            value={packs}
            onChange={(event) => onChange({ packs: event.target.value })}
          />
        )}
      </Field>
      <Field
        label={`In one ${onePack}${unit ? ` (${unitWord(unit)})` : ''}`}
        required
        help={`How many ${unitWord(unit ?? 'pcs')} are inside one ${packName ? onePack : 'sleeve, box or case'}.`}
        error={errors.packSize}
      >
        {(props) => (
          <input
            {...props}
            {...control}
            min="1"
            value={packSize}
            onChange={(event) => onChange({ packSize: event.target.value })}
          />
        )}
      </Field>
    </>
  );
}
