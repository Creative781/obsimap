import { setIcon, setTooltip } from "obsidian";
import type { MindMapNode } from "../shared/types";
import { watchComposition } from "./hotkeys";
import { linkDisplayText, parseWikiLink } from "./links";
import type { MathTitles } from "./math-titles";
import { fitHeight, NodeText, type NodeTextHost } from "./node-text";
import { isTouch, onDoublePress, pressDistance } from "./touch";
import { ensureRootChildSides, findNodeById } from "./tree";

/**
 * Shows the whole map as one document: nodes stacked in reading order with their texts below them,
 * small, indented by level and connected by lines. A radial map becomes two texts side by side.
 */

export interface PointerHandlers {
    move: (e: PointerEvent) => void;
    end: (e: PointerEvent | null) => void;
}

/** Where a dragged node goes. */
export interface SectionDrop {
    targetId: string;
    mode: "child" | "above" | "below";
}

export interface ScriveningsHost extends NodeTextHost {
    mathTitles: MathTitles;
    getTitle(nodeId: string): string;
    commitTitle(nodeId: string, title: string): void;
    cancelTitle(nodeId: string): void;
    selectNode(nodeId: string, extend: boolean): void;
    /** Nodes that move when this one is dragged. */
    nodesToDrag(nodeId: string): ReadonlySet<string>;
    openNode(nodeId: string): void;
    trackPointer(start: PointerEvent, handlers: PointerHandlers): void;
    dropNodes(nodeId: string, drop: SectionDrop): void;
}

const DRAG_THRESHOLD = 5;
/** Fingers scroll the text. Holding a title this long picks it up; holding it longer opens its menu. */
const PICK_UP_MS = 350;
const TAP_THRESHOLD = 10;
const SCROLL_EDGE = 48;

class Section {
    readonly el: HTMLElement;
    readonly headEl: HTMLElement;
    readonly titleEl: HTMLElement;
    readonly text: NodeText;
    readonly childrenEl: HTMLElement;
    private input: HTMLTextAreaElement | null = null;
    private buttonEl: HTMLElement;
    private isLinked: boolean | null = null;
    private isPickedUp = false;

    constructor(parent: HTMLElement, private host: ScriveningsHost, private nodeId: string, onDrag: (e: PointerEvent) => void) {
        this.el = parent.createDiv({ cls: "mindmap-section" });
        if (nodeId !== "root") this.el.createDiv({ cls: "mindmap-edge" });
        this.headEl = this.el.createDiv({ cls: "mindmap-section-head" });
        this.titleEl = this.headEl.createDiv({ cls: "mindmap-section-title", attr: { "data-node-id": nodeId } });
        this.titleEl.addEventListener("pointerdown", (e) => {
            if (e.button === 0) onDrag(e);
        });
        // While a picked up title is being moved, the text must not scroll. iOS only accepts this from
        // listeners that were there before the touch.
        this.titleEl.addEventListener(
            "touchmove",
            (e) => {
                if (this.isPickedUp && e.cancelable) e.preventDefault();
            },
            { passive: false }
        );
        onDoublePress(this.titleEl, () => {
            host.openNode(nodeId);
            return true;
        });

        this.buttonEl = this.headEl.createDiv({ cls: "mindmap-section-button" });
        this.buttonEl.addEventListener("click", () => {
            if (this.isLinked) host.openLinkedNote(nodeId);
            else this.text.edit();
        });

        this.text = new NodeText(this.el, host, nodeId);
        this.childrenEl = this.el.createDiv({ cls: "mindmap-children" });
    }

    update(node: MindMapNode, level: number): void {
        this.el.setAttribute("data-level", String(Math.min(level, 4)));
        this.el.classList.toggle("has-children", node.children.length > 0);
        const isLinked = parseWikiLink(node.text) !== null;
        if (isLinked !== this.isLinked) {
            this.isLinked = isLinked;
            setIcon(this.buttonEl, isLinked ? "lucide-external-link" : "lucide-align-left");
            setTooltip(this.buttonEl, isLinked ? "Open note" : "Write");
        }
        this.titleEl.setAttribute("role", "heading");
        this.titleEl.setAttribute("aria-level", String(level));
        const text = linkDisplayText(node.text) || "Untitled";
        const title = this.host.mathTitles.get(text);
        this.titleEl.replaceChildren(title ? title.el.cloneNode(true) : text);
        if (isLinked) {
            const icon = createSpan({ cls: "mindmap-section-link-icon" });
            setIcon(icon, "lucide-file-text");
            this.titleEl.prepend(icon);
        }
        if (node.color) this.headEl.setAttribute("data-color", node.color);
        else this.headEl.removeAttribute("data-color");
        this.text.update(node);
    }

