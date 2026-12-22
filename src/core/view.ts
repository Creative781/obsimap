import { App, Menu, Notice, setIcon, setTooltip, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import { VIEW_TYPE_MIND_MAP, type MindMapData, type MindMapNode, type MindMapSettings } from "../shared/types";
import { createEmptyMindMap, mindMapToJson, parseMindMapFile, parseMindMapJson, serializeMindMap } from "./format";
import { mainKey, matchesHotkey } from "./hotkeys";
import { BRANCH_GAP, layoutTree, NODE_HEIGHT, SIBLING_DROP_GAP } from "./layout";
import { linkDisplayText, parseWikiLink, sanitizeFileName } from "./links";
import type MindMapPlugin from "./main";
import { markdownToMindMap, mindMapToFullNote, mindMapToOutline } from "./markdown";
import { NoteSuggestModal, RenameModal } from "./modals";
import { exportOpml, importOpml, pickOpmlFile } from "./opml-files";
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
}

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_THRESHOLD = 10;
const DRAG_THRESHOLD = 5;
const HISTORY_LIMIT = 50;
const NODE_PADDING = 40;
const MIN_NODE_WIDTH = 120;
/** Distance of the above/below line from the node, similar to the mark for dropping beside it. */
const DROP_LINE_GAP = 6;
const LINK_ICON_SIZE = 14;
const LINK_ICON_GAP = 6;
/** Lucide "file-text" */
const LINK_ICON_PATH =
    "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8";
