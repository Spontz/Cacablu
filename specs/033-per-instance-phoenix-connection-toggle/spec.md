# Feature Specification: Per-Instance Phoenix Connection Toggle And Full Resync

**Feature Branch**: `033-per-instance-phoenix-connection-toggle`  
**Created**: 2026-08-22  
**Status**: Draft  
**Input**: User description: "Clicking the Phoenix connected button toggles that Cacablu instance between enabled and disabled. This allows several Cacablu instances to remain open while the user chooses which one connects to Phoenix. After re-enabling and connecting, the newly enabled instance must push everything to Phoenix."

## Runtime Context

**Browser Surface**: The complete Phoenix connection pill in the application top bar.  
**Local Engine Dependency**: Optional while disabled; Phoenix is required to complete re-enable synchronization.  
**Static Deployment Impact**: Browser-only interaction and connection orchestration using existing Phoenix APIs; no Cacablu backend is introduced.  
**Real-Time Sensitivity**: Disable and re-enable actions must take effect promptly, stale connection attempts must not win a race, and the UI must remain responsive during full synchronization.  
**Instance Scope**: Every running Cacablu browsing context owns its runtime enabled state. Changing one open instance must not live-toggle another open instance.  
**Relationship To Existing Specs**: This feature extends `030-phoenix-connectivity-preference`. It replaces the separate circular-checkbox interaction with the complete connection pill as the canonical toggle and strengthens re-enable behavior with mandatory full-project reconciliation.

## User Scenarios & Testing

### User Story 1 - Choose Which Cacablu Instance Owns Phoenix (Priority: P1)

As a user with multiple Cacablu instances open, I want to click each instance's
Phoenix connection pill to enable or disable it independently so that only the
instance I choose communicates with Phoenix.

**Why this priority**: Independent connection ownership is the purpose of the
feature and prevents an unintended editor instance from overwriting the engine.

**Independent Test**: Open two Cacablu instances, disable instance A, leave
instance B enabled, and verify that only B connects or sends Phoenix traffic;
then reverse their states and verify that only A communicates.

**Acceptance Scenarios**:

1. **Given** an instance has Phoenix connectivity enabled, **When** the user
   clicks anywhere on its connection pill, **Then** only that instance becomes
   disabled, closes or cancels its connection, cancels reconnection, and sends
   no new Phoenix-bound traffic.
2. **Given** instance A is disabled and instance B is enabled, **When** either
   instance changes state, **Then** the other already-running instance retains
   its current runtime state.
3. **Given** an instance is disabled, **When** Phoenix starts, stops, or
   restarts, **Then** that instance performs no automatic connection attempt.
4. **Given** the connection pill has keyboard focus, **When** the user presses
   `Enter` or `Space`, **Then** it toggles exactly as it does for a pointer
   click.
5. **Given** connectivity is disabled, **When** local project edits occur,
   **Then** the edits remain local and usable without Phoenix errors caused
   merely by the intentional disabled state.

---

### User Story 2 - Re-enable And Replace Phoenix State (Priority: P1)

As a user selecting a different Cacablu instance, I want re-enabling its
Phoenix connection to send the complete loaded project after the transport
connects so that Phoenix represents this instance rather than whichever
instance controlled it previously.

**Why this priority**: Connecting without an authoritative full sync could
leave Phoenix running assets, settings, or sections from another Cacablu
instance.

**Independent Test**: Load visibly different projects in two instances,
connect and synchronize A, disable A, enable B, and verify that Phoenix is
fully reconciled to B's Pool, settings, graphics configuration, sections, and
active loop only after B's connection succeeds.

**Acceptance Scenarios**:

1. **Given** a disabled instance has a project loaded, **When** the user clicks
   its pill to enable connectivity, **Then** it starts exactly one immediate
   Phoenix connection attempt.
2. **Given** re-enable has started, **When** the Phoenix transport reports a
   successful connection, **Then** Cacablu starts a full project
   synchronization even if that project was previously marked synchronized.
3. **Given** another Cacablu instance previously populated Phoenix, **When**
   the newly enabled instance completes synchronization, **Then** Phoenix's
   Cacablu-owned Pool snapshot, demo settings, graphics configuration, complete
   enabled-section set, and active loop state match the newly enabled
   instance's loaded project.
4. **Given** the project contains no enabled sections, **When** full sync runs,
   **Then** Cacablu still replaces Phoenix's section collection with the empty
   authoritative set so stale sections from another instance are removed.
5. **Given** no project is loaded, **When** the instance is re-enabled and
   connects, **Then** it reaches the normal connected state without inventing
   project data or failing the connection.
