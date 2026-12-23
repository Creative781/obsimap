export const VIEW_TYPE_MIND_MAP = "obsimap-view";

export type MindMapLayoutMode = "outline" | "radial";

export interface MindMapSettings {
    exportFolder: string;
    theme: string;
    hotkeys: {
        addChild: string;
        addSibling: string;
        delete: string;
        rename: string;
        reorderUp: string;
        reorderDown: string;
        promote: string;
        demote: string;
        searchNote: string;
        createNote: string;
        openNote: string;
        toggleCollapse: string;
        toggleMemo: string;
        toggleAllMemos: string;
    };
    stripMetadata: boolean;
    showHoverPreview: boolean;
    maxNodeLength: number;
    /** Size of an opened memo in the map, in pixels at 100% zoom. */
    memoWidth: number;
    memoMaxHeight: number;
    /** Where the menu was dragged to, from the upper left corner of the map; null for the default place. */
    toolbarPosition: { x: number; y: number } | null;
    nodeStyle: "pill" | "rect";
    /** Outline = rightward list tree; radial = classic left/right mind map. */
    layoutMode: MindMapLayoutMode;
    /** When importing OPML, create vault notes from _note / note attributes and link nodes. */
    opmlImportCreateNotes: boolean;
    /** Subfolder under export folder for OPML-imported notes (one folder per OPML file). */
    opmlImportSubfolder: string;
}

export const DEFAULT_SETTINGS: MindMapSettings = {
    exportFolder: "",
    theme: "default",
    hotkeys: {
        addChild: "Tab",
        addSibling: "Enter",
        delete: "Delete",
        rename: "Shift+Enter",
        reorderUp: "Shift+ArrowUp",
        reorderDown: "Shift+ArrowDown",
        promote: "Shift+ArrowLeft",
        demote: "Shift+ArrowRight",
        searchNote: "Shift+Ctrl+Enter",
        createNote: "Ctrl+Shift+N",
        openNote: "Ctrl+Shift+L",
        toggleCollapse: "Ctrl+/",
        toggleMemo: "Ctrl+E",
        toggleAllMemos: "Ctrl+Shift+E",
    },
    stripMetadata: true,
    showHoverPreview: true,
    maxNodeLength: 20,
    memoWidth: 380,
    memoMaxHeight: 420,
    toolbarPosition: null,
    nodeStyle: "pill",
    layoutMode: "outline",
    opmlImportCreateNotes: false,
    opmlImportSubfolder: "OPML Import",
};

/** Named after the colors of Obsidian themes (`--color-red`, …). */
export const NODE_COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

export interface MindMapNode {
    id: string;
    text: string;
    children: MindMapNode[];
    parent?: string;
    x?: number;
    y?: number;
    collapsed?: boolean;
    /** Long Markdown text written in the node itself. */
    note?: string;
    /** The node is shown as a card with its memo or the linked note. */
    expanded?: boolean;
    /** One of NODE_COLORS, to make the node stand out. */
    color?: string;
    /** Side of the root for radial layout; only used for direct children of root. */
    side?: "left" | "right";
}

export interface MindMapData {
    root: MindMapNode;
}
