# Feature Specification: File Browser Clipboard

**Feature Branch**: `016-file-browser-clipboard`  
**Created**: 2026-07-15  
**Status**: Implemented; dedicated cross-editor browser regression pending
**Reopened**: 2026-08-22 for cross-window Edit-menu Copy/Cut/Paste
**Input**: Context-aware Cut, Copy, Paste, drag paths, and Pool-root destinations in Cacablu.

## Runtime Context

**Browser Surface**: Pool file browsers in one or more open Cacablu editor instances, Edit menu, Monaco editors, and external file drop targets.
**Local Engine Dependency**: Optional; enabled asset mutations synchronize through existing Phoenix asset operations.  
**Static Deployment Impact**: Browser-only; uses DOM clipboard/drag APIs and the loaded SQLite session.  
**Real-Time Sensitivity**: Selection, pending-cut feedback, and paste validation must be immediate.  
**File System Access Requirement**: Required for project open/save and external file import; clipboard and cross-editor drag operations remain database-backed.

## User Scenarios & Testing

### User Story 1 - Copy Or Move Pool Items (Priority: P1)

Users can select one or more files/folders, Cut or Copy them, and Paste into a folder or the explicit Pool root without corrupting hierarchy or contents.

**Independent Test**: Copy and cut files and folders to nested and root destinations, then verify data, ids for moves, enabled state, conflicts, opacity, and Undo.

**Acceptance Scenarios**:

1. **Given** selected Pool roots, **When** Copy then Paste targets a folder, **Then** Cacablu recursively creates independent copies and preserves source items.
2. **Given** selected Pool roots, **When** Cut is invoked, **Then** their rows remain at 50% opacity until Paste, invalidation, or clipboard replacement.
3. **Given** a pending Cut, **When** Paste succeeds, **Then** the same ids move to the exact destination and pending-cut state is consumed.
4. **Given** a stale source, conflict, self/descendant destination, or multiple destinations, **When** Paste is attempted, **Then** no partial mutation occurs.
5. **Given** a copied file is pasted back into its own source folder, **When** an equal sibling name already exists, **Then** Cacablu creates a copy named `<stem>-1<extension>` or the first higher free numeric suffix instead of rejecting the Paste.
6. **Given** several same-folder copies are pasted in sequence, **When** prior numbered copies already exist, **Then** every Paste remains reusable and allocates the next available collision-free name without overwriting any sibling.

### User Story 2 - Use Pool Paths In Text Editors (Priority: P1)

Users can paste or drag selected Pool assets into text editors as normalized `/pool/...` paths.

**Independent Test**: Copy and drag Pool files into section and GLSL Monaco editors and verify exact inserted text.

**Acceptance Scenarios**:

1. **Given** one or more copied Pool roots, **When** the user pastes into a text field or Monaco, **Then** one normalized `/pool/...` path per line is inserted.
2. **Given** a Pool file drag, **When** it is dropped into a code editor, **Then** its `/pool/...` path is inserted without moving the project asset.

### User Story 3 - Target The Pool Root (Priority: P2)

Users can paste internal items or drop external files directly into the Pool root.

**Independent Test**: Paste and drop files on the explicit root row and verify parent id `0` and normalized paths.

**Acceptance Scenarios**:

1. **Given** no same-name item exists in the destination, **When** an external file is dropped, **Then** Cacablu imports it normally.
2. **Given** a same-name file already exists in the destination, **When** an external file is dropped, **Then** Cacablu shows a replacement confirmation before reading or mutating the project file.
3. **Given** replacement is cancelled, **When** the dialog closes, **Then** the existing file, dirty state, Phoenix state, and referencing bars remain unchanged.
4. **Given** replacement is confirmed, **When** the import completes, **Then** Cacablu updates the existing file content while preserving its id, path, parent, and enabled state.
5. **Given** a same-name folder exists, **When** an external file is dropped, **Then** Cacablu reports the non-replaceable conflict and performs no mutation.
6. **Given** an internal Pool drag previously ended without a delivered
   `dragend`, **When** an operating-system file is dropped on any Pool folder,
   **Then** the external file is imported into that exact folder and no stale
   internal item is moved.

