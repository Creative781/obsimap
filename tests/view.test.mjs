import { createApp, fileContent, flush, node, press, show, typeText } from "./helpers.mjs";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Menu, modals } from "obsidian";
import MindMapPlugin from "../src/core/main.ts";

let current;
const setup = async (root, settings) => {
    current = await createApp(MindMapPlugin, settings);
    const { app } = current;
    const view = root ? await app.openMap(await app.addMap("A.mindmap", root)) : null;
    return { ...current, view };
};
afterEach(async () => {
    for (const view of current.app.views) await view.close();
});
const tree = (view) => show(view.mindMapData.root);

test("undo never brings the content of another file", async () => {
    const { app, view } = await setup(node("root", "MapA"));
    view.addChildNode("root", "a");
    const b = await app.addMap("B.mindmap", node("root", "MapB"));
    await view.loadFile(b);
    press("z", { metaKey: true });
    await view.save();
    assert.equal(tree(view), "MapB");
    assert.ok(app.contentOf("B.mindmap").includes("MapB"));
});

test("opening and closing a file never changes it", async () => {
    const { app, view } = await setup(node("root", "MapA"));
    const damaged = fileContent(node("root", "MapB")).replace('"children"', "<<<<<<< ours");
    const windows = fileContent(node("root", "MapC", node("c", "c"))).replace(/\n/g, "\r\n");
    for (const [path, content] of [["B.mindmap", damaged], ["C.mindmap", windows], ["D.mindmap", ""]]) {
        await view.loadFile(await app.vault.create(path, content));
        if (path === "B.mindmap") {
            press("Tab");
            press("Delete");
            view.addChildNode("root", "x");
            assert.ok(view.contentEl.querySelector(".is-unreadable"));
        }
        await view.save();
        await view.loadFile(app.vault.getAbstractFileByPath("A.mindmap"));
        assert.equal(app.contentOf(path), content);
    }
});

test("importing a note creates a new map and leaves open maps alone", async () => {
    const { app, plugin, view } = await setup(node("root", "MapA", node("a", "a")));
    app.activeFile = await app.vault.create("Note.md", "# H\n- x");
    assert.equal(plugin.commands["import-markdown"].checkCallback(true), true);
    plugin.commands["import-markdown"].checkCallback(false);
    await flush();
    assert.equal(tree(view), "MapA(a)");
    assert.ok(app.contentOf("Note.mindmap").includes('"x"'));
});

test("replacing the map from the toolbar can be undone", async () => {
    const { app, view } = await setup(node("root", "MapA", node("a", "a")));
    const note = await app.vault.create("Note.md", "- x");
    view.promptMarkdownImport();
    modals.pop().onChooseItem(note);
    await flush();
    assert.equal(tree(view), "Note(x)");
    press("z", { ctrlKey: true });
    assert.equal(tree(view), "MapA(a)");
});

test("editing a link renames the note through Obsidian so other links follow", async () => {
    const { app, view } = await setup(node("root", "R", node("a", "[[Foo]]"), node("b", "[[Foo|f]]")));
    await app.vault.create("Foo.md", "");
    await app.addMap("Other.mindmap", node("root", "[[Foo]]"));
    view.editNode("a");
    typeText(view, "[[Bar]]");
    await flush();
    assert.deepEqual(app.fileManager.renamed, [["Foo.md", "Bar.md"]]);
    assert.equal(tree(view), "R([[Bar]],[[Bar|f]])");
    assert.ok(app.contentOf("Other.mindmap").includes("[[Bar]]"));
});

test("linking a node to another existing note renames nothing", async () => {
    const { app, view } = await setup(node("root", "R", node("a", "[[Foo]]")));
    await app.vault.create("Foo.md", "");
    await app.vault.create("Bar.md", "");
    view.editNode("a");
    typeText(view, "[[Bar]]");
    await flush();
    assert.deepEqual(app.fileManager.renamed, []);
    assert.equal(tree(view), "R([[Bar]])");
});

test("renaming a mind map does not touch links to a note of the same name", async () => {
    const { app } = await setup();
    await app.vault.create("Project.md", "");
    const map = await app.addMap("Project.mindmap", node("root", "x"));
    await app.addMap("Other.mindmap", node("root", "[[Project]]"));
    await app.fileManager.renameFile(map, "Project 2.mindmap");
    await flush();
    assert.ok(app.contentOf("Other.mindmap").includes("[[Project]]"));
});

test("a new node is one undo step, redo brings it back, the keyboard keeps working", async () => {
    const { view } = await setup(node("root", "R", node("a", "a")));
    press("ArrowRight");
    press("Tab");
    typeText(view, "hello");
    assert.equal(tree(view), "R(a(hello))");
    press("z", { metaKey: true });
    assert.equal(tree(view), "R(a)");
    press("Z", { metaKey: true, shiftKey: true });
    assert.equal(tree(view), "R(a(hello))");
    press("z", { metaKey: true });
    press("Enter");
    typeText(view, "next");
    assert.equal(tree(view), "R(a,next)");
});

test("Escape while naming a new node leaves nothing behind", async () => {
    const { view } = await setup(node("root", "R"));
    press("Tab");
    typeText(view, "half", "Escape");
    assert.equal(tree(view), "R");
    press("Tab");
    typeText(view, "");
    assert.equal(tree(view), "R(New child)");
});

