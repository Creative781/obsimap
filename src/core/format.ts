import { NODE_COLORS, type MindMapData, type MindMapNode } from "../shared/types";
import { createNodeId } from "./tree";

/** Reading and writing the `.mindmap` file format (frontmatter + fenced JSON). */

export function createEmptyMindMap(): MindMapData {
    return { root: { id: "root", text: "Central idea", children: [] } };
}

/** Layout positions are recomputed on every render, so they are not worth storing. */
export function mindMapToJson(data: MindMapData, indent?: number): string {
    return JSON.stringify(
        data,
        function (this: unknown, key: string, value: unknown) {
            const isPosition = (key === "x" || key === "y") && typeof value === "number";
            return isPosition ? undefined : value;
        },
        indent
    );
}

export function serializeMindMap(data: MindMapData): string {
    return `---\ntype: mindmap\n---\n\n\`\`\`json\n${mindMapToJson(data, 2)}\n\`\`\``;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Repairs missing fields and duplicate ids; returns null when the structure is not a node. */
function normalizeNode(value: unknown, parentId: string | null, usedIds: Set<string>): MindMapNode | null {
    if (!isRecord(value)) return null;
    const rawChildren = value.children ?? [];
    if (!Array.isArray(rawChildren)) return null;

    let id = parentId === null ? "root" : typeof value.id === "string" && value.id ? value.id : createNodeId();
    while (usedIds.has(id)) id = createNodeId();
    usedIds.add(id);

    const children: MindMapNode[] = [];
    for (const rawChild of rawChildren as unknown[]) {
        const child = normalizeNode(rawChild, id, usedIds);
        if (!child) return null;
        children.push(child);
    }

    const text = typeof value.text === "string" ? value.text : typeof value.text === "number" ? String(value.text) : "";
    const node: MindMapNode = { ...value, id, text, children };
    if (typeof node.note !== "string" || node.note === "") delete node.note;
    if (node.expanded !== true) delete node.expanded;
    if (node.color === undefined || !NODE_COLORS.includes(node.color)) delete node.color;
    if (parentId !== null) node.parent = parentId;
    return node;
}

export function parseMindMapJson(json: string): MindMapData | null {
    try {
        const parsed: unknown = JSON.parse(json);
        if (!isRecord(parsed)) return null;
        const root = normalizeNode(parsed.root, null, new Set());
        return root ? { ...parsed, root } : null;
    } catch {
        return null;
    }
}

/** Returns null when the file is not readable. An empty file counts as a new, empty map. */
export function parseMindMapFile(data: string): MindMapData | null {
    if (data.trim() === "") return createEmptyMindMap();
    const match = data.match(/```json[ \t]*\r?\n([\s\S]*?)\r?\n```/);
    return match ? parseMindMapJson(match[1]) : null;
}