6. **Given** full synchronization succeeds, **When** the ready state is
   published, **Then** normal incremental Phoenix synchronization and runtime
   controls resume.

---

### User Story 3 - Understand Connection And Synchronization State (Priority: P2)

As a user, I want the pill to distinguish disabled, connecting, synchronizing,
ready, and failed states so that I know whether this Cacablu instance currently
owns an up-to-date Phoenix runtime.

**Why this priority**: A successful socket connection is not sufficient after
switching instances; the full project must also converge before the editor can
be considered ready.

**Independent Test**: Toggle a loaded instance from disabled to enabled while
artificially delaying and then failing full sync; verify the pill and Events
communicate each phase and never claim ready before convergence.

**Acceptance Scenarios**:

1. **Given** connectivity is disabled, **When** the pill renders, **Then** it
   exposes a neutral disabled state that is distinct from a transport error and
   does not use the connected animation.
2. **Given** the transport has connected but mandatory project sync is still
   running, **When** the pill renders, **Then** it communicates
   `Synchronizing` rather than the final ready/connected state.
3. **Given** full sync fails, **When** the failure is handled, **Then** Cacablu
   keeps the project locally intact, does not mark the instance synchronized,
   and records an actionable Events entry.
4. **Given** the pill is focused or read by assistive technology, **When** its
   state changes, **Then** its accessible pressed/enabled state and status text
   communicate the same state without relying only on color.

## Edge Cases

- Two instances are enabled simultaneously. No automatic ownership lease is
  introduced; both may communicate, and the last completed authoritative sync
  wins. The UI must make each instance's enabled state unambiguous.
- The user disables an instance while its socket is connecting or while full
  project synchronization is running. All cancellable work from that enable
  generation must be aborted and must not publish a later ready state.
- The user toggles off and on rapidly. Only the newest enable generation may
  own an active socket, reconnect timer, full sync, or ready transition.
- Phoenix becomes unavailable between transport connection and the first full
  sync request. The instance remains unsynchronized and follows normal
  reconnect behavior without treating partial work as success.
- A project is opened, reverted, or replaced during the mandatory full sync.
  The obsolete session's work must be cancelled; the current session remains
  pending and must be synchronized before ready.
- Local edits occur during full sync. They must not be lost or silently marked
  synchronized; the coordinator must include them or schedule reconciliation
  before publishing ready.
- A stale Pool file or section exists from a previously connected Cacablu
  instance. Full sync must reconcile authoritative Cacablu-owned state rather
  than only append currently missing entries.
- One component of full sync fails after earlier components succeeded. The
  operation remains incomplete and retryable; no rollback of local project
  data is required.
- The pill contains decorative status content. Clicking descendants must
  trigger exactly one toggle and must not create nested competing controls.

## Requirements

### Functional Requirements

- **FR-001**: The complete Phoenix connection pill MUST be one pointer- and
  keyboard-operable toggle; a separate embedded checkbox MUST NOT be required.
- **FR-002**: The pill MUST expose an accessible name, toggle state, current
  connection/synchronization status, and visible focus indication.
- **FR-003**: A pointer click on any non-disabled part of the pill and `Enter`
  or `Space` while focused MUST each cause exactly one state transition.
- **FR-004**: Every running Cacablu browsing context MUST retain an independent
  runtime connectivity state; a toggle MUST NOT live-mutate another open
  context's state.
- **FR-005**: Existing persisted-preference behavior from spec 030 MAY seed a
  newly loaded instance, but storage updates MUST NOT be used as a live
  cross-context connection command.
- **FR-006**: Disabling MUST close active or connecting Phoenix transport,
  cancel reconnect timers, stop preview negotiation and runtime traffic, abort
  cancellable HTTP synchronization, and invalidate the current sync generation.
- **FR-007**: Intentional disable-related close, abort, or error callbacks MUST
  NOT reconnect, mark an error, or restore a stale connected state.
- **FR-008**: While disabled, the instance MUST initiate zero Phoenix
  WebSocket, WebRTC, HTTP synchronization, log polling, or runtime-command
  traffic.
- **FR-009**: Re-enabling MUST start exactly one immediate connection attempt
  using the existing Phoenix transport lifecycle.
- **FR-010**: Every intentional disabled-to-enabled transition MUST mark the
  loaded project pending for authoritative synchronization, regardless of its
  previous coordinator status.
- **FR-011**: Mandatory full synchronization MUST start only after the newest
  enable generation reaches Phoenix's connected transport state.
