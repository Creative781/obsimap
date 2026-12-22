import type { MindMapNode } from "../shared/types";
import { parseWikiLink } from "./links";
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

function embedNoteContent(content: string, indent: string): string {
    let inFence = false;
    return content
        .split(/\r?\n/)
        .map((line) => {
            if (FENCE.test(line)) inFence = !inFence;
            // Headings cannot live inside a list, so show them as bold lines. Tags (#tag) stay as they are.
            const heading = inFence ? null : line.match(/^\s*#{1,6}\s+(.*)/);
            return heading ? `${indent}**◈ ${heading[1].trim()}**` : `${indent}${line}`;
        })
        .join("\n");
}

/** Outline of the whole map with the content of linked notes placed below their nodes. */
export async function mindMapToFullNote(
    root: MindMapNode,
    readLinkedNote: (linkPath: string) => Promise<string | null>
): Promise<string> {
    const render = async (node: MindMapNode, level: number): Promise<string> => {
        const indent = INDENT.repeat(level);
        let markdown = `${indent}- **${node.text}**\n`;
        const link = parseWikiLink(node.text);
        const content = link ? await readLinkedNote(link.path) : null;
        if (content !== null) markdown += `${embedNoteContent(content, indent + INDENT)}\n`;
        for (const child of node.children) markdown += await render(child, level + 1);
        return markdown;
    };
    return render(root, 0);
}
