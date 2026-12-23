import type { MindMapNode } from "../shared/types";
import { ensureRootChildSides, type Side } from "./tree";

export const NODE_HEIGHT = 40;
export const SIBLING_DROP_GAP = 40;
export const BRANCH_GAP = 80;
const SIBLING_GAP = 30;
/** Free space above and below a node that has no neighbors to share it with. */
const NODE_MARGIN = 20;
const OUTLINE_ROOT = { x: 100, y: 300 };
const RADIAL_ROOT = { x: 500, y: 300 };

export interface NodeSize {
    width: number;
    height: number;
}

/**
 * Writes x/y into every visible node and returns the side of the root each node is on.
 * Subtree heights are computed once per node, so the cost grows linearly with the map.
 */
export function layoutTree(root: MindMapNode, radial: boolean, sizeOf: (node: MindMapNode) => NodeSize): Map<string, Side> {
    const heights = new Map<MindMapNode, number>();
    const sides = new Map<string, Side>();

    const stackHeight = (nodes: MindMapNode[]): number =>
        nodes.reduce((sum, node) => sum + measure(node), 0) + Math.max(0, nodes.length - 1) * SIBLING_GAP;

    const measure = (node: MindMapNode): number => {
        const known = heights.get(node);
        if (known !== undefined) return known;
        const own = sizeOf(node).height + NODE_MARGIN;
        const height = node.children.length === 0 || node.collapsed ? own : Math.max(own, stackHeight(node.children));
        heights.set(node, height);
        return height;
    };

    /** `edge` is the x coordinate of the side facing the parent. */
    const placeStack = (nodes: MindMapNode[], edge: number, centerY: number, side: Side): void => {
        let y = centerY - stackHeight(nodes) / 2;
        for (const node of nodes) {
            const height = measure(node);
            const { width, height: ownHeight } = sizeOf(node);
            const middle = y + height / 2;
            node.x = side === "left" ? edge - width : edge;
            node.y = middle - ownHeight / 2;
            sides.set(node.id, side);
            if (!node.collapsed && node.children.length > 0) {
                const nextEdge = side === "left" ? node.x - BRANCH_GAP : node.x + width + BRANCH_GAP;
                placeStack(node.children, nextEdge, middle, side);
            }
            y += height + SIBLING_GAP;
        }
    };

    const origin = radial ? RADIAL_ROOT : OUTLINE_ROOT;
    const rootSize = sizeOf(root);
    const middle = origin.y + NODE_HEIGHT / 2;
    root.x = origin.x;
    root.y = middle - rootSize.height / 2;
    sides.set(root.id, "right");
    if (radial) ensureRootChildSides(root);
    if (root.collapsed || root.children.length === 0) return sides;

    const rightEdge = origin.x + rootSize.width + BRANCH_GAP;
    if (radial) {
        placeStack(root.children.filter((c) => c.side !== "left"), rightEdge, middle, "right");
        placeStack(root.children.filter((c) => c.side === "left"), origin.x - BRANCH_GAP, middle, "left");
    } else {
        placeStack(root.children, rightEdge, middle, "right");
    }
    return sides;
}

export interface Bounds {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export function nodeBounds(node: MindMapNode, sizeOf: (node: MindMapNode) => NodeSize): Bounds {
    const { width, height } = sizeOf(node);
    const { x = 0, y = 0 } = node;
    return { left: x, right: x + width, top: y, bottom: y + height };
}

/** Area covered by all visible nodes, after `layoutTree` has placed them. */
export function mapBounds(root: MindMapNode, sizeOf: (node: MindMapNode) => NodeSize): Bounds {
    const map = nodeBounds(root, sizeOf);
    const visit = (node: MindMapNode) => {
        const box = nodeBounds(node, sizeOf);
        map.left = Math.min(map.left, box.left);
        map.right = Math.max(map.right, box.right);
        map.top = Math.min(map.top, box.top);
        map.bottom = Math.max(map.bottom, box.bottom);
        if (!node.collapsed) node.children.forEach(visit);
    };
    visit(root);
    return map;
}
