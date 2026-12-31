import { App, Menu, Notice, Platform, setIcon, setTooltip, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import { NODE_COLORS, VIEW_TYPE_MIND_MAP, type MindMapData, type MindMapNode, type MindMapSettings } from "../shared/types";
import { createEmptyMindMap, mindMapToJson, parseMindMapFile, parseMindMapJson, serializeMindMap } from "./format";
import { mainKey, matchesHotkey, watchComposition } from "./hotkeys";
import { BRANCH_GAP, layoutTree, mapBounds, NODE_HEIGHT, nodeBounds, SIBLING_DROP_GAP, type NodeSize } from "./layout";
import { linkDisplayText, parseWikiLink, sanitizeFileName } from "./links";
import type MindMapPlugin from "./main";
import { applyTheme, ICON_GAP, ICON_SIZE, MapPainter } from "./map-painter";
import { markdownToMindMap, mindMapToFullNote, mindMapToOutline } from "./markdown";
import { NoteSuggestModal, RenameModal } from "./modals";
import { NodeText } from "./node-text";
import { exportOpml, importOpml, pickOpmlFile } from "./opml-files";
import { ScriveningsView, type ScriveningsHost } from "./scrivenings";
import { DoubleTap, isTouch, Pinch, pressDistance, TAP_END_MS } from "./touch";
import {
    createNodeId,
    demoteNodes,
    findNodeById,
    findParentNode,
    moveNodes,
    moveToOtherSide,
    pickBalancedSide,
    promoteNodes,
    removeNodes,
    reorderNodes,
    swapContents,
    updateTexts,
    walkTree,
    type DropMode,
    type Side,
} from "./tree";
import { createUniqueFile, ensureFolder, errorMessage, joinPath, linkedNoteReader } from "./vault-files";

/** Narrow shape of Obsidian's internal (undocumented) `app.dragManager`. */
type DragManager = {
    viewDragContext?: { file?: unknown };
    activeDrag?: { file?: unknown };
    draggable?: { file?: unknown };
};

interface DropTarget {
    node: MindMapNode;
    mode: DropMode;
    /** Side for new root topics in the radial layout. */
    rootSide: Side | null;
}

interface HistoryEntry {
    json: string;
    selectedId: string;
}

interface EditSession {
    nodeId: string;
    input: HTMLInputElement;
    openedAt: number;
    onViewportResize: () => void;
    /** Set while naming a node that was just added: the state to return to on cancel or undo. */
    created: { before: HistoryEntry; fallbackText: string } | null;
}

interface NodeElements {
    group: SVGGElement;
    rect: SVGRectElement;
    titleHeight: number;
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_THRESHOLD = 10;
const DRAG_THRESHOLD = 5;
/** A finger that stays longer on a text before it moves is selecting words, not moving the map. */
const PAN_START_MS = 400;
/** How long the full text of a shortened title stays after a tap. */
const TAP_TOOLTIP_MS = 3000;
/** Smallest height of a memo above the on-screen keyboard. */
const MIN_MEMO_HEIGHT = 160;
/** Part of the map that the on-screen keyboard leaves free for sure. */
const FREE_ABOVE_KEYBOARD = 0.4;
const HISTORY_LIMIT = 50;
/** Distance of the above/below line from the node, similar to the mark for dropping beside it. */
const DROP_LINE_GAP = 6;
/** Smallest distance between a node and the border of the pane when the map moves by itself. */
const VIEW_PADDING = 24;
/** Space to the left of a map that only grows to the right. */
const OPENING_MARGIN = 80;
/** Font size of node titles in the map. */
const TITLE_FONT_SIZE = 14;
/** Space between a long title that is being typed and the border of the pane. */
const EDITOR_MARGIN = 8;
const OPEN_NOTE_PATH = "M15 3h6v6 M10 14L21 3 M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";

/** Element an event was sent to. Checks the node type because popout windows have their own `Element` class. */
function targetElement(e: Event): Element | null {
    const node = e.target as Node | null;
    return node && node.nodeType === 1 ? (node as Element) : null;
}

export class MindMapView extends TextFileView {
    private mindMapData: MindMapData = createEmptyMindMap();
    private selectedNodeId = "root";
    private selectedNodeIds = new Set<string>(["root"]);

    private undoStack: HistoryEntry[] = [];
    private redoStack: HistoryEntry[] = [];

    /** File content as it was loaded. Returned unchanged until the map is edited. */
    private loadedData: string | null = null;
    private isModified = false;
    private hasUnsavedChanges = false;
    /** True while the file content could not be read. The map is locked so the file stays untouched. */
    private isUnreadable = false;

    private zoom = 1;
    private panX = 0;
    private panY = 0;
    /** The map was opened while its pane had no size yet, so it still has to be placed. */
    private needsFraming = false;

    private svgContainerEl: HTMLElement | null = null;
    private svg: SVGSVGElement | null = null;
    private g: SVGGElement | null = null;
    private unreadableEl: HTMLElement | null = null;
    private toolbarEl: HTMLElement | null = null;
    /** SVG clip rect matching the visible map pane (keeps nodes from painting into the sidebars). */
    private clipRect: SVGRectElement | null = null;
    private nodeElements = new Map<string, NodeElements>();
    private branchSides = new Map<string, Side>();

    /** Texts of opened nodes. HTML elements above the drawing, kept between redraws. */
    private cardLayerEl: HTMLElement | null = null;
    private cards = new Map<string, NodeText>();
    private cardObserver: ResizeObserver | null = null;
    private scrivenings: ScriveningsView | null = null;
    private scriveningsButton: HTMLElement | null = null;
    private memosButton: HTMLElement | null = null;
    private memosButtonOpens: boolean | null = null;
    /** State before the memo that is being written was changed; null once it is part of the history. */
    private memoStart: HistoryEntry | null = null;
    /** A node that was just added in the scrivenings view and is being named. */
    private newSection: (NonNullable<EditSession["created"]> & { nodeId: string }) | null = null;

    private painter = new MapPainter(() => this.settings);

    private edit: EditSession | null = null;
    private pendingCommit: Promise<void> = Promise.resolve();
    /** Rename chosen from the context menu; started after the menu closes so focus is not stolen. */
    private pendingMenuRename: string | null = null;
    private suppressHotkeysUntil = 0;

    private dropTarget: DropTarget | null = null;
    private dropIndicatorEl: SVGElement | null = null;
    private mathRedrawPending = false;
    private cancelPointerAction: (() => void) | null = null;
    private lastMenuOpenedAt = 0;
    private tooltipEl: HTMLElement | null = null;
    private tooltipTimer = 0;
    private readonly nodeTaps = new DoubleTap();
    /** Until when mouse events that the browser derives from a finished touch are ignored. */
    private ignoreTapUntil = 0;
    private detachWindowListeners: (() => void) | null = null;

    constructor(leaf: WorkspaceLeaf, private plugin: MindMapPlugin) {
        super(leaf);
    }

    private get settings(): MindMapSettings {
        return this.plugin.settings;
    }

    private get root(): MindMapNode {
        return this.mindMapData.root;
    }

    private get isRadial(): boolean {
        return this.settings.layoutMode === "radial";
    }

    /** Path used to resolve links inside this map. */
    private get sourcePath(): string {
        return this.file?.path ?? "";
    }

    getViewType(): string {
        return VIEW_TYPE_MIND_MAP;
    }

    getIcon(): string {
        return "lucide-git-graph";
    }

    getDisplayText(): string {
        return this.file?.basename ?? "Mind map";
    }

    // ---------------------------------------------------------------- file

    getViewData(): string {
        if (this.loadedData !== null && (this.isUnreadable || !this.isModified)) return this.loadedData;
        return serializeMindMap(this.mindMapData);
    }

    /** `clear` is true when a different file is opened, false when the open file changed on disk. */
    setViewData(data: string, clear: boolean): void {
        const parsed = parseMindMapFile(data);
        if (!parsed && !clear && this.hasUnsavedChanges) {
            // Merging a sync change with unsaved edits broke the file: the edits on screen are intact.
            this.markModified();
            return;
        }

        const draft = !clear && this.edit ? this.edit : null;
        const draftText = draft?.input.value;
        const draftIsNew = Boolean(draft?.created);
        this.closeEditor();
        if (clear) {
            this.closeTexts();
            this.painter.math.reset();
        }

        this.loadedData = data;
        this.isModified = false;
        this.hasUnsavedChanges = false;
        this.isUnreadable = parsed === null;
        this.mindMapData = parsed ?? createEmptyMindMap();
        // History belongs to the content it was recorded for. Undoing across files would mix them up.
        this.undoStack = [];
        this.redoStack = [];

        if (clear) {
            this.selectOnly("root");
            this.zoom = 1;
            this.panX = 0;
            this.panY = 0;
        } else {
            this.dropMissingSelection();
        }
        this.render(clear);

        const draftNode = draft && !draftIsNew ? findNodeById(this.root, draft.nodeId) : null;
        if (draftNode && draftText !== undefined) {
            this.openEditor(draftNode, null);
            if (this.edit) this.edit.input.value = draftText;
        } else if (clear) {
            this.containerEl.win.setTimeout(() => this.focusIfActive(), 200);
        }
    }

    clear(): void {
        this.closeEditor();
        this.closeTexts();
        this.mindMapData = createEmptyMindMap();
        this.undoStack = [];
        this.redoStack = [];
        this.loadedData = null;
        this.isModified = false;
        this.isUnreadable = false;
        this.selectOnly("root");
        this.render();
    }

    async save(clear?: boolean): Promise<void> {
        this.hasUnsavedChanges = false;
        await super.save(clear);
    }

    async onUnloadFile(file: TFile): Promise<void> {
        // Keep what is being typed when the tab is closed or another file is opened.
        if (this.edit) this.commitEdit(false);
        await this.pendingCommit;
        await super.onUnloadFile(file);
    }

    private markModified(): void {
        this.isModified = true;
        this.hasUnsavedChanges = true;
        this.requestSave();
    }

    /** Rewrites node texts after linked notes were renamed. Not an undoable step, so history follows along. */
    updateNodeTexts(update: (text: string) => string): void {
        if (this.isUnreadable) return;
        for (const entry of [...this.undoStack, ...this.redoStack]) {
            const data = parseMindMapJson(entry.json);
            if (data && updateTexts(data.root, update)) entry.json = mindMapToJson(data);
        }
        if (updateTexts(this.root, update)) {
            this.render();
            this.markModified();
        }
    }

    // ---------------------------------------------------------------- history

    private snapshot(): HistoryEntry {
        return { json: mindMapToJson(this.mindMapData), selectedId: this.selectedNodeId };
    }

    private pushHistory(before: HistoryEntry): void {
        this.undoStack.push(before);
        if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
        this.redoStack = [];
    }

    /** Runs a change as one undoable step. `change` returns false when it did nothing. */
    private mutate(change: () => boolean): boolean {
        if (this.isUnreadable) return false;
        const before = this.snapshot();
        if (!change()) return false;
        this.pushHistory(before);
        this.dropMissingSelection();
        this.render();
        this.ensureNodeInView(this.selectedNodeId);
        this.markModified();
        return true;
    }

    private restore(entry: HistoryEntry): boolean {
        const data = parseMindMapJson(entry.json);
        if (!data) return false;
        this.mindMapData = data;
        this.selectOnly(findNodeById(data.root, entry.selectedId) ? entry.selectedId : "root");
        this.render();
        this.ensureNodeInView(this.selectedNodeId);
        this.markModified();
        return true;
    }

    private stepHistory(from: HistoryEntry[], to: HistoryEntry[], label: string): void {
        const entry = from.pop();
        if (!entry) return;
        const current = this.snapshot();
        if (!this.restore(entry)) return;
        to.push(current);
        new Notice(label);
    }

    undo(): void {
        this.stepHistory(this.undoStack, this.redoStack, "Undo");
    }

    redo(): void {
        this.stepHistory(this.redoStack, this.undoStack, "Redo");
    }

    // ---------------------------------------------------------------- lifecycle

    async onOpen() {
        await super.onOpen();
        const container = this.contentEl;
        container.empty();
        container.classList.add("mind-map-view");

        const svgContainer = container.createDiv({ cls: ["mindmap-svg-container", "mindmap-drawing"] });
        svgContainer.tabIndex = 0;
        this.setSwipeProtection(svgContainer, true);
        this.svgContainerEl = svgContainer;
        this.buildToolbar(svgContainer);

        this.unreadableEl = svgContainer.createDiv({ cls: "mindmap-unreadable" });
        this.unreadableEl.createEl("p", { text: "This mind map could not be read." });
        this.unreadableEl.createEl("p", {
            text: "The file may be damaged or contain a sync conflict. It is locked and will not be changed. Restore an earlier version from a backup or your sync history, or repair the file in a text editor.",
        });

        const svg = svgContainer.createSvg("svg", {
            cls: "mindmap-svg",
            attr: { width: "100%", height: "100%", overflow: "hidden" },
        });
        this.svg = svg;

        // CSS overflow alone fails while panning transformed SVG groups across Obsidian sidebars.
        const clipId = `obsimap-clip-${createNodeId()}`;
        const clipPath = svg.createSvg("defs").createSvg("clipPath", { attr: { id: clipId } });
        this.clipRect = clipPath.createSvg("rect", { attr: { x: 0, y: 0, width: 1, height: 1 } });
        this.g = svg.createSvg("g", { attr: { "clip-path": `url(#${clipId})` } }).createSvg("g");

        this.cardLayerEl = svgContainer.createDiv({ cls: "mindmap-cards" });

        this.registerPointerEvents(svgContainer, svg);
        this.registerExternalDrop(svgContainer);
        this.registerDomEvent(svgContainer, "scroll", () => this.scrollToPan());

        this.attachWindowListeners(this.containerEl.win);
        // Moving the tab to a popout window changes the window that receives key events.
        this.register(this.containerEl.onWindowMigrated((win) => this.attachWindowListeners(win)));
        this.register(() => {
            this.mathRedrawPending = false;
            this.painter.reset();
            this.detachWindowListeners?.();
            this.cancelPointerAction?.();
            this.hideTooltip();
            this.closeTexts();
        });

        const refreshLinks = (path?: string) => {
            for (const card of this.cards.values()) card.refreshLinks(path);
            this.scrivenings?.refreshLinks(path);
        };
        this.registerEvent(this.app.metadataCache.on("changed", (file) => refreshLinks(file.path)));
        // Also covers notes that were created, deleted, or not indexed yet when the map was opened.
        this.registerEvent(this.app.metadataCache.on("resolved", () => refreshLinks()));

        this.registerEvent(
            this.app.workspace.on("active-leaf-change", (leaf) => {
                // Short delay to ensure the pane is fully visible
                if (leaf === this.leaf) this.containerEl.win.setTimeout(() => this.focusIfActive(), 50);
            })
        );
        this.registerEvent(
            this.app.workspace.on("css-change", () => {
                this.painter.reset();
                this.render();
            })
        );

        let resizeFrame = 0;
        const observer = new ResizeObserver(() => {
            window.cancelAnimationFrame(resizeFrame);
            resizeFrame = window.requestAnimationFrame(() => {
                this.syncViewportClip();
                if (this.needsFraming) {
                    this.frameMap();
                } else if (this.scrivenings) {
                    if (Platform.isMobile) this.scrivenings.keepWritingVisible();
                    else this.scrivenings.scrollTo(this.selectedNodeId, "nearest");
                } else {
                    this.fitWritingCard();
                    this.ensureNodeInView(this.selectedNodeId);
                }
            });
        });
        observer.observe(svgContainer);

        // Opening the menu makes it wider, and the pane may become smaller.
        const toolbarObserver = new ResizeObserver(() => this.placeToolbar(this.settings.toolbarPosition));
        toolbarObserver.observe(svgContainer);
        if (this.toolbarEl) toolbarObserver.observe(this.toolbarEl);
        this.register(() => toolbarObserver.disconnect());

        let cardFrame = 0;
        this.cardObserver = new ResizeObserver(() => {
            window.cancelAnimationFrame(cardFrame);
            cardFrame = window.requestAnimationFrame(() => this.fitCards());
        });
        this.register(() => {
            window.cancelAnimationFrame(resizeFrame);
            window.cancelAnimationFrame(cardFrame);
            observer.disconnect();
            this.cardObserver?.disconnect();
        });

        this.applySettings();
    }

    private buildToolbar(parent: HTMLElement): void {
        const controls = parent.createDiv({ cls: ["mindmap-controls-floating", "is-collapsed"] });
        this.toolbarEl = controls;
        this.makeToolbarMovable(controls);
        const addButton = (container: HTMLElement, icon: string, tooltip: string, onClick: () => void) => {
            const button = container.createDiv({ cls: "mindmap-control-btn" });
            setIcon(button, icon);
            setTooltip(button, tooltip);
            this.registerDomEvent(button, "click", () => {
                onClick();
                window.requestAnimationFrame(() => this.focusIfActive());
            });
            return button;
        };

        const toggle = addButton(controls, "lucide-menu", "Menu", () => {
            const collapsed = controls.classList.toggle("is-collapsed");
            setIcon(toggle, collapsed ? "lucide-menu" : "lucide-chevron-left");
        });
        toggle.classList.add("toolbar-toggle-btn");

        const buttons = controls.createDiv({ cls: "toolbar-buttons" });
        this.memosButton = addButton(buttons, "lucide-chevrons-up-down", "Show all memos", () => this.toggleAllMemos());
        this.memosButton.classList.add("is-map-only");
        this.memosButtonOpens = true;
        this.scriveningsButton = addButton(buttons, "lucide-scroll-text", "Scrivenings view", () => this.toggleScrivenings());
        addButton(buttons, "lucide-file-text", "Full note", () => void this.exportFullNote());

        const addMenuButton = (icon: string, tooltip: string, entries: Array<[string, string, () => void]>) => {
            const button = addButton(buttons, icon, tooltip, () => {
                const menu = new Menu();
                for (const [title, itemIcon, onClick] of entries) {
                    menu.addItem((item) => item.setTitle(title).setIcon(itemIcon).onClick(onClick));
                }
                menu.onHide(() => window.requestAnimationFrame(() => this.focusIfActive()));
                const { left, bottom } = button.getBoundingClientRect();
                menu.showAtPosition({ x: left, y: bottom + 6 }, this.containerEl.doc);
            });
        };
        addMenuButton("lucide-download", "Import", [
            ["Import Markdown", "lucide-file-text", () => this.promptMarkdownImport()],
            ["Import OPML", "lucide-list-tree", () => this.promptOpmlImport()],
        ]);
        addMenuButton("lucide-upload", "Export", [
            ["Export Markdown outline", "lucide-file-text", () => void this.exportOutline()],
            ["Export OPML", "lucide-list-tree", () => this.exportOpml()],
        ]);
        if (!Platform.isMobile) return;
        // Without a keyboard there is no other way to take something back.
        const step = (run: () => void) => () => {
            if (this.edit) this.commitEdit(false);
            this.focusContainer();
            run();
        };
        addButton(buttons, "lucide-undo-2", "Undo", step(() => this.undo()));
        addButton(buttons, "lucide-redo-2", "Redo", step(() => this.redo()));
    }

    /** The menu can be dragged out of the way; every map uses the same place. */
    private makeToolbarMovable(toolbar: HTMLElement): void {
        let wasDragged = false;
        this.registerDomEvent(toolbar, "pointerdown", (e) => {
            wasDragged = false;
            const pane = this.svgContainerEl?.getBoundingClientRect();
            if (e.button !== 0 || !pane) return;
            const start = toolbar.getBoundingClientRect();
            const threshold = isTouch(e) ? LONG_PRESS_MOVE_THRESHOLD : DRAG_THRESHOLD;
            this.trackPointer(e, {
                move: (move) => {
                    const dx = move.clientX - e.clientX;
                    const dy = move.clientY - e.clientY;
                    if (!wasDragged && Math.max(Math.abs(dx), Math.abs(dy)) <= threshold) return;
                    wasDragged = true;
                    this.settings.toolbarPosition = this.placeToolbar({
                        x: start.left - pane.left + dx,
                        y: start.top - pane.top + dy,
                    });
                },
                end: () => {
                    if (wasDragged) void this.plugin.saveSettings();
                },
            });
        });
        // Otherwise dragging the menu would select the text behind it.
        this.registerDomEvent(toolbar, "mousedown", (e) => e.preventDefault());
        // Releasing the pointer after a drag must not press the button below it.
        this.registerDomEvent(
            toolbar,
            "click",
            (e) => {
                if (!wasDragged) return;
                wasDragged = false;
                e.stopPropagation();
                e.preventDefault();
            },
            { capture: true }
        );
    }

    /** Puts the menu at a position, moved as far as needed to stay completely visible. */
    private placeToolbar(position: { x: number; y: number } | null): { x: number; y: number } | null {
        const toolbar = this.toolbarEl;
        const pane = this.svgContainerEl;
        if (!position || !toolbar || !pane || pane.clientWidth === 0) return position;
        const margin = 8;
        const x = Math.max(margin, Math.min(position.x, pane.clientWidth - toolbar.offsetWidth - margin));
        const y = Math.max(margin, Math.min(position.y, pane.clientHeight - toolbar.offsetHeight - margin));
        toolbar.setCssProps({ left: `${x}px`, top: `${y}px` });
        return { x, y };
    }

    /** Redraws with the current plugin settings. */
    applySettings(): void {
        applyTheme(this.contentEl, this.settings.theme);
        this.contentEl.setCssProps({ "--mindmap-memo-height": `${this.settings.memoMaxHeight}px` });
        this.render();
    }

    private focusContainer(): void {
        if (this.scrivenings) this.scrivenings.el.focus({ preventScroll: true });
        else this.svgContainerEl?.focus({ preventScroll: true });
    }

    /** Never pulls the focus away from another pane, a dialog, or a text that is being edited. */
    private focusIfActive(): void {
        if (this.edit || this.app.workspace.getActiveViewOfType(MindMapView) !== this) return;
        const { doc } = this.containerEl;
        if (doc.querySelector(".modal-container")) return;
        if (this.isTextField(doc.activeElement) && this.svgContainerEl?.contains(doc.activeElement)) return;
        this.focusContainer();
    }

    private attachWindowListeners(win: Window): void {
        this.detachWindowListeners?.();
        const onKeyDown = (e: KeyboardEvent) => this.onWindowKeyDown(e);
        win.addEventListener("keydown", onKeyDown);
        this.detachWindowListeners = () => {
            win.removeEventListener("keydown", onKeyDown);
            this.detachWindowListeners = null;
        };
    }

    // ---------------------------------------------------------------- keyboard

    private onWindowKeyDown(e: KeyboardEvent): void {
        if (this.app.workspace.getActiveViewOfType(MindMapView) !== this) return;
        if (e.defaultPrevented || e.isComposing || this.edit || this.isUnreadable) return;
        if (Date.now() < this.suppressHotkeysUntil) return;

        const target = targetElement(e);
        if (target) {
            // Only react to keys pressed in the map itself or when nothing has the focus.
            const inMap = this.svgContainerEl?.contains(target) ?? false;
            if (!inMap && target !== target.doc.body) return;
            if (target.closest("input, textarea, select, [contenteditable='true'], .mindmap-control-btn")) return;
        }
        if (this.containerEl.doc.querySelector(".modal-container, .menu")) return;

        this.handleKeyDown(e);
    }

    /** Keys pressed while a text field inside the map has the focus belong to that field. */
    private isTextField(target: Element | null): boolean {
        return Boolean(target?.closest("input, textarea"));
    }

    private handleKeyDown(e: KeyboardEvent): void {
        const action = this.findKeyAction(e);
        if (!action) return;
        e.preventDefault();
        action();
    }

    private findKeyAction(e: KeyboardEvent): (() => void) | null {
        const key = mainKey(e);
        const hasCommand = e.ctrlKey || e.metaKey;

        if (hasCommand && !e.altKey) {
            if (key === "Z") return e.shiftKey ? () => this.redo() : () => this.undo();
            if (key === "Y" && !e.shiftKey) return () => this.redo();
        }
        if (key === "F2") return () => this.renameFile();

        const nodeId = this.selectedNodeId;
        const { hotkeys } = this.settings;
        const actions: Array<[string, () => void]> = [
            [hotkeys.addChild, () => this.addChildNode(nodeId)],
            [hotkeys.addSibling, () => this.addSiblingNode(nodeId)],
            [hotkeys.delete, () => this.deleteNode(nodeId)],
            [hotkeys.rename, () => this.editNode(nodeId)],
            [hotkeys.reorderUp, () => this.reorderSelection(-1)],
            [hotkeys.reorderDown, () => this.reorderSelection(1)],
            [hotkeys.promote, () => this.moveLevel("up", hotkeys.promote)],
            [hotkeys.demote, () => this.moveLevel("down", hotkeys.demote)],
            [hotkeys.searchNote, () => this.openNoteSearch()],
            [hotkeys.createNote, () => void this.createNoteFromNode()],
            [hotkeys.openNote, () => void this.openLinkedNote(nodeId)],
            [hotkeys.toggleCollapse, () => this.toggleCollapse(this.selectedNodeIds)],
            [hotkeys.toggleMemo, () => this.toggleMemo(nodeId, true)],
            [hotkeys.toggleAllMemos, () => this.toggleAllMemos()],
        ];
        for (const [hotkey, action] of actions) {
            if (matchesHotkey(e, hotkey)) return action;
        }
        if (key === "Backspace" && !hasCommand && !e.shiftKey && !e.altKey && hotkeys.delete === "Delete") {
            return () => this.deleteNode(nodeId);
        }

        if (key === "Escape" && !this.scrivenings && findNodeById(this.root, nodeId)?.expanded) {
            return () => this.toggleMemo(nodeId, false);
        }

        if (this.scrivenings && key.startsWith("Arrow")) return () => this.navigateSections(key, hasCommand);
        if (key === "ArrowUp") return () => this.navigateSibling(-1, hasCommand);
        if (key === "ArrowDown") return () => this.navigateSibling(1, hasCommand);
        if (key === "ArrowLeft") return () => this.navigateSideways("left", hasCommand);
        if (key === "ArrowRight") return () => this.navigateSideways("right", hasCommand);
        return null;
    }

    // ---------------------------------------------------------------- selection and navigation

    private sideOf(nodeId: string): Side {
        return this.branchSides.get(nodeId) ?? "right";
    }

    private selectOnly(nodeId: string): void {
        this.selectedNodeId = nodeId;
        this.selectedNodeIds.clear();
        this.selectedNodeIds.add(nodeId);
    }

    private dropMissingSelection(): void {
        for (const id of this.selectedNodeIds) {
            if (!findNodeById(this.root, id)) this.selectedNodeIds.delete(id);
        }
        if (!this.selectedNodeIds.has(this.selectedNodeId)) {
            this.selectedNodeId = Array.from(this.selectedNodeIds).pop() ?? "root";
            this.selectedNodeIds.add(this.selectedNodeId);
        }
    }

    private updateSelectionStyles(): void {
        for (const [id, { rect }] of this.nodeElements) {
            rect.classList.toggle("is-selected", this.selectedNodeIds.has(id));
        }
        this.scrivenings?.showSelection(this.selectedNodeIds);
    }

    private toggleInSelection(nodeId: string): void {
        if (!this.selectedNodeIds.has(nodeId)) {
            this.selectedNodeIds.add(nodeId);
            this.selectedNodeId = nodeId;
        } else if (this.selectedNodeIds.size > 1) {
            this.selectedNodeIds.delete(nodeId);
            this.dropMissingSelection();
        }
        this.updateSelectionStyles();
    }

    private goTo(node: MindMapNode | undefined, extendSelection: boolean): void {
        if (!node) return;
        if (extendSelection) {
            this.selectedNodeIds.add(node.id);
            this.selectedNodeId = node.id;
        } else {
            this.selectOnly(node.id);
        }
        this.updateSelectionStyles();
        this.ensureNodeInView(node.id);
    }

    private navigateSections(key: string, extendSelection: boolean): void {
        const next = this.scrivenings?.neighbor(this.selectedNodeId, key);
        if (next) this.goTo(findNodeById(this.root, next) ?? undefined, extendSelection);
    }

    private topToBottom(nodes: MindMapNode[]): MindMapNode[] {
        return nodes.slice().sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
    }

    private navigateSideways(direction: Side, extendSelection: boolean): void {
        const node = findNodeById(this.root, this.selectedNodeId);
        if (!node) return;
        const isRoot = node === this.root;
        const outward = isRoot ? this.isRadial || direction === "right" : this.sideOf(node.id) === direction;
        if (!outward) {
            this.goTo(findParentNode(this.root, node.id) ?? undefined, extendSelection);
            return;
        }
        if (node.collapsed) return;
        const children =
            isRoot && this.isRadial ? node.children.filter((c) => this.sideOf(c.id) === direction) : node.children;
        this.goTo(this.topToBottom(children)[0], extendSelection);
    }

    private navigateSibling(direction: -1 | 1, extendSelection: boolean): void {
        if (this.selectedNodeId === "root") {
            if (this.root.collapsed) return;
            const children = this.topToBottom(this.root.children);
            this.goTo(direction > 0 ? children[0] : children[children.length - 1], extendSelection);
            return;
        }
        const parent = findParentNode(this.root, this.selectedNodeId);
        if (!parent) return;

        const side = this.sideOf(this.selectedNodeId);
        const neighbor = (nodes: MindMapNode[]): MindMapNode | undefined => {
            const sorted = this.topToBottom(nodes.filter((n) => this.sideOf(n.id) === side));
            const index = sorted.findIndex((n) => n.id === this.selectedNodeId);
            return index < 0 ? undefined : sorted[index + direction];
        };
        // At the end of a branch, continue with the next node of the same depth in the neighboring branch.
        this.goTo(neighbor(parent.children) ?? neighbor(this.visibleNodesAtDepthOf(this.selectedNodeId)), extendSelection);
    }

    private visibleNodesAtDepthOf(nodeId: string): MindMapNode[] {
        let level = [this.root];
        while (level.length > 0) {
            if (level.some((n) => n.id === nodeId)) return level;
            const next: MindMapNode[] = [];
            for (const n of level) if (!n.collapsed) next.push(...n.children);
            level = next;
        }
        return [];
    }

    // ---------------------------------------------------------------- editing the tree

    private addChildNode(parentId: string, text?: string, rootSide?: Side | null): void {
        this.insertNode(text, "New child", (node) => {
            const parent = findNodeById(this.root, parentId);
            if (!parent) return false;
            node.parent = parent.id;
            if (parent === this.root && this.isRadial) node.side = rootSide ?? pickBalancedSide(parent.children);
            parent.collapsed = false;
            parent.children.push(node);
            return true;
        });
    }

    private addSiblingNode(nodeId: string, text?: string, position: "above" | "below" = "below"): void {
        this.insertNode(text, "New sibling", (node) => {
            const parent = findParentNode(this.root, nodeId);
            if (!parent) return false;
            const index = parent.children.findIndex((n) => n.id === nodeId);
            node.parent = parent.id;
            if (parent === this.root && this.isRadial) node.side = this.sideOf(nodeId);
            parent.children.splice(position === "above" ? index : index + 1, 0, node);
            return true;
        });
    }

    /** Without a text the new node opens for typing; naming it is part of the same undo step. */
    private insertNode(text: string | undefined, fallbackText: string, place: (node: MindMapNode) => boolean): void {
        const node: MindMapNode = { id: createNodeId(), text: text ?? "", children: [] };
        const insert = () => {
            if (!place(node)) return false;
            this.selectOnly(node.id);
            return true;
        };
        if (text !== undefined) {
            this.mutate(insert);
            return;
        }
        if (this.isUnreadable) return;
        const before = this.snapshot();
        if (!insert()) return;
        this.render();
        this.openEditor(node, { before, fallbackText });
    }

    private deleteNode(nodeId: string): void {
        const ids = this.selectedNodeIds.has(nodeId) ? this.selectedNodeIds : [nodeId];
        this.mutate(() => {
            const nextId = removeNodes(this.root, ids);
            if (nextId === null) return false;
            this.selectOnly(nextId);
            return true;
        });
    }

    private reorderSelection(direction: -1 | 1): void {
        this.mutate(() => reorderNodes(this.root, this.selectedNodeIds, direction, this.isRadial));
    }

    /**
     * Moves the selection one level up or down. In the radial layout arrow keys follow the screen, so they
     * swap meaning on the left side, and moving a root topic towards the center takes it to the other side.
     */
    private moveLevel(direction: "up" | "down", hotkey: string): void {
        // In the scrivenings view nodes stay in their own text instead of changing sides.
        const isTopic = findParentNode(this.root, this.selectedNodeId) === this.root;
        if (this.scrivenings && direction === "up" && isTopic) return;
        const mirrored = !this.scrivenings && this.isRadial && /Arrow(Left|Right)$/.test(hotkey) && this.sideOf(this.selectedNodeId) === "left";
        const up = (direction === "up") !== mirrored;
        this.mutate(() => {
            if (!up) return demoteNodes(this.root, this.selectedNodeIds, this.isRadial);
            const isRootTopic = findParentNode(this.root, this.selectedNodeId) === this.root;
            if (this.isRadial && isRootTopic) return moveToOtherSide(this.root, this.selectedNodeIds, this.selectedNodeId);
            return promoteNodes(this.root, this.selectedNodeIds);
        });
    }

    private toggleCollapse(ids: Iterable<string>): void {
        // The scrivenings view always shows the complete text.
        if (this.scrivenings) return;
        this.mutate(() => {
            let changed = false;
            for (const id of ids) {
                const node = findNodeById(this.root, id);
                if (!node || node.children.length === 0) continue;
                node.collapsed = !node.collapsed;
                changed = true;
            }
            // A selection inside the folded branch would be invisible.
            if (changed && !this.isVisible(this.selectedNodeId)) this.selectOnly(this.visibleAncestor(this.selectedNodeId));
            return changed;
        });
    }

    private isVisible(nodeId: string): boolean {
        return this.visibleAncestor(nodeId) === nodeId;
    }

    private visibleAncestor(nodeId: string): string {
        let visible = nodeId;
        for (let node = findParentNode(this.root, nodeId); node; node = findParentNode(this.root, node.id)) {
            if (node.collapsed) visible = node.id;
        }
        return visible;
    }

    private dropNodes(nodeId: string, target: DropTarget): void {
        const ids = this.selectedNodeIds.has(nodeId) ? Array.from(this.selectedNodeIds) : [nodeId];
        this.mutate(() => {
            if (target.mode === "replace" && ids.length === 1) {
                const node = findNodeById(this.root, nodeId);
                const other = findNodeById(this.root, target.node.id);
                if (!node || !other) return false;
                swapContents(node, other);
                return true;
            }
            const mode = target.mode === "replace" ? "below" : target.mode;
            return moveNodes(this.root, ids, target.node.id, mode, { radial: this.isRadial, rootSide: target.rootSide });
        });
    }

    private setNodeText(nodeId: string, text: string): void {
        this.mutate(() => {
            const node = findNodeById(this.root, nodeId);
            if (!node || node.text === text) return false;
            node.text = text;
            return true;
        });
    }

    // ---------------------------------------------------------------- memos and scrivenings

    private readonly textHost: ScriveningsHost = {
        app: this.app,
        getSourcePath: () => this.sourcePath,
        getMemo: (nodeId) => findNodeById(this.root, nodeId)?.note ?? "",
        startMemo: (nodeId) => {
            this.selectOnly(nodeId);
            this.updateSelectionStyles();
            this.memoStart = this.snapshot();
            if (Platform.isMobile && !this.scrivenings) this.moveAboveKeyboard(nodeId);
        },
        writeMemo: (nodeId, text) => this.writeMemo(nodeId, text),
        leaveMemo: () => this.focusContainer(),
        isToggleKey: (e) => matchesHotkey(e, this.settings.hotkeys.toggleMemo),
        toggleMemo: (nodeId) => {
            if (!this.scrivenings) this.toggleMemo(nodeId, false);
        },
        openLinkedNote: (nodeId) => void this.openLinkedNote(nodeId),
        mathTitles: this.painter.math,
        getTitle: (nodeId) => findNodeById(this.root, nodeId)?.text ?? "",
        commitTitle: (nodeId, title) => this.commitTitle(nodeId, title),
        cancelTitle: () => {
            const created = this.newSection;
            this.newSection = null;
            this.suppressHotkeysUntil = Date.now() + 150;
            if (created) this.restore(created.before);
        },
        selectNode: (nodeId, extend) => {
            if (extend) {
                this.toggleInSelection(nodeId);
            } else if (this.selectedNodeIds.size === 1 || !this.selectedNodeIds.has(nodeId)) {
                this.selectOnly(nodeId);
                this.updateSelectionStyles();
            }
        },
        nodesToDrag: (nodeId) => (this.selectedNodeIds.has(nodeId) ? this.selectedNodeIds : new Set([nodeId])),
        openNode: (nodeId) => this.openOrEdit(nodeId),
        trackPointer: (start, handlers) => this.trackPointer(start, handlers),
        dropNodes: (nodeId, drop) => {
            const node = findNodeById(this.root, drop.targetId);
            const topic = this.root.children.find((child) => findNodeById(child, nodeId));
            if (node) this.dropNodes(nodeId, { node, mode: drop.mode, rootSide: topic?.side ?? null });
        },
    };

    private commitTitle(nodeId: string, title: string): void {
        const created = this.newSection;
        this.newSection = null;
        this.suppressHotkeysUntil = Date.now() + 150;
        const node = findNodeById(this.root, nodeId);
        if (!node) return;
        if (!created) {
            if (title.trim()) this.changeText(nodeId, title);
            return;
        }
        node.text = title.trim() === "" ? created.fallbackText : title;
        this.pushHistory(created.before);
        this.render();
        this.markModified();
    }

    private openOrEdit(nodeId: string): void {
        const link = parseWikiLink(findNodeById(this.root, nodeId)?.text ?? "");
        if (link && this.app.metadataCache.getFirstLinkpathDest(link.path, this.sourcePath)) {
            void this.openLinkedNote(nodeId);
        } else {
            this.editNode(nodeId);
        }
    }

    private hasBody(node: MindMapNode): boolean {
        if (node.note) return true;
        const link = parseWikiLink(node.text);
        return link !== null && this.app.metadataCache.getFirstLinkpathDest(link.path, this.sourcePath) !== null;
    }

    private nodesWithText(): MindMapNode[] {
        const nodes: MindMapNode[] = [];
        walkTree(this.root, (node) => {
            if (node.expanded || this.hasBody(node)) nodes.push(node);
        });
        return nodes;
    }

    /** The button shows what it will do: arrows apart to open all texts, together to close them. */
    private updateMemosButton(): void {
        const nodes = this.nodesWithText();
        const opens = nodes.length === 0 || nodes.some((node) => !node.expanded);
        if (!this.memosButton || opens === this.memosButtonOpens) return;
        this.memosButtonOpens = opens;
        setIcon(this.memosButton, opens ? "lucide-chevrons-up-down" : "lucide-chevrons-down-up");
        setTooltip(this.memosButton, opens ? "Show all memos" : "Hide all memos");
    }

    /** Opens every node that has a text. When all of them are open already, closes them. */
    toggleAllMemos(): void {
        if (this.scrivenings) return;
        const changed = this.mutate(() => {
            const nodes = this.nodesWithText();
            const show = nodes.some((node) => !node.expanded);
            for (const node of nodes) {
                if (show) node.expanded = true;
                else delete node.expanded;
            }
            return nodes.length > 0;
        });
        if (!changed && !this.isUnreadable) new Notice("No node has a memo or a linked note yet.");
    }

    private writeMemo(nodeId: string, text: string): void {
        const node = findNodeById(this.root, nodeId);
        if (!node || this.isUnreadable) return;
        if (this.memoStart) {
            this.pushHistory(this.memoStart);
            this.memoStart = null;
        }
        if (text) node.note = text;
        else delete node.note;
        this.markModified();
    }

    /** Opens a node as a card with its text, or closes it again. */
    private toggleMemo(nodeId: string, startWriting: boolean): void {
        if (this.scrivenings) {
            this.scrivenings.editText(nodeId);
            return;
        }
        this.mutate(() => {
            const node = findNodeById(this.root, nodeId);
            if (!node) return false;
            if (node.expanded) delete node.expanded;
            else node.expanded = true;
            this.selectOnly(nodeId);
            return true;
        });
        if (startWriting) this.cards.get(nodeId)?.edit();
    }

    /** Switches between the map and the whole map as one continuous text. */
    toggleScrivenings(): void {
        const container = this.svgContainerEl;
        if (!container || (!this.scrivenings && this.isUnreadable)) return;
        if (this.edit) this.commitEdit(false);
        if (this.scrivenings) {
            this.closeScrivenings();
            this.selectOnly(this.visibleAncestor(this.selectedNodeId));
            this.render();
            this.ensureNodeInView(this.selectedNodeId);
        } else {
            this.closeCards();
            this.scrivenings = new ScriveningsView(container, this.textHost);
            this.render();
            if (this.selectedNodeId !== "root") this.scrivenings.scrollTo(this.selectedNodeId, "start");
        }
        container.classList.toggle("is-scrivenings", this.scrivenings !== null);
        this.setSwipeProtection(container, this.scrivenings === null);
        if (this.scriveningsButton) {
            this.scriveningsButton.classList.toggle("is-active", this.scrivenings !== null);
            setTooltip(this.scriveningsButton, this.scrivenings ? "Back to map" : "Scrivenings view");
        }
        this.focusIfActive();
    }

    private closeCards(): void {
        for (const card of this.cards.values()) card.destroy();
        this.cards.clear();
    }

    private closeScrivenings(): void {
        const view = this.scrivenings;
        this.scrivenings = null;
        view?.destroy();
    }

    /** Node ids repeat between files, so texts must not outlive the map they belong to. */
    private closeTexts(): void {
        this.closeCards();
        this.memoStart = null;
        if (!this.scrivenings) return;
        this.closeScrivenings();
        this.svgContainerEl?.classList.remove("is-scrivenings");
        if (this.svgContainerEl) this.setSwipeProtection(this.svgContainerEl, true);
        this.scriveningsButton?.classList.remove("is-active");
        if (this.scriveningsButton) setTooltip(this.scriveningsButton, "Scrivenings view");
    }

    /** On phones and tablets Obsidian opens its sidebars with a swipe, unless an element asks it not to. */
    private setSwipeProtection(container: HTMLElement, protect: boolean): void {
        if (protect) container.setAttribute("data-ignore-swipe", "true");
        else container.removeAttribute("data-ignore-swipe");
    }

    /** The on-screen keyboard leaves little room: the card that is being written in gets lower to fit above it. */
    private fitWritingCard(): void {
        const pane = this.svgContainerEl?.clientHeight ?? 0;
        for (const [id, card] of this.cards) {
            const room = Math.max(MIN_MEMO_HEIGHT, (pane - 2 * VIEW_PADDING) / this.zoom - this.titleHeightById(id));
            const isLow = Platform.isMobile && pane > 0 && card.isEditing && room < this.settings.memoMaxHeight;
            const height = isLow ? `${Math.floor(room)}px` : "";
            if (card.el.style.getPropertyValue("--mindmap-memo-height") === height) continue;
            card.el.setCssProps({ "--mindmap-memo-height": height });
            card.revealCursor();
        }
    }

    /** Fingers scroll long texts, and move the map everywhere else. */
    private markScrollableCards(): void {
        for (const { el } of this.cards.values()) {
            el.classList.toggle("is-scrollable", el.scrollHeight > el.clientHeight + 1);
        }
    }

    private titleHeightById(id: string): number {
        return this.nodeElements.get(id)?.titleHeight ?? NODE_HEIGHT;
    }

    /** Before the on-screen keyboard opens: a memo that it would cover moves to the top of the map. */
    private moveAboveKeyboard(nodeId: string): void {
        const pane = this.svgContainerEl?.getBoundingClientRect();
        const node = this.nodeElements.get(nodeId)?.rect.getBoundingClientRect();
        if (!pane || !node) return;
        const top = node.top - pane.top;
        const height = Math.max(node.height, (this.titleHeightById(nodeId) + MIN_MEMO_HEIGHT) * this.zoom);
        if (top <= VIEW_PADDING || top + height <= pane.height * FREE_ABOVE_KEYBOARD) return;
        this.panY += VIEW_PADDING - top;
        this.updateTransform();
    }

    /** Creates, updates and removes cards so that they match the opened nodes. */
    private syncCards(): void {
        const layer = this.cardLayerEl;
        if (!layer) return;
        const open = new Set<string>();
        const visit = (node: MindMapNode) => {
            if (node.expanded) {
                open.add(node.id);
                let card = this.cards.get(node.id);
                if (!card) {
                    card = new NodeText(layer, this.textHost, node.id);
                    card.el.setAttribute("data-node-id", node.id);
                    this.cards.set(node.id, card);
                    this.cardObserver?.observe(card.el);
                }
                card.update(node);
            }
            if (!node.collapsed) node.children.forEach(visit);
        };
        visit(this.root);
        for (const [id, card] of this.cards) {
            if (open.has(id)) continue;
            this.cards.delete(id);
            this.cardObserver?.unobserve(card.el);
            card.destroy();
        }
    }

    private placeCards(): void {
        for (const [id, card] of this.cards) {
            const node = findNodeById(this.root, id);
            if (!node) continue;
            card.el.setCssStyles({
                left: `${node.x ?? 0}px`,
                top: `${(node.y ?? 0) + this.painter.titleHeight(node)}px`,
                width: `${this.sizeOf(node).width}px`,
            });
        }
    }

    /** Redraws after texts changed their height, without moving the selected node on screen. */
    private fitCards(): void {
        this.fitWritingCard();
        this.markScrollableCards();
        const fits = Array.from(this.cards).every(([id, card]) => {
            const drawn = Number(this.nodeElements.get(id)?.rect.getAttribute("height"));
            return drawn === this.titleHeightById(id) + card.el.offsetHeight;
        });
        if (fits || this.scrivenings) return;
        // Wait for the end of a drag; its last step redraws the map.
        if (this.cancelPointerAction) return;
        const before = findNodeById(this.root, this.selectedNodeId);
        const { x = 0, y = 0 } = before ?? {};
        this.render();
        const { x: newX = 0, y: newY = 0 } = before ?? {};
        this.panX += (x - newX) * this.zoom;
        this.panY += (y - newY) * this.zoom;
        this.updateTransform();
        if (this.cards.get(this.selectedNodeId)?.isEditing) this.ensureNodeInView(this.selectedNodeId);
    }

    // ---------------------------------------------------------------- import and export

    private replaceMap(root: MindMapNode): void {
        const replaced = this.mutate(() => {
            this.mindMapData = { ...this.mindMapData, root };
            this.selectOnly("root");
            return true;
        });
        if (replaced) new Notice("Mind map replaced. Undo brings the previous one back.");
    }

    private promptMarkdownImport(): void {
        if (this.isUnreadable) return;
        const target = this.file;
        new NoteSuggestModal(this.app, (file) => {
            void this.app.vault.read(file).then((content) => {
                if (this.file === target) this.replaceMap(markdownToMindMap(content, file.basename));
            });
        }).open();
    }

    private promptOpmlImport(): void {
        if (this.isUnreadable) return;
        const target = this.file;
        pickOpmlFile((name, content) => {
            void importOpml(this.app, this.settings, name, content).then((root) => {
                if (root && this.file === target) this.replaceMap(root);
            });
        });
    }

    private async exportOutline(): Promise<void> {
        await this.exportNote("Outline", () => Promise.resolve(mindMapToOutline(this.root)));
    }

    private exportOpml(): void {
        if (!this.isUnreadable) void exportOpml(this.app, this.settings, this.root, this.sourcePath);
    }

    private async exportFullNote(): Promise<void> {
        await this.exportNote("Full Note", () =>
            mindMapToFullNote(this.root, linkedNoteReader(this.app, this.sourcePath, this.settings.stripMetadata))
        );
    }

    private async exportNote(kind: string, buildContent: () => Promise<string>): Promise<void> {
        if (this.isUnreadable) return;
        try {
            const name = `${sanitizeFileName(this.root.text)} (${kind})`;
            const file = await createUniqueFile(this.app, this.settings.exportFolder, name, "md", await buildContent());
            new Notice(`Mind map exported: ${file.path}`);
            await this.app.workspace.getLeaf("tab").openFile(file);
        } catch (error) {
            new Notice(`Failed to export: ${errorMessage(error)}`);
        }
    }

    // ---------------------------------------------------------------- linked notes

    private linkTo(file: TFile): string {
        return `[[${this.app.metadataCache.fileToLinktext(file, this.sourcePath, true)}]]`;
    }

    private openNoteSearch(): void {
        const nodeId = this.selectedNodeId;
        new NoteSuggestModal(this.app, (file) => {
            this.setNodeText(nodeId, this.linkTo(file));
            this.focusContainer();
        }).open();
    }

    private async createNoteFromNode(): Promise<void> {
        const nodeId = this.selectedNodeId;
        const source = findNodeById(this.root, nodeId);
        const text = source?.text.trim();
        if (!source || !text) return;
        const memo = source.note ?? "";

        const link = parseWikiLink(text);
        if (link && this.app.metadataCache.getFirstLinkpathDest(link.path, this.sourcePath)) {
            await this.openLinkedNote(nodeId);
            return;
        }
        try {
            const title = link ? (link.path.split("/").pop() ?? link.path) : text;
            const name = sanitizeFileName(title);
            const path = joinPath(this.settings.exportFolder, `${name}.md`);
            await ensureFolder(this.app, this.settings.exportFolder);
            const existing = this.app.vault.getAbstractFileByPath(path);
            const file = existing instanceof TFile ? existing : await this.app.vault.create(path, memo);

            // Keep the original wording visible when it could not be used as a file name.
            const alias = link ? link.alias : name === title || /[[\]|]/.test(title) ? null : title;
            const newLink = this.linkTo(file);
            this.mutate(() => {
                const node = findNodeById(this.root, nodeId);
                if (!node) return false;
                node.text = alias ? newLink.replace("]]", `|${alias}]]`) : newLink;
                // The memo now lives in the new note. Next to an existing note it stays in the map.
                if (!existing && node.note === memo) delete node.note;
                return true;
            });
            await this.app.workspace.getLeaf("tab").openFile(file);
            new Notice(existing ? `Linked existing note: ${file.basename}` : `New note created and linked: ${file.basename}`);
        } catch (error) {
            new Notice(`Error creating note: ${errorMessage(error)}`);
        }
    }

    private async openLinkedNote(nodeId: string): Promise<void> {
        const link = parseWikiLink(findNodeById(this.root, nodeId)?.text ?? "");
        if (!link) {
            new Notice("No linked note found in this node.");
            return;
        }
        const file = this.app.metadataCache.getFirstLinkpathDest(link.path, this.sourcePath);
        if (!file) {
            new Notice(`File not found: ${link.path}`);
            return;
        }
        const eState = link.subpath ? { subpath: link.subpath } : undefined;
        await this.app.workspace.getLeaf("tab").openFile(file, { eState });
    }

    private renameFile(): void {
        const file = this.file;
        if (!file) return;
        new RenameModal(this.app, file.basename, (newName) => {
            const name = newName.trim();
            if (name && name !== file.basename) {
                const path = joinPath(file.parent?.path ?? "", `${name}.${file.extension}`);
                this.app.fileManager
                    .renameFile(file, path)
                    .catch((error) => new Notice(`Failed to rename: ${errorMessage(error)}`));
            }
            this.containerEl.win.setTimeout(() => this.focusIfActive(), 50);
        }).open();
    }

    /**
     * Renames the linked note when only the link target of a node was edited.
     * Linking to another existing note is not a rename. Returns false when renaming failed.
     */
    private async renameLinkedNote(oldText: string, newText: string): Promise<boolean> {
        const oldLink = parseWikiLink(oldText);
        const newLink = parseWikiLink(newText);
        if (!oldLink || !newLink || oldLink.path === newLink.path) return true;

        const { metadataCache, fileManager } = this.app;
        const file = metadataCache.getFirstLinkpathDest(oldLink.path, this.sourcePath);
        if (!file) return true;
        const existing = metadataCache.getFirstLinkpathDest(newLink.path, this.sourcePath);
        if (existing && existing !== file) return true;

        const target = newLink.path.replace(/\.md$/i, "");
        const slash = target.lastIndexOf("/");
        const folder = slash < 0 ? (file.parent?.path ?? "") : target.slice(0, slash);
        const newPath = joinPath(folder, `${target.slice(slash + 1)}.${file.extension}`);
        if (newPath === file.path) return true;
        try {
            await ensureFolder(this.app, folder);
            // Unlike vault.rename, this also updates the links in all other notes.
            await fileManager.renameFile(file, newPath);
            return true;
        } catch (error) {
            new Notice(`Failed to rename linked note: ${errorMessage(error)}`);
            return false;
        }
    }

    // ---------------------------------------------------------------- text editor

    private editNode(nodeId: string): void {
        const node = findNodeById(this.root, nodeId);
        if (node && !this.isUnreadable) this.openEditor(node, null);
    }

    private openEditor(node: MindMapNode, created: EditSession["created"]): void {
        const container = this.svgContainerEl;
        if (!container) return;
        if (this.scrivenings) {
            this.newSection = created && { ...created, nodeId: node.id };
            this.scrivenings.scrollTo(node.id, "nearest");
            this.scrivenings.editTitle(node.id);
            return;
        }
        if (this.edit) this.commitEdit(false);
        this.hideTooltip();

        const input = container.createEl("input", {
            type: "text",
            cls: "mindmap-edit-input",
            value: node.text,
            attr: { autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "done" },
        });
        const session: EditSession = {
            nodeId: node.id,
            input,
            created,
            openedAt: Date.now(),
            onViewportResize: () => {
                this.ensureNodeInView(node.id);
                this.positionEditor();
            },
        };
        this.edit = session;
        window.visualViewport?.addEventListener("resize", session.onViewportResize);
        this.ensureNodeInView(node.id);
        this.positionEditor();
        input.focus({ preventScroll: true });
        input.select();

        input.addEventListener("input", () => this.positionEditor());
        input.addEventListener("blur", () => {
            if (this.edit !== session) return;
            if (Date.now() - session.openedAt < 300) {
                // Ignore focus loss right after opening (e.g. a closing context menu on iPad).
                window.requestAnimationFrame(() => {
                    if (this.edit === session) input.focus({ preventScroll: true });
                });
                return;
            }
            this.commitEdit(false);
        });
        const isComposing = watchComposition(input);
        input.addEventListener("keydown", (e) => {
            // While an IME composes (Korean, Japanese, …), Enter only finishes the current character.
            if (isComposing(e) || !["Enter", "Tab", "Escape"].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            this.suppressHotkeysUntil = Date.now() + 150;
            if (e.key === "Escape") this.cancelEdit();
            else this.commitEdit(true);
        });
    }

    private closeEditor(): void {
        const session = this.edit;
        if (!session) return;
        this.edit = null;
        window.visualViewport?.removeEventListener("resize", session.onViewportResize);
        this.nodeElements.get(session.nodeId)?.group.classList.remove("is-editing");
        session.input.remove();
    }

    private cancelEdit(): void {
        const session = this.edit;
        if (!session) return;
        this.closeEditor();
        // Escape while naming a new node removes it again instead of leaving an empty one behind.
        if (session.created) this.restore(session.created.before);
        this.focusContainer();
    }

    private commitEdit(refocus: boolean): void {
        const session = this.edit;
        if (!session) return;
        const typed = session.input.value;
        const { nodeId, created } = session;
        this.closeEditor();
        if (refocus) this.focusContainer();

        const node = findNodeById(this.root, nodeId);
        if (!node) return;
        if (created) {
            node.text = typed.trim() === "" ? created.fallbackText : typed;
            this.pushHistory(created.before);
            this.render();
            this.ensureNodeInView(nodeId);
            this.markModified();
            return;
        }
        this.changeText(nodeId, typed);
    }

    /** Changes a title; editing the target of a link renames the linked note. */
    private changeText(nodeId: string, typed: string): void {
        const oldText = findNodeById(this.root, nodeId)?.text;
        if (oldText === undefined || typed === oldText) return;
        if (parseWikiLink(oldText) && parseWikiLink(typed)) {
            this.pendingCommit = this.renameLinkedNote(oldText, typed).then((ok) => {
                if (ok) this.setNodeText(nodeId, typed);
            });
        } else {
            this.setNodeText(nodeId, typed);
        }
    }

    /** Makes the title field look like the node itself. It grows with the text, as the node will. */
    private positionEditor(): void {
        const session = this.edit;
        const container = this.svgContainerEl;
        const elements = session ? this.nodeElements.get(session.nodeId) : null;
        if (!session || !container || !elements) return;
        elements.group.classList.add("is-editing");
        const node = elements.rect.getBoundingClientRect();
        const pane = container.getBoundingClientRect();
        const left = node.left - pane.left;
        const right = node.right - pane.left;
        const growsLeft = this.sideOf(session.nodeId) === "left";

        // The text stays readable on a small map. Below 16px, iOS zooms the page when the field gets the focus.
        const fontSize = Math.max(Platform.isMobile ? 16 : 11, TITLE_FONT_SIZE * this.zoom);
        const scale = fontSize / TITLE_FONT_SIZE;
        const room = (growsLeft ? right : pane.width - left) - EDITOR_MARGIN;
        const width = Math.max(node.width, Math.min(this.painter.typedWidth(session.input.value) * scale, room));
        const height = elements.titleHeight * scale;
        // The border of a node is drawn half outside of its box.
        const outside = scale;
        const radius = `${Number(elements.rect.getAttribute("rx")) * scale + outside}px`;
        const isOpen = this.cards.has(session.nodeId);
        session.input.setCssStyles({
            left: `${(growsLeft ? right - width : left) - outside}px`,
            top: `${node.top - pane.top + (elements.titleHeight * this.zoom - height) / 2 - outside}px`,
            width: `${width + 2 * outside}px`,
            height: `${height + 2 * outside}px`,
            padding: `0 ${8 * scale}px`,
            borderWidth: `${2 * scale}px`,
            borderRadius: isOpen ? `${radius} ${radius} 0 0` : radius,
            fontSize: `${fontSize}px`,
        });
    }

    // ---------------------------------------------------------------- context menu

    private openNodeMenu(nodeId: string, x: number, y: number): void {
        this.lastMenuOpenedAt = Date.now();
        this.hideTooltip();
        if (!this.selectedNodeIds.has(nodeId)) this.selectOnly(nodeId);
        this.selectedNodeId = nodeId;
        this.updateSelectionStyles();

        const menu = new Menu();
        const add = (title: string, icon: string, onClick: () => void) =>
            menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(onClick));

        const isRoot = nodeId === "root";
        if (!isRoot) add("Add sibling", "plus-with-circle", () => this.addSiblingNode(nodeId));
        add("Add child", "plus", () => this.addChildNode(nodeId));
        if (!isRoot) add("Delete", "trash", () => this.deleteNode(nodeId));
        menu.addSeparator();
        const isOpen = findNodeById(this.root, nodeId)?.expanded;
        const memoTitle = this.scrivenings ? "Write" : isOpen ? "Close memo" : "Open memo";
        add(memoTitle, "text", () => {
            // After the menu has closed and given the focus back.
            if (this.scrivenings) this.containerEl.win.setTimeout(() => this.toggleMemo(nodeId, true), 50);
            else this.toggleMemo(nodeId, false);
        });
        // After this menu has closed.
        add("Color", "palette", () => void this.containerEl.win.setTimeout(() => this.openColorMenu(x, y), 50));
        add("Rename", "pencil", () => (this.pendingMenuRename = nodeId));
        add("Search & link note", "search", () => this.openNoteSearch());
        add("Create note from node", "file-plus", () => void this.createNoteFromNode());
        add("Open linked note", "file-text", () => void this.openLinkedNote(nodeId));

        menu.onHide(() => {
            window.requestAnimationFrame(() => {
                const renameId = this.pendingMenuRename;
                this.pendingMenuRename = null;
                if (renameId) this.editNode(renameId);
                else this.focusIfActive();
            });
        });
        menu.showAtPosition({ x, y }, this.containerEl.doc);
    }

    /** Colors for all selected nodes. */
    private openColorMenu(x: number, y: number): void {
        const current = findNodeById(this.root, this.selectedNodeId)?.color;
        // System menus cannot show the colors.
        const menu = new Menu().setUseNativeMenu(false);
        for (const color of [undefined, ...NODE_COLORS]) {
            const name = color ?? "default";
            const title = createFragment();
            title.createSpan({ cls: "mindmap-color-dot", attr: { "data-color": name } });
            title.appendText(name.charAt(0).toUpperCase() + name.slice(1));
            menu.addItem((item) =>
                item
                    .setTitle(title)
                    .setChecked(color === current)
                    .onClick(() => this.setColor(color))
            );
        }
        menu.onHide(() => window.requestAnimationFrame(() => this.focusIfActive()));
        menu.showAtPosition({ x, y }, this.containerEl.doc);
    }

    private setColor(color: string | undefined): void {
        this.mutate(() => {
            let changed = false;
            for (const id of this.selectedNodeIds) {
                const node = findNodeById(this.root, id);
                if (!node || node.color === color) continue;
                if (color) node.color = color;
                else delete node.color;
                changed = true;
            }
            return changed;
        });
    }

    // ---------------------------------------------------------------- pointer

    private nodeIdFromEvent(e: Event): string | null {
        return targetElement(e)?.closest("[data-node-id]")?.getAttribute("data-node-id") ?? null;
    }

    /** All listeners live on the container, so redrawing nodes never adds new ones. */
    private registerPointerEvents(container: HTMLElement, svg: SVGSVGElement): void {
        const setCursor = (cursor: "grab" | "grabbing" | null) => {
            container.classList.toggle("is-cursor-grab", cursor === "grab");
            container.classList.toggle("is-cursor-grabbing", cursor === "grabbing");
        };
        this.registerDomEvent(container, "keydown", (e) => {
            if (e.key === " " && !this.edit && !this.isTextField(targetElement(e))) setCursor("grab");
        });
        this.registerDomEvent(container, "keyup", (e) => {
            if (e.key === " ") setCursor(null);
        });

        this.registerDomEvent(container, "pointerdown", (e) => {
            const target = targetElement(e);
            const cardId = target?.closest(".mindmap-cards") ? this.nodeIdFromEvent(e) : null;
            const touch = isTouch(e);
            if (cardId && !this.selectedNodeIds.has(cardId)) {
                // Keys, such as Escape to close it, then belong to the text that is being read.
                this.selectOnly(cardId);
                this.updateSelectionStyles();
            }
            if (cardId && touch && !target?.closest("textarea")) this.startCardPan(e);
            if (!target || !svg.contains(target)) return;
            if (e.button !== 0 && e.button !== 1) return;
            // Before the map is redrawn, which may remove the touched element.
            const nodeId = this.nodeIdFromEvent(e);
            // Commits a running edit through its blur event before the map changes.
            this.focusContainer();
            this.hideTooltip();
            if (touch) this.capturePointer(container, e);

            const isDoubleTap = touch && nodeId !== null && this.nodeTaps.isSecond(e, nodeId);
            this.nodeTaps.reset();
            if (nodeId && e.button === 0) {
                if (isDoubleTap) {
                    this.startNodePointer(e, nodeId, () => {
                        if (touch) this.ignoreTapUntil = Date.now() + TAP_END_MS;
                        this.openOrEdit(nodeId);
                    });
                } else if (target.closest(".mindmap-memo-hit") && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
                    // On release, so that the node can also be dragged by its icon.
                    this.startNodePointer(e, nodeId, () => {
                        const node = findNodeById(this.root, nodeId);
                        const isBlank = !node?.note && !parseWikiLink(node?.text ?? "");
                        if (touch) this.ignoreTapUntil = Date.now() + TAP_END_MS;
                        // Later, because the browser moves the focus after this event.
                        this.containerEl.win.setTimeout(() => this.toggleMemo(nodeId, isBlank), 0);
                    });
                } else if (target.closest(".mindmap-open-hit")) {
                    e.preventDefault();
                    this.onRelease(e, () => void this.openLinkedNote(nodeId));
                } else if (target.closest(".mindmap-node-toggle-hit")) {
                    e.preventDefault();
                    // Fingers may be about to zoom.
                    if (touch) this.onRelease(e, () => this.toggleCollapse([nodeId]));
                    else this.toggleCollapse([nodeId]);
                } else {
                    this.startNodePointer(e, nodeId);
                }
                return;
            }
            setCursor("grabbing");
            this.trackPointer(e, { move: this.panFrom(e), end: () => setCursor(null) });
        });
        this.registerTouchGestures(container);

        this.registerDomEvent(container, "contextmenu", (e) => {
            const nodeId = this.nodeIdFromEvent(e);
            if (!nodeId || this.isTextField(targetElement(e))) return;
            // Holding a finger on a text selects a word, and Obsidian also reports it as a right click.
            const selection = Platform.isMobile ? container.win.getSelection() : null;
            if (selection && !selection.isCollapsed && targetElement(e)?.closest(".mindmap-cards")) return;
            e.preventDefault();
            this.cancelPointerAction?.();
            // Android sends this in addition to our own long press.
            if (Date.now() - this.lastMenuOpenedAt > 800) this.openNodeMenu(nodeId, e.clientX, e.clientY);
        });

        this.registerDomEvent(container, "dblclick", (e) => {
            if (Date.now() < this.ignoreTapUntil) return;
            const nodeId = this.nodeIdFromEvent(e);
            if (!nodeId || targetElement(e)?.closest(".mindmap-node-toggle-hit, .mindmap-memo-hit, .mindmap-open-hit, .mindmap-cards, .mindmap-scrivenings")) return;
            this.openOrEdit(nodeId);
        });

        this.registerDomEvent(
            container,
            "wheel",
            (e) => {
                if (this.scrivenings) return;
                const body = targetElement(e)?.closest(".mindmap-node-body");
                const scrolls = [body, body?.querySelector("textarea")].some((el) => el && el.scrollHeight > el.clientHeight + 1);
                // Long texts scroll; a pinch still zooms the map.
                if (scrolls && !e.ctrlKey) return;
                e.preventDefault();
                // Trackpad pinches arrive as small wheel steps with ctrlKey set.
                const speed = e.ctrlKey ? 0.01 : 0.001;
                this.zoomAt(e.clientX, e.clientY, this.zoom * Math.exp(-e.deltaY * speed));
            },
            { passive: false }
        );

        this.registerDomEvent(container, "pointermove", (e) => {
            if (e.pointerType !== "mouse" || e.buttons !== 0) return;
            const inCard = targetElement(e)?.closest(".mindmap-cards, .mindmap-scrivenings");
            this.updateTooltip(inCard ? null : this.nodeIdFromEvent(e), e.clientX, e.clientY);
        });
        this.registerDomEvent(container, "pointerleave", (e) => {
            // Fingers leave with every tap.
            if (!isTouch(e)) this.hideTooltip();
        });
    }

    /** Two fingers zoom and move the map, also on opened texts; so does pinching on the trackpad of an iPad. */
    private registerTouchGestures(container: HTMLElement): void {
        const pinch = new Pinch();
        let stopFollowing: (() => void) | null = null;
        const follow = () => {
            const win = container.win;
            const onMove = (e: PointerEvent) => {
                const step = pinch.move(e);
                if (!step) return;
                this.panX += step.dx;
                this.panY += step.dy;
                this.zoomAt(step.center.x, step.center.y, this.zoom * step.scale);
            };
            const onEnd = (e: PointerEvent) => {
                if (!pinch.release(e)) return;
                stopFollowing?.();
                stopFollowing = null;
            };
            win.addEventListener("pointermove", onMove);
            win.addEventListener("pointerup", onEnd);
            win.addEventListener("pointercancel", onEnd);
            return () => {
                win.removeEventListener("pointermove", onMove);
                win.removeEventListener("pointerup", onEnd);
                win.removeEventListener("pointercancel", onEnd);
            };
        };
        this.register(() => stopFollowing?.());

        this.registerDomEvent(
            container,
            "pointerdown",
            (e) => {
                if (e.pointerType !== "touch" || this.scrivenings || this.isUnreadable) return;
                if (!targetElement(e)?.closest(".mindmap-svg, .mindmap-cards")) return;
                stopFollowing?.();
                stopFollowing = follow();
                if (!pinch.press(e)) return;
                // From the second finger on this is no longer a tap or a drag of a node.
                e.stopImmediatePropagation();
                this.cancelPointerAction?.();
                this.nodeTaps.reset();
                this.capturePointer(container, e);
            },
            { capture: true }
        );
        this.registerDomEvent(
            container,
            "touchstart",
            (e) => {
                // Otherwise two fingers on a long text would scroll it.
                if (!this.scrivenings && e.touches.length > 1 && e.cancelable) e.preventDefault();
            },
            { passive: false }
        );
        this.registerDomEvent(
            container,
            "touchend",
            (e) => {
                // The mouse events that follow a tap would take the focus away from a field that was just opened.
                if (Date.now() < this.ignoreTapUntil && e.cancelable) e.preventDefault();
            },
            { passive: false }
        );
        this.registerDomEvent(
            container,
            "click",
            (e) => {
                // A text on which the map was moved must not open for writing.
                if (Date.now() >= this.ignoreTapUntil || !targetElement(e)?.closest(".mindmap-cards")) return;
                e.preventDefault();
                e.stopPropagation();
            },
            { capture: true }
        );

        // Only WebKit has these events. Fingers on the screen are already handled above.
        let startZoom = 1;
        const onGesture = (e: Event) => {
            if (this.scrivenings) return;
            e.preventDefault();
            if (pinch.isActive) return;
            const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number };
            if (e.type === "gesturestart") startZoom = this.zoom;
            else this.zoomAt(clientX, clientY, startZoom * scale);
        };
        for (const type of ["gesturestart", "gesturechange"]) {
            container.addEventListener(type, onGesture);
            this.register(() => container.removeEventListener(type, onGesture));
        }
    }

    /** Keeps the events of a finger coming when the element it touched is redrawn. */
    private capturePointer(container: HTMLElement, e: PointerEvent): void {
        try {
            container.setPointerCapture(e.pointerId);
        } catch {
            // The finger is already gone.
        }
    }

    private panFrom(start: PointerEvent): (e: PointerEvent) => void {
        const startX = start.clientX - this.panX;
        const startY = start.clientY - this.panY;
        return (e) => {
            this.panX = e.clientX - startX;
            this.panY = e.clientY - startY;
            this.updateTransform();
        };
    }

    /** Opened texts can cover most of the screen, so the map can also be moved on them. */
    private startCardPan(start: PointerEvent): void {
        const isScrollable = targetElement(start)?.closest(".mindmap-node-body")?.classList.contains("is-scrollable");
        const pressedAt = Date.now();
        let pan: ((e: PointerEvent) => void) | null = null;
        let isOther = false;
        this.trackPointer(start, {
            move: (e) => {
                if (!pan && !isOther && pressDistance(e, start) > LONG_PRESS_MOVE_THRESHOLD) {
                    const isVertical = Math.abs(e.clientY - start.clientY) > Math.abs(e.clientX - start.clientX);
                    isOther = Date.now() - pressedAt > PAN_START_MS || (Boolean(isScrollable) && isVertical);
                    if (!isOther) pan = this.panFrom(e);
                }
                pan?.(e);
            },
            end: () => {
                if (pan) this.ignoreTapUntil = Date.now() + TAP_END_MS;
            },
        });
    }

    /** Runs an action when the pointer is released where it was pressed. */
    private onRelease(start: PointerEvent, action: () => void): void {
        let moved = false;
        this.trackPointer(start, {
            move: (e) => {
                if (pressDistance(e, start) > LONG_PRESS_MOVE_THRESHOLD) moved = true;
            },
            end: (up) => {
                if (up && !moved) action();
            },
        });
    }

    /** Follows one pointer until it is released, cancelled by the system, or the view closes. */
    private trackPointer(
        start: PointerEvent,
        handlers: { move: (e: PointerEvent) => void; end: (e: PointerEvent | null) => void }
    ): void {
        this.cancelPointerAction?.();
        const win = this.containerEl.win;
        const onMove = (e: PointerEvent) => {
            if (e.pointerId === start.pointerId) handlers.move(e);
        };
        const finish = (e: PointerEvent | null) => {
            win.removeEventListener("pointermove", onMove);
            win.removeEventListener("pointerup", onUp);
            win.removeEventListener("pointercancel", onCancel);
            this.cancelPointerAction = null;
            handlers.end(e);
            if (this.mathRedrawPending) this.render();
        };
        const onUp = (e: PointerEvent) => {
            if (e.pointerId !== start.pointerId) return;
            finish(e);
            // Cards that changed their height during the press were left as they were.
            this.fitCards();
        };
        const onCancel = (e: PointerEvent) => {
            if (e.pointerId !== start.pointerId) return;
            finish(null);
            this.fitCards();
        };
        win.addEventListener("pointermove", onMove);
        win.addEventListener("pointerup", onUp);
        win.addEventListener("pointercancel", onCancel);
        this.cancelPointerAction = () => finish(null);
    }

    /** Press on a node: select it, then drag it or (touch) open its menu after a long press. */
    private startNodePointer(e: PointerEvent, nodeId: string, onClick?: () => void): void {
        const extend = e.ctrlKey || e.metaKey || e.shiftKey;
        const touch = isTouch(e);
        // Pressing one of several selected nodes may start a drag of all of them; narrow down on release.
        const narrowOnRelease = !extend && this.selectedNodeIds.size > 1 && this.selectedNodeIds.has(nodeId);
        if (extend) {
            this.toggleInSelection(nodeId);
        } else if (!narrowOnRelease) {
            this.selectOnly(nodeId);
            this.updateSelectionStyles();
        }

        const elements = this.nodeElements.get(nodeId);
        if (!elements) return;
        const bounds = elements.rect.getBoundingClientRect();
        const offsetX = e.clientX - bounds.left;
        const offsetY = e.clientY - bounds.top;
        let ghost: SVGGElement | null = null;
        let longPress = 0;

        this.trackPointer(e, {
            move: (move) => {
                const distance = pressDistance(move, e);
                if (distance > LONG_PRESS_MOVE_THRESHOLD) window.clearTimeout(longPress);
                if (nodeId === "root") return;
                const threshold = touch ? LONG_PRESS_MOVE_THRESHOLD : DRAG_THRESHOLD;
                if (!ghost && distance > threshold) {
                    ghost = this.createGhost(nodeId);
                    this.svgContainerEl?.classList.add("is-dragging-node");
                }
                if (!ghost) return;
                const { x, y } = this.clientToMap(move.clientX - offsetX, move.clientY - offsetY);
                ghost.setAttribute("transform", `translate(${x}, ${y}) scale(0.9)`);
                const moving = this.selectedNodeIds.has(nodeId) ? this.selectedNodeIds : new Set([nodeId]);
                this.setDropTarget(this.findDropTarget(move.clientX, move.clientY, moving));
            },
            end: (up) => {
                window.clearTimeout(longPress);
                this.svgContainerEl?.classList.remove("is-dragging-node");
                const target = this.dropTarget;
                this.setDropTarget(null);
                if (ghost) {
                    ghost.remove();
                    if (up && target) this.dropNodes(nodeId, target);
                } else if (up && onClick) {
                    onClick();
                } else if (up) {
                    if (narrowOnRelease) {
                        this.selectOnly(nodeId);
                        this.updateSelectionStyles();
                    }
                    if (!touch || extend || pressDistance(up, e) > LONG_PRESS_MOVE_THRESHOLD) return;
                    this.nodeTaps.add(up, nodeId);
                    this.showTapTooltip(nodeId, up);
                }
            },
        });

        if (touch) {
            longPress = window.setTimeout(() => {
                if (ghost) return;
                this.cancelPointerAction?.();
                this.openNodeMenu(nodeId, e.clientX, e.clientY);
            }, LONG_PRESS_MS);
        }
    }

    private createGhost(nodeId: string): SVGGElement | null {
        const node = findNodeById(this.root, nodeId);
        if (!node || !this.g) return null;
        const ghost = this.g.createSvg("g", { cls: "mindmap-ghost-node" });
        this.painter.drawNodeBox(ghost, node, this.painter.sizeOf(node));
        return ghost;
    }

    // ---------------------------------------------------------------- drop targets

    private clientToMap(clientX: number, clientY: number): { x: number; y: number } {
        const pane = this.svg?.getBoundingClientRect();
        return {
            x: (clientX - (pane?.left ?? 0) - this.panX) / this.zoom,
            y: (clientY - (pane?.top ?? 0) - this.panY) / this.zoom,
        };
    }

    /** What dropping at a point (relative to the node) would do, or null when it is out of reach. */
    private dropZone(node: MindMapNode, x: number, y: number): { mode: DropMode; rootSide: Side | null } | null {
        const { width, height } = this.sizeOf(node);
        const zone = (mode: DropMode, rootSide: Side | null = null) => ({ mode, rootSide });
        const insideX = x >= 0 && x <= width;
        const insideY = y >= 0 && y <= height;
        const isRoot = node === this.root;

        if (!isRoot && insideX && !insideY) {
            // Gap between stacked siblings
            if (y >= -SIBLING_DROP_GAP && y < 0) return zone("above");
            if (y <= height + SIBLING_DROP_GAP && y > 0) return zone("below");
            return null;
        }
        if (!insideY) return null;

        const beforeLeft = x < 0 && x >= -BRANCH_GAP;
        const afterRight = x > width && x <= width + BRANCH_GAP;
        if (isRoot && this.isRadial) {
            if (beforeLeft || (insideX && x < width * 0.4)) return zone("child", "left");
            if (afterRight || (insideX && x > width * 0.6)) return zone("child", "right");
            return insideX ? zone("replace") : null;
        }
        const growsLeft = this.isRadial && this.sideOf(node.id) === "left";
        if (!insideX) return (growsLeft ? beforeLeft : afterRight) ? zone("child") : null;
        if (isRoot) return zone(x > width * 0.6 ? "child" : "replace");
        if (y < height * 0.3) return zone("above");
        if (y > height * 0.7) return zone("below");
        return zone((growsLeft ? x < width * 0.28 : x > width * 0.72) ? "child" : "replace");
    }

    private findDropTarget(clientX: number, clientY: number, moving: ReadonlySet<string>): DropTarget | null {
        if (this.isUnreadable) return null;
        const point = this.clientToMap(clientX, clientY);
        const candidates: Array<{ target: DropTarget; distance: number }> = [];
        const visit = (node: MindMapNode) => {
            // Nodes cannot be dropped onto themselves or into their own branch.
            if (moving.has(node.id)) return;
            const x = point.x - (node.x ?? 0);
            const y = point.y - (node.y ?? 0);
            const zone = this.dropZone(node, x, y);
            if (zone) {
                const size = this.sizeOf(node);
                const distance = Math.hypot(x - size.width / 2, y - size.height / 2);
                candidates.push({ target: { node, ...zone }, distance });
            }
            if (!node.collapsed) node.children.forEach(visit);
        };
        visit(this.root);
        candidates.sort((a, b) => a.distance - b.distance);
        return candidates[0]?.target ?? null;
    }

    private setDropTarget(target: DropTarget | null): void {
        const current = this.dropTarget;
        if (current?.node === target?.node && current?.mode === target?.mode && current?.rootSide === target?.rootSide) {
            return;
        }
        this.dropTarget = target;
        this.dropIndicatorEl?.remove();
        this.dropIndicatorEl = null;
        for (const { rect } of this.nodeElements.values()) rect.classList.remove("drag-target", "replace-target");

        const elements = target ? this.nodeElements.get(target.node.id) : null;
        if (!target || !elements || !this.g) return;
        const { width, height } = this.sizeOf(target.node);
        // Drawn last, so the dragged preview never covers it.
        const transform = `translate(${target.node.x ?? 0}, ${target.node.y ?? 0})`;
        // A list, because Obsidian rejects several SVG classes in one string.
        const cls = ["drag-indicator-line", "is-visible"];

        if (target.mode === "replace") {
            elements.rect.classList.add("replace-target");
        } else if (target.mode === "child") {
            elements.rect.classList.add("drag-target");
            const growsLeft = (target.rootSide ?? (this.isRadial ? this.sideOf(target.node.id) : "right")) === "left";
            const radius = 24;
            const dx = radius * Math.cos(Math.PI / 12);
            const dy = radius * Math.sin(Math.PI / 12);
            const x = growsLeft ? 20 - dx : width - 20 + dx;
            const d = `M ${x},${height / 2 - dy} A ${radius},${radius} 0 0 ${growsLeft ? 0 : 1} ${x},${height / 2 + dy}`;
            this.dropIndicatorEl = this.g.createSvg("path", { cls, attr: { d, fill: "none", transform } });
        } else {
            const y = target.mode === "above" ? -DROP_LINE_GAP : height + DROP_LINE_GAP;
            this.dropIndicatorEl = this.g.createSvg("line", {
                cls,
                attr: { x1: width / 2 - 40, x2: width / 2 + 40, y1: y, y2: y, transform },
            });
        }
    }

    /** Notes from the file explorer and text from anywhere can be dropped onto the map. */
    private registerExternalDrop(container: HTMLElement): void {
        const none: ReadonlySet<string> = new Set();
        this.registerDomEvent(container, "dragover", (e) => {
            if (this.scrivenings || this.isTextField(targetElement(e))) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
            this.setDropTarget(this.findDropTarget(e.clientX, e.clientY, none));
        });
        this.registerDomEvent(container, "dragleave", (e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !container.contains(next)) this.setDropTarget(null);
        });
        this.registerDomEvent(container, "drop", (e) => {
            if (this.scrivenings || this.isTextField(targetElement(e))) return;
            e.preventDefault();
            const target = this.findDropTarget(e.clientX, e.clientY, none);
            this.setDropTarget(null);
            const text = target ? this.droppedText(e) : null;
            if (!target || !text) return;
            if (target.mode === "replace") this.setNodeText(target.node.id, text);
            else if (target.mode === "child") this.addChildNode(target.node.id, text, target.rootSide);
            else this.addSiblingNode(target.node.id, text, target.mode);
        });
    }

    private droppedText(e: DragEvent): string | null {
        const { dragManager } = this.app as App & { dragManager?: DragManager };
        const context = dragManager?.viewDragContext ?? dragManager?.activeDrag;
        for (const file of [context?.file, dragManager?.draggable?.file]) {
            if (file instanceof TFile) return this.linkTo(file);
        }
        const text = e.dataTransfer?.getData("text/plain").replace(/\s+/g, " ").trim();
        if (!text || text.length >= 200) return null;
        const linkPath = parseWikiLink(text)?.path ?? text.replace(/^\[.*\]\((.*)\)$/, "$1").split("#")[0];
        const file = linkPath ? this.app.metadataCache.getFirstLinkpathDest(linkPath, this.sourcePath) : null;
        return file ? this.linkTo(file) : text;
    }

    // ---------------------------------------------------------------- viewport

    /** Keep the SVG clip rect matched to the visible map pane size. */
    private syncViewportClip(): void {
        const pane = this.svgContainerEl;
        this.clipRect?.setAttribute("width", String(Math.max(1, pane?.clientWidth ?? 0)));
        this.clipRect?.setAttribute("height", String(Math.max(1, pane?.clientHeight ?? 0)));
    }

    private updateTransform(): void {
        this.g?.setAttribute("transform", `translate(${this.panX}, ${this.panY}) scale(${this.zoom})`);
        this.cardLayerEl?.setCssStyles({ transform: `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})` });
        this.positionEditor();
    }

    /**
     * Browsers scroll the pane to show the cursor, for example when the on-screen keyboard covers it, although
     * it has no scroll bars. That would leave the drawing outside of the screen, so the map moves instead.
     */
    private scrollToPan(): void {
        const pane = this.svgContainerEl;
        if (!pane || (pane.scrollLeft === 0 && pane.scrollTop === 0)) return;
        this.panX -= pane.scrollLeft;
        this.panY -= pane.scrollTop;
        pane.scrollLeft = 0;
        pane.scrollTop = 0;
        this.updateTransform();
    }

    /** Zooms while keeping the point under the cursor in place. */
    private zoomAt(clientX: number, clientY: number, zoom: number): void {
        const point = this.clientToMap(clientX, clientY);
        const next = Math.max(0.1, Math.min(zoom, 5));
        this.panX += point.x * (this.zoom - next);
        this.panY += point.y * (this.zoom - next);
        this.zoom = next;
        this.updateTransform();
    }

    /** Places a map that was just opened: without empty space where it has no nodes. */
    private frameMap(sizeOf = (node: MindMapNode) => this.sizeOf(node)): void {
        const { clientWidth: paneWidth = 0, clientHeight: paneHeight = 0 } = this.svgContainerEl ?? {};
        this.needsFraming = paneWidth === 0 || paneHeight === 0;
        if (this.needsFraming || this.isUnreadable) return;

        const root = nodeBounds(this.root, sizeOf);
        const map = mapBounds(this.root, sizeOf);
        const middle = (start: number, end: number) => (start + end) / 2;
        const fits = (size: number, pane: number) => size <= pane - 2 * VIEW_PADDING;

        const horizontal = fits(map.right - map.left, paneWidth) ? map : root;
        const vertical = fits(map.bottom - map.top, paneHeight) ? map : root;
        const margin = Math.max(VIEW_PADDING, Math.min(OPENING_MARGIN, paneWidth * 0.08));
        this.panX =
            map.left < root.left ? paneWidth / 2 - middle(horizontal.left, horizontal.right) : margin - root.left;
        this.panY = paneHeight / 2 - middle(vertical.top, vertical.bottom);
        this.updateTransform();
    }

    /** Pan just enough so the node fits in the visible map pane. */
    private ensureNodeInView(nodeId: string): void {
        this.scrollToPan();
        this.scrivenings?.scrollTo(nodeId, "nearest");
        const elements = this.nodeElements.get(nodeId);
        const pane = this.svgContainerEl?.getBoundingClientRect();
        if (!elements || !pane || pane.width === 0 || pane.height === 0) return;
        const node = elements.group.getBoundingClientRect();
        const padding = VIEW_PADDING;

        const shift = (start: number, end: number, size: number): number => {
            if (end - start > size - 2 * padding || start < padding) return padding - start;
            return end > size - padding ? size - padding - end : 0;
        };
        const dx = shift(node.left - pane.left, node.right - pane.left, pane.width);
        const dy = shift(node.top - pane.top, node.bottom - pane.top, pane.height);
        if (dx === 0 && dy === 0) return;
        this.panX += dx;
        this.panY += dy;
        this.updateTransform();
    }

    // ---------------------------------------------------------------- drawing

    private render(opening = false): void {
        const g = this.g;
        if (!g) return;
        this.mathRedrawPending = false;
        this.hideTooltip();
        this.cancelPointerAction?.();
        this.svgContainerEl?.classList.toggle("is-unreadable", this.isUnreadable);
        g.replaceChildren();
        this.nodeElements.clear();
        this.syncViewportClip();
        if (this.isUnreadable) {
            this.closeTexts();
            return;
        }
        if (!this.scrivenings) this.syncCards();
        const sizes = new Map<MindMapNode, NodeSize>();
        const sizeOf = (node: MindMapNode) => {
            let size = sizes.get(node);
            if (!size) sizes.set(node, (size = this.sizeOf(node)));
            return size;
        };
        this.branchSides = layoutTree(this.root, this.isRadial, sizeOf);
        if (this.scrivenings) {
            this.scrivenings.update(this.root, this.isRadial);
            this.scrivenings.showSelection(this.selectedNodeIds);
        } else {
            this.updateMemosButton();
            this.painter.drawConnections(g, this.root, this.branchSides, sizeOf);
            this.drawNodes(g, this.root, sizeOf);
            this.placeCards();
            if (opening) this.frameMap(sizeOf);
            else this.updateTransform();
        }

        // Reframe after the first measurement only if the user hasn't navigated away.
        const { panX, panY, zoom, selectedNodeId } = this;
        this.painter.math.prepare(this.root, g.ownerDocument, !!this.scrivenings, () => {
            if (this.cancelPointerAction) {
                this.mathRedrawPending = true;
                return;
            }
            const untouched =
                panX === this.panX && panY === this.panY && zoom === this.zoom && selectedNodeId === this.selectedNodeId;
            this.render(opening && untouched);
            if (!opening && untouched && !this.scrivenings) this.ensureNodeInView(selectedNodeId);
        });
    }

    private drawNodes(g: SVGGElement, node: MindMapNode, sizeOf: (node: MindMapNode) => NodeSize): void {
        const group = this.painter.createNodeGroup(g, node);
        const size = sizeOf(node);
        if (node.children.length > 0) {
            const { cx, cy } = this.painter.drawToggle(group, node, size, this.sideOf(node.id));
            // Invisible but larger, for easier clicking
            group.createSvg("circle", {
                cls: "mindmap-node-toggle-hit",
                attr: { cx, cy, r: Platform.isMobile ? 24 : 15, fill: "white", "fill-opacity": 0 },
            });
        }
        const rect = this.painter.drawNodeBox(group, node, size);
        this.drawMemoButton(group, node, size.width);
        if (node.expanded && parseWikiLink(node.text)) this.drawOpenButton(group, node, size.width);
        rect.classList.toggle("is-selected", this.selectedNodeIds.has(node.id));
        this.nodeElements.set(node.id, { group, rect, titleHeight: this.painter.titleHeight(node) });

        if (!node.collapsed) for (const child of node.children) this.drawNodes(g, child, sizeOf);
    }

    /** Makes the icon before the title open and close the text. Nodes without a text show it only on hover. */
    private drawMemoButton(group: SVGGElement, node: MindMapNode, width: number): void {
        const icon = group.querySelector(".mindmap-node-icon") ?? this.painter.drawIcon(group, node, width);
        const hasIcon = this.painter.hasIcon(node);
        // Fingers get the full height of the title and the free space before the icon.
        const before = Platform.isMobile ? (hasIcon ? 18 : 10) : ICON_GAP;
        const above = Platform.isMobile ? (this.painter.titleHeight(node) - ICON_SIZE) / 2 : ICON_GAP;
        const hint = hasIcon ? [] : ["is-hint"];
        icon.classList.add(...hint);
        group.classList.toggle("has-hint", hint.length > 0);
        const hit = group.createSvg("rect", {
            cls: ["mindmap-memo-hit", ...hint],
            attr: {
                x: -before,
                y: -above,
                width: before + ICON_SIZE + ICON_GAP,
                height: ICON_SIZE + 2 * above,
                fill: "white",
                "fill-opacity": 0,
                "aria-label": node.expanded ? "Close memo" : "Open memo",
            },
        });
        // Same place, but in the size of the map.
        hit.setAttribute("transform", (icon.getAttribute("transform") ?? "").replace(/ scale.*/, ""));
        icon.before(hit);
    }

    /** Opens the linked note. Appears right after the title while the pointer is on it. */
    private drawOpenButton(group: SVGGElement, node: MindMapNode, width: number): void {
        const x = this.painter.linkTitleEnd(node, width) + ICON_GAP;
        const button = group.createSvg("g", {
            cls: "mindmap-open-button",
            attr: { transform: `translate(${x}, ${(this.painter.titleHeight(node) - ICON_SIZE) / 2})` },
        });
        button.createSvg("path", {
            cls: "mindmap-open-icon",
            attr: { d: OPEN_NOTE_PATH, transform: `scale(${ICON_SIZE / 24})` },
        });
        const [around, above] = Platform.isMobile ? [12, (this.painter.titleHeight(node) - ICON_SIZE) / 2] : [5, 5];
        button.createSvg("rect", {
            cls: "mindmap-open-hit",
            attr: { x: 1 - around, y: 1 - above, width: ICON_SIZE + 2 * around, height: ICON_SIZE + 2 * above, fill: "white", "fill-opacity": 0, "aria-label": "Open note" },
        });
    }

    private sizeOf(node: MindMapNode): NodeSize {
        const size = this.painter.sizeOf(node);
        const card = this.cards.get(node.id);
        if (!card) return size;
        // Room for the button after a long title; twice, because the title is centered.
        const titleWidth = size.width + (parseWikiLink(node.text) ? 2 * (ICON_SIZE + ICON_GAP) : 0);
        return { width: Math.max(titleWidth, this.settings.memoWidth), height: size.height + card.el.offsetHeight };
    }

    // ---------------------------------------------------------------- tooltip

    private updateTooltip(nodeId: string | null, clientX: number, clientY: number): void {
        const node = nodeId && this.settings.showHoverPreview ? findNodeById(this.root, nodeId) : null;
        const text = node ? linkDisplayText(node.text) : "";
        if (!text || !this.painter.isTruncated(text)) {
            this.hideTooltip();
            return;
        }
        this.tooltipEl ??= this.containerEl.doc.body.createDiv({ cls: "mindmap-tooltip" });
        this.tooltipEl.textContent = text;
        this.tooltipEl.setCssStyles({ left: `${clientX + 15}px`, top: `${clientY + 15}px` });
    }

    /** Fingers cannot point at a node without touching it, so a tap shows what a shortened title leaves out. */
    private showTapTooltip(nodeId: string, { clientX, clientY }: PointerEvent): void {
        this.updateTooltip(nodeId, clientX, clientY);
        const { tooltipEl } = this;
        if (!tooltipEl) return;
        const win = this.containerEl.win;
        const x = Math.max(8, Math.min(clientX - tooltipEl.offsetWidth / 2, win.innerWidth - tooltipEl.offsetWidth - 8));
        const y = Math.max(8, clientY - tooltipEl.offsetHeight - 32);
        tooltipEl.setCssStyles({ left: `${x}px`, top: `${y}px` });
        this.tooltipTimer = win.setTimeout(() => this.hideTooltip(), TAP_TOOLTIP_MS);
    }

    private hideTooltip(): void {
        this.containerEl.win.clearTimeout(this.tooltipTimer);
        this.tooltipEl?.remove();
        this.tooltipEl = null;
    }
}
