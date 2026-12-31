# Tasks: Engine Recording Panel

**Input**: `specs/034-engine-recording-panel/` (spec.md, plan.md, contracts/)

## Phase 1: Protocol and logic

- [x] T001 Add recording commands and incoming messages in `src/ws/messages.ts`
- [x] T002 Publish them from `src/ws/connection.ts` with `subscribeRecording`
- [x] T003 Defaults and validation in `src/services/recording.ts`
- [x] T004 Controller with timeouts, disconnection and `whenIdle` in `src/services/recording-controller.ts`
- [x] T005 `resync()` in `src/services/project-sync-coordinator.ts`

## Phase 2: User stories 1-3 (panel)

- [x] T006 [US1] Panel in `src/panels/recording-panel.ts`, styles in `src/styles/app.css`
- [x] T007 [US1] Register in panel registry, default layout, menu and `src/app/shell.ts`
- [x] T008 [US3] Errors and warnings in the output box and Events
- [x] T009 Sync waits for the recording and resyncs after rejected changes

## Phase 3: Validation

- [x] T010 Unit tests in `tests/unit/`
- [x] T011 `npm run typecheck`, `npm test`, lint of changed files, `npm run build`
- [x] T012 Manual browser test against Phoenix: record MP4 and AVI, cancel, errors, reconnect
