# Data Model: Cross-Project Copy And Paste

## Clipboard Envelope

```text
CacabluClipboardEnvelope
|-- app: "cacablu"
|-- version: 1
|-- kind: "bars" | "pool"
|-- createdAt: ISO timestamp
|-- cutTransfer?: { sourceEditorId, token } # Pool Cut only
`-- payload: BarClipboardPayload | PoolClipboardPayload
```

## Bar Clipboard Payload

```text
BarClipboardPayload
|-- anchorStart: number       # minimum copied startTime
|-- anchorLayer: number       # minimum copied layer
`-- bars: BarClipboardEntry[]

BarClipboardEntry
|-- sourceId: number          # provenance only
|-- name/type
|-- startTime/endTime/layer
|-- enabled
|-- script
|-- srcBlending/dstBlending/blendingEQ
`-- srcAlpha/dstAlpha
```

Destination transformation:

```text
newStart = targetTime + (sourceStart - anchorStart)
newEnd   = newStart + (sourceEnd - sourceStart)
newLayer = targetLayer + (sourceLayer - anchorLayer)
```

Destination ids are allocated by the destination SQLite database. UI selection becomes the newly allocated ids.

## Pool Clipboard Payload

```text
PoolClipboardPayload
`-- roots: PoolClipboardNode[]

PoolClipboardFolder
|-- kind: "folder"
|-- sourceId/name/path/enabled
`-- children: PoolClipboardNode[]

PoolClipboardFile
|-- kind: "file"
|-- sourceId/name/path
|-- bytes/type/format/enabled
`-- dataBase64
```

Decoded files become existing `AssetClipboardFile` nodes with independent `Uint8Array` data.

For cross-window Cut, `cutTransfer` identifies one live origin editor and one
pending Cut generation. It does not contain database authority: the recursive
payload remains sufficient for the destination copy, and the token is used
only to acknowledge that copy after its atomic commit.

The same recursive payload is used for cross-editor drag. Drag metadata adds
source editor-instance and source-session identifiers for routing. A drop is a
local move only when both identifiers match the active destination session;
otherwise it is an independent copy. Neither identifier is reused as a
destination database id.

## Timeline Paste Target

```text
TimelinePasteTarget
|-- layer: number | null      # shared per active project session
`-- time: current Timeline transport time
```

The layer is explicit and visually persistent. Time is derived from Timeline current time so ruler, scrub, seek, and transport updates remain authoritative.

## Paste Batch

```text
DestinationPasteBatch
|-- kind: "bars" | "pool"
|-- destinationIds
|-- immutable post-insert snapshots
`-- source envelope metadata
```

One batch maps to one Undo entry. Undo validates that pasted entities have not changed incompatibly before removing them atomically.

## Invariants

- Envelope decoding never mutates project state.
- Source ids never become destination primary keys.
- One Paste is all-or-nothing.
- Relative bar time/layer relationships are stable.
- Pool bytes and declared byte counts match after decode.
- Context kind must match payload kind.
- Destination Undo changes only destination entities; a completed cross-window Cut has a separate source Undo entry.
- A cross-window Cut acknowledgement is emitted only after destination commit and is consumed only by the matching live pending Cut.
- Only an exact same-editor and same-session Pool drag is a move; cross-editor or changed-session drag is an independent copy.
- Cross-editor drag never requires live access to source-editor state after the payload is published.
