import { JSDOM } from "jsdom";
import { TFile, TFolder } from "obsidian";

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, {
    window,
    document: window.document,
    DOMParser: window.DOMParser,
    KeyboardEvent: window.KeyboardEvent,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});

// Element helpers that Obsidian adds to the DOM.
const apply = (el, options = {}) => {
    if (options.cls) el.setAttribute("class", [options.cls].flat().join(" "));
    if (options.text) el.textContent = options.text;
    if (options.type) el.type = options.type;
    if (options.value) el.value = options.value;
    for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
    return el;
};
const SVG = "http://www.w3.org/2000/svg";
globalThis.createEl = (tag, options) => {
    if (tag === "canvas") return { getContext: () => null };
    return apply(document.createElement(tag), options);
};
globalThis.createDiv = (options) => createEl("div", options);
globalThis.createSpan = (options) => createEl("span", options);
globalThis.createFragment = () => document.createDocumentFragment();
Object.assign(window.Node.prototype, {
    createEl(tag, options) { return this.appendChild(apply(document.createElement(tag), options)); },
    createDiv(options) { return this.createEl("div", options); },
    createSpan(options) { return this.createEl("span", options); },
    appendText(text) { this.appendChild(document.createTextNode(text)); },
    createSvg(tag, options) { 
        // Like Obsidian: several classes must be a list, a string with spaces throws.
        const el = document.createElementNS(SVG, tag);
        const { cls, ...rest } = options ?? {};
        if (cls) el.classList.add(...[cls].flat());
        return this.appendChild(apply(el, rest));
    },
    empty() { this.replaceChildren(); },
});
Object.defineProperty(window.Node.prototype, "win", { get: () => window });
Object.defineProperty(window.Node.prototype, "doc", { get: () => window.document });
window.HTMLElement.prototype.setCssStyles = function (styles) { Object.assign(this.style, styles); };
window.HTMLElement.prototype.setCssProps = function (props) { for (const [k, v] of Object.entries(props)) this.style.setProperty(k, v); };
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.onWindowMigrated = () => () => {};

export const node = (id, text, ...children) => ({ id, text, children });
/** Compact picture of a tree: "R(A(a1,a2),B)" */
export const show = (n) => n.text + (n.children.length ? `(${n.children.map(show).join(",")})` : "");
export const fileContent = (root) => `---\ntype: mindmap\n---\n\n\`\`\`json\n${JSON.stringify({ root }, null, 2)}\n\`\`\``;
export const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

export async function createApp(PluginClass, settings = null) {
    const files = new Map();
    const handlers = { rename: [], modify: [] };
    const app = { views: [], activeFile: null, opened: [] };

    app.vault = {
        files,
        on: (name, callback) => handlers[name]?.push(callback),
        read: async (file) => files.get(file.path).content,
        cachedRead: async (file) => files.get(file.path).content,
        modify: async (file, content) => {
            files.get(file.path).content = content;
            for (const callback of handlers.modify) callback(file);
        },
        process: async (file, update) => { files.get(file.path).content = update(files.get(file.path).content); },
        create: async (path, content) => {
            if (files.has(path)) throw new Error("File already exists.");
            const file = new TFile(path);
            files.set(path, { file, content });
            return file;
        },
        createFolder: async (path) => { if (!path) throw new Error("Empty folder path"); },
        getAbstractFileByPath: (path) => files.get(path)?.file ?? null,
        getRoot: () => new TFolder("/", [...files.values()].map((f) => f.file)),
        adapter: { exists: async (path) => files.has(path) },
    };
    app.fileManager = {
        renamed: [],
        async renameFile(file, path) {
            const oldPath = file.path;
            const entry = files.get(oldPath);
            files.delete(oldPath);
            file.setPath(path);
            files.set(path, entry);
            this.renamed.push([oldPath, path]);
            for (const callback of handlers.rename) callback(file, oldPath);
        },
    };
    const embeds = {};
    app.embedRegistry = {
        embeds,
        registerExtension: (extension, create) => { embeds[extension] = create; },
        unregisterExtension: (extension) => { delete embeds[extension]; },
        isExtensionRegistered: (extension) => extension in embeds,
    };
    app.metadataCache = {
        on: (name, callback) => { (handlers[name] ??= []).push(callback); },
        trigger: (name, ...args) => { for (const callback of handlers[name] ?? []) callback(...args); },
        getFileCache: () => ({}),
        getFirstLinkpathDest(link) {
            const wanted = link.toLowerCase();
            for (const { file } of files.values()) {
                const path = file.path.toLowerCase();
                const bare = path.replace(/\.md$/, "");
                if ([path, bare].some((p) => p === wanted || p.endsWith(`/${wanted}`))) return file;
            }
            return null;
        },
        fileToLinktext: (file) => {
            const same = [...files.values()].filter((f) => f.file.name === file.name).length;
            return (same > 1 ? file.path : file.name).replace(/\.md$/, "");
        },
    };
    app.workspace = {
        on() {},
        getActiveViewOfType: () => app.views[app.views.length - 1] ?? null,
        getLeavesOfType: () => app.views.map((view) => ({ view })),
        getActiveFile: () => app.activeFile,
        getLeaf: () => ({
            async openFile(file) {
                app.opened.push(file.path);
                app.activeFile = file;
                if (file.extension === "mindmap") await app.openMap(file);
            },
        }),
    };

    const plugin = new PluginClass(app);
    plugin.data = settings;
    await plugin.onload();

    app.openMap = async (file) => {
        const view = plugin.viewFactory({ app });
        document.body.appendChild(view.containerEl);
        await view.onOpen();
        await view.loadFile(file);
        app.views.push(view);
        return view;
    };
    app.addMap = (path, root) => app.vault.create(path, fileContent(root));
    app.contentOf = (path) => files.get(path).content;
    return { app, plugin };
}

export const press = (key, options = {}) =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));

/** Types into the open node editor and presses a key. */
export const typeText = (view, text, key = "Enter", options = {}) => {
    const input = view.contentEl.querySelector(".mindmap-edit-input");
    input.value = text;
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
    view.suppressHotkeysUntil = 0;
};
