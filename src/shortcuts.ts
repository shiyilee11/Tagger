const shortcutAliases: Record<string, string> = {
  command: "Cmd",
  cmd: "Cmd",
  meta: "Cmd",
  control: "Ctrl",
  ctrl: "Ctrl",
  option: "Alt",
  alt: "Alt",
  shift: "Shift",
  space: "Space",
  enter: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  escape: "Escape",
  esc: "Escape",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
};
const shortcutModifierOrder = ["Cmd", "Ctrl", "Alt", "Shift"];

function keyName(key: string) {
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return shortcutAliases[key.toLowerCase()] ?? key;
}

export function normalizeShortcut(shortcut: string) {
  const parts = shortcut
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => shortcutAliases[part.toLowerCase()] ?? keyName(part));
  const modifiers = shortcutModifierOrder.filter((modifier) =>
    parts.includes(modifier),
  );
  const key = parts.find((part) => !shortcutModifierOrder.includes(part));
  return [...modifiers, ...(key ? [key] : [])].join("+");
}

export function shortcutFromEvent(event: KeyboardEvent) {
  if (["Meta", "Control", "Alt", "Shift"].includes(event.key)) return "";
  const modifiers = [
    event.metaKey ? "Cmd" : "",
    event.ctrlKey ? "Ctrl" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
  ].filter(Boolean);
  const punctuation: Record<string, string> = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  };
  const physicalKey = /^(Key[A-Z]|Digit[0-9])$/.test(event.code)
    ? event.code.replace(/^(Key|Digit)/, "") : punctuation[event.code] ?? event.key;
  return [...modifiers, keyName(physicalKey)].join("+");
}

export function displayShortcut(shortcut: string) {
  const labels: Record<string, string> = {
    Cmd: "⌘",
    Ctrl: "Ctrl",
    Alt: "⌥",
    Shift: "⇧",
    Space: "Space",
    Enter: "↵",
    Tab: "Tab",
    Backspace: "⌫",
    Delete: "Del",
    Up: "↑",
    Down: "↓",
    Left: "←",
    Right: "→",
    Escape: "Esc",
  };
  return normalizeShortcut(shortcut)
    .split("+")
    .map((part) => labels[part] ?? part)
    .join("+");
}

export function shortcutMatches(
  event: KeyboardEvent,
  shortcut: string,
  allowShiftRemoval = false,
) {
  const current = normalizeShortcut(shortcutFromEvent(event));
  const saved = normalizeShortcut(shortcut);
  if (current === saved) return true;
  if (
    allowShiftRemoval &&
    event.shiftKey &&
    !saved.split("+").includes("Shift")
  )
    return current.split("+").filter(part => part !== "Shift").join("+") === saved;
  return false;
}