### User Story 4 - Move Selected Pool Items By Dragging (Priority: P1)

Users can drag files or folders inside the Pool and move the complete canonical selection to an exact folder or root destination as one reversible operation.

**Independent Test**: Select multiple files, drag one selected file into another folder, then drag a folder with descendants onto content inside a destination folder; verify exact hierarchy, selection, Undo, validation, and Phoenix reconciliation.

**Acceptance Scenarios**:

1. **Given** multiple canonical Pool roots are selected, **When** the user drags any selected root to a valid destination, **Then** every selected root moves together and remains selected after the move.
2. **Given** an unselected file or folder is dragged, **When** the drag begins, **Then** only that item is moved.
3. **Given** a folder with descendants is dragged, **When** it is dropped on another valid folder, **Then** the folder and its complete subtree move without changing their ids or contents.
4. **Given** a folder is expanded, **When** the user drops on its row, a contained file, or empty space within its rendered interior, **Then** that folder is the exact destination.
5. **Given** a conflict, stale source, self destination, or descendant destination, **When** a batch drag is dropped, **Then** the complete operation is rejected with no partial mutation.
6. **Given** a batch drag succeeds, **When** the user invokes Undo, **Then** all moved roots return to their original parents in one action and enabled Phoenix paths are reconciled.
7. **Given** enough expanded Pool items to cover the complete File System panel, **When** a Dockview panel tab is dragged to its lower edge, **Then** File System ignores the unrelated drag and Dockview offers and completes the below-panel docking operation.

### User Story 5 - Copy Pool Items Between Open Editors By Dragging (Priority: P1)

Users can drag files or folders from the Pool panel of one open Cacablu editor into the Pool panel of another editor, creating independent destination copies without modifying the source project.

**Independent Test**: Place two Cacablu windows side by side, drag a file, multiple selected roots, and a nested folder from project A into root and folder destinations in project B, then verify source preservation, complete destination data, new ids, conflicts, Undo, and Phoenix reconciliation.

**Acceptance Scenarios**:

1. **Given** two Cacablu editors are open, **When** a selected Pool file is dragged from editor A to a valid destination in editor B, **Then** editor B creates an independent copy with a new destination id and editor A remains unchanged.
2. **Given** multiple canonical roots are selected in editor A, **When** any selected root is dragged to editor B, **Then** all canonical roots and complete descendant subtrees are copied exactly once as one batch.
3. **Given** a cross-editor drag targets the explicit Pool root, a folder row, a file inside a folder, or visible whitespace within an expanded folder, **When** the drop occurs, **Then** Cacablu resolves the exact root or containing folder destination.
4. **Given** the cross-editor payload is malformed, stripped, stale, unsupported, too large, or conflicts with a destination sibling name, **When** it is dropped, **Then** neither project is modified and no destination Undo entry is created.
5. **Given** a cross-editor drop succeeds, **When** Undo is invoked in editor B, **Then** the complete copied batch is removed without changing editor A.
6. **Given** a Pool item is dropped into Monaco or another editable text target in either editor, **When** the target accepts the drop, **Then** only normalized `/pool/...` path text is inserted and no resource mutation occurs.

### User Story 6 - Copy Or Cut Pool Items Between Open Editors With Edit Menus (Priority: P1)

Users can use `Edit > Copy`, `Edit > Cut`, and `Edit > Paste` between two open Cacablu windows backed by different project files.

**Independent Test**: Open two projects in separate pages, create uniquely named source folders, exercise both menu sequences, and verify destination creation, Copy source preservation, Cut source removal after destination commit, and Undo in the affected editor.

**Acceptance Scenarios**:

1. **Given** a Pool subtree selected in editor A, **When** `Edit > Copy` is followed by `Edit > Paste` at a destination in editor B, **Then** B creates an independent recursive copy and A remains unchanged.
2. **Given** a Pool subtree selected in editor A, **When** `Edit > Cut` is followed by `Edit > Paste` in editor B while A remains open, **Then** B commits the copy first and A subsequently removes its original subtree.
3. **Given** a Cut destination conflict or invalid payload, **When** Paste fails, **Then** neither editor is partially changed and A retains the pending Cut.
4. **Given** a completed cross-window Cut, **When** Undo is invoked in A, **Then** A restores the complete original subtree in one action; destination Undo independently removes the destination batch.

