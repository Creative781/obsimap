import { createApp, fileContent, flush, node, press, show, typeText } from "./helpers.mjs";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Menu, modals, Platform } from "obsidian";
import { parseMindMapFile } from "../src/core/format.ts";
import MindMapPlugin from "../src/core/main.ts";

let current;
const setup = async (root, settings) => {
    current = await createApp(MindMapPlugin, settings);
    const { app } = current;
    const view = root ? await app.openMap(await app.addMap("A.mindmap", root)) : null;
    return { ...current, view };
};
afterEach(async () => {
    Platform.isMobile = false;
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
    assert.ok(group.querySelector(".mindmap-node-icon"));
});

const byId = (view, id) => view.mindMapData.root.children.find((c) => c.id === id);
const write = (view, text) => {
    const input = view.contentEl.querySelector(".mindmap-text-input");
    input.value = text;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    return input;
};

test("a memo can be written in a node, is saved while typing, and is one undo step", async () => {
    const { app, view } = await setup(node("root", "R", node("a", "a")));
    view.selectOnly("a");
    press("e", { metaKey: true });
    write(view, "# Chapter\n\nfirst");
    const input = write(view, "# Chapter\n\n```json\nfirst\n```\nsecond");
    await view.save();
    assert.equal(parseMindMapFile(app.contentOf("A.mindmap")).root.children[0].note, "# Chapter\n\n```json\nfirst\n```\nsecond");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flush();
    // Escape closes the node as well.
    assert.equal(byId(view, "a").expanded, undefined);
    assert.equal(view.contentEl.querySelector(".mindmap-text-input"), null);
    press("z", { metaKey: true });
    await flush();
    assert.ok(view.contentEl.querySelector(".mindmap-cards").textContent.includes("second"));
    press("z", { metaKey: true });
    assert.equal(byId(view, "a").note, undefined);
    assert.equal(byId(view, "a").expanded, true);
    press("z", { metaKey: true });
    assert.equal(view.contentEl.querySelector(".mindmap-node-body"), null);
});

test("a double click opens a memo for writing even when its second click lands beside the card", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "a"), note: "text", expanded: true }));
    await flush();
    const editing = () => view.contentEl.querySelector(".mindmap-text-input") !== null;
    const send = (el, type, x = 50) => {
        const e = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 50 });
        el.dispatchEvent(e);
        return e;
    };
    const svg = view.contentEl.querySelector("svg.mindmap-svg, .mindmap-svg-container > svg");
    send(view.contentEl.querySelector(".mindmap-text-content"), "click");
    assert.ok(editing());
    for (const type of ["pointerdown", "mousedown", "dblclick"]) assert.ok(send(svg, type).defaultPrevented, type);
    assert.ok(editing());
    // A click somewhere else still ends the editing.
    send(svg, "pointerdown", 300);
    await flush();
    assert.ok(!editing());
    // The margin around the text works too.
    send(view.contentEl.querySelector(".mindmap-node-body"), "dblclick");
    assert.ok(editing());
});

test("an opened link node shows the note and follows its changes; its memo stays", async () => {
    const { app, view } = await setup(node("root", "R", { ...node("a", "[[Foo]]"), note: "own words", expanded: true }));
    const cards = view.contentEl.querySelector(".mindmap-cards");
    const file = await app.vault.create("Foo.md", "---\nx: 1\n---\nBody");
    app.metadataCache.trigger("resolved");
    await flush();
    assert.equal(cards.textContent, "Bodyown words");
    await app.vault.modify(file, "New body");
    app.metadataCache.trigger("changed", file);
    await flush();
    assert.equal(cards.textContent, "New bodyown words");
});

