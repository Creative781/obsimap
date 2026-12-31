import { finishRenderMath, loadMathJax, renderMath } from "obsidian";
import type { MindMapNode } from "../shared/types";
import { linkDisplayText } from "./links";

// Consume escaped characters in pairs so that \$ is literal and \\$ can start math.
function* formulasIn(text: string): IterableIterator<RegExpExecArray> {
    // Consume unmatched double delimiters together so the second $ cannot open inline math.
    const token = /\\.|\$\$((?:\\.|[^$\\])+?)\$\$|\${2,}|\$(?!\s)((?:\\.|[^$\\])+?)\$/g;
    let match: RegExpExecArray | null;
    while ((match = token.exec(text))) {
        const [, display, inline] = match;
        if (display) {
            yield match;
            continue;
        }
        if (!inline) continue;
        // A price can precede another price or a formula, as in "$5 and $X$".
        const next = text.charAt(token.lastIndex);
        if (/\s$/.test(inline) || /\d/.test(next)) {
            token.lastIndex--;
            continue;
        }
        // Allow adjacent formulas ($x$$y$), but leave a dangling closing pair ($x$$) literal.
        if (next === "$" && !/\S/.test(text.charAt(token.lastIndex + 1))) continue;
        yield match;
    }
}

export function hasMath(text: string): boolean {
    return text.includes("$") && !formulasIn(text).next().done;
}

interface Title {
    el: HTMLElement;
    width: number;
    height: number;
}

/** One cache per drawing. Only measure after MathJax has installed its styles and fonts. */
export class MathTitles {
    private titles = new Map<string, Title | null>();
    private formulas = new Map<string, HTMLElement>();
    private pending = false;
    private generation = 0;

    reset(): void {
        this.generation++;
        this.titles.clear();
        this.formulas.clear();
        this.pending = false;
    }

    get(text: string): Title | null {
        return this.titles.get(text) ?? null;
    }

    prepare(root: MindMapNode, doc: Document, includeCollapsed: boolean, redraw: () => void): void {
        if (this.pending) return;
        const needed = new Set<string>();
        const visit = (node: MindMapNode) => {
            if (node.text.includes("$")) {
                const text = linkDisplayText(node.text);
                if (this.titles.has(text) || hasMath(text)) needed.add(text);
            }
            if (includeCollapsed || !node.collapsed) node.children.forEach(visit);
        };
        visit(root);
        for (const key of this.titles.keys()) {
            if (!needed.has(key)) this.titles.delete(key);
        }
        const missing = Array.from(needed).filter((text) => !this.titles.has(text));
        if (!missing.length) return;
        this.pending = true;
        void this.prepareBatch(missing, doc, redraw);
    }

    private async prepareBatch(missing: string[], doc: Document, redraw: () => void): Promise<void> {
        const generation = this.generation;
        try {
            await this.measure(missing, doc, generation);
        } catch (error) {
            if (generation !== this.generation) return;
            // Retain the source as a readable fallback until the next cache reset.
            for (const text of missing) this.titles.set(text, null);
            console.warn("Simple Mindmap: could not typeset titles", error);
        }
        if (generation !== this.generation) return;
        this.pending = false;
        // Read the current tree again, including any edits made while fonts were loading.
        redraw();
    }

    private compose(text: string, doc: Document): HTMLElement {
        const line = doc.createElement("span");
        line.className = "mindmap-math-line";
        let start = 0;
        for (const match of formulasIn(text)) {
            const [token, display, inline] = match;
            line.append(text.slice(start, match.index));
            start = match.index + token.length;
            try {
                let formula = this.formulas.get(token);
                if (!formula) {
                    // Display-sized fractions and limits still belong on the same line as the title.
                    formula = renderMath(display ? `\\displaystyle ${display}` : inline, false);
                    if (formula.querySelector("mjx-merror, [data-mjx-error], .MathJax_Error")) {
                        line.append(token);
                        continue;
                    }
                    if (this.formulas.size >= 512) {
                        const oldest = this.formulas.keys().next();
                        if (typeof oldest.value === "string") this.formulas.delete(oldest.value);
                    }
                    this.formulas.set(token, formula);
                }
                line.append(formula.cloneNode(true));
            } catch {
                line.append(token);
            }
        }
        line.append(text.slice(start));
        return line;
    }

    private async measure(texts: string[], doc: Document, generation: number): Promise<void> {
        await loadMathJax();
        if (generation !== this.generation) return;
        const lines = texts.map((text) => this.compose(text, doc));
        await finishRenderMath();
        if (generation !== this.generation) return;
        const probe = doc.createElement("div");
        probe.className = "mindmap-math-probe";
        probe.append(...lines);
        doc.body.append(probe);
        try {
            // A layout read starts font loading before we wait on the font set.
            void probe.offsetWidth;
            await doc.fonts.ready;
            if (generation !== this.generation) return;
            lines.forEach((el, i) => {
                const rect = el.getBoundingClientRect();
                this.titles.set(texts[i], { el, width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
            });
        } finally {
            // A cached line must not retain the other titles in its measurement batch.
            probe.replaceChildren();
            probe.remove();
        }
    }
}
