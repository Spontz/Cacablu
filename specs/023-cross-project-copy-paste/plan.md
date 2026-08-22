# Implementation Plan: Cross-Project Copy And Paste

**Branch**: `023-cross-project-copy-paste` | **Date**: 2026-07-20 | **Spec**: [spec.md](./spec.md)  
**Input**: Feature specification from `/specs/023-cross-project-copy-paste/spec.md`

## Summary

Introduce a versioned, self-contained Cacablu transfer envelope that carries either complete Timeline bar snapshots or recursive Pool resource snapshots. Route native Copy/Paste by active context, support Pool Copy/Cut/Paste and drag-and-drop between simultaneously open editor instances, add an explicit selected Timeline layer paired with current time, and create destination content atomically with new ids. Every destination paste or cross-editor drop is one Undo action and synchronizes through existing Phoenix clients only after local commit; cross-window Cut uses a post-commit acknowledgement and a separate source Undo action.

## Technical Context

**Language/Version**: TypeScript 5.x targeting ES2022  
**Primary Dependencies**: Existing Vite app, `sql.js`, DOM Clipboard and DragEvent/DataTransfer APIs, Clipboard API fallback, shared Undo manager, Phoenix section/asset clients
**Storage**: Independent loaded SQLite `DbSession` per browser tab; no schema migration  
**Testing**: Vitest for serialization, validation, placement, atomic DB operations, Undo helpers, and sync routing; Playwright two-tab browser validation  
**Target Platform**: Chromium-class desktop browser supporting File System Access and user-initiated clipboard events  
**Project Type**: Browser-only static application with optional local Phoenix  
**Performance Goals**: Lane selection and local paste feedback within one interaction frame for normal projects; recursive payload validation before mutation; no synchronous Phoenix dependency  
**Constraints**: No backend, no source-session dependency for transferred data or destination commit, cross-editor drag remains copy-only, cross-window Cut requires a live origin for post-commit consumption, no automatic dependency inference, no overwrite/merge/auto-shift on conflicts
**Scale/Scope**: One copied batch at a time; typical demo bar groups and Pool subtrees; bounded clipboard payload decoding

## Constitution Check

- Static runtime preserved: PASS. Transfer uses browser clipboard formats and static application code.
- No-server path preserved: PASS. Tabs exchange no backend messages.
- Real-time behavior protected: PASS. Local selection/mutations are bounded; engine work is post-commit.
- File System Access compatibility addressed: PASS. Each project reuses its existing open/save handle.
- Local engine contract defined: PASS. [contracts/cross-project-paste.md](./contracts/cross-project-paste.md) documents existing API reuse and failure behavior.
- Maintainability preserved: PASS. Clipboard codec, bar placement, DB transactions, UI routing, and Phoenix sync have separate responsibilities.

## Project Structure

### Documentation

```text
specs/023-cross-project-copy-paste/
|-- spec.md
|-- plan.md
|-- research.md
|-- data-model.md
|-- quickstart.md
|-- tasks.md
|-- contracts/
|   `-- cross-project-paste.md
`-- checklists/
    `-- requirements.md
```

### Source Code

```text
src/
|-- app/
|   |-- shell.ts
|   `-- types.ts
|-- db/
|   `-- db-session.ts
|-- panels/
|   |-- timeline-panel.ts
|   `-- resources-panel.ts
|-- resources/
|   `-- asset-clipboard.ts
|-- services/
|   |-- cross-project-clipboard.ts
|   `-- timeline-bar-paste.ts
`-- state/
    `-- app-state.ts
tests/
`-- unit/
    |-- cross-project-clipboard.test.ts
    |-- timeline-bar-paste.test.ts
    `-- db-session.test.ts
scripts/
`-- playwright-cross-project-copy-paste-check.mjs
```

**Structure Decision**: The system clipboard codec is independent of UI panels. The shell owns context routing. Timeline owns the current-time/layer interaction and visual target. `DbSession` owns atomic row insertion. Resources reuses its existing subtree capture, destination resolution, Undo, and Phoenix reconciliation with decoded external roots.

## Implementation Approach

1. Encode a strict envelope with application id, schema version, kind, and payload. Write it to a custom MIME type and an HTML fallback while preserving useful `text/plain`.
2. Decode only bounded, well-shaped envelopes. Convert Pool binary data to/from base64 and normalize/validate all paths and declared byte lengths.
3. Handle trusted native `copy`/`paste` events globally outside editable targets; use `navigator.clipboard.read()` for menu Paste where supported.
4. Add `timelinePasteLayer` to shared app state, clear it on project change, and update it from simple empty-lane clicks. Current Timeline time remains the time coordinate.
5. Compute bar group placement from earliest source start and minimum source layer. Reject invalid/overlapping batches before one transactional insert.
6. Allocate destination ids in SQLite, select the pasted batch, register conflict-safe Undo, refresh Timeline once, and publish eligible sections through existing sync.
7. Let Resources accept decoded copy roots in addition to its same-tab in-memory clipboard. Preserve normal root/folder/file-parent destination rules and existing recursive atomic insert/Undo/sync behavior.
8. Validate source-tab independence, repeated Paste, mismatched context, corruption, large/binary data, collision rollback, and connected/disconnected behavior.
9. Publish the validated recursive Pool snapshot during drag start with per-page and per-session source ids; route only exact page/session matches to the existing move path and all other drops to the independent-copy path.
10. Validate the implemented codec and routing with focused unit tests, typecheck, and production build.
11. Add the remaining cross-editor browser regression for file, multi-root, and nested-folder drops across separate visible windows, including exact destinations, source preservation, atomic conflicts, stripped payloads, Undo, editable path drops, and Phoenix reconciliation.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |
