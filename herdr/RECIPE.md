# herchestra

A silver-haired conductor stands between the strings and brass in the Herdr sidebar. Look at the baton to see when an agent needs you. Click the stage to go there.

![herchestra](preview.png)

## What you see

- The 268 px navy sidebar has a 46 px search and controls row, resizable Spaces and Agents lists, a 108 px stage panel and a 32 px footer.
- Four musicians sit between red curtains. The conductor stands on a gold podium. The stage is 240 × 72 px at the default width. Hover for the Korean status and count.
- Session icons show a violin for Claude Code, a trumpet for Codex, a cello for OpenCode and a snare drum for shells. Existing custom icons take precedence.
- The stage background fades from #1a2240 to #0b0f1c at 155°. On the right, a 46 px tab bar tops the terminals. Each pane has a 12 px corner radius and a 2 px border (#2c3553) that turns gold (#d9a441) on focus. Hover over a pane to reveal its 32 px header. The header keeps its own navy background: Herdr ignores `program_background` on panes with a `radius`, so the layout keeps the radius and leaves that option out. Files and Changes share a collapsible 368 px panel.
- The terminal is midnight blue (#0e1322) with ivory text (#ebe4d1) and a gold cursor (#d9a441). Chrome is #161c2e, popovers #1e2640, hover #242d4a and dividers and selection #2c3553. Keep the person's terminal and interface fonts.

## How it behaves

Read all agents in this window, including helpers. Show the first matching row and count only agents in that state.

| State | On stage | Tooltip |
| --- | --- | --- |
| Blocked | Face the audience and hold the baton still under a red fermata. | 페르마타 · N명 확인 필요 |
| Working | Alternate raised baton and downbeat over 880 ms. | 연주 중 · N |
| Done, unseen | Bow under green and gold sparkles. | 피날레 · N |
| Idle or empty | Sit on a stool under an eighth rest. | 쉼표 |

Hover highlights a clickable stage. Click to focus the first blocked agent or peek at a blocked worker without a pane. If nobody is blocked, click to focus the first unseen completion, even while another agent is working. With neither target, clicking does nothing. Viewing a completion clears it.

The sidebar button folds to a rail or hides the sidebar according to Settings. Drag the sidebar edge to resize. Ctrl-Shift-L cycles layouts.

Agent notifications show a 32 px conductor and “페르마타 — 확인이 필요해요” or “피날레 — 연주를 마쳤어요”, with the agent name and details below. Click to run the notification action and dismiss it. Other messages keep their text, icons and actions, including the machine login Copy button.

## Built from

- Start with Herdr's `main` layout. Save it as `layouts/herchestra.json`, with root `theme` set to `herchestra`, `toast` to `herchestra-toast` and `preview` to `mods/herchestra-conductor/preview.svg`. Keep the pane gap, sidebar button, space mark and helper options.
- Keep the root row's two columns. In `sidebar`, use `sheet-side` with `part` values `top`, `spaces`, `agents` and `foot`. Insert the fixed-height `herchestra-conductor` block after `sidebar-lists` and before the footer. It needs no props.
- Keep `work` with `sheet-tabs`, the margins and `sheet` row. Use the active tab with `sheet-pane` headers and the hidden panel stack with `files` and `changes` in bare mode.
- Put the palette and 16 ANSI colors in `themes/herchestra.json`. Use #d9a441 for working, #e2665b for blocked, #79b791 for done, #6c7088 for idle and unknown, and #a39c8a for muted text.
- Give both mods `"place": "none"`. Read `agents()`, `terminals()` and `theme()` in the conductor. Measure the block with `on_size_change` and account for `settings().zoom`. Use `agent.focus` for listed agents and `terminal.peek` for workers without panes. Use a native opacity loop between two SVG poses.
- Adapt Herdr's `toast` mod. Read `props()` for title, body, level, icon, fitHeight, action and overlay. Use `theme()` for colors, `run()` for the supplied action, `closeOverlay()` to dismiss and the clipboard callback for login commands. Leave timeout handling to Herdr.
- Draw 16 × 16 poses and a 60 × 18 stage as character grids. From the repository root, run `node herdr/art/make-art.mjs` to regenerate the SVGs and Settings thumbnail. Both mods use local full-color images and run no external programs.
- Generate 16 × 16 instruments in `icons/herchestra/`. Install them in `herchestra-icons/` in the Herdr home. Use `herchestra theme on` to register them in `programs.json` under `claude`, `codex`, `opencode` and `shell`. Set `tint` to false for the two monochrome defaults (OpenCode and shell) unless already set.

## Watch out

- Keep the sidebar id and 44–480 px limits. Below 160 px, show only the conductor. Use whole pixel multiples and `image()` to preserve colors. Keep the center 16 columns clear above the podium.
- Herdr changes a listed agent's `done` to `idle` when viewed. For each live terminal with a parent, skip it if its address is already in `agents()`. For the remaining workers, count `error` as blocked and `done` as idle. Their parent reports completion.
- Match Herdr's English title endings `needs you` and `finished` only when the navigation action targets a terminal in `agents()`. Other notifications may use the same words.
- The theme picker can override the layout palette. Korean tooltips require a font with Hangul glyphs. Keep the recipe screenshot separate from the installed Settings thumbnail.

## Done when

- Both mods pass Herdr's checker. All four JSON files parse and two art builds produce byte-identical SVGs.
- With a blocked, a working and a finished agent, the stage shows one blocked agent. After unblocking, the baton moves and a click still reaches the unseen completion.
- With only unseen completions, the conductor bows. After viewing them all, the conductor sits. Folding and expanding the sidebar keeps the figure visible.
- Both agent alerts jump to the right terminal. A regular success message keeps its title and the machine login button still copies the command.
- `herchestra theme status` reports the icons. After switching layouts manually, `herchestra theme off` removes only the unchanged icon settings it added and keeps the selected layout.
