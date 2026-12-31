import type { MindMapNode, MindMapSettings } from "../shared/types";
import { NODE_HEIGHT, type NodeSize } from "./layout";
import { linkDisplayText, parseWikiLink } from "./links";
import { hasMath, MathTitles } from "./math-titles";
import type { Side } from "./tree";

/** Draws nodes and connections as SVG, for the map view and for previews in canvases and notes. */

const NODE_PADDING = 40;
const MIN_NODE_WIDTH = 120;
export const ICON_SIZE = 14;
export const ICON_GAP = 6;
/** Lucide "align-left" and "file-text" */
const MEMO_ICON_PATH = "M21 6H3M15 12H3M17 18H3";
const LINK_ICON_PATH =
    "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8";

const THEMES = ["default", "vibrant", "contrast"];

export function applyTheme(el: HTMLElement, current: string): void {
    for (const theme of THEMES) el.classList.toggle(`theme-${theme}`, theme === current);
}

export class MapPainter {
    readonly math = new MathTitles();
    private measureContext: CanvasRenderingContext2D | null = null;
    private textWidths = new Map<string, number>();

    constructor(private getSettings: () => MindMapSettings) {}

    /** Forgets measured texts, after the font may have changed. */
    reset(): void {
        this.measureContext = null;
        this.textWidths.clear();
        this.math.reset();
    }

    isTruncated(text: string): boolean {
        const { maxNodeLength } = this.getSettings();
        if (text.length <= maxNodeLength || this.math.get(text) || hasMath(text)) return false;
        return Array.from(text).length > maxNodeLength;
    }

    private visibleText(nodeText: string): string {
        const text = linkDisplayText(nodeText);
        if (!this.isTruncated(text)) return text;
        return `${Array.from(text).slice(0, this.getSettings().maxNodeLength).join("")}...`;
    }

    /** Nodes with a text have an icon before the title. */
    hasIcon(node: MindMapNode): boolean {
        return Boolean(node.note || node.expanded || parseWikiLink(node.text));
    }

    private iconSpace(node: MindMapNode): number {
        return this.hasIcon(node) ? ICON_SIZE + ICON_GAP : 0;
    }

    titleHeight(node: MindMapNode): number {
        if (!node.text.includes("$")) return NODE_HEIGHT;
        const title = this.math.get(linkDisplayText(node.text));
        return title ? Math.max(NODE_HEIGHT, title.height + 16) : NODE_HEIGHT;
    }

    /** Size of a node without its memo; the width fits the text as it is really drawn. */
    sizeOf(node: MindMapNode): NodeSize {
        const width = Math.max(MIN_NODE_WIDTH, this.getTextWidth(node.text) + this.iconSpace(node) + NODE_PADDING);
        return { width, height: this.titleHeight(node) };
    }

    /** Where the title of a linked node ends, in a node of the given width. */
    linkTitleEnd(node: MindMapNode, width: number): number {
        return (width + ICON_SIZE + ICON_GAP + this.getTextWidth(node.text)) / 2;
    }

    private getTextWidth(text: string): number {
        const visible = this.visibleText(text);
        const title = this.math.get(visible);
        if (title) return title.width;
        let width = this.textWidths.get(visible);
        if (width === undefined) {
            width = this.measure(visible);
            this.textWidths.set(visible, width);
        }
        return width;
    }

    private measure(text: string): number {
        this.measureContext ??= this.createMeasureContext();
        return Math.ceil(this.measureContext?.measureText(text).width ?? text.length * 10);
    }

    /** Width of a node that shows a text as it is typed, neither shortened nor without its brackets. */
    typedWidth(text: string): number {
        return Math.max(MIN_NODE_WIDTH, this.measure(text) + NODE_PADDING);
    }

    private createMeasureContext(): CanvasRenderingContext2D | null {
        const context = createEl("canvas").getContext("2d");
        if (!context) return context;
        // Styles are only known inside the document, and previews are drawn before they are added to it.
        const svg = activeDocument.body.createSvg("svg", { cls: "mindmap-svg" });
        const style = activeWindow.getComputedStyle(svg.createSvg("text", { cls: "mindmap-node-text" }));
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        svg.remove();
        return context;
    }