test("Escape closes the text that is being read", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "a"), note: "A", expanded: true }, { ...node("b", "[[Foo]]"), expanded: true }));
    view.selectOnly("a");
    press("Escape");
    assert.deepEqual([byId(view, "a").expanded, byId(view, "b").expanded, view.selectedNodeId], [undefined, true, "a"]);
    // Nothing more to close here.
    press("Escape");
    assert.equal(byId(view, "b").expanded, true);
    // A press on a text selects its node.
    view.contentEl.querySelector('.mindmap-cards [data-node-id="b"] .mindmap-text-block').dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    press("Escape");
    assert.deepEqual([byId(view, "b").expanded, view.selectedNodeId], [undefined, "b"]);
});

test("the title field grows with the text", async () => {
    const { view } = await setup(node("root", "R", node("a", "a")));
    Object.defineProperty(view.svgContainerEl, "getBoundingClientRect", { value: () => ({ left: 0, top: 0, width: 800, height: 600 }) });
    view.editNode("a");
    const input = view.contentEl.querySelector(".mindmap-edit-input");
    const type = (text) => {
        input.value = text;
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
        return parseFloat(input.style.width);
    };
    const short = type("ab");
    assert.ok(type("a much longer title than before") > short);
    // Never beyond the pane, so that the cursor stays visible.
    assert.ok(type("x".repeat(500)) <= 800);
    assert.equal(input.style.fontSize, "14px");
});

test("the icon before the title opens and closes the text of memo and linked nodes", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "a"), note: "A" }, node("b", "[[Foo]]"), node("c", "c")));
    const child = (id) => byId(view, id);
    const click = async (id, x = 0) => {
        const send = (el, type, clientX) => el.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }), { pointerId: 1, pointerType: "mouse" }));
        send(view.contentEl.querySelector(`.mindmap-svg [data-node-id="${id}"] .mindmap-memo-hit`), "pointerdown", 0);
        if (x) send(window, "pointermove", x);
        send(window, "pointerup", x);
        await flush();
    };
    for (const id of ["a", "b"]) {
        await click(id);
        assert.equal(child(id).expanded, true, id);
        assert.equal(view.contentEl.querySelector(".mindmap-text-input"), null);
        await click(id);
        assert.equal(child(id).expanded, undefined, id);
    }
    // Dragging a node by its icon does not open it.
    await click("a", 5000);
    assert.equal(child("a").expanded, undefined);
    // A node without a text can be written in at once.
    await click("c");
    assert.ok(view.contentEl.querySelector(".mindmap-text-input"));
});

test("a linked note opens from its text and from the icon in the title", async () => {
    const { app, view } = await setup(node("root", "R", { ...node("a", "[[Foo]]"), note: "own words", expanded: true }, { ...node("b", "b"), note: "x", expanded: true }));
    await app.vault.create("Foo.md", "Body");
    app.metadataCache.trigger("resolved");
    await flush();
    let opened = [];
    view.openLinkedNote = async (id) => void opened.push(id);
    const send = (el, type) => el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    const editing = () => view.contentEl.querySelector(".mindmap-text-input") !== null;
    const card = view.contentEl.querySelector('.mindmap-cards [data-node-id="a"]');
    send(card.querySelector(".is-linked > .mindmap-text-content"), "dblclick");
    assert.deepEqual([opened, editing()], [["a"], false]);
    const icons = view.contentEl.querySelectorAll(".mindmap-open-hit");
    assert.equal(icons.length, 1);
    send(icons[0], "pointerdown");
    send(window, "pointerup");
    assert.deepEqual(opened, ["a", "a"]);
    // The memo below the note is still for writing.
    send(card.querySelector(".is-memo > .mindmap-text-content"), "click");
    assert.deepEqual([opened.length, editing()], [2, true]);

    opened = [];
    view.toggleScrivenings();
    await flush();
    const buttons = view.contentEl.querySelectorAll(".mindmap-section-button");
    send(buttons[1], "click");
    assert.deepEqual(opened, ["a"]);
    send(buttons[2], "click");
    assert.deepEqual([opened.length, editing()], [1, true]);
});

