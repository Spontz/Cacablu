# Implementation Plan: Engine Recording Panel

**Branch**: `034-engine-recording-panel` | **Date**: 2026-12-31 | **Spec**: [spec.md](spec.md)

## Summary

A `Recording` panel sends the recording contract over the existing Phoenix WebSocket. The
recording state lives in an app level controller; the panel renders it.

## Technical Context

**Language/Version**: TypeScript 5, ES2022, Vite
**Primary Dependencies**: existing dockview shell; no new dependency
**Storage**: none (the engine writes the file)
**Testing**: Vitest for the pure logic and the controller; manual browser test with Phoenix
**Performance Goals**: handle status messages (at least 2 per second) without re-rendering fields

## Constitution Check

- Static runtime preserved: yes, browser only.
- No-server path preserved: yes, only the existing local engine connection.
- Real-time behavior protected: messages only update the progress and output elements.
- File System Access: not used by this feature.
- Local engine contract defined: `contracts/phoenix-recording.md`, including errors, timeouts and
  disconnection.
- Maintainability: protocol in `ws/`, state in `services/`, DOM in `panels/`.

## Project Structure

```text
src/
├── ws/messages.ts                 # recording commands and messages
├── ws/connection.ts               # subscribeRecording
├── services/recording.ts          # defaults, validation, file names (pure)
├── services/recording-controller.ts  # state, timeouts, whenIdle, resync flag
├── services/project-sync-coordinator.ts  # resync()
├── panels/recording-panel.ts      # UI
├── panels/panel-registry.ts
├── layout/default-layout.ts
├── layout/dockview-workspace.ts   # docked on the right, full height
├── menu/menu-actions.ts
├── menu/menu-icon.ts
├── app/shell.ts                   # wiring
└── styles/app.css
tests/unit/recording*.test.ts
```

**Structure Decision**: follow the existing module layout.
