import "./helpers.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mindMapToJson, parseMindMapFile, serializeMindMap } from "../src/core/format.ts";
import { hotkeyFromEvent, matchesHotkey } from "../src/core/hotkeys.ts";
import { layoutTree } from "../src/core/layout.ts";
import { linkDisplayText, parseWikiLink, renamedLinkPath, rewriteWikiLinks, sanitizeFileName } from "../src/core/links.ts";
import { markdownToMindMap, mindMapToFullNote, mindMapToOutline, stripFrontmatter } from "../src/core/markdown.ts";
import { mindMapToOpml, noteToPlainText, opmlToMindMap, parseOpml } from "../src/core/opml.ts";
import { demoteNodes, moveNodes, promoteNodes, removeNodes, reorderNodes } from "../src/core/tree.ts";
import { fileContent, node, show } from "./helpers.mjs";

const sample = () => node("root", "R", node("a", "A", node("a1", "a1"), node("a2", "a2")), node("b", "B", node("b1", "b1"), node("b2", "b2")));

test("format: round trip keeps the map and drops positions", () => {
    const root = sample();
    layoutTree(root, false, () => ({ width: 120, height: 40 }));
    const data = parseMindMapFile(serializeMindMap({ root }));
    assert.equal(show(data.root), show(root));
    assert.ok(!/"[xy]":/.test(mindMapToJson({ root })));
});

test("format: Windows line endings are readable, damaged files are reported", () => {
    assert.equal(show(parseMindMapFile(fileContent(sample()).replace(/\n/g, "\r\n")).root), show(sample()));
    assert.equal(parseMindMapFile(fileContent(sample()).replace('"children"', "<<<<<<<")), null);
    assert.equal(parseMindMapFile("just text"), null);
    assert.equal(parseMindMapFile("").root.id, "root");
});

test("format: duplicate ids and missing fields are repaired", () => {
    const data = parseMindMapFile(fileContent({ id: "x", text: "R", children: [{ id: "a", text: "1" }, { id: "a", text: "2", children: [] }] }));
    assert.equal(show(data.root), "R(1,2)");
    assert.notEqual(data.root.children[0].id, data.root.children[1].id);
});

test("tree: selections with different parents only move selected nodes", () => {
    const promoted = sample();
    promoteNodes(promoted, ["a1", "b1"]);
    assert.equal(show(promoted), "R(A(a2),a1,B(b2),b1)");
    const moved = sample();
    reorderNodes(moved, ["a1", "b1"], 1, false);
    assert.equal(show(moved), "R(A(a2,a1),B(b2,b1))");
    const demoted = sample();
    demoteNodes(demoted, ["a2", "b2"], false);
    assert.equal(show(demoted), "R(A(a1(a2)),B(b1(b2)))");
});

test("tree: nodes are never dropped into their own branch", () => {
    const root = sample();
    assert.equal(moveNodes(root, ["a", "b"], "b1", "child", { radial: false }), false);
    assert.equal(show(root), show(sample()));
    assert.equal(moveNodes(root, ["a1", "a2"], "b1", "below", { radial: false }), true);
    assert.equal(show(root), "R(A,B(b1,a1,a2,b2))");
});

test("tree: deleting a branch and a node inside it selects a surviving node", () => {
    const root = sample();
    assert.equal(removeNodes(root, ["a", "a1"]), "root");
    assert.equal(show(root), "R(B(b1,b2))");
});

test("tree: radial reorder skips topics on the other side", () => {
    const root = node("root", "R", { ...node("1", "1"), side: "right" }, { ...node("2", "2"), side: "left" }, { ...node("3", "3"), side: "right" });
    reorderNodes(root, ["3"], -1, true);
    assert.equal(show(root), "R(3,2,1)");
});

test("links: parsing, rewriting and file names", () => {
    assert.deepEqual(parseWikiLink("see [[dir/Foo#Part|x]]"), { path: "dir/Foo", subpath: "#Part", alias: "x" });
    assert.equal(rewriteWikiLinks("[[Foo#P|x]] [[Bar]]", (p) => (p === "Foo" ? "New" : null)), "[[New#P|x]] [[Bar]]");
    assert.equal(sanitizeFileName("[[Foo|My: note]]"), "My- note");
    assert.equal(sanitizeFileName("a/b?"), "a-b-");
});

