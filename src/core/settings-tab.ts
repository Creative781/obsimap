import {
    App,
    PluginSettingTab,
    Setting,
    TextComponent,
    type SettingDefinitionGroup,
    type SettingDefinitionItem,
    type SettingDefinitionRender,
} from "obsidian";
import type { MindMapSettings } from "../shared/types";
import { hotkeyFromEvent } from "./hotkeys";
import type MindMapPlugin from "./main";
import { FolderSuggestModal } from "./modals";

type HotkeyName = keyof MindMapSettings["hotkeys"];
type ToggleKey = "stripMetadata" | "showHoverPreview" | "opmlImportCreateNotes";
type Group = SettingDefinitionGroup & { heading: string; items: SettingDefinitionRender[] };

const SEARCH_ALIASES = ["Simple Mindmap", "ObsiMap", "obsimap", "mindmap", "mind map"];

const NODE_HOTKEYS: Array<[string, HotkeyName]> = [
    ["Add child node", "addChild"],
    ["Add sibling node", "addSibling"],
    ["Delete node", "delete"],
    ["Rename node", "rename"],
    ["Open/close memo", "toggleMemo"],
    ["Show/hide all memos", "toggleAllMemos"],
    ["Search & link note", "searchNote"],
    ["Create note from node", "createNote"],
    ["Open linked note", "openNote"],
];

const MOVE_HOTKEYS: Array<[string, HotkeyName]> = [
    ["Move node up", "reorderUp"],
    ["Move node down", "reorderDown"],
    ["Promote node (one level up)", "promote"],
    ["Demote node (one level down)", "demote"],
    ["Fold/unfold subtree", "toggleCollapse"],
];

const LINKS: Array<[string, string]> = [
    ["Buy me a coffee", "https://www.buymeacoffee.com/creative781"],
    ["YouTube channel", "https://www.youtube.com/@creative781"],
    ["Blog", "https://creative781.cafe24.com/"],
];

export class MindMapSettingTab extends PluginSettingTab {
    constructor(app: App, private mindMapPlugin: MindMapPlugin) {
        super(app, mindMapPlugin);
    }

    private get settings(): MindMapSettings {
        return this.mindMapPlugin.settings;
    }

    /** Obsidian 1.13+ renders and indexes these definitions; older versions call `display()`. */
    getSettingDefinitions(): SettingDefinitionItem[] {
        return this.buildGroups();
    }

    display(): void {
        this.containerEl.empty();
        for (const group of this.buildGroups()) {
            new Setting(this.containerEl).setName(group.heading).setHeading();
            for (const item of group.items) {
                const setting = new Setting(this.containerEl).setName(item.name);
                if (item.desc) setting.setDesc(item.desc);
                // The group argument only exists in 1.13+, and no item uses it.
                (item.render as (setting: Setting) => void)(setting);
            }
        }
    }

    private save(): void {
        void this.mindMapPlugin.saveSettings();
        this.mindMapPlugin.refreshViews();
    }

