import { describe, expect, it } from "vitest";
import { normalizeShortcut, shortcutFromEvent, shortcutMatches } from "./shortcuts";

const key = (input: Partial<KeyboardEvent>) => input as KeyboardEvent;
describe("label keyboard capture", () => {
  it("uses physical letter and number keys with modifier-generated characters", () => {
    const shifted = key({ code: "Digit1", key: "!", shiftKey: true });
    expect(shortcutFromEvent(shifted)).toBe("Shift+1");
    expect(shortcutMatches(shifted, "1", true)).toBe(true);
    const option = key({ code: "KeyE", key: "´", altKey: true });
    expect(shortcutFromEvent(option)).toBe("Alt+E");
    expect(shortcutMatches(option, "Alt+E")).toBe(true);
    expect(shortcutMatches(key({ ...option, shiftKey: true }), "Alt+E", true)).toBe(true);
  });
  it("normalizes modifier aliases and ignores modifier-only presses", () => {
    expect(normalizeShortcut("control+option+q")).toBe("Ctrl+Alt+Q");
    expect(shortcutFromEvent(key({ key: "Control", ctrlKey: true }))).toBe("");
    expect(shortcutMatches(key({ key: "q", code: "KeyQ", ctrlKey: true, altKey: true }), "Ctrl+Alt+Q")).toBe(true);
  });
});