test("creating a note from a node moves the memo into it", async () => {
    const { app, view } = await setup(node("root", "R", { ...node("a", "Idea"), note: "text" }));
    view.selectOnly("a");
    await view.createNoteFromNode();
    assert.equal(app.contentOf("Idea.md"), "text");
    assert.equal(byId(view, "a").note, undefined);
    assert.equal(byId(view, "a").text, "[[Idea]]");
});

test("memos never move to another file", async () => {
    const { app, view } = await setup({ ...node("root", "A"), note: "from A", expanded: true });
    press("e", { metaKey: true });
    press("e", { metaKey: true });
    write(view, "typed in A");
    const b = await app.addMap("B.mindmap", { ...node("root", "B"), note: "from B", expanded: true });
    await view.loadFile(b);
    await flush();
    await view.save();
    assert.ok(app.contentOf("A.mindmap").includes("typed in A"));
    assert.ok(app.contentOf("B.mindmap").includes("from B"));
    assert.equal(view.contentEl.querySelector(".mindmap-cards").textContent, "from B");
});

test("scrivenings show the map as one text that is edited like the map", async () => {
    const root = node("root", "R", { ...node("a", "a", node("a1", "a1")), side: "right", collapsed: true, note: "A text" }, { ...node("b", "[[dir/b]]"), side: "left" });
    const { plugin, view } = await setup(root);
    const titles = (el) => [...el.querySelectorAll(".mindmap-section-title")].map((t) => t.textContent).join();
    const type = (text, key) => {
        const input = view.contentEl.querySelector(".mindmap-section-input");
        input.value = text;
        input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        view.suppressHotkeysUntil = 0;
    };
    view.toggleScrivenings();
    await flush();
    const page = view.contentEl.querySelector(".mindmap-page");
    assert.equal(titles(page), "R,a,a1,b");
    assert.ok(page.textContent.includes("A text"));

    for (let i = 0; i < 3; i++) press("ArrowDown");
    assert.equal(view.selectedNodeId, "b");
    press("ArrowUp", { shiftKey: true });
    assert.equal(titles(page), "R,b,a,a1");
    press("Enter");
    type("new", "Enter");
    assert.equal(tree(view), "R([[dir/b]],new,a(a1))");
    press("Tab");
    type("", "Escape");
    assert.equal(tree(view), "R([[dir/b]],new,a(a1))");
    press("e", { metaKey: true });
    write(view, "Longer");
    assert.equal(view.mindMapData.root.children[1].note, "Longer");
    view.contentEl.querySelector(".mindmap-text-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

    view.textHost.dropNodes(view.selectedNodeId, { targetId: "a1", mode: "below" });
    assert.equal(titles(page), "R,b,a,a1,new");
    press("z", { metaKey: true });
    press("z", { metaKey: true });
    press("z", { metaKey: true });
    assert.equal(titles(page), "R,b,a,a1");

    plugin.settings.layoutMode = "radial";
    plugin.refreshViews();
    const [left, right] = view.contentEl.querySelectorAll(".mindmap-columns > .mindmap-children");
    assert.deepEqual([left, right].map(titles), ["b", "a,a1"]);
    assert.equal(titles(page), "R,b,a,a1");
    view.selectOnly("a1");
    view.toggleScrivenings();
    assert.equal(view.contentEl.querySelector(".mindmap-scrivenings"), null);
    assert.equal(view.selectedNodeId, "a");
});

test("all memos can be shown and hidden at once; linked nodes always show the icon", async () => {
    const { app, view } = await setup(node("root", "R", { ...node("a", "a"), note: "A" }, node("b", "[[Foo]]"), node("c", "c"), node("d", "[[Missing]]")));
    await app.vault.create("Foo.md", "Body");
    const open = () => view.mindMapData.root.children.filter((c) => c.expanded).map((c) => c.id).join();
    const hidden = (id) => view.contentEl.querySelector(`[data-node-id="${id}"] .mindmap-node-icon`).classList.contains("is-hint");
    assert.deepEqual(["a", "b", "c"].map(hidden), [false, false, true]);
    const icon = () => view.memosButton.getAttribute("data-icon");
    view.toggleMemo("a", false);
    assert.equal(icon(), "lucide-chevrons-up-down");
    press("e", { metaKey: true, shiftKey: true });
    assert.equal(open(), "a,b");
    assert.equal(icon(), "lucide-chevrons-down-up");
    press("e", { metaKey: true, shiftKey: true });
    assert.equal(open(), "");
    assert.equal(icon(), "lucide-chevrons-up-down");
    press("z", { metaKey: true });
    assert.equal(open(), "a,b");
});

test("swapping two nodes takes their memos along", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "a"), note: "A" }, node("b", "b")));
    view.dropNodes("a", { node: byId(view, "b"), mode: "replace", rootSide: null });
    assert.equal(byId(view, "b").note, "A");
    assert.equal(byId(view, "a").note, undefined);
});

