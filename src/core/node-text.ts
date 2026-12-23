import { App, Component, MarkdownRenderer, resolveSubpath } from "obsidian";
import type { MindMapNode } from "../shared/types";
import { parseWikiLink, type WikiLink } from "./links";
import { stripFrontmatter } from "./markdown";

/** The long text of a node: its own memo and the content of the note it links to. */

export interface NodeTextHost {
    app: App;
    /** Path used to resolve links inside the map. */
    getSourcePath(): string;
    getMemo(nodeId: string): string;
    /** Called once when typing starts, so that the whole session becomes one undo step. */
    startMemo(nodeId: string): void;
    /** Called on every change, so nothing typed waits for the field to lose the focus. */
    writeMemo(nodeId: string, text: string): void;
    /** Gives keyboard control back to the map. */
    leaveMemo(): void;
    isToggleKey(e: KeyboardEvent): boolean;
    toggleMemo(nodeId: string): void;
    openLinkedNote(nodeId: string): void;
}

/** Makes a text field as high as its text. */
export function fitHeight(input: HTMLTextAreaElement): void {
    input.style.removeProperty("height");
    input.setCssProps({ height: `${input.scrollHeight}px` });
}

/**
 * The first click of a double click already opens the editor, which can resize the card. The second
 * one may then land beside the card and close the editor again, or select a random word in it.
 * Returns a function that ends this early.
 */
function ignoreSecondClick(win: Window, first: MouseEvent): () => void {
    let ignoring = false;
    const onEvent = (e: MouseEvent) => {
        if (e.type === "pointerdown") {
            const distance = Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY);
            ignoring = e.button === 0 && distance < 8 && e.timeStamp - first.timeStamp < 500;
        }
        if (!ignoring) {
            stop();
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "dblclick") stop();
    };
    const types = ["pointerdown", "mousedown", "dblclick"] as const;
    const stop = () => {
        win.clearTimeout(timer);
        for (const type of types) win.removeEventListener(type, onEvent, true);
    };
    const timer = win.setTimeout(stop, 1000);
    for (const type of types) win.addEventListener(type, onEvent, true);
    return stop;
}

/** One piece of text: shown as rendered Markdown, and for memos editable after a click. */
class TextBlock {
    readonly el: HTMLElement;
    private contentEl: HTMLElement;
    private input: HTMLTextAreaElement | null = null;
    private shown: string | null = null;
    private renderId = 0;
    private rendered: Component | null = null;
    private destroyed = false;
    private acceptClicks: (() => void) | null = null;

    constructor(parent: HTMLElement, private host: NodeTextHost, private nodeId: string, private link: WikiLink | null) {
        this.el = parent.createDiv({ cls: ["mindmap-text-block", link ? "is-linked" : "is-memo"] });
        this.contentEl = this.el.createDiv({ cls: "mindmap-text-content" });
        if (link) {
            this.el.addEventListener("dblclick", (e) => {
                if ((e.target as Element).closest("a")) return;
                // The double click has selected a word.
                this.el.win.getSelection()?.removeAllRanges();
                host.openLinkedNote(nodeId);
            });
        }
        this.el.addEventListener("click", (e) => this.onClick(e));
    }

    get isEditing(): boolean {
        return this.input !== null;
    }

    /** Path of the linked file, if this block shows one. */
    get linkedPath(): string | null {
        if (!this.link) return null;
        return this.host.app.metadataCache.getFirstLinkpathDest(this.link.path, this.host.getSourcePath())?.path ?? null;
    }

    refresh(): void {
        if (this.input) {
            // The map was reloaded or a linked note was renamed while typing.
            const memo = this.host.getMemo(this.nodeId);
            if (this.input.value === memo) return;
            const { selectionStart, selectionEnd } = this.input;
            this.input.value = memo;
            this.input.setSelectionRange(selectionStart, selectionEnd);
            this.fitInput();
            return;
        }
        void this.show();
    }

