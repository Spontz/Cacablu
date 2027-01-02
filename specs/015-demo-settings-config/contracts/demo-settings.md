# Contract: Demo Settings API

## GET /api/demo-settings

Reads current Phoenix demo settings and supported log detail options.

### Response

```json
{
  "ok": true,
  "settings": {
    "demoName": "Phoenix demo engine",
    "loop": true,
    "sound": true,
    "debugFloor": true,
    "logDetail": 1,
    "demoStart": 0,
    "demoEnd": 50,
    "debug": true,
    "slave": true
  },
  "logDetailOptions": [
    { "label": "None", "value": 0 },
    { "label": "Essential", "value": 1 },
    { "label": "Normal", "value": 2 },
    { "label": "Verbose", "value": 3 }
  ]
}
```

## PUT /api/demo-settings

Replaces Phoenix demo control settings. Cacablu stores `demoEnd` in project DB variable `endTime`, stores the UI grid value in `grid`, sends grid as Phoenix API field `debugFloor`, and Phoenix applies the settings in memory and writes `data/config/control.spo`.

### Request

```json
{
  "requestId": "demo-settings-123",
  "demoName": "My demo",
  "loop": true,
  "sound": true,
  "debugFloor": true,
  "logDetail": 1,
  "demoEnd": 120,
  "demoBpm": 145
}
```

`demoBpm` is optional (tempo of `beatPhase`, `demo_bpm` in `control.spo`). When it is absent,
Phoenix keeps its current value. The response settings report it.

`loaderBase64` is optional: the loading screen script (it must start with `:::loading`), base64
encoded. Phoenix writes it to `config/loader.spo`; it is shown the next time Phoenix starts.

### Successful Response

```json
{
  "requestId": "demo-settings-123",
  "ok": true,
  "settings": {
    "demoName": "My demo",
    "loop": true,
    "sound": true,
    "debugFloor": true,
    "logDetail": 1,
    "demoStart": 0,
    "demoEnd": 120,
    "debug": true,
    "slave": true,
    "demoBpm": 145
  },
  "path": "config/control.spo"
}
```

### Error Response

```json
{
  "requestId": "demo-settings-123",
  "ok": false,
  "code": "invalid-demo-settings",
  "message": "logDetail must be between 0 and 3"
}
```

## Phoenix Persistence

Phoenix writes:

```text
demo_name <demoName>
debug 1
debugEnableFloor <0|1>
loop <0|1>
sound <0|1>
demo_start 0.0
demo_end <demoEnd>
slave 1
log_detail <0|1|2|3>
```
