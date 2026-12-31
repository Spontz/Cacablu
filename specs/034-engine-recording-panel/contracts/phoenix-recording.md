# Contract: Phoenix Demo Recording

Shared by Cacablu (`specs/034-engine-recording-panel`) and Phoenix
(`openspec/changes/add-demo-video-recording`). Transport: the existing WebSocket
`ws://127.0.0.1:29100/ws`, one JSON object per text message.

## Cacablu → Phoenix

```json
{ "type": "recording.start", "requestId": "rec-1a2b", "startTime": 0, "endTime": 60,
  "fps": 60, "format": "mp4", "fileName": "cacablu-20261231-101500.mp4" }
{ "type": "recording.cancel", "requestId": "rec-1a2b" }
{ "type": "recording.query" }
```

- `format`: `mp4` (H.264 CRF 16 BT.709 + AAC 256 kb/s) or `avi` (uncompressed BGR24 + PCM).
- `fileName`: a file name without folders, ending in `.mp4` or `.avi` as `format`. Written to
  `data/output/`. Existing files are not overwritten.
- `recording.cancel` without `requestId`, or with the id of the active recording, cancels it.
  Another id is ignored.

## Phoenix → Cacablu

```json
{ "type": "recording.status", "requestId": "rec-1a2b", "state": "recording",
  "progress": 0.25, "frame": 900, "totalFrames": 3600, "time": 15.0, "fps": 60,
  "format": "mp4", "width": 1920, "height": 1080, "fileName": "cacablu-20261231-101500.mp4",
  "path": "D:/demo/data/output/cacablu-20261231-101500.mp4", "code": "", "message": "" }
{ "type": "recording.warning", "requestId": "rec-1a2b", "code": "sound-disabled",
  "message": "Sound is disabled: the video has a silent audio track." }
```

`state`: `idle`, `preparing`, `recording`, `finalizing`, `completed`, `cancelled`, `failed`.
`progress` is recorded frames / total frames (0 to 1); it is 0 while preparing. `width` and
`height` are the size of the video (the render viewport, to the nearest multiple of 4 and 2).
`message` carries human readable details (pre-roll, size estimate, error description).

Phoenix sends the current status to each client when it connects, on `recording.query`, when
the state changes and at least every 500 ms while active (a single slow frame, such as the first
one of heavy sections, can delay it). When Phoenix closes during a recording it sends
`cancelled` before closing the socket.

A rejected `recording.start` answers `failed` with the `requestId` of that request, even while
another recording is active; that recording continues.

### Error codes (`state: failed`)

| Code | Cause |
|---|---|
| `recording-busy` | Another recording is active |
| `invalid-request` | Missing or malformed field |
| `invalid-range` | Not `0 <= startTime < endTime <= demo end` |
| `invalid-fps` | Not an integer from 1 to 120 |
| `invalid-format` | Not `mp4` or `avi` |
| `invalid-file-name` | Not a plain file name with the format extension |
| `file-exists` | The file already exists |
| `output-folder` | `data/output` cannot be created or written |
| `disk-space` | Not enough free space |
| `encoder` | The video file or encoder cannot be opened |
| `write` | Writing or finishing the file failed |
| `render` | The frames cannot be rendered or read |

### Warning codes

| Code | Cause |
|---|---|
| `sound-disabled` | The demo has sound disabled |
| `change-rejected` | A project change was refused during the recording |
| `video-decode` | A video of the demo could not be decoded at some time |

## HTTP during a recording

Asset writes and deletes, graphics, demo settings, section and runtime loop changes answer
`409 Conflict` with `{"ok":false,"code":"recording-busy","message":"..."}`. Reads are served.

## Timeouts (Cacablu)

No `recording.status` 10 seconds after `recording.start`, or 60 seconds while active, is
reported as a timeout, followed by `recording.cancel`.
