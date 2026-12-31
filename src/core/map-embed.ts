import { type App, Component, setTooltip, type TFile } from "obsidian";
import type { MindMapNode } from "../shared/types";
import { parseMindMapFile } from "./format";
import { layoutTree, mapBounds } from "./layout";
import type MindMapPlugin from "./main";
import { applyTheme, MapPainter } from "./map-painter";

/** View-only pictures of mind maps in canvas cards and in notes (`![[Name.mindmap]]`). */

const PADDING = 24;

interface EmbedContext {
    containerEl: HTMLElement;
}

/** Narrow shape of Obsidian's internal (undocumented) `app.embedRegistry`. */
interface EmbedRegistry {
    registerExtension(extension: string, create: (context: EmbedContext, file: TFile) => Component): void;
    unregisterExtension(extension: string): void;
    isExtensionRegistered(extension: string): boolean;
}

export class MapEmbed extends Component {
    private painter = new MapPainter(() => this.plugin.settings);
    private previewEl: HTMLElement;
    private loadId = 0;
    private root: MindMapNode | null = null;

    constructor(private plugin: MindMapPlugin, private containerEl: HTMLElement, private file: TFile) {
        super();
        containerEl.classList.add("mindmap-embed");
        this.previewEl = containerEl.createDiv({ cls: ["mindmap-preview", "mindmap-drawing"] });
        setTooltip(this.previewEl, "Open mind map");
    }

    onload(): void {
        const { vault, workspace } = this.plugin.app;
        this.registerDomEvent(this.previewEl, "click", () => void workspace.getLeaf("tab").openFile(this.file));
        this.registerEvent(
            vault.on("modify", (file) => {
                if (file === this.file) void this.loadFile();
            })
        );
        this.registerEvent(workspace.on("css-change", () => this.refresh()));
        this.plugin.embeds.add(this);
        this.register(() => this.plugin.embeds.delete(this));
    }

    onunload(): void {
        this.loadId++;
        this.root = null;
        this.painter.reset();
    }

    /** Draws again after the settings or the fonts changed. */
    refresh(): void {
        this.painter.reset();
        void this.loadFile();
    }

    /** Called by Obsidian once the preview has its place. */
    async loadFile(): Promise<void> {
        const id = ++this.loadId;
        let root: MindMapNode | null = null;
        try {
            root = parseMindMapFile(await this.plugin.app.vault.cachedRead(this.file))?.root ?? null;
        } catch (error) {
            console.error("Simple Mindmap: could not read a mind map for its preview", error);
        }
        if (id !== this.loadId) return;
        this.root = root;
        this.redraw();
    }

    private redraw(): void {
        const root = this.root;
        this.previewEl.replaceChildren();
        applyTheme(this.previewEl, this.plugin.settings.theme);
        if (root) this.draw(root);
        else this.previewEl.createDiv({ cls: "mindmap-preview-message", text: "This mind map could not be read." });
    }

    private draw(root: MindMapNode): void {
        const { painter } = this;
        painter.math.prepare(root, this.previewEl.ownerDocument, false, () => this.redraw());
        const sizeOf = (node: MindMapNode) => painter.sizeOf(node);
        const sides = layoutTree(root, this.plugin.settings.layoutMode === "radial", sizeOf);
        const { left, right, top, bottom } = mapBounds(root, sizeOf);
        const width = right - left + 2 * PADDING;
        const height = bottom - top + 2 * PADDING;
        // Never larger than the map itself in notes; the style sheet fits it into the available space.
        const svg = this.previewEl.createSvg("svg", {
            cls: "mindmap-svg",
            attr: { width, height, viewBox: `${left - PADDING} ${top - PADDING} ${width} ${height}` },
        });
        const g = svg.createSvg("g");
        painter.drawConnections(g, root, sides, sizeOf);
        const drawNode = (node: MindMapNode) => {
            const group = painter.createNodeGroup(g, node);
            const size = sizeOf(node);
            if (node.collapsed && node.children.length > 0) {
                painter.drawToggle(group, node, size, sides.get(node.id) ?? "right");
            }
            painter.drawNodeBox(group, node, size);
            if (!node.collapsed) node.children.forEach(drawNode);
        };
        drawNode(root);
    }
}

/** Without this internal part of Obsidian everything else keeps working, only the previews are missing. */
export function registerMapEmbeds(plugin: MindMapPlugin): void {
    const registry = (plugin.app as App & { embedRegistry?: Partial<EmbedRegistry> }).embedRegistry;
    try {
        if (!registry?.registerExtension || registry.isExtensionRegistered?.("mindmap")) return;
        registry.registerExtension("mindmap", ({ containerEl }, file) => new MapEmbed(plugin, containerEl, file));
        plugin.register(() => registry.unregisterExtension?.("mindmap"));
    } catch (error) {
        console.error("Simple Mindmap: previews in canvases and notes are not available", error);
    }
}
