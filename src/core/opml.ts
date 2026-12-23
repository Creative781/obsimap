import type { MindMapNode } from "../shared/types";
import { parseWikiLink } from "./links";
import { createNodeId } from "./tree";

/** OPML conversion, including Scrivener-style `_note` / `note` attributes. */

export interface OpmlOutline {
    title: string;
    note: string;
    children: OpmlOutline[];
}

export function escapeXml(text: string, preserveNewlines = false): string {
    return (
        text
            .replace(/\r\n?/g, "\n")
            // Control characters are not allowed in XML, not even escaped.
            // eslint-disable-next-line no-control-regex -- matching them is the point
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;")
            .replace(/\t/g, preserveNewlines ? "&#9;" : " ")
            .replace(/\n/g, preserveNewlines ? "&#10;" : " ")
    );
}

/** Markdown to the plain text that writing apps show in a document body. */
export function noteToPlainText(content: string): string {
    const symbols = ["■ ", "▶ ", "○ "];
    return content
        .replace(/\r\n?/g, "\n")
        .replace(/\[ \]/g, "☐")
        .replace(/\[[xX]\]/g, "☑")
        .replace(/^([ \t]*[-*+][ \t]+)?(#{1,6})[ \t]+(.*)$/gm, (_m, bullet: string | undefined, marks: string, text: string) => {
            const level = marks.length;
            return `${bullet ?? ""}${"  ".repeat(level - 1)}${symbols[level - 1] ?? "· "}${text}`;
        })
        .replace(/^([ \t]*)[-*+][ \t]+/gm, "$1• ")
        .replace(/\*\*([^*\n]+)\*\*/g, "$1")
        .replace(/(^|[^\w])__([^_\n]+)__(?!\w)/gm, "$1$2")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/gm, "$1$2")
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target)
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
        .replace(/`([^`\n]+)`/g, "$1")
        .trim();
}

export async function mindMapToOpml(
    root: MindMapNode,
    readLinkedNote: (linkPath: string) => Promise<string | null>
): Promise<string> {
    const render = async (node: MindMapNode, level: number): Promise<string> => {
        const indent = "  ".repeat(level);
        const link = parseWikiLink(node.text);
        const content = link ? await readLinkedNote(link.path) : null;
        const body = [content, node.note].filter(Boolean).join("\n\n");
        const note = body ? escapeXml(noteToPlainText(body), true) : "";
        const open = `${indent}<outline text="${escapeXml(node.text)}"${note ? ` _note="${note}" note="${note}"` : ""}`;
        if (node.children.length === 0) return `${open}/>\n`;
        let xml = `${open}>\n`;
        for (const child of node.children) xml += await render(child, level + 1);
        return `${xml}${indent}</outline>\n`;
    };
    return (
        `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n` +
        `    <title>${escapeXml(root.text)}</title>\n  </head>\n  <body>\n` +
        (await render(root, 2)) +
        `  </body>\n</opml>`
    );
}

/** Throws with a readable message when the content is not usable OPML. */
export function parseOpml(content: string): OpmlOutline[] {
    const xml = new DOMParser().parseFromString(content, "text/xml");
    if (xml.querySelector("parsererror")) throw new Error("the file is not valid XML");

    const read = (element: Element): OpmlOutline => ({
        title: element.getAttribute("text") || element.getAttribute("title") || "",
        note: (element.getAttribute("_note") || element.getAttribute("note") || "").trim(),
        children: Array.from(element.children)
            .filter((c) => c.tagName.toLowerCase() === "outline")
            .map(read),
    });
    const outlines = Array.from(xml.querySelectorAll("body > outline")).map(read);
    if (outlines.length === 0) throw new Error("it contains no outline");
    return outlines;
}

/**
 * Builds the map. `createNote` is called for outlines with a body and returns the
 * node text that links to the created note; pass null to import only the structure.
 */
export async function opmlToMindMap(
    outlines: OpmlOutline[],
    title: string,
    createNote: ((title: string, body: string) => Promise<string>) | null
): Promise<MindMapNode> {
    const build = async (outline: OpmlOutline, parentId: string | null): Promise<MindMapNode> => {
        const text = createNote && outline.note ? await createNote(outline.title, outline.note) : outline.title;
        const node: MindMapNode = { id: parentId === null ? "root" : createNodeId(), text, children: [] };
        if (parentId !== null) node.parent = parentId;
        for (const child of outline.children) node.children.push(await build(child, node.id));
        return node;
    };
    if (outlines.length === 1) return build(outlines[0], null);
    return build({ title, note: "", children: outlines }, null);
}