    private async load(): Promise<{ text: string; sourcePath: string; message?: string }> {
        const sourcePath = this.host.getSourcePath();
        if (!this.link) return { text: this.host.getMemo(this.nodeId), sourcePath, message: "Write here…" };

        const { metadataCache, vault } = this.host.app;
        const file = metadataCache.getFirstLinkpathDest(this.link.path, sourcePath);
        if (!file) return { text: "", sourcePath, message: `Note not found: ${this.link.path}` };
        if (file.extension !== "md") return { text: `![[${file.path}]]`, sourcePath };

        const content = await vault.cachedRead(file);
        const cache = this.link.subpath ? metadataCache.getFileCache(file) : null;
        const section = cache ? resolveSubpath(cache, this.link.subpath) : null;
        const text = section ? content.slice(section.start.offset, section.end?.offset) : stripFrontmatter(content);
        return { text, sourcePath: file.path, message: "This note is empty." };
    }

    private async show(): Promise<void> {
        const id = ++this.renderId;
        const { text, sourcePath, message } = await this.load();
        const isCurrent = () => id === this.renderId && !this.destroyed && !this.input;
        if (!isCurrent()) return;
        this.el.classList.toggle("is-blank", !this.link && !text.trim());
        const key = `${sourcePath}\n${text || message}`;
        if (this.shown === key) return;

        const target = createDiv({ cls: ["mindmap-text-content", "markdown-rendered"] });
        const component = new Component();
        component.load();
        if (text.trim()) {
            await MarkdownRenderer.render(this.host.app, text, target, sourcePath, component);
        } else {
            target.classList.add("is-empty");
            target.textContent = message ?? "";
        }
        if (!isCurrent()) {
            component.unload();
            return;
        }
        this.rendered?.unload();
        this.rendered = component;
        this.shown = key;
        this.contentEl.replaceWith(target);
        this.contentEl = target;
    }

    private onClick(e: MouseEvent): void {
        const target = e.target as Element;
        const internal = target.closest("a.internal-link");
        if (internal) {
            e.preventDefault();
            const path = internal.getAttribute("data-href") ?? internal.getAttribute("href") ?? "";
            const source = this.linkedPath ?? this.host.getSourcePath();
            void this.host.app.workspace.openLinkText(path, source, "tab");
            return;
        }
        if (this.link || this.input || target.closest("a")) return;
        const selection = this.el.win.getSelection();
        // Dragging over the text selects it for copying.
        if (selection && !selection.isCollapsed) return;
        if (target.tagName === "INPUT") e.preventDefault();
        this.edit(this.sourceOffset(selection));
        this.acceptClicks = ignoreSecondClick(this.el.win, e);
    }

    /** Position in the Markdown source for a click in the rendered text, as far as it can be found. */
    private sourceOffset(selection: Selection | null): number | undefined {
        const node = selection?.anchorNode;
        const text = node?.textContent ?? "";
        if (!node || node.nodeType !== 3 || !text.trim() || !this.contentEl.contains(node)) return undefined;
        const before = this.el.doc.createRange();
        before.setStart(this.contentEl, 0);
        before.setEnd(node, 0);
        // The same words may appear earlier in the text.
        let index = -1;
        for (let skip = before.toString().split(text).length; skip > 0; skip--) {
            const next = this.host.getMemo(this.nodeId).indexOf(text, index + 1);
            if (next < 0) break;
            index = next;
        }
        return index < 0 ? undefined : index + (selection?.anchorOffset ?? 0);
    }

