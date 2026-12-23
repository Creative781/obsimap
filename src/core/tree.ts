import type { MindMapNode } from "../shared/types";

/** Pure operations on the mind map tree. No Obsidian or DOM access, so they can be unit tested. */

export type Side = "left" | "right";
export type DropMode = "child" | "above" | "below" | "replace";

export function createNodeId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

export function findNodeById(node: MindMapNode, id: string): MindMapNode | null {
    if (node.id === id) return node;
    for (const child of node.children) {
        const found = findNodeById(child, id);
        if (found) return found;
    }
    return null;
}

export function findParentNode(node: MindMapNode, childId: string): MindMapNode | null {
    for (const child of node.children) {
        if (child.id === childId) return node;
        const parent = findParentNode(child, childId);
        if (parent) return parent;
    }
    return null;
}

export function walkTree(node: MindMapNode, visit: (node: MindMapNode) => void): void {
    visit(node);
    for (const child of node.children) walkTree(child, visit);
}

/** Applies `update` to the title and memo of every node; returns whether anything changed. */
export function updateTexts(root: MindMapNode, update: (text: string) => string): boolean {
    let changed = false;
    walkTree(root, (node) => {
        const text = update(node.text);
        const note = node.note === undefined ? undefined : update(node.note);
        if (text === node.text && note === node.note) return;
        node.text = text;
        if (note !== undefined) node.note = note;
        changed = true;
    });
    return changed;
}

/** Two nodes trade places while their children stay where they are. */
export function swapContents(a: MindMapNode, b: MindMapNode): void {
    const contentOf = ({ text, note, expanded, color }: MindMapNode) => ({ text, note, expanded, color });
    const [first, second] = [contentOf(a), contentOf(b)];
    Object.assign(a, second);
    Object.assign(b, first);
}

interface Placed {
    node: MindMapNode;
    parent: MindMapNode;
}

/**
 * Selected nodes in document order, without the root and without nodes whose
 * ancestor is selected too (those travel along with the ancestor).
 */
export function topLevelSelection(root: MindMapNode, ids: Iterable<string>): Placed[] {
    const wanted = new Set(ids);
    const result: Placed[] = [];
    const visit = (parent: MindMapNode) => {
        for (const node of parent.children) {
            if (wanted.has(node.id)) result.push({ node, parent });
            else visit(node);
        }
    };
    visit(root);
    return result;
}

function groupByParent(placed: Placed[]): Map<MindMapNode, MindMapNode[]> {
    const groups = new Map<MindMapNode, MindMapNode[]>();
    for (const { node, parent } of placed) {
        const group = groups.get(parent);
        if (group) group.push(node);
        else groups.set(parent, [node]);
    }
    return groups;
}

function sideOf(node: MindMapNode): Side {
    return node.side === "left" ? "left" : "right";
}

/** Siblings that are stacked in the same column on screen. */
function columnOf(root: MindMapNode, parent: MindMapNode, node: MindMapNode, radial: boolean): MindMapNode[] {
    if (!radial || parent !== root) return parent.children;
    return parent.children.filter((c) => sideOf(c) === sideOf(node));
}

/** Prefer the side with fewer root topics; ties go to the right (common mind-map default). */
export function pickBalancedSide(rootChildren: MindMapNode[]): Side {
    let left = 0;
    let right = 0;
    for (const child of rootChildren) {
        if (child.side === "left") left++;
        else right++;
    }
    return left < right ? "left" : "right";
}

export function ensureRootChildSides(root: MindMapNode): void {
    for (const child of root.children) {
        if (child.side !== "left" && child.side !== "right") {
            child.side = pickBalancedSide(root.children.filter((c) => c.side === "left" || c.side === "right"));
        }
    }
}

export function reorderNodes(root: MindMapNode, ids: Iterable<string>, direction: -1 | 1, radial: boolean): boolean {
    let changed = false;
    for (const [parent, nodes] of groupByParent(topLevelSelection(root, ids))) {
        const moving = new Set(nodes);
        const ordered = direction === -1 ? nodes : nodes.slice().reverse();
        for (const node of ordered) {
            const column = columnOf(root, parent, node, radial);
            const neighbor = column[column.indexOf(node) + direction];
            if (!neighbor || moving.has(neighbor)) continue;
            const from = parent.children.indexOf(node);
            const to = parent.children.indexOf(neighbor);
            parent.children[from] = neighbor;
            parent.children[to] = node;
            changed = true;
        }
    }
    return changed;
}