test("scrivenings of a radial map: arrow keys reach both texts, nodes stay in theirs", async () => {
    const side = (n, value) => ({ ...n, side: value });
    const { view } = await setup(
        node("root", "R", side(node("r1", "r1"), "right"), side(node("l1", "l1", node("l2", "l2")), "left"), side(node("r2", "r2"), "right"), side(node("l3", "l3"), "left")),
        { layoutMode: "radial" }
    );
    view.toggleScrivenings();
    const walk = (...keys) => keys.map((key) => (press(`Arrow${key}`), view.selectedNodeId)).join();
    assert.equal(walk("Left", "Down", "Down", "Down", "Up", "Left", "Left"), "l1,l2,l3,l3,l2,l1,root");
    assert.equal(walk("Right", "Down", "Down", "Up", "Up"), "r1,r2,r2,r1,root");
    for (const id of ["l3", "r2"]) {
        view.selectOnly(id);
        press("ArrowLeft", { shiftKey: true });
    }
    assert.equal(view.undoStack.length, 0);
    view.textHost.dropNodes("l2", { targetId: "root", mode: "child" });
    assert.equal(sideList(view), "r1:right,l1:left,r2:right,l3:left,l2:left");
});

test("the menu can be dragged and does not press its button then", async () => {
    const { plugin, view } = await setup(node("root", "R"));
    const bar = view.contentEl.querySelector(".mindmap-controls-floating");
    const button = bar.querySelector(".toolbar-toggle-btn");
    Object.defineProperty(view.svgContainerEl, "clientWidth", { value: 800 });
    Object.defineProperty(view.svgContainerEl, "clientHeight", { value: 600 });
    const send = (target, type, x, y) =>
        target.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }), { pointerId: 1, pointerType: "mouse" }));
    const drag = (x, y) => {
        send(button, "pointerdown", 0, 0);
        send(window, "pointermove", x, y);
        send(window, "pointerup", x, y);
        button.click();
    };
    drag(300, 9000);
    assert.deepEqual(plugin.data.toolbarPosition, { x: 300, y: 592 });
    assert.ok(bar.classList.contains("is-collapsed"));
    drag(1, 1);
    assert.ok(!bar.classList.contains("is-collapsed"));
});

test("the menu has one button for importing and one for exporting", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "A"), note: "text" }));
    const buttons = [...view.contentEl.querySelectorAll(".toolbar-buttons > .mindmap-control-btn")];
    assert.equal(buttons.length, 5);
    buttons[3].click();
    assert.deepEqual(Menu.last.items.map(({ title }) => title), ["Import Markdown", "Import OPML"]);
    const before = modals.length;
    Menu.last.items[0].click();
    assert.equal(modals.length, before + 1);
    buttons[4].click();
    assert.deepEqual(Menu.last.items.map(({ title }) => title), ["Export Markdown outline", "Export OPML"]);
});

