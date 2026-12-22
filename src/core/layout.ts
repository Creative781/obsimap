import type { MindMapNode } from "../shared/types";
import { ensureRootChildSides, type Side } from "./tree";

export const NODE_HEIGHT = 40;
export const SIBLING_DROP_GAP = 40;
export const BRANCH_GAP = 80;
const SIBLING_GAP = 30;
const MIN_SUBTREE_HEIGHT = 60;
const OUTLINE_ROOT = { x: 100, y: 300 };
const RADIAL_ROOT = { x: 500, y: 300 };

/**
 * Writes x/y into every visible node and returns the side of the root each node is on.
 * Subtree heights are computed once per node, so the cost grows linearly with the map.
 */
export function layoutTree(root: MindMapNode, radial: boolean, widthOf: (text: string) => number): Map<string, Side> {
    const heights = new Map<MindMapNode, number>();
    const sides = new Map<string, Side>();

    const stackHeight = (nodes: MindMapNode[]): number =>
        nodes.reduce((sum, node) => sum + measure(node), 0) + Math.max(0, nodes.length - 1) * SIBLING_GAP;

    const measure = (node: MindMapNode): number => {
        const known = heights.get(node);
        if (known !== undefined) return known;
        const height =
            node.children.length === 0 || node.collapsed
                ? MIN_SUBTREE_HEIGHT
                : Math.max(MIN_SUBTREE_HEIGHT, stackHeight(node.children));
        heights.set(node, height);
        return height;
    };

    /** `edge` is the x coordinate of the side facing the parent. */
    const placeStack = (nodes: MindMapNode[], edge: number, centerY: number, side: Side): void => {
        let y = centerY - stackHeight(nodes) / 2;
        for (const node of nodes) {
            const height = measure(node);
            const width = widthOf(node.text);
            node.x = side === "left" ? edge - width : edge;
            node.y = y + height / 2;
            sides.set(node.id, side);
            if (!node.collapsed && node.children.length > 0) {
                const nextEdge = side === "left" ? node.x - BRANCH_GAP : node.x + width + BRANCH_GAP;
                placeStack(node.children, nextEdge, node.y, side);
            }
            y += height + SIBLING_GAP;
        }
    };

    const origin = radial ? RADIAL_ROOT : OUTLINE_ROOT;
    root.x = origin.x;
    root.y = origin.y;
    sides.set(root.id, "right");
    if (radial) ensureRootChildSides(root);
    if (root.collapsed || root.children.length === 0) return sides;

    const rightEdge = origin.x + widthOf(root.text) + BRANCH_GAP;
    if (radial) {
        placeStack(root.children.filter((c) => c.side !== "left"), rightEdge, origin.y, "right");
        placeStack(root.children.filter((c) => c.side === "left"), origin.x - BRANCH_GAP, origin.y, "left");
    } else {
        placeStack(root.children, rightEdge, origin.y, "right");
    }
    return sides;
}
