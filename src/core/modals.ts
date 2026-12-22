import { App, FuzzySuggestModal, Modal, Setting, TFile, TFolder } from "obsidian";
import { collectFiles, collectFolders } from "./vault-files";

export class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
    private folders: TFolder[];

    constructor(app: App, private onSelect: (folder: TFolder) => void) {
        super(app);
        this.folders = collectFolders(app);
    }

    getItems(): TFolder[] {
        return this.folders;
    }

    getItemText(item: TFolder): string {
        return item.path;
    }

    onChooseItem(item: TFolder): void {
        this.onSelect(item);
    }
}

export class NoteSuggestModal extends FuzzySuggestModal<TFile> {
    private files: TFile[];

    constructor(app: App, private onSelect: (file: TFile) => void) {
        super(app);
        this.files = collectFiles(app, "md");
    }

    getItems(): TFile[] {
        return this.files;
    }

    getItemText(file: TFile): string {
        return file.path;
    }

    onChooseItem(file: TFile): void {
        this.onSelect(file);
    }
}

export class RenameModal extends Modal {
    constructor(app: App, private newName: string, private onRename: (newName: string) => void) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        new Setting(contentEl).setName("Rename mind map").setHeading();
        new Setting(contentEl).setName("New name").addText((text) => {
            text.setValue(this.newName).onChange((value) => (this.newName = value));
            text.inputEl.addEventListener("keydown", (e) => {
                if (e.key !== "Enter" || e.isComposing) return;
                e.preventDefault();
                this.submit();
            });
        });
        new Setting(contentEl).addButton((btn) =>
            btn
                .setButtonText("Rename")
                .setCta()
                .onClick(() => this.submit())
        );
    }

    private submit() {
        this.close();
        this.onRename(this.newName);
    }

    onClose() {
        this.contentEl.empty();
    }
}
