/** Helpers for the wiki links stored in node texts. */

export interface WikiLink {
    /** Note name or path, without heading and alias. */
    path: string;
    /** `#Heading` or `#^block`, or an empty string. */
    subpath: string;
    alias: string | null;
}

const WIKI_LINK = /\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]+))?\]\]/;

export function parseWikiLink(text: string): WikiLink | null {
    const match = text.match(WIKI_LINK);
    if (!match) return null;
    return { path: match[1].trim(), subpath: match[2] ?? "", alias: match[3] ?? null };
}

/** Node text as it is shown: links appear as their alias or note name, without brackets and folders. */
export function linkDisplayText(text: string): string {
    return text.replace(new RegExp(WIKI_LINK.source, "g"), (_m, path: string, subpath?: string, alias?: string) => {
        if (alias) return alias;
        const name = (path.trim().split("/").pop() ?? path).replace(/\.md$/i, "");
        return subpath && subpath.length > 1 ? `${name} › ${subpath.slice(1).replace(/#/g, " › ")}` : name;
    });
}

/** Rewrites the target of every link for which `replace` returns a new path. */
export function rewriteWikiLinks(text: string, replace: (path: string) => string | null): string {
    return text.replace(new RegExp(WIKI_LINK.source, "g"), (match: string, path: string, subpath?: string, alias?: string) => {
        const renamed = replace(path.trim());
        if (renamed === null) return match;
        return `[[${renamed}${subpath ?? ""}${alias ? `|${alias}` : ""}]]`;
    });
}

function comparable(path: string): string {
    return path.replace(/^\//, "").replace(/\.md$/i, "").toLowerCase();
}

/**
 * New link target after a file was renamed or moved, or null when the link must stay as it is.
 * @param resolve path of the file the link points to after the rename, if any
 */
export function renamedLinkPath(
    linkPath: string,
    oldPath: string,
    newPath: string,
    newLinkText: string,
    resolve: (linkPath: string) => string | null
): string | null {
    const link = comparable(linkPath);
    const old = comparable(oldPath);
    if (link !== old && !old.endsWith(`/${link}`)) return null;

    const resolved = resolve(linkPath);
    if (resolved === newPath) {
        // Still works; only refresh the spelling after a case-only rename.
        const bareNew = newPath.replace(/\.md$/i, "");
        const bareLink = linkPath.replace(/^\//, "").replace(/\.md$/i, "");
        return bareNew === bareLink || bareNew.endsWith(`/${bareLink}`) ? null : newLinkText;
    }
    // Another note with the same name exists, so a bare name may have meant that one.
    if (resolved !== null && !link.includes("/")) return null;
    return newLinkText;
}

/** Makes a text usable as a note or file name (also inside a wiki link). */
export function sanitizeFileName(text: string, fallback = "Untitled"): string {
    const link = parseWikiLink(text);
    const plain = link ? text.replace(WIKI_LINK, link.alias ?? link.path) : text;
    const cleaned = plain
        .replace(/[/\\?%*:|"<>#^[\]\r\n\t]/g, "-")
        .replace(/^\.+/, "")
        .trim();
    return Array.from(cleaned).slice(0, 80).join("").trim() || fallback;
}