const THEMES = ["default", "vibrant", "contrast"];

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

    private svgContainerEl: HTMLElement | null = null;
    private svg: SVGSVGElement | null = null;
    private g: SVGGElement | null = null;
    private unreadableEl: HTMLElement | null = null;
    /** SVG clip rect matching the visible map pane (keeps nodes from painting into the sidebars). */
    private clipRect: SVGRectElement | null = null;
    private nodeElements = new Map<string, NodeElements>();
    private branchSides = new Map<string, Side>();

    private measureContext: CanvasRenderingContext2D | null = null;
    private textWidths = new Map<string, number>();

    private edit: EditSession | null = null;
    private pendingCommit: Promise<void> = Promise.resolve();
    /** Rename chosen from the context menu; started after the menu closes so focus is not stolen. */
    private pendingMenuRename: string | null = null;
    private suppressHotkeysUntil = 0;

    private dropTarget: DropTarget | null = null;
    private dropIndicatorEl: SVGElement | null = null;
    private cancelPointerAction: (() => void) | null = null;
    private lastMenuOpenedAt = 0;
    private tooltipEl: HTMLElement | null = null;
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
        this.render();
        if (clear) this.ensureNodeInView("root");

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
        const apply = (root: MindMapNode): boolean => {
            let changed = false;
            walkTree(root, (node) => {
                const text = update(node.text);
                if (text === node.text) return;
                node.text = text;
                changed = true;
            });
            return changed;
        };
        for (const entry of [...this.undoStack, ...this.redoStack]) {
            const data = parseMindMapJson(entry.json);
            if (data && apply(data.root)) entry.json = mindMapToJson(data);
        }
        if (apply(this.root)) {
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

        const svgContainer = container.createDiv({ cls: "mindmap-svg-container" });
        svgContainer.tabIndex = 0;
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

        this.registerPointerEvents(svgContainer, svg);
        this.registerExternalDrop(svgContainer);

        this.attachWindowListeners(this.containerEl.win);
        // Moving the tab to a popout window changes the window that receives key events.
        this.register(this.containerEl.onWindowMigrated((win) => this.attachWindowListeners(win)));
        this.register(() => {
            this.detachWindowListeners?.();
            this.cancelPointerAction?.();
            this.hideTooltip();
        });

        this.registerEvent(
            this.app.workspace.on("active-leaf-change", (leaf) => {
                // Short delay to ensure the pane is fully visible
                if (leaf === this.leaf) this.containerEl.win.setTimeout(() => this.focusIfActive(), 50);
            })
        );
        this.registerEvent(
            this.app.workspace.on("css-change", () => {
                this.measureContext = null;
                this.textWidths.clear();
                this.render();
            })
        );

        let resizeFrame = 0;
        const observer = new ResizeObserver(() => {
            window.cancelAnimationFrame(resizeFrame);
            resizeFrame = window.requestAnimationFrame(() => {
                this.syncViewportClip();
                this.ensureNodeInView(this.selectedNodeId);
            });
        });
        observer.observe(svgContainer);
        this.register(() => {
            window.cancelAnimationFrame(resizeFrame);
            observer.disconnect();
        });

        this.applySettings();
    }

    private buildToolbar(parent: HTMLElement): void {
        const controls = parent.createDiv({ cls: ["mindmap-controls-floating", "is-collapsed"] });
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
        addButton(buttons, "lucide-file-input", "Import markdown", () => this.promptMarkdownImport());
        addButton(buttons, "lucide-file-output", "Export markdown", () => void this.exportOutline());
        addButton(buttons, "lucide-file-text", "Full note", () => void this.exportFullNote());
        addButton(buttons, "lucide-download", "Import OPML", () => this.promptOpmlImport());
        addButton(buttons, "lucide-upload", "Export OPML", () => {
            if (!this.isUnreadable) void exportOpml(this.app, this.settings, this.root, this.sourcePath);
        });
    }

    /** Redraws with the current plugin settings. */
    applySettings(): void {
        for (const theme of THEMES) {
            this.contentEl.classList.toggle(`theme-${theme}`, theme === this.settings.theme);
        }
        this.render();
    }

    private focusContainer(): void {
        this.svgContainerEl?.focus({ preventScroll: true });
    }

    /** Never pulls the focus away from another pane, a dialog, or a text that is being edited. */
    private focusIfActive(): void {
        if (this.edit || this.app.workspace.getActiveViewOfType(MindMapView) !== this) return;
        if (this.containerEl.doc.querySelector(".modal-container")) return;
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
        ];
        for (const [hotkey, action] of actions) {
            if (matchesHotkey(e, hotkey)) return action;
        }
        if (key === "Backspace" && !hasCommand && !e.shiftKey && !e.altKey && hotkeys.delete === "Delete") {
            return () => this.deleteNode(nodeId);
        }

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
            level = level.flatMap((n) => (n.collapsed ? [] : n.children));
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
        const mirrored = this.isRadial && /Arrow(Left|Right)$/.test(hotkey) && this.sideOf(this.selectedNodeId) === "left";
        const up = (direction === "up") !== mirrored;
        this.mutate(() => {
            if (!up) return demoteNodes(this.root, this.selectedNodeIds, this.isRadial);
            const isRootTopic = findParentNode(this.root, this.selectedNodeId) === this.root;
            if (this.isRadial && isRootTopic) return moveToOtherSide(this.root, this.selectedNodeIds, this.selectedNodeId);
            return promoteNodes(this.root, this.selectedNodeIds);
        });
    }

    private toggleCollapse(ids: Iterable<string>): void {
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
                [node.text, other.text] = [other.text, node.text];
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
        const text = findNodeById(this.root, nodeId)?.text.trim();
        if (!text) return;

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
            const file = existing instanceof TFile ? existing : await this.app.vault.create(path, "");

            // Keep the original wording visible when it could not be used as a file name.
            const alias = link ? link.alias : name === title || /[[\]|]/.test(title) ? null : title;
            const newLink = this.linkTo(file);
            this.setNodeText(nodeId, alias ? newLink.replace("]]", `|${alias}]]`) : newLink);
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
        if (this.edit) this.commitEdit(false);
        this.hideTooltip();

        const input = container.createEl("input", {
            type: "text",
            cls: "mindmap-edit-input",
            value: node.text,
            attr: { autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false" },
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
        input.addEventListener("keydown", (e) => {
            // While an IME composes (Korean, Japanese, …), Enter only finishes the current character.
            if (e.isComposing || !["Enter", "Tab", "Escape"].includes(e.key)) return;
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
        const oldText = node.text;
        if (typed === oldText) return;
        if (parseWikiLink(oldText) && parseWikiLink(typed)) {
            this.pendingCommit = this.renameLinkedNote(oldText, typed).then((ok) => {
                if (ok) this.setNodeText(nodeId, typed);
            });
        } else {
            this.setNodeText(nodeId, typed);
        }
    }

    private positionEditor(): void {
        const session = this.edit;
        const container = this.svgContainerEl;
        const elements = session ? this.nodeElements.get(session.nodeId) : null;
        if (!session || !container || !elements) return;
        const node = elements.rect.getBoundingClientRect();
        const pane = container.getBoundingClientRect();
        session.input.setCssStyles({
            left: `${node.left - pane.left}px`,
            top: `${node.top - pane.top}px`,
            width: `${node.width}px`,
            height: `${node.height}px`,
            // At least 16px, otherwise iOS zooms the page when the field gets the focus.
            fontSize: `${Math.max(16, 14 * this.zoom)}px`,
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
            if (e.key === " " && !this.edit) setCursor("grab");
        });
        this.registerDomEvent(container, "keyup", (e) => {
            if (e.key === " ") setCursor(null);
        });

        this.registerDomEvent(container, "pointerdown", (e) => {
            const target = targetElement(e);
            if (!target || !svg.contains(target)) return;
            if (e.button !== 0 && e.button !== 1) return;
            // Commits a running edit through its blur event before the map changes.
            this.focusContainer();
            this.hideTooltip();

            const nodeId = this.nodeIdFromEvent(e);
            if (nodeId && e.button === 0) {
                if (target.closest(".mindmap-node-toggle-hit")) {
                    e.preventDefault();
                    this.toggleCollapse([nodeId]);
                } else {
                    this.startNodePointer(e, nodeId);
                }
                return;
            }
            setCursor("grabbing");
            const startX = e.clientX - this.panX;
            const startY = e.clientY - this.panY;
            this.trackPointer(e, {
                move: (move) => {
                    this.panX = move.clientX - startX;
                    this.panY = move.clientY - startY;
                    this.updateTransform();
                },
                end: () => setCursor(null),
            });
        });

        this.registerDomEvent(container, "contextmenu", (e) => {
            const nodeId = this.nodeIdFromEvent(e);
            if (!nodeId) return;
            e.preventDefault();
            // Android sends this in addition to our own long press.
            if (Date.now() - this.lastMenuOpenedAt > 800) this.openNodeMenu(nodeId, e.clientX, e.clientY);
        });

        this.registerDomEvent(container, "dblclick", (e) => {
            const nodeId = this.nodeIdFromEvent(e);
            if (!nodeId || targetElement(e)?.closest(".mindmap-node-toggle-hit")) return;
            const link = parseWikiLink(findNodeById(this.root, nodeId)?.text ?? "");
            if (link && this.app.metadataCache.getFirstLinkpathDest(link.path, this.sourcePath)) {
                void this.openLinkedNote(nodeId);
            } else {
                this.editNode(nodeId);
            }
        });

        this.registerDomEvent(
            container,
            "wheel",
            (e) => {
                e.preventDefault();
                // Trackpad pinches arrive as small wheel steps with ctrlKey set.
                const speed = e.ctrlKey ? 0.01 : 0.001;
                this.zoomAt(e.clientX, e.clientY, this.zoom * Math.exp(-e.deltaY * speed));
            },
            { passive: false }
        );

        this.registerDomEvent(container, "pointermove", (e) => {
            if (e.pointerType === "mouse" && e.buttons === 0) this.updateTooltip(this.nodeIdFromEvent(e), e.clientX, e.clientY);
        });
        this.registerDomEvent(container, "pointerleave", () => this.hideTooltip());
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
        };
        const onUp = (e: PointerEvent) => {
            if (e.pointerId === start.pointerId) finish(e);
        };
        const onCancel = (e: PointerEvent) => {
            if (e.pointerId === start.pointerId) finish(null);
        };
        win.addEventListener("pointermove", onMove);
        win.addEventListener("pointerup", onUp);
        win.addEventListener("pointercancel", onCancel);
        this.cancelPointerAction = () => finish(null);
    }

    /** Press on a node: select it, then drag it or (touch) open its menu after a long press. */
    private startNodePointer(e: PointerEvent, nodeId: string): void {
        const extend = e.ctrlKey || e.metaKey || e.shiftKey;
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
                const distance = Math.max(Math.abs(move.clientX - e.clientX), Math.abs(move.clientY - e.clientY));
                if (distance > LONG_PRESS_MOVE_THRESHOLD) window.clearTimeout(longPress);
                if (nodeId === "root") return;
                const threshold = e.pointerType === "mouse" ? DRAG_THRESHOLD : LONG_PRESS_MOVE_THRESHOLD;
                if (!ghost && distance > threshold) ghost = this.createGhost(nodeId);
                if (!ghost) return;
                const { x, y } = this.clientToMap(move.clientX - offsetX, move.clientY - offsetY);
                ghost.setAttribute("transform", `translate(${x}, ${y}) scale(0.9)`);
                const moving = this.selectedNodeIds.has(nodeId) ? this.selectedNodeIds : new Set([nodeId]);
                this.setDropTarget(this.findDropTarget(move.clientX, move.clientY, moving));
            },
            end: (up) => {
                window.clearTimeout(longPress);
                const target = this.dropTarget;
                this.setDropTarget(null);
                if (ghost) {
                    ghost.remove();
                    if (up && target) this.dropNodes(nodeId, target);
                } else if (up && narrowOnRelease) {
                    this.selectOnly(nodeId);
                    this.updateSelectionStyles();
                }
            },
        });

        if (e.pointerType !== "mouse") {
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
        this.drawNodeBox(ghost, node);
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
        const width = this.getNodeWidth(node.text);
        const zone = (mode: DropMode, rootSide: Side | null = null) => ({ mode, rootSide });
        const insideX = x >= 0 && x <= width;
        const insideY = y >= 0 && y <= NODE_HEIGHT;
        const isRoot = node === this.root;

        if (!isRoot && insideX && !insideY) {
            // Gap between stacked siblings
            if (y >= -SIBLING_DROP_GAP && y < 0) return zone("above");
            if (y <= NODE_HEIGHT + SIBLING_DROP_GAP && y > 0) return zone("below");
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
        if (y < NODE_HEIGHT * 0.3) return zone("above");
        if (y > NODE_HEIGHT * 0.7) return zone("below");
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
                const distance = Math.hypot(x - this.getNodeWidth(node.text) / 2, y - NODE_HEIGHT / 2);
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
        const width = this.getNodeWidth(target.node.text);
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
            const d = `M ${x},${20 - dy} A ${radius},${radius} 0 0 ${growsLeft ? 0 : 1} ${x},${20 + dy}`;
            this.dropIndicatorEl = this.g.createSvg("path", { cls, attr: { d, fill: "none", transform } });
        } else {
            const y = target.mode === "above" ? -DROP_LINE_GAP : NODE_HEIGHT + DROP_LINE_GAP;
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
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
            this.setDropTarget(this.findDropTarget(e.clientX, e.clientY, none));
        });
        this.registerDomEvent(container, "dragleave", (e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || !container.contains(next)) this.setDropTarget(null);
        });
        this.registerDomEvent(container, "drop", (e) => {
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
        this.positionEditor();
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

    /** Pan just enough so the node fits in the visible map pane. */
    private ensureNodeInView(nodeId: string): void {
        const elements = this.nodeElements.get(nodeId);
        const pane = this.svgContainerEl?.getBoundingClientRect();
        if (!elements || !pane || pane.width === 0 || pane.height === 0) return;
        const node = elements.group.getBoundingClientRect();
        const padding = 24;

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

    private render(): void {
        const g = this.g;
        if (!g) return;
        this.hideTooltip();
        this.cancelPointerAction?.();
        this.svgContainerEl?.classList.toggle("is-unreadable", this.isUnreadable);
        g.replaceChildren();
        this.nodeElements.clear();
        this.syncViewportClip();
        if (this.isUnreadable) return;

        this.branchSides = layoutTree(this.root, this.isRadial, (text) => this.getNodeWidth(text));
        this.drawConnections(g, this.root);
        this.drawNodes(g, this.root);
        this.updateTransform();
    }

    private drawConnections(g: SVGGElement, node: MindMapNode): void {
        if (node.collapsed) return;
        const left = node.x ?? 0;
        const right = left + this.getNodeWidth(node.text);
        const y1 = (node.y ?? 0) + NODE_HEIGHT / 2;
        for (const child of node.children) {
            const toLeft = this.sideOf(child.id) === "left";
            const x1 = toLeft ? left : right;
            const x2 = (child.x ?? 0) + (toLeft ? this.getNodeWidth(child.text) : 0);
            const y2 = (child.y ?? 0) + NODE_HEIGHT / 2;
            const middle = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}`;
            g.createSvg("path", { cls: "mindmap-connection", attr: { d } });
            this.drawConnections(g, child);
        }
    }

    private drawNodes(g: SVGGElement, node: MindMapNode): void {
        const group = g.createSvg("g", {
            attr: { transform: `translate(${node.x ?? 0}, ${node.y ?? 0})`, "data-node-id": node.id },
        });
        if (node.children.length > 0) {
            const growsLeft = this.sideOf(node.id) === "left";
            const cx = growsLeft ? -10 : this.getNodeWidth(node.text) + 10;
            group.createSvg("circle", { cls: "mindmap-node-toggle", attr: { cx, cy: 20, r: 8 } });
            const symbol = group.createSvg("text", {
                cls: "mindmap-node-toggle-symbol",
                attr: { x: cx, y: 23.5, "text-anchor": "middle" },
            });
            symbol.textContent = node.collapsed ? "+" : "-";
            // Invisible but larger, for easier clicking
            group.createSvg("circle", {
                cls: "mindmap-node-toggle-hit",
                attr: { cx, cy: 20, r: 15, fill: "white", "fill-opacity": 0 },
            });
        }
        const rect = this.drawNodeBox(group, node);
        rect.classList.toggle("is-selected", this.selectedNodeIds.has(node.id));
        this.nodeElements.set(node.id, { group, rect });

        if (!node.collapsed) for (const child of node.children) this.drawNodes(g, child);
    }

    private drawNodeBox(group: SVGGElement, node: MindMapNode): SVGRectElement {
        const width = this.getNodeWidth(node.text);
        const radius = this.settings.nodeStyle === "rect" ? 4 : 20;
        const rect = group.createSvg("rect", {
            cls: "mindmap-node-rect",
            attr: { rx: radius, ry: radius, width, height: NODE_HEIGHT },
        });
        // Linked notes show an icon and their plain name instead of [[brackets]].
        const iconSpace = parseWikiLink(node.text) ? LINK_ICON_SIZE + LINK_ICON_GAP : 0;
        const label = group.createSvg("text", {
            cls: "mindmap-node-text",
            attr: { x: (width + iconSpace) / 2, y: 25, "text-anchor": "middle" },
        });
        if (iconSpace > 0) {
            const x = (width - this.getTextWidth(node.text) - iconSpace) / 2;
            const y = (NODE_HEIGHT - LINK_ICON_SIZE) / 2;
            group.createSvg("path", {
                cls: "mindmap-node-link-icon",
                attr: { d: LINK_ICON_PATH, transform: `translate(${x}, ${y}) scale(${LINK_ICON_SIZE / 24})` },
            });
        }
        label.textContent = this.visibleText(node.text);
        return rect;
    }

    private isTruncated(text: string): boolean {
        return text.length > this.settings.maxNodeLength && Array.from(text).length > this.settings.maxNodeLength;
    }

    private visibleText(nodeText: string): string {
        const text = linkDisplayText(nodeText);
        if (!this.isTruncated(text)) return text;
        return `${Array.from(text).slice(0, this.settings.maxNodeLength).join("")}...`;
    }

    /** Width that fits the text as it is really drawn, whatever the script or font. */
    private getNodeWidth(text: string): number {
        const iconSpace = parseWikiLink(text) ? LINK_ICON_SIZE + LINK_ICON_GAP : 0;
        return Math.max(MIN_NODE_WIDTH, this.getTextWidth(text) + iconSpace + NODE_PADDING);
    }

    private getTextWidth(text: string): number {
        const visible = this.visibleText(text);
        let width = this.textWidths.get(visible);
        if (width === undefined) {
            this.measureContext ??= this.createMeasureContext();
            width = Math.ceil(this.measureContext?.measureText(visible).width ?? visible.length * 10);
            this.textWidths.set(visible, width);
        }
        return width;
    }

    private createMeasureContext(): CanvasRenderingContext2D | null {
        const context = createEl("canvas").getContext("2d");
        if (!context || !this.g) return context;
        const sample = this.g.createSvg("text", { cls: "mindmap-node-text" });
        const style = this.containerEl.win.getComputedStyle(sample);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        sample.remove();
        return context;
    }

    // ---------------------------------------------------------------- tooltip

    private updateTooltip(nodeId: string | null, clientX: number, clientY: number): void {
        const node = nodeId && this.settings.showHoverPreview ? findNodeById(this.root, nodeId) : null;
        const text = node ? linkDisplayText(node.text) : "";
        if (!text || !this.isTruncated(text)) {
            this.hideTooltip();
            return;
        }
        this.tooltipEl ??= this.containerEl.doc.body.createDiv({ cls: "mindmap-tooltip" });
        this.tooltipEl.textContent = text;
        this.tooltipEl.setCssStyles({ left: `${clientX + 15}px`, top: `${clientY + 15}px` });
    }

    private hideTooltip(): void {
        this.tooltipEl?.remove();
        this.tooltipEl = null;
    }
}
