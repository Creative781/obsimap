import { App, normalizePath, TFile, TFolder } from "obsidian";
import { stripFrontmatter } from "./markdown";

/** Walks the in-memory vault tree below a folder. */
function walkFolder(folder: TFolder, visit: (item: TFile | TFolder) => void): void {
    visit(folder);
    for (const child of folder.children) {
        if (child instanceof TFolder) walkFolder(child, visit);
        else if (child instanceof TFile) visit(child);
    }
}

export function collectFolders(app: App): TFolder[] {
    const folders: TFolder[] = [];
    walkFolder(app.vault.getRoot(), (item) => {
        if (item instanceof TFolder) folders.push(item);
    });
    return folders;
}

export function collectFiles(app: App, extension: string): TFile[] {
    const files: TFile[] = [];
    walkFolder(app.vault.getRoot(), (item) => {
        if (item instanceof TFile && item.extension === extension) files.push(item);
    });
    return files;
}

/** Vault-relative folder path; the vault root is an empty string. */
export function cleanFolderPath(folder: string): string {
    const path = normalizePath(folder.trim());
    return path === "/" || path === "." ? "" : path;
}

export function joinPath(folder: string, name: string): string {
    const base = cleanFolderPath(folder);
    return base ? `${base}/${name}` : name;
}

export async function ensureFolder(app: App, folder: string): Promise<void> {
    let current = "";
    for (const part of cleanFolderPath(folder).split("/").filter(Boolean)) {
        current = current ? `${current}/${part}` : part;
        if (!(await app.vault.adapter.exists(current))) await app.vault.createFolder(current);
    }
}

/** Creates a file without ever overwriting one: adds " (1)", " (2)", … when the name is taken. */
export async function createUniqueFile(
    app: App,
    folder: string,
    baseName: string,
    extension: string,
    content: string
): Promise<TFile> {
    await ensureFolder(app, folder);
    let path = joinPath(folder, `${baseName}.${extension}`);
    for (let i = 1; await app.vault.adapter.exists(path); i++) {
        path = joinPath(folder, `${baseName} (${i}).${extension}`);
    }
    return app.vault.create(path, content);
}

/** Reads notes that nodes link to; returns null for missing or non-Markdown targets. */
export function linkedNoteReader(app: App, sourcePath: string, stripMetadata: boolean) {
    return async (linkPath: string): Promise<string | null> => {
        const file = app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath);
        if (!file || file.extension !== "md") return null;
        const content = await app.vault.cachedRead(file);
        return stripMetadata ? stripFrontmatter(content) : content;
    };
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : typeof error === "string" ? error : "unknown error";
}
