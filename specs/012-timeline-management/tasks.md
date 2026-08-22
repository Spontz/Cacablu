# Tasks: Timeline Management

**Input**: Design documents from `/specs/012-timeline-management/`  
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Validation**: Manual visual validation requires a browser and optionally Phoenix in slave mode. Automated checks are `npm test`, `npm run typecheck`, and `npm run build`.

## Phase 1: Setup

- [ ] T001 Confirm existing timeline package capabilities in `packages/timeline/src/`
- [ ] T002 Confirm current `BARS` read/write paths in `src/db/`
- [ ] T003 Confirm current project section sync entry points in `src/services/project-section-sync.ts`

---

## Phase 2: Foundational

- [ ] T004 [P] Add project-session bar create/update/delete helper types
- [ ] T005 [P] Add timeline edit validation helpers for timing, duration, and layer
- [ ] T006 [P] Add tests for timeline edit validation
- [ ] T007 Implement SQLite `BARS` persistence helpers in `src/db/`
- [ ] T008 Add tests for bar create/update/delete persistence
- [x] T009 Extend app selection state to represent selected timeline bars
- [ ] T010 Add timeline sync event helper for Events panel entries

---

## Phase 3: User Story 1 - Load And Display Project Bars (Priority: P1)

**Goal**: Timeline opens empty without a project and renders real bars after project load.

**Independent Validation**: Open Timeline before and after loading a known project.

- [ ] T011 [US1] Ensure `src/panels/timeline-panel.ts` renders zero bars/layers without a project
- [ ] T012 [US1] Render project bars with stable ids, types, timing, and layers
- [ ] T013 [US1] Remove any remaining default placeholder layer/bar behavior
- [ ] T014 [US1] Add unit coverage for project bars to timeline state mapping
- [ ] T015 [US1] Manually validate empty and loaded timeline states

---

## Phase 4: User Story 2 - Select And Edit Timeline Bar Sections (Priority: P1)

**Goal**: Bar selection updates shared state and opens a right-side Bar Editor.

**Independent Validation**: Select a bar, edit script/blend fields in Bar Editor, apply, then clear selection.

- [x] T016 [US2] Implement bar click selection in `src/panels/timeline-panel.ts`
- [x] T017 [US2] Implement empty-space deselection
- [x] T018 [US2] Open/update Bar Editor for selected timeline bars
- [x] T019 [US2] Register Bar Editor in layout, panel registry, and Panels menu
- [x] T020 [US2] Implement Bar Type selector, Script Template selector, and Save Template control in `src/panels/section-editor-panel.ts`
- [x] T021 [US2] Implement script code field, Blend Source selector, Blend Destination selector, Blend Equation selector, and Apply persistence
- [ ] T022 [US2] Clear Bar Editor state after selected bar deletion
- [x] T023 [US2] Reopen/initialize Bar Editor on single-click, including repeated clicks on the same selected bar
- [x] T024 [US2] Present Blend Equation values as Add, Subtract, and Reverse subtract while storing Phoenix-compatible values
- [x] T025 [US2] Add View menu toggle for displaying bar ids in timeline labels
- [ ] T026 [US2] Manually validate selection and Bar Editor behavior
- [x] T026a [US2] Ensure Monaco overflow widgets in Bar Editor render above the timeline and dock panels using fixed/body-hosted overflow widgets

---

## Phase 5: User Story 3 - Edit Bars From Timeline (Priority: P1)

**Goal**: Create, move, resize, layer-change, and delete bars from Timeline.

**Independent Validation**: Edit a copied project, save, reopen, and confirm persisted bars.

- [ ] T027 [US3] Add a bar creation command or gesture
- [x] T028 [US3] Implement drag-to-move timing changes
- [x] T029 [US3] Implement drag-to-layer changes
- [ ] T030 [US3] Implement resize handles for start/end time changes
- [ ] T031 [US3] Implement selected bar deletion
- [x] T032 [US3] Persist committed move edits through the project session
- [x] T033 [US3] Reject or clamp invalid move edits before persistence, including same-layer overlap
- [x] T034 [US3] Add undo stack command for committed bar moves
- [ ] T035 [US3] Add tests for persisted create/move/resize/delete behavior
- [ ] T036 [US3] Manually validate save and reopen persistence

---

## Phase 6: User Story 4 - Sync Edited Bars To Phoenix (Priority: P2)

**Goal**: Debounced Phoenix section sync after committed local timeline edits.

**Independent Validation**: Edit bars with Phoenix connected and disconnected.