    drawConnections(
        g: SVGGElement,
        node: MindMapNode,
        sides: ReadonlyMap<string, Side>,
        sizeOf: (node: MindMapNode) => NodeSize
    ): void {
        if (node.collapsed) return;
        const left = node.x ?? 0;
        const { width, height } = sizeOf(node);
        const right = left + width;
        const y1 = (node.y ?? 0) + height / 2;
        for (const child of node.children) {
            const toLeft = sides.get(child.id) === "left";
            const x1 = toLeft ? left : right;
            const childSize = sizeOf(child);
            const x2 = (child.x ?? 0) + (toLeft ? childSize.width : 0);
            const y2 = (child.y ?? 0) + childSize.height / 2;
            const middle = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}`;
            g.createSvg("path", { cls: "mindmap-connection", attr: { d } });
            this.drawConnections(g, child, sides, sizeOf);
        }
    }

    createNodeGroup(g: SVGGElement, node: MindMapNode): SVGGElement {
        const group = g.createSvg("g", {
            attr: { transform: `translate(${node.x ?? 0}, ${node.y ?? 0})`, "data-node-id": node.id },
        });
        if (node.color) group.setAttribute("data-color", node.color);
        return group;
    }

    /** Sign for shown or hidden children; returns its center. */
    drawToggle(group: SVGGElement, node: MindMapNode, { width, height }: NodeSize, side: Side): { cx: number; cy: number } {
        const cy = height / 2;
        const cx = side === "left" ? -10 : width + 10;
        group.createSvg("circle", { cls: "mindmap-node-toggle", attr: { cx, cy, r: 8 } });
        const symbol = group.createSvg("text", {
            cls: "mindmap-node-toggle-symbol",
            attr: { x: cx, y: cy + 3.5, "text-anchor": "middle" },
        });
        symbol.textContent = node.collapsed ? "+" : "-";
        return { cx, cy };
    }

    drawNodeBox(group: SVGGElement, node: MindMapNode, { width, height }: NodeSize): SVGRectElement {
        const radius = this.getSettings().nodeStyle === "rect" ? 4 : 20;
        const rect = group.createSvg("rect", {
            cls: "mindmap-node-rect",
            attr: { rx: radius, ry: radius, width, height },
        });
        const text = this.visibleText(node.text);
        const title = this.math.get(text);
        const center = (width + this.iconSpace(node)) / 2;
        if (title) {
            const label = group.createSvg("foreignObject", {
                cls: "mindmap-node-text",
                attr: { x: center - title.width / 2, y: 0, width: title.width, height: this.titleHeight(node) },
            });
            const box = label.ownerDocument.createElement("div");
            box.className = "mindmap-math-box";
            // Reuse the measured line across redraws. Duplicates and drag ghosts need their own copy.
            const alreadyDrawn = group.ownerSVGElement?.contains(title.el);
            box.append(alreadyDrawn ? title.el.cloneNode(true) : title.el);
            label.append(box);
        } else {
            const label = group.createSvg("text", {
                cls: "mindmap-node-text",
                attr: { x: center, y: 25, "text-anchor": "middle" },
            });
            label.textContent = text;
        }
        if (this.hasIcon(node)) this.drawIcon(group, node, width);
        return rect;
    }

    /** The icon before the title: a page for linked notes, lines for memos. */
    drawIcon(group: SVGGElement, node: MindMapNode, width: number): SVGPathElement {
        // Icon and title are centered together. Where the icon is only a hint, the title makes room on hover.
        const x = (width - ICON_SIZE - ICON_GAP - this.getTextWidth(node.text)) / 2;
        const y = (this.titleHeight(node) - ICON_SIZE) / 2;
        return group.createSvg("path", {
            cls: "mindmap-node-icon",
            attr: {
                d: parseWikiLink(node.text) ? LINK_ICON_PATH : MEMO_ICON_PATH,
                transform: `translate(${x}, ${y}) scale(${ICON_SIZE / 24})`,
            },
        });
    }
}