    get isEditingTitle(): boolean {
        return this.input !== null;
    }

    setPickedUp(pickedUp: boolean): void {
        this.isPickedUp = pickedUp;
        this.headEl.classList.toggle("is-picked-up", pickedUp);
    }

    editTitle(): void {
        if (this.input) return;
        const input = createEl("textarea", { cls: "mindmap-section-input", attr: { rows: 1, enterkeyhint: "done" } });
        input.value = this.host.getTitle(this.nodeId);
        this.input = input;
        this.headEl.classList.add("is-editing");
        this.titleEl.after(input);
        fitHeight(input);
        input.focus({ preventScroll: true });
        input.select();
        input.addEventListener("input", () => fitHeight(input));
        input.addEventListener("blur", () => {
            if (this.el.doc.activeElement !== input) this.finishTitle(true);
        });
        const isComposing = watchComposition(input);
        input.addEventListener("keydown", (e) => {
            if (isComposing(e) || !["Enter", "Tab", "Escape"].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            this.finishTitle(e.key !== "Escape");
            this.host.leaveMemo();
        });
    }

    private finishTitle(save: boolean): void {
        const input = this.input;
        if (!input) return;
        this.input = null;
        const title = input.value.replace(/\s*\n\s*/g, " ");
        input.remove();
        this.headEl.classList.remove("is-editing");
        if (save) this.host.commitTitle(this.nodeId, title);
        else this.host.cancelTitle(this.nodeId);
    }

    destroy(): void {
        this.finishTitle(true);
        this.text.destroy();
        this.el.remove();
    }
}

export class ScriveningsView {
    readonly el: HTMLElement;
    private pageEl: HTMLElement;
    private leftEl: HTMLElement;
    private rightEl: HTMLElement;
    private sections = new Map<string, Section>();
    private root: MindMapNode | null = null;
    /** Node ids from top to bottom, with the parent and the text column of each. */
    private order: Array<{ id: string; parentId: string | null; column: HTMLElement }> = [];
    private dropLineEl: HTMLElement | null = null;

    constructor(parent: HTMLElement, private host: ScriveningsHost) {
        this.el = parent.createDiv({ cls: "mindmap-scrivenings" });
        this.el.tabIndex = -1;
        this.pageEl = this.el.createDiv({ cls: "mindmap-page" });
        const columns = this.pageEl.createDiv({ cls: "mindmap-columns" });
        // Curves from the central topic to both texts. They stretch with the page.
        for (const [side, d] of [
            ["is-left", "M 100 0 C 100 70, 0 30, 0 100"],
            ["is-right", "M 0 0 C 0 70, 100 30, 100 100"],
        ]) {
            const svg = columns.createSvg("svg", {
                cls: ["mindmap-branch", side],
                attr: { viewBox: "0 0 100 100", preserveAspectRatio: "none" },
            });
            svg.createSvg("path", { attr: { d, "vector-effect": "non-scaling-stroke" } });
        }
        this.leftEl = columns.createDiv({ cls: ["mindmap-children", "is-left-text"] });
        this.rightEl = columns.createDiv({ cls: "mindmap-children" });
    }

