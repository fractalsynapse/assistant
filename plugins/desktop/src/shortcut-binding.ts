const modifiers = ['Ctrl', 'Alt', 'Shift', 'Super'] as const;
const portalModifier = { Ctrl: 'CTRL', Alt: 'ALT', Shift: 'SHIFT', Super: 'LOGO' };
const namedKeys = new Map([
  ['space', ['Space', 'space']], ['enter', ['Enter', 'Return']], ['tab', ['Tab', 'Tab']],
  ['escape', ['Escape', 'Escape']], ['backspace', ['Backspace', 'BackSpace']], ['delete', ['Delete', 'Delete']],
  ['up', ['Up', 'Up']], ['down', ['Down', 'Down']], ['left', ['Left', 'Left']], ['right', ['Right', 'Right']],
]);

export const defaultShortcut = 'Ctrl+Alt+Space';

/** Convert the settings-page notation to a normalized XDG shortcut trigger. */
export function shortcutBinding(input: unknown): { display: string; trigger: string } | undefined {
  if (typeof input !== 'string' || input.length > 64) return;
  const parts = input.toLowerCase().split('+').map((entry) => entry.trim());
  const key = parts.pop() ?? '';
  const selected = modifiers.filter((modifier) => parts.includes(modifier.toLowerCase()));
  if (parts.length !== selected.length) return;
  const functionKey = /^f(?:[1-9]|[12]\d|3[0-5])$/.test(key);
  if (!selected.length && !functionKey) return;
  const keys = namedKeys.get(key) ?? (/^[a-z0-9]$/.test(key) ? [key.toUpperCase(), key] :
    functionKey ? [key.toUpperCase(), key.toUpperCase()] : undefined);
  if (!keys) return;
  return {
    display: [...selected, keys[0]].join('+'),
    trigger: [...selected.map((modifier) => portalModifier[modifier]), keys[1]].join('+'),
  };
}
