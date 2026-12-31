# Feature Specification: Engine Recording Panel

**Feature Branch**: `034-engine-recording-panel`
**Created**: 2026-12-31
**Status**: Completed
**Input**: User description: "Create a new panel called Recording that records a demo to video. Parameters: start time, end time, frame rate selector, file name (default: timestamp with MP4 extension), a progress indicator that fills as the demo is recorded, Start Recording and Cancel buttons, and an output message box for errors and warnings sent by the engine. The engine writes the file in data/output, with the audio, without its debug panels, only in slave mode."

## Runtime Context

**Browser Surface**: New dockable `Recording` panel, opened from the `Panels` menu.
**Local Engine Dependency**: Required. Phoenix in slave mode with the recording contract in
`contracts/phoenix-recording.md`.
**Static Deployment Impact**: Browser-only; uses the existing WebSocket connection. No backend,
no File System Access API, no database change.
**Real-Time Sensitivity**: Progress and cancel must respond while the engine renders.

## Clarifications

- **Format**: "uncompressed MP4" is not possible. The panel offers `MP4 (H.264 + AAC)`, the
  default, and `AVI (uncompressed)`.
- **Resolution**: the engine render resolution (Graphics settings).
- **Stateful sections**: the engine simulates them from their start before recording.

## User Scenarios & Testing

### User Story 1 - Record a range of the demo (Priority: P1)

As a demo author, I choose a time range, a frame rate and a file name, start the recording and
watch its progress until the file is written.

**Independent Test**: With Phoenix in slave mode, record 5 seconds and check the file in
`data/output`.

**Acceptance Scenarios**:

1. **Given** Phoenix is connected, **When** the panel opens, **Then** start is `0`, end is the
   demo end, frame rate `60`, format `MP4` and the file name `cacablu-YYYYMMDD-HHMMSS.mp4`.
2. **Given** valid values, **When** the user presses `Start Recording`, **Then** the progress bar
   goes from 0 % to 100 % with the recorded part of the demo and the output shows the file path.
3. **Given** the user selects `AVI`, **When** the file name still ends in `.mp4`, **Then** the
   extension changes to `.avi`.

### User Story 2 - Cancel (Priority: P1)

As a user, I can cancel a recording at any time with `Cancel`.

**Acceptance Scenarios**:

1. **Given** a recording is active, **When** the user presses `Cancel`, **Then** the engine stops,
   no file is left and the output says it was cancelled.

### User Story 3 - Understand problems (Priority: P1)

As a user, I see every error and warning in the output box.

**Acceptance Scenarios**:

1. **Given** the file already exists, **When** recording starts, **Then** the output shows the
   engine error and the progress stays at 0 %.
2. **Given** a recording is active, **When** the engine sends nothing for 60 seconds, **Then** the
   panel reports a timeout and asks the engine to cancel.
3. **Given** a recording is active, **When** the connection drops, **Then** the panel says so, and
   on reconnect shows the recording state again.

### Edge Cases

- Phoenix is not connected: `Start Recording` is disabled with a visible reason.
- Start >= end, negative times, empty or invalid file name, wrong extension: the field is marked
  and `Start Recording` is disabled.
- The panel is closed during a recording: the recording continues and reopening shows it.
- The project is edited or re-synchronized during a recording: the engine rejects the changes;
  Cacablu waits for the recording to end before a full synchronization, and synchronizes again
  if changes were rejected.
- A recording started by another Cacablu instance is shown and can be cancelled.

## Requirements

### Functional Requirements

- **FR-001**: The `Panels` menu MUST open the `Recording` panel.
- **FR-002**: The panel MUST provide start time, end time, frame rate (24, 25, 30, 50, 60),
  format (MP4, AVI), file name, progress bar with percentage, `Start Recording`, `Cancel` and a
  read-only output message box.
- **FR-003**: Defaults MUST be start `0`, end the project demo end (or the engine end), 60 fps,
  MP4 and a timestamped file name; values edited by the user MUST be kept.
- **FR-004**: The panel MUST validate the fields before sending: finite times with
  `0 <= start < end`, and a plain file name with the extension of the format.
- **FR-005**: The progress bar MUST stay empty until the engine records frames and then show the
  engine progress.
- **FR-006**: `Cancel` MUST be enabled only while a recording is active.
- **FR-007**: Errors and warnings of the engine MUST be written to the output box with their time
  and severity, and errors and warnings MUST also be added to `Events`.
- **FR-008**: The panel MUST report a timeout if the engine does not answer a start request in
  10 seconds or stops sending status for 60 seconds.
- **FR-009**: The recording state MUST live outside the panel, so closing it does not lose it.
- **FR-010**: Full project synchronization MUST wait while a recording is active.

## Success Criteria

- **SC-001**: A 5 second recording at 60 fps produces a file with 300 frames and its audio.
- **SC-002**: `Cancel` stops the engine within one rendered frame.
- **SC-003**: Every engine error code of the contract is shown with its message.
- **SC-004**: Typecheck, unit tests of the recording logic and a manual test in a real browser
  against Phoenix pass.
