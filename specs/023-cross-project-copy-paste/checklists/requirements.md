# Specification Quality Checklist: Cross-Project Copy And Paste

**Purpose**: Validate specification completeness before planning  
**Created**: 2026-07-20  
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] User value and editing workflows are described independently of implementation details.
- [x] Browser, clipboard, project storage, performance, and Phoenix context are explicit.
- [x] Timeline bars and Pool resources are separated into independently testable stories.
- [x] Assumptions distinguish project Pool resources from arbitrary host filesystem files.

## Requirement Completeness

- [x] Cross-tab and cross-project lifetime behavior is specified.
- [x] Complete bar properties, new destination ids, and relative placement are specified.
- [x] Timeline time/layer target selection and visual feedback are specified.
- [x] Missing target, overlap, and invalid placement behavior are specified.
- [x] Recursive Pool hierarchy, bytes, metadata, destinations, and conflicts are specified.
- [x] Context routing for Timeline, Resources, and text editors is specified.
- [x] Atomic Undo, repeated Paste, disconnected behavior, and Phoenix failure are specified.
- [x] Payload versioning, validation, permissions, malformed data, and size safety are specified.
- [x] Cross-window Pool Cut uses destination-first acknowledgement semantics; automatic script dependency collection remains explicitly out of scope.
- [x] Cross-editor drag is explicitly copy-only while same-editor drag remains a move.
- [x] Cross-editor destinations, source preservation, atomic conflicts, Undo, editable path drops, and Phoenix reconciliation are specified.
- [x] Edit-menu Copy/Cut/Paste between two windows, failure ordering, token scope, and independent Undo are specified.

## Testability

- [x] Every user story has an independent test.
- [x] Acceptance scenarios use observable Given/When/Then outcomes.
- [x] Success criteria are measurable.
- [x] Edge cases cover tab closure, collisions, stale targets, malformed payloads, large binaries, and disconnects.
- [x] Edge cases cover stripped cross-window drag data, active source changes, and both editors opening the same project file.

## Constitution Alignment

- [x] Static browser-only deployment is preserved.
- [x] Local paste remains responsive and Phoenix-independent.
- [x] File System Access assumptions and scope are stated.
- [x] Existing local-engine contracts and degraded behavior are reused.
- [x] No new backend, schema, or Phoenix endpoint is required.

## Notes

- The original feature and cross-editor drag implementation are complete.
- Dedicated automated validation of drag-and-drop across two visible browser windows remains tracked by T048/T026.
