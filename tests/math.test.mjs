import { createApp, fileContent, flush, node, typeText } from "./helpers.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { typeset } from "obsidian";
import { hasMath } from "../src/core/math-titles.ts";
import MindMapPlugin from "../src/core/main.ts";

test("dollar delimiters distinguish literal dollars, prices and incomplete titles", () => {
    for (const text of ["$5 and $10", "$5–$10", "plain", "unfinished $a", String.raw`\$a\$`]) assert.equal(hasMath(text), false);
    for (const text of ["$5 and $X$", "中文 $x$", "$$ x $$", String.raw`$a\$b$`]) assert.equal(hasMath(text), true);
});

test("title formulas survive redraws, editing, scrivenings, and saving", async (t) => {
    document.fonts = { ready: Promise.resolve() };
    const rect = window.HTMLElement.prototype.getBoundingClientRect;
    t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function () {
        return this.classList.contains("mindmap-math-line") ? { width: 170, height: 46 } : rect.call(this);
    });
    const { app } = await createApp(MindMapPlugin);
    const text = String.raw`条件概率 $$\frac{P(AB)}{P(B)}$$ 和 $X$`;
    const hidden = { ...node("c", "[[Note|$X$]]", node("d", "$hidden$")), collapsed: true };
    const root = node("root", text, hidden, node("e", "$bad$"));
    const view = await app.openMap(await app.addMap("Math.mindmap", root));
    t.after(() => view.close());
    await flush();
    const group = () => view.contentEl.querySelector('g[data-node-id="root"]');
    assert.equal(group().querySelectorAll(".math").length, 2);
    assert.equal(group().querySelector("rect").getAttribute("height"), "62");
    assert.equal(group().querySelector("rect").getAttribute("width"), "210");
    assert.equal(view.contentEl.querySelector('g[data-node-id="e"] .mindmap-math-line').textContent, "$bad$");
    view.render();
    assert.deepEqual(typeset, [String.raw`\displaystyle \frac{P(AB)}{P(B)}`, "X", "bad"]);
    view.editNode("root");
    assert.equal(view.contentEl.querySelector("input").value, text);
    typeText(view, "$Y^2$");
    await flush();
    assert.equal(group().querySelector(".math").textContent, "Y^2");
    await view.save();
    assert.ok(app.contentOf("Math.mindmap").includes("$Y^2$"));
    view.toggleScrivenings();
    await flush();
    assert.equal(view.contentEl.querySelectorAll(".mindmap-section-title .math").length, 3);
});

test("an embedded preview follows a file change while math fonts are loading", async (t) => {
    let release;
    document.fonts = { ready: new Promise((resolve) => { release = resolve; }) };
    const { app } = await createApp(MindMapPlugin);
    const file = await app.addMap("Preview.mindmap", node("root", "$old$"));
    const containerEl = document.body.appendChild(createDiv());
    const embed = app.embedRegistry.embeds.mindmap({ containerEl }, file);
    embed.onload();
    t.after(() => {
        embed.onunload();
        embed.unload();
        containerEl.remove();
    });
    await embed.loadFile();
    await flush();
    const updated = fileContent(node("root", "New $x$"));
    await app.vault.modify(file, updated);
    release();
    await flush();
    assert.equal(containerEl.querySelector(".mindmap-math-line").textContent, "New x");
    assert.equal(app.contentOf(file.path), updated);
    assert.equal(document.querySelector(".mindmap-math-probe"), null);
});
