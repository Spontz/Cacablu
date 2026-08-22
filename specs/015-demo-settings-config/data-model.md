# Data Model: Demo Settings Config

## DemoSettingsDraft

Editable state held by the Demo Settings panel.

| Field | Type | Notes |
| --- | --- | --- |
| `demoName` | `string` | Required after trimming. Written as `demo_name`. |
| `demoEnd` | `number` | Finite value `>= 0`, persisted in project variable `endTime`. |
| `loop` | `boolean` | Written as `loop 1` or `loop 0`. |
| `sound` | `boolean` | Written as `sound 1` or `sound 0`. |
| `debugGrid` | `boolean` | Read from and written to the project DB as `grid`. Sent to Phoenix as `debugFloor`. |
| `logDetail` | `0 | 1 | 2 | 3` | Log detail option selected by the user. |

## ConfiguredDemoEnd

Project duration edited directly in the panel. It is independent from the maximum section end.

| Field | Type | Notes |
| --- | --- | --- |
| `demoEnd` | `number` | Stored as `endTime`; a legacy project without it falls back once to the latest valid section end or `0`. |

## LogDetailOption

User-facing popup option.

| Field | Type | Notes |
| --- | --- | --- |
| `label` | `string` | `None`, `Essential`, `Normal`, or `Verbose`. |
| `value` | `0 | 1 | 2 | 3` | Phoenix `LogLevel` value. |

## DemoSettingsPayload

Network request body sent to Phoenix.

| Field | Type | Notes |
| --- | --- | --- |
| `requestId` | `string` | Correlates request and response. |
| `demoName` | `string` | Trimmed demo title. |
| `loop` | `boolean` | Loop flag. |
| `sound` | `boolean` | Sound enabled flag. |
| `debugFloor` | `boolean` | Phoenix API field populated from the DB `grid` value. |
| `logDetail` | `0 | 1 | 2 | 3` | Supported log level only. |
| `demoEnd` | `number` | Current manually configured demo end. |

## DemoSettingsResponse

Phoenix response.

| Field | Type | Notes |
| --- | --- | --- |
| `requestId` | `string` | Mirrors request when present. |
| `ok` | `boolean` | Success flag. |
| `settings` | `DemoSettingsPayload` | Normalized accepted settings when successful. |
| `path` | `string` | Expected to be `config/control.spo` on write success. |
| `code` | `string` | Structured error code when `ok` is false. |
| `message` | `string` | Human-readable diagnostic for Events. |
