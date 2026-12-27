# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.2] - 2026-12-27

### Added: iPad and other touch screens

- Two fingers zoom and move the map, also on opened memos and notes. Pinching on the trackpad of an iPad zooms as well.
- The menu has buttons for undo and redo.
- In the scrivenings view, hold a title for a moment to pick it up and move it. Holding it longer opens its menu.
- Tapping a shortened title shows its full text.

### Fixed: iPad and other touch screens

- Moving the map sideways no longer opens the sidebars of Obsidian.
- The map can be moved with a finger on an opened memo or note. Long texts still scroll.
- Double taps open titles and linked notes reliably.
- The on-screen keyboard no longer covers the memo that is being written, and the scrivenings view no longer jumps to the title when the keyboard opens.
- The map no longer disappears, leaving an empty screen, when the keyboard opens while a memo or title is being written.
- A tap on a memo puts the cursor where it was tapped. Fields that were just opened keep the focus.
- Holding a finger on a memo to select text no longer opens the node menu.
- Icons, fold buttons, and the menu have larger touch areas. Hover effects no longer stay behind after a tap.
- OPML files can be chosen for import.

## [1.5.1] - 2026-12-23

### Fixed

- The memo icon that appears when you point at a node without a memo is now centered together with the title instead of sticking to the border.

## [1.5.0] - 2026-12-23

### Added

- `Esc` closes the memo or linked note of the selected node, also while you are writing in it.

### Changed

- One icon before the title now opens and closes the text of a node: a page for linked notes, lines for memos. It replaces the round button on the edge of the node.
- The menu button for all memos shows whether it will open or close them.
- While you name a node, the text field has the shape and text size of the node and grows with the text.

## [1.3.2] - 2026-12-23

### Changed

- Double-clicking the text of a linked note, in an opened node or in the scrivenings view, opens that note.
- The icon that opens a linked note now appears next to the title when you point at it, instead of covering the text.

### Fixed

- Double-clicking a memo now reliably opens it for writing, also on the margin around the text. Before, the second click could close the memo again or select a random word.

## [1.3.1] - 2026-12-23

### Changed

- Resolved the remaining warnings of the Obsidian community review. Features and appearance are unchanged.
- The type check now uses the same conditions as the community review.

## [1.3.0] - 2026-12-23

### Added

- **Memos** — open a node as a card with the button on its edge or `Ctrl/Cmd + E` and write as much as you like, with line breaks, headings, and other Markdown. Nodes that link to a note show the content of that note.
- `Ctrl/Cmd + Shift + E` shows or hides all memos and linked notes. The size of the cards can be set in the settings.
- **Scrivenings view** — shows the whole map as one document: small nodes in a single column, indented and connected by level, with their texts below them. A radial map becomes two texts side by side. Nodes can be added, moved, and edited as in the map.
- **Full note** creates one continuous text: nodes become headings of their level, followed by their notes and memos. The outline is still available as Markdown export.
- Import and export each have a single button in the menu.
- The menu in the map can be dragged to another place.
- **Previews** — mind maps are shown in canvas cards and in notes with `![[Name.mindmap]]`. They are view-only, follow changes to the map, and open it with a click. Canvases that were open during the update show the maps after they are closed and opened again.
- **Colors** — choose a color for the selected nodes in the context menu.
- Memos are included in full notes and OPML exports, and become the content of the note when a note is created from a node.

### Changed

- A map opens without empty space on the side where it has no nodes.

## [1.2.0] - 2026-12-22

### Added

- **OPML import and export** — exchange outlines with Scrivener and other outliners. Document text (`_note`) can be turned into linked notes on import and is included on export.
- Redo with `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`.
- Drag several selected nodes at once.
- Linked notes are shown with an icon and their plain name instead of `[[brackets]]`.
- Radial layout: `Shift + Left/Right` follows the screen and moves topics across the center to the other side.
- Automated tests, type check, and the Obsidian community lint rules (`npm run check`).

### Fixed: data safety

- Undo after opening another mind map in the same tab no longer overwrites it with the previous map.
- Damaged files and sync conflicts are shown as unreadable and are never overwritten. Files with Windows line endings can be read.
- Opening a mind map without editing it no longer changes the file.
- "Import current note" creates a new mind map instead of replacing one that is open. Importing from the toolbar can be undone.
- Renaming a linked note from a node also updates the links in all other notes. Pointing a node to another existing note renames nothing.
- Renaming a mind map no longer changes links to a note with the same name. Links with folders and headings are kept up to date when notes are renamed or moved.
- Dropping several selected nodes into their own branch no longer deletes them; moving nodes with different parents only moves the selected ones.
- Links set with "Search & link note" are saved right away, and text being typed is kept when the tab closes.

### Fixed: usability