- **FR-012**: Full synchronization MUST reconcile, in dependency-safe order,
  all Cacablu-owned published Pool files, demo settings, graphics settings,
  the complete enabled Timeline section collection, and the active runtime
  loop when present.
- **FR-013**: Section synchronization during mandatory re-enable sync MUST use
  authoritative replace-all behavior, including an empty section set, and MUST
  NOT rely only on a manifest-match shortcut.
- **FR-014**: Pool synchronization MUST remove stale Cacablu-owned Pool content
  and converge to the newly enabled project's published snapshot; Phoenix-owned
  bootstrap or non-Pool content remains outside Cacablu ownership.
- **FR-015**: The pill MUST NOT publish the final ready/connected presentation
  until mandatory full synchronization has succeeded, except when no project
  is loaded and there is therefore no project state to send.
- **FR-016**: Incremental Phoenix writes and runtime controls MUST NOT race
  ahead of mandatory full synchronization; local actions may remain available
  but their Phoenix effects must be gated or reconciled before ready.
- **FR-017**: Project replacement, disconnect, disable, or a newer enable
  generation MUST cancel or supersede obsolete synchronization and prevent it
  from marking the new state ready.
- **FR-018**: A full-sync failure MUST leave the coordinator pending, preserve
  local project state, expose a retryable non-ready status, and record the
  failure in Events without a blocking alert.
- **FR-019**: Reconnect after a failed or dropped re-enabled connection MUST
  repeat mandatory authoritative synchronization before ready.
- **FR-020**: Existing Phoenix endpoints and ownership boundaries MUST be
  reused; this feature MUST NOT require a Cacablu backend, database schema
  change, Phoenix ownership-lock protocol, or new section-type whitelist.

## Key Entities

- **Instance Connectivity State**: The enabled or disabled runtime choice owned
  by one running Cacablu browsing context.
- **Enable Generation**: A monotonically newer attempt identity used to ensure
  stale connection and synchronization callbacks cannot take ownership.
- **Transport State**: Disabled, disconnected, connecting, or transport
  connected; transport connected alone does not imply project readiness.
- **Project Synchronization State**: Idle, pending, synchronizing, synchronized,
  or failed for the current project session and enable generation.
- **Phoenix Ready State**: The state in which the newest transport is connected
  and the newest loaded project has completed mandatory full reconciliation.
- **Authoritative Project Snapshot**: The Cacablu-owned Pool, settings,
  complete section set, and active loop that must replace corresponding stale
  Phoenix state after re-enable.

## Success Criteria

- **SC-001**: A two-instance browser test proves disabling or enabling one
  instance produces zero runtime-state changes in the other instance.
- **SC-002**: Network instrumentation observes zero Phoenix requests from a
  disabled instance for at least two normal reconnect intervals while another
  enabled instance continues communicating.
- **SC-003**: Every disabled-to-enabled test observes exactly one immediate
  connection attempt and one authoritative full-sync generation after the
  transport connects.
- **SC-004**: A project-switch test proves Phoenix Pool, demo settings,
  graphics settings, complete section set, and active loop match the newly
  enabled instance, including removal of stale Pool files and sections.
- **SC-005**: Empty-section validation proves re-enable sends an authoritative
  empty replacement and leaves zero stale Phoenix sections.
- **SC-006**: Race tests for rapid toggling, disconnect during sync, and project
  replacement prove stale generations produce zero ready transitions and zero
  follow-up requests after cancellation.
- **SC-007**: Failure injection for each full-sync phase preserves local data,
  leaves synchronization pending/non-ready, and creates an Events diagnostic.
- **SC-008**: Keyboard-only and assistive-technology validation can identify,
  focus, toggle, and understand every pill state without relying on color.
- **SC-009**: Typecheck, focused tests, complete unit tests, changed-file lint,
  multi-instance real-browser validation, and the production build complete
  without new errors.

## Assumptions

- Users intentionally control which instance is enabled; this feature makes
  coexistence possible but does not enforce exclusive Phoenix ownership.
- If multiple instances remain enabled, the most recent successful writes win.
- The existing preference from spec 030 remains a startup default, while each
  already-running instance retains its own runtime choice.
- "Push everything" means authoritative reconciliation of Cacablu-owned
  project state, not deletion or replacement of Phoenix-owned bootstrap files,
  templates, logs, or unrelated runtime resources.
- Existing full-project synchronization services remain authoritative for
  transfer formats, dependency order, progress reporting, and Phoenix errors.
- No project file or database field is added for connection ownership.
