/** Fingers and the Apple Pencil. They have no hover, need larger targets, and also scroll. */

const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 30;
/** Time after the end of a tap in which its `touchend`, and what the browser makes of it, can be ignored. */
export const TAP_END_MS = 100;
/** Time in which the browser may still send its own `dblclick` for two taps. */
const AFTER_TAP_MS = 700;

interface Point {
    x: number;
    y: number;
}

export function isTouch(e: MouseEvent): boolean {
    const { pointerType } = e as PointerEvent;
    return pointerType === "touch" || pointerType === "pen";
}

export function pressDistance(a: MouseEvent, b: MouseEvent): number {
    return Math.max(Math.abs(a.clientX - b.clientX), Math.abs(a.clientY - b.clientY));
}

/** Recognizes two quick taps on the same thing. */
export class DoubleTap {
    private last: { key: string; time: number; x: number; y: number } | null = null;

    /** Remembers a finished tap. */
    add(e: MouseEvent, key = ""): void {
        this.last = { key, time: Date.now(), x: e.clientX, y: e.clientY };
    }

    reset(): void {
        this.last = null;
    }

    /** Whether a press or release follows the remembered tap closely enough. */
    isSecond(e: MouseEvent, key = ""): boolean {
        const { last } = this;
        if (!last || last.key !== key || Date.now() - last.time > DOUBLE_TAP_MS) return false;
        return Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_TAP_DISTANCE;
    }
}

/**
 * Calls `run` for a double click and for two quick taps, because iOS does not always send `dblclick`.
 * `run` returns false when the event was not meant for it.
 */
export function onDoublePress(el: HTMLElement, run: (e: MouseEvent) => boolean): void {
    const taps = new DoubleTap();
    let handledAt = 0;
    el.addEventListener("pointerup", (e) => {
        if (!isTouch(e)) return;
        if (!taps.isSecond(e)) {
            taps.add(e);
            return;
        }
        taps.reset();
        if (run(e)) handledAt = Date.now();
    });
    // The mouse events that follow a tap would take the focus away from a field that was just opened.
    el.addEventListener("touchend", (e) => {
        if (Date.now() - handledAt < TAP_END_MS && e.cancelable) e.preventDefault();
    });
    el.addEventListener("dblclick", (e) => {
        if (Date.now() - handledAt > AFTER_TAP_MS) run(e);
    });
}

/** Follows up to two fingers: how their center moves, and how much they are spread. */
export class Pinch {
    private fingers = new Map<number, Point>();
    private active = false;

    get isActive(): boolean {
        return this.active;
    }

    /** Returns true from the second finger on. */
    press(e: PointerEvent): boolean {
        // The first finger of a new gesture. Whatever is left from before was never reported as released.
        if (e.isPrimary) this.clear();
        if (this.fingers.size < 2) this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.fingers.size === 2) this.active = true;
        return this.active;
    }

    move(e: PointerEvent): { center: Point; dx: number; dy: number; scale: number } | null {
        if (!this.fingers.has(e.pointerId)) return null;
        const before = this.measure();
        this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (!this.active) return null;
        const after = this.measure();
        return {
            center: after.center,
            dx: after.center.x - before.center.x,
            dy: after.center.y - before.center.y,
            scale: before.spread > 0 && after.spread > 0 ? after.spread / before.spread : 1,
        };
    }

    /** The finger that stays after a pinch keeps moving the map. Returns true when none is left. */
    release(e: PointerEvent): boolean {
        this.fingers.delete(e.pointerId);
        if (this.fingers.size === 0) this.active = false;
        return this.fingers.size === 0;
    }

    clear(): void {
        this.fingers.clear();
        this.active = false;
    }

    private measure(): { center: Point; spread: number } {
        const [a, b = a] = Array.from(this.fingers.values());
        return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.hypot(a.x - b.x, a.y - b.y) };
    }
}

/** Distance from the top of a text field to the bottom of the line with the cursor, without scrolling. */
function cursorBottom(input: HTMLTextAreaElement): number {
    // A copy with only the text before the cursor ends exactly there.
    const copy = input.cloneNode() as HTMLTextAreaElement;
    copy.value = input.value.slice(0, input.selectionEnd);
    copy.style.removeProperty("height");
    copy.classList.add("mindmap-cursor-probe");
    input.after(copy);
    const bottom = copy.scrollHeight;
    copy.remove();
    return bottom;
}

const CURSOR_LINE = 28;
const CURSOR_MARGIN = 24;

/** Scrolls a text field, and the element it is in, until the cursor is visible above the on-screen keyboard. */
export function revealCursor(input: HTMLTextAreaElement, scroller: Element | null): void {
    const bottom = cursorBottom(input);
    if (bottom > input.scrollTop + input.clientHeight) input.scrollTop = bottom - input.clientHeight;
    else if (bottom - CURSOR_LINE < input.scrollTop) input.scrollTop = Math.max(0, bottom - CURSOR_LINE);
    if (!scroller) return;
    const pane = scroller.getBoundingClientRect();
    const y = input.getBoundingClientRect().top + bottom - input.scrollTop;
    const below = y + CURSOR_MARGIN - pane.bottom;
    const above = pane.top + CURSOR_MARGIN - (y - CURSOR_LINE);
    if (below > 0) scroller.scrollTop += below;
    else if (above > 0) scroller.scrollTop -= above;
}
