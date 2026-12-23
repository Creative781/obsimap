import type { MindMapNode } from "../shared/types";
import { linkDisplayText, parseWikiLink } from "./links";
import { createNodeId } from "./tree";

const INDENT = "    ";
const FENCE = /^\s*(```|~~~)/;

export function stripFrontmatter(content: string): string {
    return content.replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, "");
}

/** Turns the headings and list items of a note into a mind map. */
export function markdownToMindMap(content: string, title: string): MindMapNode {
    const root: MindMapNode = { id: "root", text: title, children: [] };
    const stack: { node: MindMapNode; level: number }[] = [{ node: root, level: -1 }];
    let headingLevel = 0;
    let fence: string | null = null;

    for (const line of stripFrontmatter(content).split(/\r?\n/)) {
        const fenceMatch = line.match(FENCE);
        if (fenceMatch) {
            if (fence === null) fence = fenceMatch[1];
            else if (fence === fenceMatch[1]) fence = null;
            continue;
        }
        if (fence !== null) continue;

        let level: number;
        let text: string;
        const heading = line.match(/^(#{1,6})\s+(.*)/);
        const item = heading ? null : line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.*)/);
        if (heading) {
            level = heading[1].length;
            text = heading[2].trim();
            headingLevel = level;
        } else if (item) {
            // Any extra indentation makes an item deeper than the line above it.
            level = headingLevel + item[1].replace(/\t/g, "  ").length + 1;
            text = item[2].trim();
        } else {
            continue;
        }
        if (!text) continue;

        while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
        const parent = stack[stack.length - 1].node;
        const node: MindMapNode = { id: createNodeId(), text, children: [], parent: parent.id };
        parent.children.push(node);
        stack.push({ node, level });
    }
    return root;
}

export function mindMapToOutline(root: MindMapNode): string {
    const render = (node: MindMapNode, level: number): string =>
        `${INDENT.repeat(level)}- ${node.text}\n` + node.children.map((c) => render(c, level + 1)).join("");
    return root.children.map((c) => render(c, 0)).join("");
}

const MAX_HEADING = 6;

/** Heading of a level; Markdown has only six, so anything deeper becomes a bold line. */
function headingLine(level: number, text: string): string {
    return level <= MAX_HEADING ? `${"#".repeat(level)} ${text}` : `**${text}**`;
}

/** Moves the headings of a text below the heading it belongs to, keeping their order of rank. */
function nestHeadings(content: string, parentLevel: number): string {
    const lines = stripBlankEdges(content).split(/\r?\n/);
    const headings = new Map<number, { level: number; text: string }>();
    let fence: string | null = null;
    lines.forEach((line, index) => {
        const mark = line.match(FENCE)?.[1];
        if (mark) fence = fence === null ? mark : fence === mark ? null : fence;
        // Tags (#tag) and comments in code are not headings.
        const heading = mark || fence !== null ? null : line.match(/^ {0,3}(#{1,6})[ \t]+(.*)/);
        if (heading) headings.set(index, { level: heading[1].length, text: heading[2].trim() });
    });
    const top = Math.min(...Array.from(headings.values(), ({ level }) => level));
    return lines
        .map((line, index) => {
            const heading = headings.get(index);
            return heading ? headingLine(parentLevel + 1 + heading.level - top, heading.text) : line;
        })
        .join("\n");
}

function stripBlankEdges(text: string): string {
    return text.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
}

/** The whole map as one text: nodes become headings of their level, followed by linked notes and memos. */
export async function mindMapToFullNote(
    root: MindMapNode,
    readLinkedNote: (linkPath: string) => Promise<string | null>
): Promise<string> {
    const parts: string[] = [];
    const add = async (node: MindMapNode, level: number): Promise<void> => {
        parts.push(headingLine(level, linkDisplayText(node.text).trim() || "Untitled"));
        const link = parseWikiLink(node.text);
        for (const text of [link ? await readLinkedNote(link.path) : null, node.note]) {
            if (text?.trim()) parts.push(nestHeadings(text, level));
        }
        for (const child of node.children) await add(child, level + 1);
    };
    await add(root, 1);
    return `${parts.join("\n\n")}\n`;
}