    edit(offset?: number): void {
        if (this.link || this.destroyed) return;
        if (this.input) {
            this.input.focus({ preventScroll: true });
            return;
        }
        this.host.startMemo(this.nodeId);
        const input = createEl("textarea", { cls: "mindmap-text-input", attr: { placeholder: "Write here…", rows: 1 } });
        input.value = this.host.getMemo(this.nodeId);
        this.input = input;
        this.contentEl.classList.add("is-hidden");
        this.el.classList.remove("is-blank");
        this.el.appendChild(input);
        this.fitInput();
        input.focus({ preventScroll: true });
        const caret = offset ?? input.value.length;
        input.setSelectionRange(caret, caret);

        input.addEventListener("input", () => {
            this.host.writeMemo(this.nodeId, input.value);
            this.fitInput();
        });
        input.addEventListener("blur", () => {
            // Switching to another app keeps the field active; carry on writing afterwards.
            if (this.el.doc.activeElement !== input) this.stopEditing();
        });
        input.addEventListener("keydown", (e) => {
            if (e.isComposing) return;
            const toggle = this.host.isToggleKey(e);
            if (!toggle && e.key !== "Escape" && (e.key !== "Tab" || e.shiftKey)) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Tab" && !toggle) {
                input.setRangeText("\t", input.selectionStart, input.selectionEnd, "end");
                this.host.writeMemo(this.nodeId, input.value);
                return;
            }
            this.stopEditing();
            this.host.leaveMemo();
            // In the map, Escape also closes the node; the text is already saved.
            this.host.toggleMemo(this.nodeId);
        });
    }

    private stopEditing(): void {
        const input = this.input;
        if (!input) return;
        this.input = null;
        this.acceptClicks?.();
        this.acceptClicks = null;
        input.remove();
        this.contentEl.classList.remove("is-hidden");
        if (!this.destroyed) this.refresh();
    }

    /** Grows with the text; the style sheet limits the height inside map cards. */
    private fitInput(): void {
        const input = this.input;
        if (!input) return;
        const scroller = this.el.closest(".mindmap-scrivenings");
        const scrollTop = scroller?.scrollTop ?? 0;
        const inputTop = input.scrollTop;
        fitHeight(input);
        input.scrollTop = inputTop;
        if (scroller) scroller.scrollTop = scrollTop;
    }

    destroy(): void {
        this.destroyed = true;
        this.stopEditing();
        this.rendered?.unload();
        this.el.remove();
    }
}

/** All text of one node. A linked note comes first, followed by the memo if there is one. */
export class NodeText {
    readonly el: HTMLElement;
    private blocks = new Map<string, TextBlock>();

    constructor(parent: HTMLElement, private host: NodeTextHost, private nodeId: string) {
        this.el = parent.createDiv({ cls: "mindmap-node-body" });
        // The margin belongs to the text next to it.
        this.el.addEventListener("dblclick", (e) => {
            if (e.target !== this.el) return;
            const memo = this.blocks.get("memo");
            const isLinked = this.blocks.size > (memo ? 1 : 0);
            if (isLinked && (!memo || e.clientY < memo.el.getBoundingClientRect().top)) host.openLinkedNote(nodeId);
            else this.edit();
        });
    }

    get isEditing(): boolean {
        return Array.from(this.blocks.values()).some((block) => block.isEditing);
    }

    update(node: MindMapNode): void {
        const link = parseWikiLink(node.text);
        const wanted = new Map<string, WikiLink | null>();
        if (link) wanted.set(`link:${link.path}${link.subpath}`, link);
        if (!link || node.note || this.blocks.get("memo")?.isEditing) wanted.set("memo", null);

        for (const [key, block] of this.blocks) {
            if (wanted.has(key)) continue;
            block.destroy();
            this.blocks.delete(key);
        }
        for (const [key, target] of wanted) {
            const existing = this.blocks.get(key);
            if (existing) {
                // Linked notes are refreshed when the note itself changes.
                if (!target) existing.refresh();
                continue;
            }
            const block = new TextBlock(this.el, this.host, this.nodeId, target);
            if (target) this.el.prepend(block.el);
            this.blocks.set(key, block);
            block.refresh();
        }
    }

    /** Reloads linked notes: those showing `path`, or without a path all of them. */
    refreshLinks(path?: string): void {
        for (const [key, block] of this.blocks) {
            if (key !== "memo" && (path === undefined || block.linkedPath === path)) block.refresh();
        }
    }

    edit(): void {
        this.blocks.get("memo")?.edit();
    }

    destroy(): void {
        for (const block of this.blocks.values()) block.destroy();
        this.blocks.clear();
        this.el.remove();
    }
}