- [ ] T037 [US4] Add debounced timeline section sync scheduler
- [x] T038 [US4] Use single-section sync for committed bar move edits
- [ ] T039 [US4] Skip sync when Phoenix is disconnected without recording synthetic sync-failure Events
- [x] T040 [US4] Record Phoenix section sync errors as Events with bar ids when known
- [x] T041 [US4] Mark timeline bars with known section sync errors in red
- [x] T042 [US4] Ensure sync modal progress counters advance only for real processed units
- [ ] T043 [US4] Prevent sync loops from runtime state updates
- [ ] T044 [US4] Add tests for sync scheduling, disconnected behavior, and persistent section-error id state
- [ ] T045 [US4] Manually validate connected and disconnected edit sync flows

---

## Phase 7: User Story 5 - Preserve Transport Usability (Priority: P3)

**Goal**: Timeline transport remains understandable with or without Phoenix.

**Independent Validation**: Open Timeline while Phoenix is disconnected and connected.

- [ ] T046 [US5] Keep transport visible when Phoenix is disconnected
- [ ] T047 [US5] Disable or no-op Phoenix-only transport controls while disconnected
- [ ] T048 [US5] Keep playhead driven by Phoenix runtime state when connected
- [x] T049 [US5] Add playhead glow trail while playing and fade it on pause
- [ ] T050 [US5] Manually validate transport states

---

## Phase 8: Polish & Validation

- [ ] T051 Run `npm test`
- [ ] T052 Run `npm run typecheck`
- [ ] T053 Run `npm run build`
- [ ] T054 Run quickstart validation from `quickstart.md`
- [ ] T055 Verify Events panel reports timeline sync failures clearly with compact text sizing
- [ ] T056 Verify labels and controls do not overlap at high/low zoom

## Phase 8: Implicit Layer Surface

- [x] T057 Rename the former Bars top-level menu to Timeline while preserving its commands.
- [x] T058 Remove the unused New Layer command and shortcut.
- [x] T059 Allow bar creation on every visible empty timeline row through numeric layer assignment.
- [x] T060 Keep one full panel-height window of unused layers below the last occupied layer.
- [x] T061 Extend vertical scrolling and keep ruler-aligned time-grid lines visible on scrolled rows.
- [x] T062 Add browser regression coverage for empty-row creation, layer extension, and grid continuity.
- [x] T062A Verify Monaco suggest/menu popup z-order with Playwright against a real project and timeline layout

## Phase 9: Direct Manipulation And Bar Editor Refinements (2026-08-22)

- [x] T063 Toggle individual bars into and out of shared selection with Shift-click, including normalization to single or empty selection.
- [x] T064 Preserve Shift-drag as a layer-only gesture for single and multi-bar selections by locking every original start/end time.
- [x] T065 Select an ordinary dragged bar at gesture start and allow empty Timeline clicks to clear selection after pointer capture ends.
- [x] T066 Publish live move/group/resize placement previews to Bar Editor without persisting before pointer release.
- [x] T067 Add start/end resize handles with duration, bounds, overlap, Undo, and deferred Phoenix synchronization behavior.
- [x] T068 Make all non-editable Timeline text non-selectable so browser text selection cannot steal pointer gestures.
- [x] T069 Route Enter in single-line Bar Editor fields to Apply while retaining plain Enter as a Monaco newline and `Ctrl/Cmd+Enter` as Apply.
- [x] T070 Prevent Apply with an unchanged selection/session from disposing and recreating the Monaco text editor.
- [x] T071 Load canonical raw script templates directly and keep them usable when GitHub directory discovery fails, without adding a repository fallback.
- [x] T072 Add a real-browser regression for drag selection, live editor timing, Shift time lock, deselection, both resize edges, text selection, and Shift-click add/remove/clear.
- [x] T073 Run typecheck, changed-file lint, the focused browser regression, and the complete 240-test unit suite.
- [x] T074 Add unified draft snapshots for every single-bar script, input, select, template, and time-wheel mutation.
- [x] T075 Route Bar Editor `Ctrl/Cmd+Z` through chronological local history, preserve it across Apply, and reset it on bar/session change.
- [x] T076 Extend real-browser coverage with applied name, time, and script Undo plus history reset after selecting another bar.
- [x] T077 Auto-load the sole resolved Script Template after the user changes Bar Type, preserving the menu for zero or multiple options.
- [x] T078 Add unit coverage for sole, empty, and ambiguous template-option sets.
- [x] T079 Give a current single- or multi-section selection priority over stale marker selection for keyboard and menu deletion.
- [x] T080 Clear stale marker selection when Timeline section selection takes ownership and add focused unit coverage for the deletion guard.

## Dependencies & Execution Order

- Setup before Foundational
- Foundational before user stories
- US1 and US2 are required before US3
- US4 depends on committed edit flow from US3 and Bar Editor Apply behavior from US2
- US5 can proceed after US1 but should be validated after US4

## Parallel Opportunities

- T004, T005, T006 can run in parallel
- UI selection work and Inspector rendering can be split after selection state exists
- Sync scheduler tests can be prepared while Timeline edit UI is implemented