## Requirements

### Functional Requirements

- **FR-001**: Clipboard routing MUST preserve native behavior in text-editing targets and use Pool commands when Resources is active.
- **FR-002**: Pool selection MUST support single and multiple canonical roots.
- **FR-003**: Copy and Cut MUST publish normalized `/pool/...` text to the system clipboard.
- **FR-004**: Cut roots MUST remain visibly pending at 50% opacity until consumed or invalidated.
- **FR-005**: Copy/Paste MUST recursively duplicate file bytes, metadata, hierarchy, and enabled state.
- **FR-006**: Cut/Paste MUST move existing ids and preserve descendants.
- **FR-007**: Folder and Pool-root destinations MUST be supported for Paste and drag/drop.
- **FR-008**: Invalid, stale, conflicting, self, or descendant operations MUST be rejected atomically.
- **FR-009**: Successful enabled-asset changes MUST use existing scoped Phoenix reconciliation.
- **FR-010**: Copy/Paste and Cut/Paste MUST participate in application Undo without rewinding external clipboard ownership.
- **FR-011**: Native operating-system file export MAY remain unavailable in a browser-only runtime; internal paste and text paths are mandatory.
- **FR-012**: The feature MUST preserve static deployment and add no Phoenix C++ or database-schema dependency.
- **FR-013**: Starting an internal drag on a selected Pool item MUST carry every canonical selected root; starting it on an unselected item MUST carry only that item.
- **FR-014**: Both file and folder rows MUST be draggable, and moving a folder MUST preserve its complete descendant hierarchy, ids, bytes, metadata, and enabled state.
- **FR-015**: A destination folder MUST accept internal drops on its row, on contained files, and on visible whitespace inside its expanded rendered area; the explicit Pool root MUST continue to target the root.
- **FR-016**: Internal drag moves MUST use one atomic database operation, preserve the moved batch as the current selection, and create one Undo entry that restores every original parent.
- **FR-017**: Successful internal drag moves MUST reconcile every affected enabled asset path with Phoenix only after the local batch commit succeeds.
- **FR-018**: External file import MUST detect same-destination file and folder name conflicts case-insensitively before mutation.
- **FR-019**: A same-name file MUST require an explicit Replace confirmation; cancellation MUST be side-effect free.
- **FR-020**: Confirmed replacement MUST update the existing database file content and metadata without changing its id, path, parent, name, or enabled state.
- **FR-021**: A folder conflict MUST be reported and MUST NOT be converted, deleted, or replaced by the imported file.
- **FR-022**: A drop whose data transfer advertises operating-system files MUST
  take precedence over cached internal Pool drag payloads.
- **FR-023**: Internal drag state and visual drag classes MUST be cleared after
  every handled drop and by document-level drag termination, without relying on
  the original dragged row remaining mounted.
