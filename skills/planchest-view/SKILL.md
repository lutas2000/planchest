---
name: planchest-view
description: Browse a design repository with the Planchest Viewer, inspect HTML at different viewport sizes, read specifications, or export a static library snapshot. Use for exploring current design material; use planchest-diff to compare revisions.
---

# Browse a design library

The Viewer indexes the current files in a design repo and presents HTML previews, Markdown documents, images and adjacent specifications. It generates a snapshot; it does not edit the source or compare git refs.

To run the `planchest` CLI, use the first of these that runs: `planchest` on PATH; `node "${CLAUDE_PLUGIN_ROOT}/bin/planchest.js"` when that variable is set (Claude Code); `node ../../bin/planchest.js`, resolved from this skill file's directory, when the skill sits in a Planchest checkout. Below, `planchest` means whichever one worked. It needs Node 22.18 or newer: run `node --version` first, and if it is older, stop and tell the user to install a current Node from nodejs.org or with a version manager (nvm, fnm, Volta), rather than working around it. If none of the three runs, stop and tell the user to put Planchest's `bin/planchest.js` on PATH; do not look for the files some other way.


## Use

Run from the design repository:

```sh
planchest view .
```

The command writes `.planchest/viewer/` and serves it on loopback. Open the URL printed by the CLI. Use `--port <n>` for a different port. Keep the server running while the user inspects the library.

For export without starting a server:

```sh
planchest view . --build
planchest serve .planchest/viewer
```

`--out <dir>` selects a destination, relative to the current working directory. Existing nonempty destinations must be owned Viewer output; do not bypass the ownership check. Source/output overlap is rejected except under the source's `.planchest/` directory.

When running from a Planchest source checkout, build the tool with `npm install` and `npm run build` in that checkout if compiled Viewer assets are missing. An installed package already includes them. Do not add React, Tailwind or a build system to the inspected design repository.

## Inspect and report

- Search titles, paths, statuses and section names; use the status filter to include archived concepts. Select HTML for viewport preview or Markdown for reading. The details panel renders an adjacent `SPEC.md` when present.
- Viewport presets set the iframe's actual viewport dimensions. The defaults are Mobile, Small, Tablet and Desktop; a design repo can replace them with `viewer.viewports` in `planchest.json` at its root (see `planchest docs design-repo`). **Compare** shows the `viewer.compare` set (or every preset) side by side, and **Fill** gives the page the whole canvas. Fit and percentage zoom scale the presentation without changing the viewport. Verify responsiveness by changing the viewport, not just zoom.
- A page can describe its states as a state machine by posting `{type: "planchest:machine", states, transitions, presets, fields, state, context}` to its parent (see `planchest docs design-repo`). The toolbar then shows a Preset select and the current state, and Details shows the State panel: every state (click to jump), the events that can fire from here, the presets, the context as editable fields or JSON, and a history with Back. A tap inside the page is reported back as a step. All frames in Compare show the same snapshot. **Copy as preset** copies the current snapshot as preset JSON to paste into the page; the Viewer never writes it back itself.
- HTML runs in an isolated iframe. Origin storage and fetch-dependent prototypes may behave differently; use **Open original** to inspect these cases. A sandbox limitation alone is not evidence that the artifact is broken.
- Section names are indexed and displayed as metadata; the current Viewer does not isolate `data-page` sections or synchronize navigation between compared frames.
- Selection, viewport, zoom and the state machine's state and changed context (`state=`, `ctx=`) are stored in the URL hash. Share the URL on the same host; local loopback URLs are only usable on that machine.
- Rerun `view` after editing files: there is no watch/live refresh. Serve output over HTTP rather than opening `index.html` via `file://`.
- Static output includes, in every scope, the supported files inside its collections (`prototypes`, `concepts`, `flows`, `system`, `decisions`, `sources`, `assets`) and the Markdown and plain-text documents (`.md`, `.txt`) directly in the scope root. Scopes are the repo root, each `products/<name>/`, and each platform directory with its own `DESIGN.md` (such as `web/` or `products/<name>/web/`). Each entry records its scope, and the library can be filtered by scope. Images and media loose in a scope root are not included. It skips symlinks, hidden files, `node_modules`, a platform directory whose `DESIGN.md` is missing, a symlink or differently cased, and any other directory. It reads the working tree, not git, so uncommitted files in those places are exported too. Check that requested content is actually indexed and dependencies render.
- For before/after review, use `planchest-diff`; the library Viewer does not replace the Diff report or the `planchest-review` checklist.

Keep generated `.planchest/` output out of commits. Exporting locally does not authorize uploading or publishing it. Report the served URL or export directory and any limitations actually observed.
