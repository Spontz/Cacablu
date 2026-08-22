# Research: Cross-Project Copy And Paste

## Existing Clipboard Behavior

- Pool Copy stores recursive immutable `AssetClipboardNode` snapshots in one tab's `AssetClipboard`.
- Pool text paths are published through trusted native copy events for Monaco and other text destinations.
- Copy/Paste and Cut/Paste already allocate destination ids, reject conflicts atomically, support Undo, and reconcile Phoenix.
- Timeline has multi-bar selection, move collision checks, current-time state, and shared Undo, but no Copy/Paste or selected-layer state.
- App shell already routes Edit commands and protects text-editing targets.

## Decisions

### Self-contained browser clipboard

Use a versioned Cacablu JSON envelope in:

- `application/x-cacablu+json` when the browser preserves custom clipboard data.
- `text/html` with a Cacablu marker and base64-encoded envelope as a robust cross-tab fallback.
- `text/plain` for human/editor fallback (`/pool/...` paths for Pool payloads and a bar summary for Timeline payloads).

The destination never depends on a source session object, acknowledgement channel, or tab lifetime to decode and commit its copy. Cross-window Cut adds a post-commit `BroadcastChannel` acknowledgement only so a still-live matching origin can consume its pending Cut; losing that acknowledgement leaves a safe copy at both ends rather than risking source data loss.

### Strict decode before allocation

The codec checks application id, exact supported version, kind, field types, finite numbers, safe ids, normalized Pool paths, base64 shape, declared byte counts, and total encoded size before returning a payload.

### Context routing in the shell

Native events remain authoritative:

- Editable target: native behavior.
- Active Timeline: bars only.
- Active Resources: Pool only.
- Mismatched Cacablu payload: diagnostic and no mutation.

Menu Paste uses `navigator.clipboard.read()` because it has no native `ClipboardEvent.clipboardData`.

### Timeline anchor

A simple empty-lane click selects the numeric layer and updates current time. Ruler/transport changes update time without clearing the layer. Multi-bar placement aligns earliest start/minimum layer to the target and preserves all offsets.

### Atomic rejection rather than placement repair

Pasted bars are not shifted to find space. Any destination overlap or invalid computed coordinate rejects the batch. Pool sibling conflicts retain existing case-insensitive atomic rejection.

### Destination-first Cut between open projects

Every cross-tab Pool payload remains an immutable self-contained snapshot. Copy stops after destination commit. Cut also carries an origin-editor id and one-time token: after destination commit, the destination broadcasts that token and the live matching origin deletes its pending roots as a separate undoable local transaction. Destination failure sends no acknowledgement; origin loss or deletion failure leaves duplication, never data loss. This is intentionally not presented as an atomic distributed transaction.

## Alternatives Rejected

- **Only in-memory clipboard**: cannot cross tabs and fails after source closure.
- **BroadcastChannel/localStorage as the content transport**: not the system clipboard and unreliable for independent local-file origins/lifetime. BroadcastChannel is used only for the optional post-commit Cut acknowledgement.
- **Opaque text-only JSON**: breaks normalized path paste into editors.
- **Automatic bar dependency scanning**: scripts are free-form and dependency inference would be incomplete.
- **Preserve source database ids**: conflicts with destination ownership.
- **Auto-shift collisions**: makes the explicit time/layer target nondeterministic.
- **Full Phoenix replacement**: unnecessary blast radius; existing scoped operations suffice.