- **FR-024**: Pool drag start MUST publish a self-contained, versioned recursive resource snapshot plus source-editor and source-session identities in browser drag data.
- **FR-025**: A drag MUST retain atomic move semantics and original ids only when both source-editor and source-session identities match the active destination session; every other drag MUST use copy semantics and allocate destination-owned ids.
- **FR-026**: Cross-editor drag MUST preserve canonical roots, complete folder hierarchy, file bytes, metadata, formats, enabled state, and normalized paths without requiring live access to source-editor memory during drop.
- **FR-027**: Cross-editor copy destinations MUST include the explicit Pool root, folder rows, a target file's containing folder, and visible whitespace within an expanded folder.
- **FR-028**: Cross-editor drops MUST reuse bounded payload validation, case-insensitive conflict detection, safe path normalization, and one atomic destination transaction with no overwrite, merge, or automatic rename.
- **FR-029**: Successful cross-editor drops MUST create one destination Undo entry and reconcile enabled destination assets with Phoenix only after local commit; source Phoenix state MUST NOT be changed.
- **FR-030**: Missing, malformed, stripped, stale, unsupported, or conflicting cross-editor drag data MUST cause zero project mutations and a clear destination diagnostic.
- **FR-031**: Editable text targets MUST continue to receive normalized Pool path text and MUST NOT trigger same-editor move or cross-editor copy mutations.
- **FR-032**: Copying a file into the same folder in the same project MUST resolve its unavoidable name collision by inserting the lowest available `-N` suffix before the final extension, starting at `1`.
- **FR-033**: Same-folder automatic numbering MUST be case-insensitive for sibling conflicts, MUST reserve names across a multi-root batch, MUST preserve file bytes and metadata, and MUST NOT overwrite existing files or folders.
- **FR-034**: Automatic numbering applies only to same-project file copies returned to their source folder; moves, folders, imports, and cross-editor conflicts retain their existing validation and confirmation semantics.
- **FR-035**: Each Pool drag start MUST clear stale internal drag state before publishing the new payload, and failure to publish optional rich drag formats MUST NOT prevent the lightweight same-tab payload from supporting subsequent local drags.
- **FR-036**: Pool Copy and Cut invoked from the Edit menu MUST publish a self-contained rich clipboard payload that another open Cacablu editor can paste without access to source-session memory.
- **FR-037**: Cross-window Copy MUST preserve source rows; cross-window Cut MUST commit destination-owned copies before a matching live origin removes its pending source roots.
- **FR-038**: A cross-window Cut acknowledgement MUST be one-time, scoped to an origin-editor identity and token, ignored by other sessions, and omitted on every failed destination Paste.
- **FR-039**: Cross-window menu transfers MUST preserve canonical roots, folder hierarchy, bytes, metadata, formats, enabled state, destination conflict validation, and destination-only ids.
- **FR-040**: Completed cross-window Cut MUST produce independent destination and source Undo entries; no failure path may delete source data before destination commit.
- **FR-041**: File System drop handlers MUST call `preventDefault()` only for advertised Pool-resource or operating-system file transfers; unrelated drags, including Dockview panel tabs, MUST remain available to the workspace docking system even when resource rows cover the whole panel.

## Success Criteria

- **SC-001**: Automated browser tests pass for keyboard/menu Copy, Cut, Paste, pending opacity, root destinations, editor paste, and editor drop.
- **SC-002**: Invalid destinations produce zero partial project mutations.
- **SC-003**: Typecheck, lint, tests, and production build pass.
- **SC-004**: Edge Playwright verifies multi-file drag, preserved selection, folder-subtree drag, inner-folder drop targets, and single-step Undo.
- **SC-005**: Native Selenium Edge validation against an actual SQLite project confirms that a folder can be moved into another folder by pointer drag.
- **SC-006**: Edge browser validation confirms both Cancel and Replace paths for a duplicate external file and proves replacement preserves file identity.
- **SC-007**: Browser regression primes a stale internal drag, drops distinct
  external GLSL files into two Pool folders, and proves both files are imported
  while the stale internal file remains in its original parent.
- **SC-008**: Browser validation using two visible Cacablu editor windows confirms that file, multi-root, and nested-folder drags preserve 100% of destination hierarchy, bytes, metadata, formats, and enabled state with new ids while leaving the source unchanged.
- **SC-009**: Invalid and conflicting cross-editor drops create zero destination entities, zero source changes, and zero Undo entries; one destination Undo removes every entity from a successful dropped batch.
- **SC-010**: Unit tests prove `pepe.jpg` copied repeatedly into its own folder becomes `pepe-1.jpg`, then the next free numbered name, with original and prior copies unchanged.
- **SC-011**: Browser automation performs more than one internal drag/drop in the same mounted Resources panel and confirms every gesture uses the new source payload rather than stale drag state.
- **SC-012**: A two-page Playwright regression uses the Edit menus to verify cross-project Copy/Paste and Cut/Paste, including source preservation/removal ordering and Undo.

## Assumptions

- Clipboard file-list export to Explorer/Desktop requires a future native host and is outside the guaranteed browser contract.
- A drag between different Cacablu editor instances is always copy-only, even if both instances opened the same underlying project file.
- Cross-editor drag support targets browser tabs/windows that can be displayed simultaneously and whose browser drag policy preserves Cacablu's structured drag data.