    update(root: MindMapNode, radial: boolean): void {
        this.root = root;
        this.order = [];
        let column = this.pageEl;
        const place = (node: MindMapNode, parentId: string | null, level: number, container: HTMLElement, index: number) => {
            this.order.push({ id: node.id, parentId, column });
            let section = this.sections.get(node.id);
            if (!section) {
                section = new Section(container, this.host, node.id, (e) => this.startDrag(e, node.id));
                this.sections.set(node.id, section);
            }
            // Only touch sections that are out of place: moving an element takes the focus away.
            const current = container.children[index];
            if (current !== section.el) container.insertBefore(section.el, current ?? null);
            section.update(node, level);
            const { childrenEl } = section;
            if (node === root && radial) return;
            node.children.forEach((child, i) => place(child, node.id, level + 1, childrenEl, i));
        };
        place(root, null, 1, this.pageEl, 0);
        let sides: MindMapNode[][] = [[], []];
        if (radial) {
            ensureRootChildSides(root);
            sides = [root.children.filter((c) => c.side === "left"), root.children.filter((c) => c.side !== "left")];
            column = this.leftEl;
            sides[0].forEach((child, i) => place(child, root.id, 2, this.leftEl, i));
            column = this.rightEl;
            sides[1].forEach((child, i) => place(child, root.id, 2, this.rightEl, i));
        }
        this.pageEl.classList.toggle("is-split", sides.every((side) => side.length > 0));

        const seen = new Set(this.order.map(({ id }) => id));
        for (const [id, section] of this.sections) {
            if (seen.has(id)) continue;
            this.sections.delete(id);
            section.destroy();
        }
    }

    refreshLinks(path?: string): void {
        for (const { text } of this.sections.values()) text.refreshLinks(path);
    }

    showSelection(selected: ReadonlySet<string>): void {
        for (const [id, { headEl }] of this.sections) headEl.classList.toggle("is-selected", selected.has(id));
    }

    /** The node that an arrow key leads to: up and down stay in the same text, left and right follow the levels. */
    neighbor(nodeId: string, key: string): string | undefined {
        const index = this.order.findIndex(({ id }) => id === nodeId);
        const current = this.order[index];
        if (!current) return undefined;
        const firstIn = (column: HTMLElement) => this.order.find((entry) => entry.column === column)?.id;
        const isRoot = current.parentId === null;

        if (key === "ArrowLeft") return isRoot ? firstIn(this.leftEl) : (current.parentId ?? undefined);
        if (key === "ArrowRight") {
            if (isRoot) return firstIn(this.rightEl) ?? this.order[1]?.id;
            return this.order.find(({ parentId }) => parentId === nodeId)?.id;
        }
        const next = this.order[index + (key === "ArrowUp" ? -1 : 1)];
        if (isRoot || next?.column === current.column) return next?.id;
        return key === "ArrowUp" ? this.order[0].id : undefined;
    }

    scrollTo(nodeId: string, block: "start" | "nearest"): void {
        this.sections.get(nodeId)?.headEl.scrollIntoView({ block });
    }

    /** After the on-screen keyboard has opened or closed: only what is being written has to stay visible. */
    keepWritingVisible(): void {
        for (const { text, headEl, isEditingTitle } of this.sections.values()) {
            if (isEditingTitle) headEl.scrollIntoView({ block: "nearest" });
            if (isEditingTitle || text.revealCursor()) return;
        }
    }

    editTitle(nodeId: string): void {
        this.sections.get(nodeId)?.editTitle();
    }

    editText(nodeId: string): void {
        this.sections.get(nodeId)?.text.edit();
    }

    // ---------------------------------------------------------------- moving nodes

