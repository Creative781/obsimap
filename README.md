# Simple Mindmap (English)

Simple but powerful — a fast mind map built for effective writing!  
An Obsidian plugin for laying out your thoughts as a mind map, writing inside it, and turning it into a finished text. Optimized for writing, with no frills.

![demo](docs/images/obsimap.gif)

## New features

### Math in node titles

Press `Shift + Enter` to edit a title. Write `Energy $E=mc^2$` for inline math or `$$\sum_{i=1}^n x_i$$` for larger symbols and limits. Press `Enter` to see the formula. Titles with math expand to fit the whole expression, even when it exceeds the title length setting. Editing shows the original LaTeX.

### Write long texts inside nodes (memos)

Open a node as a card and write as much as you like, with line breaks, headings, lists, and other Markdown. Opening a node that links to a note shows the content of that note. Click the icon before the title or press `Ctrl + E` to open a node, and `Esc` to close it. `Ctrl + Shift + E` opens or closes all of them. Double-click the content of a linked note to open the note itself.

### See the whole map as a text (scrivenings view)

Your nodes and memos become a text that runs from top to bottom. Edit it while you read through the whole flow, add nodes, or change their order.

### Turn it into one finished text (Full note)

Combine the mind map, its memos, and its linked notes into a single note. The levels of the map become heading levels, so your outline is the skeleton of the text.

### See mind maps in canvases and notes

Drag a mind map file into a canvas, or write `![[Name.mindmap]]` in a note, and the map appears like a picture. It is view-only and follows changes to the original.

### Exchange outlines with Scrivener (OPML)

Import outlines from Scrivener and other outliners as mind maps, and export mind maps back to them. Document text can be turned into linked notes on import.

### Color your nodes

Right-click a node and pick a color to make important nodes stand out.

### Easier to use on the iPad

Zoom and move the map with two fingers, and double-tap a title to edit it. The map stays visible above the on-screen keyboard while you write, and the menu has buttons for undo and redo.

## Basics

- **Mind map editing** — Create, collapse, and reorder nodes, select several at once, undo and redo
- **Two layouts** — An outline that grows to the right, or a radial map that spreads to both sides
- **Note integration** — Link existing notes to a node, or turn a node into a new note
- **Markdown** — Turn the list in a note into a mind map, and export a mind map as a list
- **Keyboard** — Edit without leaving the keyboard, and change the hotkeys in the settings
- **Mouse and tablet** — Drag and drop and a right-click menu. On tablets: hold for the menu, double-tap to edit, and pinch to zoom

## Default hotkeys

On a Mac, `Cmd` works as well as `Ctrl`.

| Action                    | Hotkey                             |
| ------------------------- | ---------------------------------- |
| Create child              | `Tab`                              |
| Create sibling            | `Enter`                            |
| Edit node text            | `Shift + Enter`                    |
| Delete node               | `Delete`                           |
| Search and link note      | `Shift + Ctrl + Enter`             |
| Create new note from node | `Ctrl + Shift + N`                 |
| Open linked note          | `Ctrl + Shift + L` or double-click |
| Navigation                | Arrow keys                         |
| Reorder nodes             | `Shift + Arrow keys`               |
| Open or close memo        | `Ctrl + E`, `Esc` closes it        |
| Show or hide all memos    | `Ctrl + Shift + E`                 |
| Undo / redo               | `Ctrl + Z` / `Ctrl + Shift + Z`    |


## Installation

### Community plugins

Search for **Simple Mindmap** in Obsidian Settings → Community plugins.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Creative781/obsimap/releases).
2. Create a folder named `obsimap` inside your vault's `.obsidian/plugins/` directory.
3. Place the downloaded files in that folder.
4. Enable the plugin in Obsidian settings.

### BRAT (beta)

