import { Notice, Plugin, TFile } from "obsidian";
import { DEFAULT_SETTINGS, VIEW_TYPE_MIND_MAP, type MindMapNode, type MindMapSettings } from "../shared/types";
import { createEmptyMindMap, parseMindMapFile, serializeMindMap } from "./format";
import { renamedLinkPath, rewriteWikiLinks, sanitizeFileName } from "./links";
import { markdownToMindMap } from "./markdown";
import { registerMapEmbeds, type MapEmbed } from "./map-embed";
import { importOpml, pickOpmlFile } from "./opml-files";
import { MindMapSettingTab } from "./settings-tab";
import { updateTexts } from "./tree";
import { collectFiles, createUniqueFile, errorMessage } from "./vault-files";
import { MindMapView } from "./view";

export default class MindMapPlugin extends Plugin {
    settings: MindMapSettings;
    /** Previews that are currently shown in canvases and notes. */
    readonly embeds = new Set<MapEmbed>();
    /** Renames are handled one after another so two of them never write the same map at once. */
    private renameQueue: Promise<void> = Promise.resolve();

    async onload() {
        await this.loadSettings();

        this.registerView(VIEW_TYPE_MIND_MAP, (leaf) => new MindMapView(leaf, this));
        this.registerExtensions(["mindmap"], VIEW_TYPE_MIND_MAP);
        registerMapEmbeds(this);

        this.addRibbonIcon("network", "Create new mind map", () => {
            void this.createMindMap("Untitled", createEmptyMindMap().root);
        });
        this.addSettingTab(new MindMapSettingTab(this.app, this));

        this.addCommand({
            id: "import-markdown",
            name: "Import current note",
            checkCallback: (checking) => {
                const file = this.app.workspace.getActiveFile();
                if (file?.extension !== "md") return false;
                if (!checking) void this.importNote(file);
                return true;
            },
        });

        this.addCommand({
            id: "import-opml",
            name: "Import OPML",
            callback: () => {
                pickOpmlFile((name, content) => {
                    void importOpml(this.app, this.settings, name, content).then((root) => {
                        if (root) return this.createMindMap(sanitizeFileName(name.replace(/\.opml$/i, "")), root);
                    });
                });
            },
        });

        const addViewCommand = (id: string, name: string, run: (view: MindMapView) => void) =>
            this.addCommand({
                id,
                name,
                checkCallback: (checking) => {
                    const view = this.app.workspace.getActiveViewOfType(MindMapView);
                    if (!view) return false;
                    if (!checking) run(view);
                    return true;
                },
            });
        addViewCommand("toggle-scrivenings", "Toggle scrivenings view", (view) => view.toggleScrivenings());
        addViewCommand("toggle-all-memos", "Show or hide all memos", (view) => view.toggleAllMemos());

        this.registerEvent(
            this.app.vault.on("rename", (file, oldPath) => {
                if (!(file instanceof TFile)) return;
                this.renameQueue = this.renameQueue
                    .then(() => this.updateLinksAfterRename(file, oldPath))
                    .catch((error) => console.error("Simple Mindmap: could not update links after a rename", error));
            })
        );
    }

    async loadSettings() {
        const data = (await this.loadData()) as Partial<MindMapSettings> | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, data ?? {});
        this.settings.hotkeys = Object.assign({}, DEFAULT_SETTINGS.hotkeys, data?.hotkeys);
        if (this.settings.layoutMode !== "radial") this.settings.layoutMode = "outline";
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    private openViews(): MindMapView[] {
        return this.app.workspace
            .getLeavesOfType(VIEW_TYPE_MIND_MAP)
            .map((leaf) => leaf.view)
            .filter((view): view is MindMapView => view instanceof MindMapView);
    }

    /** Applies changed settings to every open mind map and preview. */
    refreshViews(): void {
        for (const view of this.openViews()) view.applySettings();
        for (const embed of this.embeds) embed.refresh();
    }

    /** Creates a new `.mindmap` file (never overwrites one) and opens it. */
    async createMindMap(baseName: string, root: MindMapNode): Promise<void> {
        try {
            const content = serializeMindMap({ root });
            const file = await createUniqueFile(this.app, this.settings.exportFolder, baseName, "mindmap", content);
            await this.app.workspace.getLeaf("tab").openFile(file);
        } catch (error) {
            new Notice(`Error creating mind map: ${errorMessage(error)}`);
        }
    }

    private async importNote(file: TFile): Promise<void> {
        const content = await this.app.vault.read(file);
        await this.createMindMap(file.basename, markdownToMindMap(content, file.basename));
    }

    /** Keeps `[[links]]` inside mind maps working when their target is renamed or moved. */
    private async updateLinksAfterRename(file: TFile, oldPath: string): Promise<void> {
        const { metadataCache, vault } = this.app;
        const newPath = file.path;

        const updaterFor = (mapPath: string) => (text: string) =>
            rewriteWikiLinks(text, (linkPath) =>
                renamedLinkPath(
                    linkPath,
                    oldPath,
                    newPath,
                    metadataCache.fileToLinktext(file, mapPath, true),
                    (path) => metadataCache.getFirstLinkpathDest(path, mapPath)?.path ?? null
                )
            );

        const openPaths = new Set<string>();
        for (const view of this.openViews()) {
            if (!view.file) continue;
            openPaths.add(view.file.path);
            view.updateNodeTexts(updaterFor(view.file.path));
        }

        for (const map of collectFiles(this.app, "mindmap")) {
            if (openPaths.has(map.path)) continue;
            const updateText = updaterFor(map.path);
            const updateContent = (content: string): string => {
                const data = parseMindMapFile(content);
                if (!data) return content;
                return updateTexts(data.root, updateText) ? serializeMindMap(data) : content;
            };
            const current = await vault.cachedRead(map);
            if (updateContent(current) !== current) await vault.process(map, updateContent);
        }
    }
}