test("colors apply to all selected nodes, are saved, and can be undone", async () => {
    const { app, view } = await setup(node("root", "R", node("a", "[[N]]"), node("b", "B"), { ...node("c", "C"), color: "url(x)" }));
    view.selectOnly("a");
    view.toggleInSelection("b");
    view.openColorMenu(0, 0);
    assert.equal(Menu.last.items.length, 9);
    Menu.last.items[1].click();
    const colors = () => view.mindMapData.root.children.map((n) => n.color ?? "-").join();
    assert.equal(colors(), "red,red,-");
    assert.equal(view.nodeElements.get("a").group.getAttribute("data-color"), "red");
    await view.save();
    assert.equal(parseMindMapFile(app.contentOf("A.mindmap")).root.children[1].color, "red");
    view.toggleScrivenings();
    assert.equal(view.contentEl.querySelectorAll(".mindmap-section-head[data-color=red]").length, 2);
    assert.equal(view.contentEl.querySelectorAll(".mindmap-section-link-icon").length, 1);
    view.openColorMenu(0, 0);
    Menu.last.items[0].click();
    assert.equal(colors(), "-,-,-");
    view.undo();
    view.undo();
    assert.equal(colors(), "-,-,-");
    view.redo();
    assert.equal(colors(), "red,red,-");
});

test("cards are fitted after a press during which their height changed", async () => {
    const { view } = await setup(node("root", "R", { ...node("a", "A"), note: "x", expanded: true }));
    const card = view.cards.get("a").el;
    let height = 120;
    Object.defineProperty(card, "offsetHeight", { get: () => height });
    const drawn = () => Number(view.nodeElements.get("a").rect.getAttribute("height"));
    view.fitCards();
    assert.equal(drawn(), 160);
    const send = (target, type) =>
        target.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, button: 0 }), { pointerId: 1, pointerType: "mouse" }));
    send(view.svgContainerEl, "pointerdown");
    height = 50;
    view.fitCards();
    send(window, "pointerup");
    assert.equal(drawn(), 90);
});

test("a map opens without empty space on the side that has no nodes", async () => {
    const { app, view } = await setup(node("root", "R"), { layoutMode: "radial" });
    Object.defineProperty(view.svgContainerEl, "clientWidth", { value: 1000 });
    Object.defineProperty(view.svgContainerEl, "clientHeight", { value: 600 });
    const left = async (name, ...children) => {
        await view.loadFile(await app.addMap(name, node("root", "R", ...children)));
        return view.panX + view.mindMapData.root.x;
    };
    assert.equal(await left("1.mindmap", { ...node("a", "A"), side: "right" }), 80);
    assert.equal(await left("2.mindmap", { ...node("a", "A"), side: "right" }, { ...node("b", "B"), side: "left" }), 440);
    assert.equal(view.panY + view.mindMapData.root.y, 280);
});

test("previews in canvases and notes show the map, follow changes, and never write", async () => {
    const { app, plugin } = await setup();
    const hidden = { ...node("b", "[[N]]", node("b1", "hidden")), collapsed: true, color: "red" };
    const file = await app.addMap("P.mindmap", node("root", "R", node("a", "A"), hidden));
    const before = app.contentOf("P.mindmap");
    const containerEl = document.body.appendChild(createDiv());
    const embed = app.embedRegistry.embeds.mindmap({ containerEl }, file);
    embed.onload();
    await embed.loadFile();
    const texts = () => [...containerEl.querySelectorAll(".mindmap-node-text")].map((t) => t.textContent).join();
    assert.equal(texts(), "R,A,N");
    assert.equal(containerEl.querySelectorAll(".mindmap-node-toggle").length, 1);
    assert.equal(containerEl.querySelectorAll("[data-color=red]").length, 1);
    assert.equal(app.contentOf("P.mindmap"), before);

    await app.vault.modify(file, fileContent(node("root", "New")));
    await flush();
    assert.equal(texts(), "New");
    plugin.settings.theme = "vibrant";
    plugin.refreshViews();
    await flush();
    assert.ok(containerEl.querySelector(".mindmap-preview.theme-vibrant"));
    await app.vault.modify(file, "broken");
    await flush();
    assert.ok(containerEl.textContent.includes("could not be read"));

    containerEl.querySelector(".mindmap-preview").click();
    await flush();
    assert.equal(app.opened.join(), "P.mindmap");
    embed.unload();
    assert.equal(plugin.embeds.size, 0);
    plugin.unload();
    assert.equal(app.embedRegistry.isExtensionRegistered("mindmap"), false);
});