test("links: nodes show plain note names", () => {
    assert.equal(linkDisplayText("[[dir/Foo]]"), "Foo");
    assert.equal(linkDisplayText("see [[Foo|the note]] and [[Bar#Part]]"), "see the note and Bar › Part");
    assert.equal(linkDisplayText("plain [text]"), "plain [text]");
});

test("links: only links to the renamed file change", () => {
    const rename = (link, old, next, resolve = () => null) => renamedLinkPath(link, old, next, "New", resolve);
    assert.equal(rename("Foo", "dir/Foo.md", "dir/New.md"), "New");
    assert.equal(rename("dir/Foo", "dir/Foo.md", "dir/New.md"), "New");
    assert.equal(rename("Project", "Project.mindmap", "New.mindmap"), null);
    assert.equal(rename("Foo", "dir/Foo.md", "dir/New.md", () => "other/Foo.md"), null);
    assert.equal(rename("Foo", "a/Foo.md", "b/Foo.md", () => "b/Foo.md"), null);
    assert.equal(rename("a/Foo", "a/Foo.md", "b/Foo.md"), "New");
});

test("hotkeys: work with a Korean layout and distinguish modifiers", () => {
    const event = (key, code = "", mods = {}) => ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
    assert.ok(matchesHotkey(event("ㅜ", "KeyN", { metaKey: true, shiftKey: true }), "Ctrl+Shift+N"));
    assert.ok(matchesHotkey(event("Enter", "Enter", { ctrlKey: true, shiftKey: true }), "Shift+Ctrl+Enter"));
    assert.ok(!matchesHotkey(event("Enter", "Enter", { shiftKey: true }), "Enter"));
    assert.ok(!matchesHotkey(event("a"), ""));
    const plus = event("+", "Equal", { ctrlKey: true });
    assert.ok(matchesHotkey(plus, hotkeyFromEvent(plus)));
});

test("markdown: import reads headings and lists, not code", () => {
    const text = "---\ntitle: a---b\n---\n# H\n- x\n  - y\n+ z\n```\n# no\n- no\n```\n## H2\n1) one";
    assert.equal(show(markdownToMindMap(text, "T")), "T(H(x(y),z,H2(one)))");
    assert.equal(stripFrontmatter("---\r\na: 1\r\n---\r\nbody"), "body");
    assert.equal(stripFrontmatter("--- text\nbody"), "--- text\nbody");
});

test("markdown: outline survives export and import; full note keeps tags", async () => {
    assert.equal(show(markdownToMindMap(mindMapToOutline(sample()), "R")), show(sample()));
    const map = node("root", "Book", { ...node("a", "[[dir/N|Name]]", node("a1", "Scene")), note: "own" }, { ...node("b", "B"), note: "\n### X\n#### Y\n" });
    const full = await mindMapToFullNote(map, async () => "# Title\n#tag\n```\n# code\n```\n## Sub\n");
    assert.equal(
        full,
        "# Book\n\n## Name\n\n### Title\n#tag\n```\n# code\n```\n#### Sub\n\nown\n\n### Scene\n\n## B\n\n### X\n#### Y\n"
    );
    let deep = node("7", "seven");
    for (let i = 6; i > 0; i--) deep = node(String(i), String(i), deep);
    assert.ok((await mindMapToFullNote(deep, async () => null)).endsWith("###### 6\n\n**seven**\n"));
});

test("opml: round trip with special characters and note bodies", async () => {
    const root = node("root", 'R & <b> "q"', node("a", "[[N]]"), node("b", "나"));
    const outlines = parseOpml(await mindMapToOpml(root, async () => "# T\nmy_file_name and _it_\u0007\nend"));
    assert.equal(outlines[0].children[0].note, "■ T\nmy_file_name and it\nend");
    assert.equal(show(await opmlToMindMap(outlines, "T", null)), 'R & <b> "q"([[N]],나)');
    assert.equal(noteToPlainText("- [x] **a** [[b|c]]"), "• ☑ a c");
});

test("opml: several top-level outlines get a common root, bad files are rejected", async () => {
    const outlines = parseOpml('<opml><body><outline text="1" _note="n"/><outline title="2"/></body></opml>');
    const root = await opmlToMindMap(outlines, "File", async (title) => `[[${title}]]`);
    assert.equal(show(root), "File([[1]],2)");
    assert.ok(root.children.every((c) => c.parent === "root"));
    assert.throws(() => parseOpml("<opml"));
    assert.throws(() => parseOpml("<opml><body/></opml>"));
});