- Node width follows the real text width ([#1](https://github.com/Creative781/obsimap/issues/1), reported with a proposed fix by @Tahvok).
- The keyboard keeps working after undoing a new node; adding a node is a single undo step; Escape removes a node that was just added.
- The drag preview follows the pointer, zooming keeps the point under the pointer in place, and dragging works more reliably on touch screens.
- Enter no longer ends editing while a Korean, Japanese, or Chinese character is being composed. Letter hotkeys work with a Korean layout.
- Hotkeys no longer react while a dialog is open, and changed or cleared movement hotkeys are respected.
- Mind maps can be edited in popout windows.
- Choosing the vault root as export folder works; names with special characters no longer prevent creating notes.
- The file explorer no longer shows two overlapping "MINDMAP" labels.
- Settings apply to every open mind map, and the support links are visible again in Obsidian 1.13+.
- Tags such as `#tag` are no longer turned into headings in full notes, and code blocks are ignored when importing notes.

### Changed

- Large maps are faster: moving the selection no longer redraws the map, and redrawing no longer accumulates event listeners.
- Node positions are no longer stored in the file, which makes sync conflicts less likely.
- Source code split into smaller modules.

## [1.1.7] - 2026-07-19

### Fixed

- Restore Obsidian 1.13+ settings search by re-adding a complete `getSettingDefinitions()` (with search aliases) while keeping `display()` for older Obsidian. Avoid `PluginSettingTab.update()`.

## [1.1.6] - 2026-07-19

### Fixed

- Remove incomplete `getSettingDefinitions()` so Obsidian settings search again finds **Simple Mindmap** via the classic `display()` settings tab (restores pre-1.1.2 behavior on current Obsidian).

## [1.1.5] - 2026-07-19

### Fixed

- Remove GPU compositing hacks (`translateZ`, `contain`, `isolation`, `backdrop-filter`) that could leave ghosted afterimages on Obsidian sidebars. Keep SVG viewport clipping for map content.

## [1.1.4] - 2026-07-19

### Fixed

- Stop calling `PluginSettingTab.update()` (Obsidian 1.13+ only) while `minAppVersion` remains `1.4.14`, which caused the `no-unsupported-api` review failure.
- Tighten error typing for linked-note rename failures; drop CSS `!important` from map clipping styles.

## [1.1.3] - 2026-07-19

### Fixed

- Prevent map nodes from painting into left/right Obsidian sidebars while panning by clipping the SVG viewport in-canvas (review-safe; no CSS `clip-path`) and hardening leaf overflow containment.

## [1.1.2] - 2026-07-19

### Fixed

- Satisfy Obsidian community review: move static styles to CSS classes, use `setCssStyles` only for dynamic layout, prefer `window.setTimeout` / `window.requestAnimationFrame`, type-safe settings load and drag handling.
- Add declarative `getSettingDefinitions()` for Obsidian 1.13+ settings search (keep `display()` for older versions).
- Drop `clip-path` / `setDynamicTooltip` usages flagged by the review linter.

## [1.1.1] - 2026-07-18

### Fixed

- Prevent mind map nodes and selection glow from painting into adjacent Obsidian sidebars (clip SVG view; remove CSS `drop-shadow` filters that escaped overflow).

## [1.1.0] - 2026-07-18

### Added

- **Radial mind map layout** — Choose outline (rightward list) or radial (balanced left/right) in settings. New root topics auto-balance to the less crowded side; arrow keys follow on-screen direction on left branches.

## [1.0.3] - 2026-05-28

### Fixed

- Stuck keyboard focus when interacting with the view header title; map hotkeys no longer fire from header/title input.
- New mind maps now open as a normal document without a forced rename modal.
- Drag indicator lines now appear reliably while dragging nodes (no inline opacity override).

### Changed

- Renaming a mind map now always uses a modal (`F2` or right-click) instead of inline title editing, eliminating focus chaos between title and map panes.
- Reduced vault enumeration: replaced `getFiles` / `getMarkdownFiles` / `getAllLoadedFiles` with scoped tree walks and incremental `.mindmap` tracking.
- Build no longer depends on the `builtin-modules` package; uses Node's built-in `node:module` instead.
- CSS cleanup: removed `!important` overrides where possible and dropped `mask-image` for the `.mindmap` icon to broaden Obsidian/browser support.

### Added

- GitHub Actions release workflow that builds the plugin on tag push and publishes a release with `main.js`, `manifest.json`, and `styles.css` along with build provenance attestations.

## [1.0.2] - 2026-05-26

### Fixed

- Keep newly added and moved nodes visible in the map pane when adding children/siblings, reordering, or promoting/demoting.
- Pan adjustment uses live node bounds so the view stays correct when Obsidian sidebars resize the editor area.

## [1.0.1] - 2026-05-25

### Changed

- Renamed plugin display name to **Simple Mindmap** for Obsidian community trademark requirements.

## [1.0.0] - 2026-05-24

### Added

- Initial public release for GitHub and Obsidian community plugin submission.
- Keyboard-centric mind map view with `.mindmap` file support.
- Wiki-linked notes, drag-and-drop, multi-select, and undo.
- Markdown outline import/export and full-note compile export.
- Customizable hotkeys and map themes in settings.

[1.0.3]: https://github.com/Creative781/obsimap/releases/tag/1.0.3
[1.0.2]: https://github.com/Creative781/obsimap/releases/tag/1.0.2
[1.0.1]: https://github.com/Creative781/obsimap/releases/tag/1.0.1
[1.0.0]: https://github.com/Creative781/obsimap/releases/tag/1.0.0
