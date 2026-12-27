import { Platform } from "obsidian";

/** Hotkeys are stored as text such as "Ctrl+Shift+N"; Ctrl also stands for Cmd. */

type KeyInput = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/** Main key of an event. Falls back to the physical key when a non-Latin layout (e.g. Korean) is active. */
export function mainKey(e: Pick<KeyboardEvent, "key" | "code">): string {
    if (e.key === " ") return "Space";
    if (e.key.length === 1 && e.key.charCodeAt(0) > 127) {
        const letter = e.code.match(/^Key([A-Z])$/);
        if (letter) return letter[1];
    }
    return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}

/**
 * Returns a check whether a key pressed in a field belongs to the input method (Korean, Japanese, …).
 * On iPads the Enter that finishes a character arrives just after the composition has ended.
 */
export function watchComposition(input: HTMLElement): (e: KeyboardEvent) => boolean {
    let endedAt = 0;
    input.addEventListener("compositionend", () => (endedAt = Date.now()));
    return (e) => e.isComposing || (Platform.isMobile && Date.now() - endedAt < 30);
}

function modifiersOf(e: KeyInput): string[] {
    const modifiers: string[] = [];
    if (e.ctrlKey || e.metaKey) modifiers.push("Ctrl");
    if (e.shiftKey) modifiers.push("Shift");
    if (e.altKey) modifiers.push("Alt");
    return modifiers;
}

export function hotkeyFromEvent(e: KeyInput): string {
    return [...modifiersOf(e), mainKey(e)].join("+");
}

export function matchesHotkey(e: KeyInput, hotkey: string): boolean {
    if (!hotkey) return false;
    // "+" itself can be the main key: "Ctrl++"
    const cut = hotkey.lastIndexOf("+", hotkey.length - 2);
    const wantedKey = hotkey.slice(cut + 1);
    const wantedModifiers = cut > 0 ? hotkey.slice(0, cut).split("+") : [];
    const modifiers = modifiersOf(e);
    return (
        wantedKey.toLowerCase() === mainKey(e).toLowerCase() &&
        wantedModifiers.length === modifiers.length &&
        wantedModifiers.every((m) => modifiers.includes(m))
    );
}