    private startDrag(start: PointerEvent, nodeId: string): void {
        const extend = start.ctrlKey || start.metaKey || start.shiftKey;
        const touch = isTouch(start);
        const section = this.sections.get(nodeId);
        const canMove = nodeId !== "root" && !extend;
        if (!touch) {
            this.host.selectNode(nodeId, extend);
            if (!canMove) return;
        }
        // A finger that moves at once scrolls; the browser then cancels the press.
        let state: "waiting" | "ready" | "scrolling" = touch ? "waiting" : "ready";
        const win = this.el.win;
        const pickUp =
            touch && canMove
                ? win.setTimeout(() => {
                      state = "ready";
                      this.host.selectNode(nodeId, false);
                      section?.setPickedUp(true);
                  }, PICK_UP_MS)
                : 0;
        const column = this.order.find(({ id }) => id === nodeId)?.column;
        let label: HTMLElement | null = null;
        let drop: SectionDrop | null = null;
        this.host.trackPointer(start, {
            move: (e) => {
                const distance = pressDistance(e, start);
                if (state !== "ready") {
                    if (distance > TAP_THRESHOLD) {
                        state = "scrolling";
                        win.clearTimeout(pickUp);
                    }
                    return;
                }
                if (!label) {
                    if (distance <= DRAG_THRESHOLD) return;
                    label = this.el.createDiv({ cls: "mindmap-drag-label", text: linkDisplayText(this.host.getTitle(nodeId)) });
                }
                const pane = this.el.getBoundingClientRect();
                if (e.clientY < pane.top + SCROLL_EDGE) this.el.scrollTop -= 14;
                else if (e.clientY > pane.bottom - SCROLL_EDGE) this.el.scrollTop += 14;
                // Relative to the page: whether `fixed` means the window here differs between browsers.
                label.setCssProps({
                    left: `${e.clientX - pane.left + 12}px`,
                    top: `${e.clientY - pane.top + this.el.scrollTop + 8}px`,
                });
                drop = this.findDrop(e.clientX, e.clientY, this.host.nodesToDrag(nodeId), column);
                this.showDrop(drop);
            },
            end: (e) => {
                win.clearTimeout(pickUp);
                section?.setPickedUp(false);
                if (e && state === "waiting") this.host.selectNode(nodeId, extend);
                label?.remove();
                this.showDrop(null);
                if (label && e && drop) this.host.dropNodes(nodeId, drop);
            },
        });
    }

    private findDrop(x: number, y: number, moving: ReadonlySet<string>, column: HTMLElement | undefined): SectionDrop | null {
        if (!this.root) return null;
        // The last title that starts above the pointer.
        let hit: { node: MindMapNode; title: DOMRect } | null = null;
        for (const { id, column: other } of this.order) {
            // Nodes stay in their own text.
            if (id !== "root" && other !== column) continue;
            const section = this.sections.get(id);
            const node = findNodeById(this.root, id);
            if (!section || !node) continue;
            const title = section.titleEl.getBoundingClientRect();
            if (y >= title.top - 6 && (!hit || title.top >= hit.title.top)) hit = { node, title };
        }
        if (!hit || Array.from(moving).some((id) => this.isInside(hit.node.id, id))) return null;

        const { node, title } = hit;
        if (node === this.root) return { targetId: node.id, mode: "child" };
        const part = (y - title.top) / title.height;
        if (part < 0.3) return { targetId: node.id, mode: "above" };
        if (part <= 0.7) return { targetId: node.id, mode: "child" };
        if (node.children.length > 0) return { targetId: node.children[0].id, mode: "above" };

        // At the end of a branch, moving the pointer to the left picks a higher level.
        let targetId = node.id;
        for (;;) {
            const parentId = this.parentOf(targetId);
            const left = this.sections.get(targetId)?.titleEl.getBoundingClientRect().left ?? 0;
            if (!parentId || parentId === "root" || x >= left) break;
            const siblings = findNodeById(this.root, parentId)?.children ?? [];
            if (siblings[siblings.length - 1]?.id !== targetId) break;
            targetId = parentId;
        }
        return { targetId, mode: "below" };
    }

    private parentOf(nodeId: string): string | null {
        return this.order.find(({ id }) => id === nodeId)?.parentId ?? null;
    }

    private isInside(nodeId: string, ancestorId: string): boolean {
        for (let id: string | null = nodeId; id; id = this.parentOf(id)) if (id === ancestorId) return true;
        return false;
    }

    private showDrop(drop: SectionDrop | null): void {
        this.dropLineEl?.remove();
        this.dropLineEl = null;
        for (const { headEl } of this.sections.values()) headEl.classList.remove("is-drop-target");
        const section = drop ? this.sections.get(drop.targetId) : undefined;
        if (!drop || !section) return;
        if (drop.mode === "child") {
            section.headEl.classList.add("is-drop-target");
            return;
        }
        this.dropLineEl = section.el.createDiv({ cls: ["mindmap-drop-line", drop.mode === "above" ? "is-above" : "is-below"] });
    }

    destroy(): void {
        for (const section of Array.from(this.sections.values())) section.destroy();
        this.sections.clear();
        this.el.remove();
    }
}
