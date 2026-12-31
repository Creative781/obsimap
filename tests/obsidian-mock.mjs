// Just enough of the Obsidian API to run the plugin in tests.
// Saving and loading follow what Obsidian's TextFileView does.

export const notices = [];
export const modals = [];

export class Component {
    cleanups = [];
    domEventCount = 0;
    register(cleanup) { this.cleanups.push(cleanup); }
    registerEvent() {}
    registerDomEvent(el, type, callback, options) {
        el.addEventListener(type, callback, options);
        this.domEventCount++;
        this.register(() => el.removeEventListener(type, callback, options));
    }
    load() {}
    unload() { for (const cleanup of this.cleanups.splice(0)) cleanup(); }
}

export class Plugin extends Component {
    commands = {};
    data = null;
    constructor(app) { super(); this.app = app; }
    registerView(_type, factory) { this.viewFactory = factory; }
    registerExtensions() {}
    addRibbonIcon(_icon, _title, callback) { this.ribbon = callback; }
    addSettingTab(tab) { this.settingTab = tab; }
    addCommand(command) { this.commands[command.id] = command; }
    async loadData() { return this.data; }
    async saveData(data) { this.data = data; }
}

export class PluginSettingTab { constructor(app) { this.app = app; } }
export class Modal {
    constructor(app) { this.app = app; }
    open() { modals.push(this); }
    close() {}
}
export class FuzzySuggestModal extends Modal {}
export class Menu {
    items = [];
    addItem(build) {
        const item = { setTitle: (t) => ((item.title = t), item), setIcon: () => item, setChecked: (v) => ((item.checked = v), item), onClick: (c) => ((item.click = c), item) };
        build(item);
        this.items.push(item);
        return this;
    }
    addSeparator() { return this; }
    setUseNativeMenu() { return this; }
    onHide(callback) { this.hide = callback; }
    showAtPosition() { Menu.last = this; }
}
export class Notice { constructor(message) { notices.push(message); } }
export class Setting {}
export class TextComponent {}
export class WorkspaceLeaf {}
export class App {}
export const Platform = { isMobile: false };
export const setIcon = (el, icon) => el.setAttribute("data-icon", icon);
export const setTooltip = () => {};
export const MarkdownRenderer = { async render(_app, markdown, el) { el.createEl("p", { text: markdown }); } };
export const resolveSubpath = () => null;
export const normalizePath = (path) => path.replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/";

export class TFile {
    constructor(path) { this.setPath(path); }
    setPath(path) {
        this.path = path;
        this.name = path.split("/").pop();
        const dot = this.name.lastIndexOf(".");
        this.basename = this.name.slice(0, dot);
        this.extension = this.name.slice(dot + 1);
        this.parent = { path: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/" };
    }
}
export class TFolder { constructor(path, children) { this.path = path; this.children = children; } }

export class TextFileView extends Component {
    data = "";
    file = null;
    lastSavedData = null;
    dirty = false;
    constructor(leaf) {
        super();
        this.leaf = leaf;
        this.app = leaf.app;
        this.containerEl = document.createElement("div");
        this.contentEl = this.containerEl.createDiv();
    }
    requestSave = () => { this.dirty = true; };
    async onOpen() {}
    async onClose() { this.contentEl.empty(); await this.loadFile(null); }
    async close() { this.containerEl.remove(); this.unload(); await this.onClose(); }
    async loadFile(file) {
        if (this.file) await this.onUnloadFile(this.file);
        this.file = file;
        if (!file) return;
        this.lastSavedData = await this.app.vault.read(file);
        this.data = this.lastSavedData;
        this.setViewData(this.data, true);
    }
    async onUnloadFile() { await this.save(true); }
    async save(clear) {
        this.dirty = false;
        if (!this.file) return;
        const data = this.getViewData();
        if (this.lastSavedData !== data && this.lastSavedData !== null) {
            this.lastSavedData = data;
            await this.app.vault.modify(this.file, data);
            if (clear) { this.lastSavedData = null; this.clear(); }
        }
    }
    /** The file changed on disk while it is open. */
    reload(data) {
        this.app.vault.files.get(this.file.path).content = data;
        this.lastSavedData = data;
        this.setViewData(data, false);
    }
}

export const typeset = [];
export async function loadMathJax() {}
export async function finishRenderMath() {}
export function renderMath(source) {
    typeset.push(source);
    if (source === "bad") throw new Error("Invalid formula");
    return createSpan({ cls: "math", text: source });
}