test("Enter during IME composition does not finish editing", async () => {
    const { view } = await setup(node("root", "R"));
    press("Tab");
    typeText(view, "한", "Enter", { isComposing: true });
    assert.ok(view.contentEl.querySelector(".mindmap-edit-input"));
    typeText(view, "한글");
    assert.equal(tree(view), "R(한글)");
});

test("closing the tab keeps the text being typed", async () => {
    const { app, view } = await setup(node("root", "R"));
    press("Tab");
    view.contentEl.querySelector("input").value = "typed";
    await view.close();
    app.views.length = 0;
    assert.ok(app.contentOf("A.mindmap").includes("typed"));
});

test("a change on disk keeps selection and the text being typed", async () => {
    const { view } = await setup(node("root", "R", node("a", "a")));
    press("ArrowRight");
    view.editNode("a");
    view.contentEl.querySelector("input").value = "draft";
    view.reload(fileContent(node("root", "R", node("a", "a"), node("b", "synced"))));
    assert.equal(view.contentEl.querySelector("input").value, "draft");
    typeText(view, "draft");
    assert.equal(tree(view), "R(draft,synced)");
});

test("linking and creating notes is saved; awkward names become an alias", async () => {
    const { app, view } = await setup(node("root", "R", node("a", "why? a/b")));
    const note = await app.vault.create("Foo.md", "");
    press("ArrowRight");
    await view.createNoteFromNode();
    assert.equal(tree(view), "R([[why- a-b|why? a/b]])");
    view.openNoteSearch();
    modals.pop().onChooseItem(note);
    assert.equal(tree(view), "R([[Foo]])");
    assert.ok(view.dirty);
});

test("drawing again adds no listeners; dialogs keep their keys", async () => {
    const { view } = await setup(node("root", "R", node("a", "a")));
    const before = view.domEventCount;
    for (let i = 0; i < 20; i++) press(i % 2 ? "ArrowLeft" : "ArrowRight");
    view.render();
    assert.equal(view.domEventCount, before);
    const dialog = document.body.createDiv({ cls: "modal-container" });
    press("Delete");
    press("Tab");
    dialog.remove();
    assert.equal(tree(view), "R(a)");
});

test("the vault root works as export folder; settings reach every open map", async () => {
    const { app, plugin, view } = await setup(node("root", "R"), { exportFolder: "/", theme: "vibrant" });
    await plugin.createMindMap("New", node("root", "N"));
    assert.ok(app.vault.files.has("New.mindmap"));
    plugin.settings.theme = "contrast";
    plugin.refreshViews();
    assert.ok(app.views.every((v) => v.contentEl.classList.contains("theme-contrast")));
    assert.ok(!view.contentEl.classList.contains("theme-vibrant"));
});

test("context menu rename opens the editor", async () => {
    const { view } = await setup(node("root", "R", node("a", "a")));
    view.openNodeMenu("a", 0, 0);
    Menu.last.items.find((i) => i.title === "Rename").click();
    Menu.last.hide();
    await flush();
    typeText(view, "renamed");
    assert.equal(tree(view), "R(renamed)");
});

const sideList = (view) => view.mindMapData.root.children.map((c) => `${c.text}:${c.side}`).join();

test("radial: Shift+arrows move topics across the center and follow the screen", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "a"), side: "right" }, { ...node("b", "b"), side: "left" }, { ...node("c", "c"), side: "left" }), { layoutMode: "radial" });
    view.selectOnly("a");
    press("ArrowLeft", { shiftKey: true });
    assert.equal(sideList(view), "a:left,b:left,c:left");
    press("ArrowRight", { shiftKey: true });
    assert.equal(sideList(view), "a:right,b:left,c:left");
    view.selectOnly("c");
    press("ArrowLeft", { shiftKey: true });
    assert.equal(tree(view), "R(a,b(c))");
    press("ArrowRight", { shiftKey: true });
    assert.equal(sideList(view), "a:right,b:left,c:left");
    press("ArrowRight", { shiftKey: true });
    assert.equal(sideList(view), "a:right,b:left,c:right");
});

test("dragging shows where the node will land", async () => {
    const { view } = await setup(node("root", "R", node("a", "a"), node("b", "b")));
    const target = view.mindMapData.root.children[0];
    for (const mode of ["above", "below", "child"]) {
        view.setDropTarget({ node: target, mode, rootSide: null });
        assert.equal(view.contentEl.querySelectorAll(".drag-indicator-line.is-visible").length, 1, mode);
    }
    view.setDropTarget({ node: target, mode: "replace", rootSide: null });
    assert.ok(view.contentEl.querySelector(".replace-target"));
    view.setDropTarget(null);
    assert.equal(view.contentEl.querySelector(".drag-indicator-line, .replace-target"), null);
});

test("linked notes are drawn with an icon and without brackets", async () => {
    const { view } = await setup(node("root", "R", node("a", "[[dir/Foo]]")));
    const group = view.contentEl.querySelector('[data-node-id="a"]');
    assert.equal(group.querySelector(".mindmap-node-text").textContent, "Foo");
    assert.ok(group.querySelector(".mindmap-node-link-icon"));
});
