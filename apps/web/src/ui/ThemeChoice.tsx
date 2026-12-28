import { useState } from 'react';
import { Button } from './Button';
import { ChoiceGroup } from './ChoiceGroup';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { useThemeChoice, type ThemeName } from './theme';

const THEMES: readonly { value: ThemeName; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'automatic', label: 'Automatic' },
];

const HELP =
  'Only for this device. Automatic follows the light or dark setting of the device.';

/** Light, Dark or Automatic. It changes the screen at once. */
export function ThemeChoice({ legend = 'Appearance' }: { legend?: string }) {
  const [theme, chooseTheme] = useThemeChoice();
  return (
    <div>
      <ChoiceGroup
        name="theme"
        legend={legend}
        choices={THEMES}
        value={theme}
        onChange={chooseTheme}
      />
      <p className="ui-field-help">{HELP}</p>
    </div>
  );
}

/** The owner pages have a narrow menu, so the choice opens in a window. */
export function AppearanceButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="admin-appearance"
        aria-haspopup="dialog"
        aria-label="Appearance"
        title="Appearance"
        onClick={() => setOpen(true)}
      >
        <Icon name="contrast" />
        <span>Appearance</span>
      </Button>
      {open && (
        <Dialog
          title="Appearance"
          onClose={() => setOpen(false)}
          actions={
            <Button kind="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          }
        >
          <ThemeChoice legend="Colours" />
        </Dialog>
      )}
    </>
  );
}