test("the plugin starts without Obsidian's internal embed registry", async () => {
    const { app, plugin } = await setup(node("root", "R"));
    delete app.embedRegistry;
    await plugin.onload();
    app.embedRegistry = { registerExtension() { throw new Error("changed"); } };
    const { error } = console;
    console.error = () => {};
    await plugin.onload();
    console.error = error;
    assert.ok(plugin.commands["toggle-scrivenings"]);
});

/** Sends one step of a finger. */
const finger = (target, type, x, y, pointerId = 1) =>
    target.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }), { pointerId, pointerType: "touch", isPrimary: pointerId === 1 }));
const setupTouch = async (...args) => {
    Platform.isMobile = true;
    const result = await setup(...args);
    return { ...result, rect: (id) => result.view.contentEl.querySelector(`.mindmap-svg [data-node-id="${id}"] > .mindmap-node-rect`) };
};

test("touch: swiping on the map does not open the sidebars of Obsidian, in the scrivenings view it does", async () => {
    const { view } = await setupTouch(node("root", "R"));
    const isProtected = () => view.svgContainerEl.dataset.ignoreSwipe === "true";
    assert.ok(isProtected());
    view.toggleScrivenings();
    assert.ok(!isProtected());
    view.toggleScrivenings();
    assert.ok(isProtected());
});

test("touch: two fingers zoom around their center and never move a node", async () => {
    const { view, rect } = await setupTouch(node("root", "R", node("a", "a"), node("b", "b")));
    const before = view.clientToMap(100, 100);
    finger(rect("a"), "pointerdown", 80, 100, 1);
    finger(rect("a"), "pointerdown", 120, 100, 2);
    finger(window, "pointermove", 60, 100, 1);
    finger(window, "pointermove", 140, 100, 2);
    assert.ok(Math.abs(view.zoom - 2) < 0.001);
    const after = view.clientToMap(100, 100);
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 0.001);
    finger(window, "pointerup", 60, 100, 1);
    finger(window, "pointerup", 140, 100, 2);
    assert.equal(tree(view), "R(a,b)");
    // The next single finger moves the map again.
    const { panX } = view;
    finger(view.svg, "pointerdown", 0, 0, 1);
    finger(window, "pointermove", 30, 0, 1);
    finger(window, "pointerup", 30, 0, 1);
    assert.deepEqual([view.panX - panX, view.zoom], [30, 2]);
});

test("touch: a double tap edits a title, slow or distant taps do not", async () => {
    const { view, rect } = await setupTouch(node("root", "R", node("a", "a"), node("b", "b")));
    const tap = (id, x = 0) => {
        finger(rect(id), "pointerdown", x, 0);
        finger(window, "pointerup", x, 0);
    };
    const editing = () => view.contentEl.querySelector(".mindmap-edit-input") !== null;
    tap("a");
    tap("b");
    tap("b", 200);
    assert.ok(!editing());
    tap("b", 205);
    assert.ok(editing());
});

