import { App, Notice, Platform } from "obsidian";
import type { MindMapNode, MindMapSettings } from "../shared/types";
import { sanitizeFileName } from "./links";
import { mindMapToOpml, opmlToMindMap, parseOpml } from "./opml";
import { createUniqueFile, errorMessage, joinPath, linkedNoteReader } from "./vault-files";

/** The parts of OPML import and export that touch the vault or the operating system. */

export function pickOpmlFile(onPick: (name: string, content: string) => void): void {
    const input = createEl("input", { type: "file" });
    // iOS does not know this file type and would not let any file be chosen.
    if (!Platform.isMobile) input.accept = ".opml";
    input.classList.add("mindmap-file-input");
    input.addEventListener("change", () => {
        const file = input.files?.[0];
        input.remove();
        if (file) void file.text().then((content) => onPick(file.name, content));
    });
    input.addEventListener("cancel", () => input.remove());
    // iOS forgets the choice when the field is not part of the page.
    activeDocument.body.appendChild(input);
    input.click();
}

/** Returns the imported map, or null (after telling the user why) when the file is unusable. */
export async function importOpml(
    app: App,
    settings: MindMapSettings,
    fileName: string,
    content: string
): Promise<MindMapNode | null> {
    try {
        const outlines = parseOpml(content);
        const title = fileName.replace(/\.opml$/i, "");
        const subfolder = settings.opmlImportSubfolder.trim() || "OPML Import";
        const folder = joinPath(settings.exportFolder, `${subfolder}/${sanitizeFileName(title)}`);
        let notesCreated = 0;

        const createNote = async (noteTitle: string, body: string): Promise<string> => {
            const name = sanitizeFileName(noteTitle);
            const file = await createUniqueFile(app, folder, name, "md", body);
            notesCreated++;
            const alias = noteTitle.trim();
            const link = app.metadataCache.fileToLinktext(file, "", true);
            const needsAlias = alias && alias !== link && !/[[\]|\r\n]/.test(alias);
            return needsAlias ? `[[${link}|${alias}]]` : `[[${link}]]`;
        };

        const root = await opmlToMindMap(outlines, title, settings.opmlImportCreateNotes ? createNote : null);
        new Notice(
            settings.opmlImportCreateNotes
                ? `Imported ${fileName}: ${notesCreated} note(s) in ${folder}`
                : `Imported ${fileName} (structure only)`
        );
        return root;
    } catch (error) {
        new Notice(`Could not import ${fileName}: ${errorMessage(error)}`);
        return null;
    }
}

/** Desktop: a normal download for other apps. Mobile has no downloads, so the file goes to the export folder. */
export async function exportOpml(
    app: App,
    settings: MindMapSettings,
    root: MindMapNode,
    sourcePath: string
): Promise<void> {
    try {
        const xml = await mindMapToOpml(root, linkedNoteReader(app, sourcePath, settings.stripMetadata));
        const name = sanitizeFileName(root.text);
        if (Platform.isMobile) {
            const file = await createUniqueFile(app, settings.exportFolder, name, "opml", xml);
            new Notice(`OPML exported: ${file.path}`);
            return;
        }
        const url = URL.createObjectURL(new Blob([xml], { type: "text/xml" }));
        const link = createEl("a", { href: url, attr: { download: `${name}.opml` } });
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        new Notice("Exporting OPML...");
    } catch (error) {
        new Notice(`Failed to export OPML: ${errorMessage(error)}`);
    }
}