    private buildGroups(): Group[] {
        const item = (name: string, desc: string, render: (setting: Setting) => void): SettingDefinitionRender => ({
            name,
            desc,
            aliases: SEARCH_ALIASES,
            render,
        });
        const toggle = (name: string, desc: string, key: ToggleKey) =>
            item(name, desc, (setting) => {
                setting.addToggle((component) =>
                    component.setValue(this.settings[key]).onChange((value) => {
                        this.settings[key] = value;
                        this.save();
                    })
                );
            });
        const hotkey = ([name, key]: [string, HotkeyName]) =>
            item(name, "", (setting) => this.renderHotkey(setting, key));

        return [
            {
                type: "group",
                heading: "Appearance",
                items: [
                    item("Theme", "Select a color theme for your mind map nodes.", (setting) => {
                        setting.addDropdown((dropdown) =>
                            dropdown
                                .addOption("default", "Default Obsidian")
                                .addOption("vibrant", "Vibrant colors")
                                .addOption("contrast", "High contrast")
                                .setValue(this.settings.theme)
                                .onChange((value) => {
                                    this.settings.theme = value;
                                    this.save();
                                })
                        );
                    }),
                    item(
                        "Mind map layout",
                        "Outline grows to the right like a list. Radial places root topics on both left and right (auto-balanced).",
                        (setting) => {
                            setting.addDropdown((dropdown) =>
                                dropdown
                                    .addOption("outline", "Outline (list)")
                                    .addOption("radial", "Radial (balanced)")
                                    .setValue(this.settings.layoutMode)
                                    .onChange((value) => {
                                        this.settings.layoutMode = value === "radial" ? "radial" : "outline";
                                        this.save();
                                    })
                            );
                        }
                    ),
                    item("Node style", "Choose the visual appearance of nodes.", (setting) => {
                        setting.addDropdown((dropdown) =>
                            dropdown
                                .addOption("pill", "Pill (rounded)")
                                .addOption("rect", "Rectangle (sharp)")
                                .setValue(this.settings.nodeStyle)
                                .onChange((value) => {
                                    this.settings.nodeStyle = value === "rect" ? "rect" : "pill";
                                    this.save();
                                })
                        );
                    }),
                    item(
                        "Max node text length",
                        "The maximum number of characters to show in a node before truncating with '...'.",
                        (setting) => {
                            setting.addSlider((slider) =>
                                slider
                                    .setLimits(5, 100, 1)
                                    .setValue(this.settings.maxNodeLength)
                                    .onChange((value) => {
                                        this.settings.maxNodeLength = value;
                                        this.save();
                                    })
                            );
                        }
                    ),
                    item("Memo width", "Width of opened memos in the map.", (setting) => {
                        setting.addSlider((slider) =>
                            slider
                                .setLimits(300, 800, 20)
                                .setValue(this.settings.memoWidth)
                                .onChange((value) => {
                                    this.settings.memoWidth = value;
                                    this.save();
                                })
                        );
                    }),
                    item("Memo height", "Longer memos scroll inside their card.", (setting) => {
                        setting.addSlider((slider) =>
                            slider
                                .setLimits(200, 900, 20)
                                .setValue(this.settings.memoMaxHeight)
                                .onChange((value) => {
                                    this.settings.memoMaxHeight = value;
                                    this.save();
                                })
                        );
                    }),
                    toggle(
                        "Show hover preview",
                        "Show the full node text when hovering over truncated nodes, or tapping them on a touch screen.",
                        "showHoverPreview"
                    ),
                ],
            },
            {
                type: "group",
                heading: "Import and export",
                items: [
                    item(
                        "Export folder",
                        "Default folder for new mind maps, exported files, and new notes. Leave empty for the vault root.",
                        (setting) => this.renderExportFolder(setting)
                    ),
                    toggle(
                        "Strip metadata from full note",
                        "Automatically remove YAML frontmatter/properties when exporting content.",
                        "stripMetadata"
                    ),
                    toggle(
                        "Create notes from OPML body",
                        "When enabled, document text stored in the OPML file (such as Scrivener's _note) is saved as notes and nodes link to them. When disabled, only outline titles are imported.",
                        "opmlImportCreateNotes"
                    ),
                    item(
                        "OPML import subfolder",
                        "Notes are created under export folder / this subfolder / OPML file name.",
                        (setting) => {
                            setting.addText((text) =>
                                text
                                    .setPlaceholder("OPML Import")
                                    .setValue(this.settings.opmlImportSubfolder)
                                    .onChange((value) => {
                                        this.settings.opmlImportSubfolder = value;
                                        this.save();
                                    })
                            );
                        }
                    ),
                ],
            },
            { type: "group", heading: "Node hotkeys", items: NODE_HOTKEYS.map(hotkey) },
            {
                type: "group",
                heading: "Movement hotkeys",
                items: [
                    ...MOVE_HOTKEYS.map(hotkey),
                    item(
                        "Multi-node selection",
                        "Hold Cmd / Ctrl (fixed) while pressing the arrow keys or clicking to select several nodes.",
                        () => {}
                    ),
                ],
            },
            {
                type: "group",
                heading: "Support",
                items: [
                    item(
                        "Support the developer",
                        "If you find this plugin helpful, please consider supporting the development!",
                        (setting) => {
                            for (const [label, url] of LINKS) {
                                setting.addButton((button) =>
                                    button.setButtonText(label).onClick(() => {
                                        window.open(url);
                                    })
                                );
                            }
                        }
                    ),
                ],
            },
        ];
    }

    private renderExportFolder(setting: Setting): void {
        let input: TextComponent;
        const update = (value: string) => {
            this.settings.exportFolder = value;
            this.save();
        };
        setting
            .addText((text) => {
                input = text;
                text.setPlaceholder("Example: mind-maps/exports").setValue(this.settings.exportFolder).onChange(update);
            })
            .addButton((button) =>
                button.setButtonText("Select folder").onClick(() => {
                    new FolderSuggestModal(this.app, (folder) => {
                        const path = folder.isRoot() ? "" : folder.path;
                        input.setValue(path);
                        update(path);
                    }).open();
                })
            );
    }

    private renderHotkey(setting: Setting, key: HotkeyName): void {
        setting.addText((text) => {
            const update = (value: string) => {
                this.settings.hotkeys[key] = value;
                text.setValue(value);
                this.save();
            };
            text.setValue(this.settings.hotkeys[key]).setPlaceholder("Press keys...");
            text.inputEl.addEventListener("keydown", (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape" || e.key === "Backspace") update("");
                else if (!["Control", "Shift", "Alt", "Meta", "Process"].includes(e.key)) update(hotkeyFromEvent(e));
            });
        });
    }
}