test("touch: the map can be moved on an opened text; long texts scroll instead", async () => {
    const { view } = await setupTouch(node("root", "R", { ...node("a", "a"), note: "text", expanded: true }));
    await flush();
    const card = view.contentEl.querySelector(".mindmap-node-body");
    const drag = (dx, dy) => {
        const { panX, panY } = view;
        finger(card, "pointerdown", 0, 0);
        finger(window, "pointermove", dx / 2, dy / 2);
        finger(window, "pointermove", dx, dy);
        finger(window, "pointerup", dx, dy);
        return view.panX !== panX || view.panY !== panY;
    };
    assert.ok(drag(0, 60));
    card.classList.add("is-scrollable");
    assert.ok(!drag(0, 60));
    assert.ok(drag(60, 0));
});

test("touch: when the browser scrolls the map to show the cursor, the map moves instead of leaving the screen", async () => {
    const { view } = await setupTouch(node("root", "R", { ...node("a", "a"), note: "text", expanded: true }));
    const pane = view.svgContainerEl;
    const { panX, panY } = view;
    pane.scrollLeft = 30;
    pane.scrollTop = 400;
    pane.dispatchEvent(new window.Event("scroll"));
    assert.deepEqual([pane.scrollLeft, pane.scrollTop], [0, 0]);
    assert.deepEqual([view.panX, view.panY], [panX - 30, panY - 400]);
});

test("touch: a memo that the keyboard would cover moves up before it is written, others stay where they are", async () => {
    const { view, rect } = await setupTouch(node("root", "R", node("a", "a"), node("b", "b")));
    view.svgContainerEl.getBoundingClientRect = () => ({ left: 0, top: 10, right: 800, bottom: 610, width: 800, height: 600 });
    const write = (id, top) => {
        rect(id).getBoundingClientRect = () => ({ left: 0, top, width: 200, height: 40 });
        const { panY } = view;
        view.textHost.startMemo(id);
        return view.panY - panY;
    };
    assert.equal(write("a", 510), -476);
    assert.equal(write("b", 40), 0);
});

test("touch: undo and redo have buttons, also while a node is being named", async () => {
    const { view } = await setupTouch(node("root", "R"));
    const buttons = [...view.contentEl.querySelectorAll(".toolbar-buttons > .mindmap-control-btn")].slice(-2);
    view.addChildNode("root");
    view.contentEl.querySelector(".mindmap-edit-input").value = "new";
    buttons[0].click();
    assert.equal(tree(view), "R");
    buttons[1].click();
    assert.equal(tree(view), "R(new)");
});

test("touch: in the scrivenings view a title is moved after holding it; a quick swipe changes nothing", async () => {
    const { view } = await setupTouch(node("root", "R", node("a", "a"), node("b", "b")));
    view.selectOnly("a");
    view.toggleScrivenings();
    const title = view.contentEl.querySelector('.mindmap-section-title[data-node-id="b"]');
    view.scrivenings.findDrop = () => ({ targetId: "a", mode: "above" });
    const move = async (hold) => {
        finger(title, "pointerdown", 0, 0);
        await new Promise((resolve) => setTimeout(resolve, hold));
        finger(window, "pointermove", 0, 40);
        finger(window, "pointermove", 0, 80);
        finger(window, "pointerup", 0, 80);
    };
    await move(0);
    assert.deepEqual([tree(view), view.selectedNodeId], ["R(a,b)", "a"]);
    await move(400);
    assert.deepEqual([tree(view), view.selectedNodeId], ["R(b,a)", "b"]);
    finger(view.contentEl.querySelector('.mindmap-section-title[data-node-id="a"]'), "pointerdown", 0, 0);
    finger(window, "pointerup", 0, 0);
    assert.equal(view.selectedNodeId, "a");
});

test("touch: Enter right after a composition only finishes the character", async () => {
    const { view } = await setupTouch(node("root", "R", node("a", "a")));
    view.editNode("a");
    const input = view.contentEl.querySelector(".mindmap-edit-input");
    input.dispatchEvent(new window.Event("compositionend", { bubbles: true }));
    typeText(view, "日本");
    assert.ok(view.contentEl.querySelector(".mindmap-edit-input"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    typeText(view, "日本");
    assert.equal(tree(view), "R(日本)");
});