/** Move nodes one level up, right after their former parent. */
export function promoteNodes(root: MindMapNode, ids: Iterable<string>): boolean {
    let changed = false;
    for (const [parent, nodes] of groupByParent(topLevelSelection(root, ids))) {
        if (parent === root) continue;
        const grandParent = findParentNode(root, parent.id);
        if (!grandParent) continue;
        parent.children = parent.children.filter((c) => !nodes.includes(c));
        for (const node of nodes) {
            node.parent = grandParent.id;
            if (grandParent === root && parent.side) node.side = parent.side;
            else delete node.side;
        }
        grandParent.children.splice(grandParent.children.indexOf(parent) + 1, 0, ...nodes);
        changed = true;
    }
    return changed;
}

/** Radial layout: takes the selected root topics to the side opposite of the given topic. */
export function moveToOtherSide(root: MindMapNode, ids: Iterable<string>, referenceId: string): boolean {
    const reference = root.children.find((c) => c.id === referenceId);
    if (!reference) return false;
    const side: Side = sideOf(reference) === "left" ? "right" : "left";
    let changed = false;
    for (const { node, parent } of topLevelSelection(root, ids)) {
        if (parent !== root || sideOf(node) === side) continue;
        node.side = side;
        changed = true;
    }
    return changed;
}

/** Move nodes one level down, into the sibling above them. */
export function demoteNodes(root: MindMapNode, ids: Iterable<string>, radial: boolean): boolean {
    let changed = false;
    for (const [parent, nodes] of groupByParent(topLevelSelection(root, ids))) {
        const column = columnOf(root, parent, nodes[0], radial);
        const target = column[column.indexOf(nodes[0]) - 1];
        if (!target) continue;
        parent.children = parent.children.filter((c) => !nodes.includes(c));
        for (const node of nodes) {
            node.parent = target.id;
            delete node.side;
            target.children.push(node);
        }
        target.collapsed = false;
        changed = true;
    }
    return changed;
}

/** Returns the id that should be selected afterwards, or null when nothing was removed. */
export function removeNodes(root: MindMapNode, ids: Iterable<string>): string | null {
    const placed = topLevelSelection(root, ids);
    if (placed.length === 0) return null;
    for (const { node, parent } of placed) {
        parent.children = parent.children.filter((c) => c !== node);
    }
    return placed[placed.length - 1].parent.id;
}

/**
 * Move nodes next to or into the target. Refuses (and changes nothing) when the
 * target is one of the moved nodes or lies inside one of them.
 */
export function moveNodes(
    root: MindMapNode,
    ids: Iterable<string>,
    targetId: string,
    mode: "child" | "above" | "below",
    options: { radial: boolean; rootSide?: Side | null }
): boolean {
    const placed = topLevelSelection(root, ids);
    const target = findNodeById(root, targetId);
    if (placed.length === 0 || !target) return false;
    if (placed.some(({ node }) => findNodeById(node, targetId) !== null)) return false;

    const newParent = mode === "child" ? target : findParentNode(root, targetId);
    if (!newParent) return false;

    for (const { node, parent } of placed) {
        parent.children = parent.children.filter((c) => c !== node);
    }

    const nodes = placed.map((p) => p.node);
    for (const node of nodes) {
        node.parent = newParent.id;
        delete node.side;
    }
    if (mode === "child") {
        for (const node of nodes) {
            if (newParent === root && options.radial) {
                node.side = options.rootSide ?? pickBalancedSide(newParent.children);
            }
            newParent.children.push(node);
        }
        newParent.collapsed = false;
    } else {
        if (newParent === root && options.radial) {
            for (const node of nodes) node.side = sideOf(target);
        }
        const index = newParent.children.indexOf(target) + (mode === "above" ? 0 : 1);
        newParent.children.splice(index, 0, ...nodes);
    }
    return true;
}