1. Install the [BRAT plugin](https://github.com/TfTHacker/obsidian42-brat).
2. Go to Plugins → BRAT → Add Beta plugin.
3. Use: `https://github.com/Creative781/obsimap`

## License

MIT

## Connect

- **YouTube**: [Creative781](https://www.youtube.com/@creative781)
- **Blog**: [Creative781 Blog](https://creative781.cafe24.com/)

## Support

- **Buy me a coffee**: [Support the developer](https://www.buymeacoffee.com/creative781)

## Update history

Your support helps updates faster.

- ☑ **Easier to use on the iPad** (1.5.2, 2026-12-27)
  - **Two-finger zoom** — Pinch to zoom and move the map, also on top of opened memos. Moving the map sideways no longer opens the sidebars.
  - **Writing with the on-screen keyboard** — The memo you are writing in stays visible above the keyboard, and a tap puts the cursor right where you touched the text.
  - **Undo and redo buttons** — Both are in the menu, so you no longer need a keyboard for them.
  - **Reordering in the scrivenings view** — Hold a title for a moment, then drag it to its new place.
  - **Easier to tap** — Icons and buttons have larger touch areas, double taps work reliably, and tapping a shortened title shows all of it.
- ☑ **Simpler nodes** (1.5.0, 2026-12-23)
  - **One icon per node** — The icon before the title opens and closes the content: a page for linked notes, lines for memos. The round button on the edge of the node is gone.
  - **Close with `Esc`** — Press `Esc` while reading or writing to go back to the closed node.
  - **Open linked notes** — Double-click the content of a linked note, or click the icon after the title, to open the note itself.
  - **Naming nodes** — The text field has the shape and text size of the node and grows as you type.
  - **Clearer menu icon** — The button for all memos shows whether it will open or close them.
- ☑ **Writing features** (1.3.0, 2026-12-23)
  - **Memos** — Open a node as a card and write long texts in Markdown. Nodes that link to a note show the content of that note. The card size can be changed in the settings.
  - **Scrivenings view** — See the whole map as a text that runs from top to bottom, and edit it right there. Indentation and connecting lines show the level of each node, and the left and right sides of a radial map appear as two texts side by side.
  - **Full note as one text** — Nodes become headings of their level, followed by their memos and the content of their linked notes.
  - **Previews in canvases and notes** — Maps appear like pictures in canvas cards and inside notes. They follow changes to the original, and a click opens it. In a canvas, double-click the card first. If a map does not appear after the update, close the canvas and open it again.
  - **Node colors** — Pick one of eight colors from the right-click menu, also for several selected nodes at once.
  - **Tidier menu** — Import and export now have one button each, and the menu can be dragged to wherever you like.
- ☑ **OPML and stability** (2026-12-22) — OPML import and export, redo, safer files and links, node width that fits the text, faster large maps.
- ☑ **Community review fixes** (2026-07-19) — CSS classes for static styles, safer timers, typed settings load, and declarative settings search support.
- ☑ **Sidebar paint bleed fix** (2026-07-18) — Clip the map view so nodes and selection glow no longer show through adjacent panes.
- ☑ **Radial mind map** (2026-07-18) — Choose outline or radial layout in settings; place topics on both the left and right of the center node.

---

# Simple Mindmap (한국어)

심플하지만 강력하다! 효과적인 글쓰기를 위한 빠른 마인드맵!  
생각을 마인드맵으로 펼치고, 그 안에서 글을 쓰고, 한 편의 글로 완성하는 옵시디안 플러그인입니다. 글쓰기에 최적화되어 군더더기를 제거했습니다.

![demo](docs/images/obsimap.gif)

## 새로운 기능

### 노드 안에 긴 글 쓰기 (메모)

노드를 카드처럼 펼쳐 긴 글을 쓸 수 있습니다. 줄바꿈, 제목, 목록 같은 마크다운도 그대로 쓸 수 있습니다. 노트를 연결한 노드를 펼치면 그 노트의 내용이 보입니다. 제목 앞 아이콘을 누르거나 `Ctrl + E`로 펼치고, `Esc`로 접습니다. `Ctrl + Shift + E`는 한꺼번에 펼치고 접습니다. 연결된 노트의 내용을 더블 클릭하면 원래 노트가 열립니다.

### 맵 전체를 글처럼 보기 (스크리브닝 보기)

흩어진 노드와 메모를 위에서 아래로 이어지는 글로 보여 줍니다. 전체 흐름을 읽으면서 바로 고치고, 노드를 추가하거나 순서를 바꿀 수 있습니다.

### 한 편의 글로 완성하기 (Full note)

마인드맵과 메모, 연결된 노트를 하나의 노트로 합칩니다. 맵의 단계가 제목 수준이 되어, 개요가 그대로 글의 뼈대가 됩니다.

### 캔버스와 노트에서 마인드맵 보기

마인드맵 파일을 캔버스로 끌어다 놓거나, 노트에 `![[이름.mindmap]]`을 쓰면 맵이 그림처럼 나타납니다. 보기 전용이며, 원본을 고치면 함께 바뀝니다.

### 스크리브너와 개요 주고받기 (OPML)

스크리브너를 비롯한 아웃라이너의 개요를 마인드맵으로 가져오고, 마인드맵을 다시 내보낼 수 있습니다. 가져올 때 문서 본문을 연결 노트로 만들 수도 있습니다.

### 노드에 색 입히기

노드를 오른쪽 클릭해 색을 고르면 중요한 노드가 눈에 띕니다.

### 아이패드에서 더 편하게

두 손가락으로 맵을 확대하고 움직이며, 제목을 두 번 탭해 고칩니다. 글을 쓰는 동안 맵이 키보드 위에 그대로 보이고, 메뉴에 실행 취소와 다시 실행 버튼이 있습니다.

## 기본 기능

- **마인드맵 편집** — 노드 만들기, 접기, 순서 바꾸기, 여러 개 선택, 실행 취소와 다시 실행
- **두 가지 모양** — 오른쪽으로 뻗는 목록형과 좌우로 퍼지는 방사형
- **노트 연동** — 이미 있는 노트를 노드에 연결하거나, 노드를 새 노트로 만들기
- **마크다운** — 노트의 목록을 마인드맵으로 바꾸고, 마인드맵을 목록으로 내보내기
- **키보드** — 손을 떼지 않고 편집하고, 단축키는 설정에서 변경
- **마우스와 태블릿** — 끌어서 옮기기, 오른쪽 클릭 메뉴. 태블릿에서는 길게 눌러 메뉴 열기, 두 번 탭해 고치기, 두 손가락으로 확대·축소하기

## 기본 단축키

맥에서는 `Ctrl` 대신 `Cmd`도 쓸 수 있습니다.

| 기능           | 단축키                         |
| ------------ | --------------------------- |
| 자식 노드 생성     | `Tab`                       |
| 형제 노드 생성     | `Enter`                     |
| 노드 텍스트 편집    | `Shift + Enter`             |
| 노드 삭제        | `Delete`                    |
| 노트 검색 및 연결   | `Shift + Ctrl + Enter`      |
| 노드에서 새 노트 생성 | `Ctrl + Shift + N`          |
| 연결된 노트 열기    | `Ctrl + Shift + L` 또는 더블 클릭 |
| 노드 간 이동      | 방향키                         |
| 노드 위치 재정렬    | `Shift + 방향키`               |
| 메모 열기 / 닫기   | `Ctrl + E`, 닫기는 `Esc`도 가능 |
| 메모 전체 보기 / 숨기기 | `Ctrl + Shift + E`     |
| 실행 취소 / 다시 실행 | `Ctrl + Z` / `Ctrl + Shift + Z` |


## 설치

### 커뮤니티 플러그인

설정 → 커뮤니티 플러그인에서 **Simple Mindmap** 검색.

### 수동 설치

1. [최신 릴리즈](https://github.com/Creative781/obsimap/releases)에서 `main.js`, `manifest.json`, `styles.css` 다운로드
2. 보관함 `.obsidian/plugins/obsimap` 폴더 생성 후 파일 복사
3. 설정에서 플러그인 활성화

### 베타 (BRAT)

1. [BRAT](https://github.com/TfTHacker/obsidian42-brat) 설치
2. Plugins → BRAT → Add Beta plugin
3. URL: `https://github.com/Creative781/obsimap`

## 라이선스

MIT

## 소통

- **유튜브**: [Creative781](https://www.youtube.com/@creative781)
- **블로그**: [Creative781 블로그](https://creative781.cafe24.com/)

## 후원

- **바이미커피**: [개발자 후원하기](https://www.buymeacoffee.com/creative781)

## 업데이트 히스토리

여러분의 후원이 업데이트를 더 빠르게 하는 데 도움이 됩니다.

- ☑ **아이패드에서 더 편하게** (1.5.2, 2026-12-27)
  - **두 손가락으로 확대** — 두 손가락으로 맵을 확대하고 움직입니다. 펼친 메모 위에서도 됩니다. 맵을 옆으로 밀 때 사이드바가 열리지 않습니다.
  - **화면 키보드로 글쓰기** — 쓰고 있는 메모가 키보드 위에 계속 보이고, 글을 탭하면 바로 그 자리에 커서가 놓입니다.
  - **실행 취소와 다시 실행 버튼** — 메뉴에 버튼이 있어 키보드 없이도 되돌릴 수 있습니다.
  - **스크리브닝 보기에서 순서 바꾸기** — 제목을 잠깐 누르고 있다가 끌어서 옮깁니다.
  - **누르기 쉬운 화면** — 아이콘과 버튼의 터치 영역을 넓혔고, 두 번 탭하기가 안정적입니다. 줄여진 제목을 탭하면 전체가 보입니다.
- ☑ **더 단순해진 노드** (1.5.0, 2026-12-23)
  - **노드마다 아이콘 하나** — 제목 앞 아이콘으로 내용을 펼치고 접습니다. 연결된 노트는 문서 모양, 메모는 줄 모양입니다. 노드 가장자리에 있던 동그란 버튼은 없앴습니다.
  - **`Esc`로 닫기** — 내용을 읽거나 쓰다가 `Esc`를 누르면 접힌 노드로 돌아갑니다.
  - **연결된 노트 열기** — 연결된 노트의 내용을 더블 클릭하거나 제목 뒤 아이콘을 누르면 원래 노트가 열립니다.
  - **노드 이름 넣기** — 입력창이 노드와 같은 모양과 글자 크기로 보이고, 글자를 넣는 만큼 늘어납니다.
  - **알아보기 쉬운 메뉴 아이콘** — 메모 전체 버튼이 펼칠 차례인지 접을 차례인지 보여 줍니다.
- ☑ **글쓰기 기능** (1.3.0, 2026-12-23)
  - **노드 메모** — 노드를 카드로 펼쳐 마크다운으로 긴 글을 쓸 수 있습니다. 노트를 연결한 노드는 그 노트의 내용을 보여 줍니다. 카드 크기는 설정에서 바꿉니다.
  - **스크리브닝 보기** — 맵 전체를 위에서 아래로 이어지는 글로 보면서 바로 고칠 수 있습니다. 노드의 단계는 들여쓰기와 연결선으로 구분되고, 방사형 맵은 왼쪽과 오른쪽이 두 편의 글로 나란히 보입니다.
  - **한 편의 글로 합치는 Full note** — 노드가 단계에 맞는 제목이 되고, 그 아래에 메모와 연결된 노트의 내용이 이어집니다.
  - **캔버스와 노트 미리보기** — 캔버스 카드와 노트 안에 맵이 그림처럼 나타납니다. 원본을 고치면 함께 바뀌고, 클릭하면 원본이 열립니다. 캔버스에서는 카드를 먼저 더블클릭하세요. 업데이트한 뒤 맵이 보이지 않으면 캔버스를 닫았다가 다시 여세요.
  - **노드 색** — 오른쪽 클릭 메뉴에서 여덟 가지 색 중 하나를 고릅니다. 여러 노드를 선택해 한 번에 바꿀 수도 있습니다.
  - **정리된 메뉴** — 가져오기와 내보내기를 버튼 하나씩으로 묶었고, 메뉴를 끌어서 원하는 자리로 옮길 수 있습니다.
- ☑ **OPML과 안정성** (2026-12-22) — OPML 가져오기·내보내기, 다시 실행, 파일과 링크 보호 강화, 글자에 맞는 노드 폭, 큰 맵 속도 개선.
- ☑ **커뮤니티 리뷰 대응** (2026-07-19) — 정적 스타일을 CSS 클래스로 분리, 타이머/타입 정리, 설정 검색용 declarative API 추가.
- ☑ **사이드바 잔상 수정** (2026-07-18) — 맵 뷰를 클리핑해 노드·선택 glow가 옆 패널에 비치지 않도록 수정.
- ☑ **방사형 마인드맵** (2026-07-18) — 설정에서 목록형·방사형을 고를 수 있고, 중심 주제 기준으로 왼쪽·오른쪽에 노드를 배치합니다.
