const MODIFIER_KEYS = ["Control", "Alt", "Shift", "Meta"];

export const normalizeShortcutKey = (key: string): string => {
  const trimmed = key.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "ctrl" || lower === "control") return "Control";
  if (lower === "alt" || lower === "option") return "Alt";
  if (lower === "shift") return "Shift";
  if (lower === "cmd" || lower === "command" || lower === "meta") {
    return "Meta";
  }
  if (lower === "space") return "Space";
  if (key === " ") return "Space";
  if (lower === "esc") return "Escape";
  if (trimmed.length === 1) return trimmed.toUpperCase();
  return trimmed;
};

export const isModifierKey = (key: string): boolean =>
  MODIFIER_KEYS.includes(normalizeShortcutKey(key));

export const getKeyboardShortcutKeys = (event: KeyboardEvent): string[] => {
  const keys: string[] = [];
  if (event.ctrlKey) keys.push("Control");
  if (event.altKey) keys.push("Alt");
  if (event.shiftKey) keys.push("Shift");
  if (event.metaKey) keys.push("Meta");

  const primary = normalizeShortcutKey(event.key);
  if (!primary) return keys;
  if (isModifierKey(primary)) {
    if (!keys.includes(primary)) keys.push(primary);
    return keys;
  }

  keys.push(primary);
  return keys;
};

const formatShortcutKeyForStorage = (key: string): string => {
  const normalized = normalizeShortcutKey(key);
  if (normalized === "Control") return "Ctrl";
  if (normalized === "Meta") return "Command";
  return normalized;
};

export const formatShortcutKeyForDisplay = (key: string): string =>
  formatShortcutKeyForStorage(key);

export const serializeShortcutKeys = (keys: string[]): string =>
  keys.map(formatShortcutKeyForStorage).join("+");

export const formatShortcutForDisplay = (shortcut: string): string =>
  shortcut
    .split("+")
    .map((key) => key.trim())
    .filter(Boolean)
    .map(formatShortcutKeyForDisplay)
    .join(" + ");

export const isKeyboardShortcutMatch = (
  event: KeyboardEvent,
  shortcut: string
): boolean => {
  if (event.repeat) return false;
  const expected = shortcut
    .split("+")
    .map((key) => normalizeShortcutKey(key))
    .filter(Boolean);
  if (expected.length === 0) return false;

  const actual = getKeyboardShortcutKeys(event);
  if (actual.length !== expected.length) return false;

  const actualSet = new Set(actual);
  return expected.every((key) => actualSet.has(key));
};
