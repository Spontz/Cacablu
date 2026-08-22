# Quickstart: Demo Settings Config

1. Start Phoenix and Cacablu.
2. Load a Cacablu project with timeline bars.
3. Open `Edit > Demo Settings`.
4. Enter a demo title.
5. Toggle `Loop demo`, `Sound`, and `Debug grid`.
6. Enter a non-negative `Demo end` value and choose a Log detail value.
7. Apply the settings, reopen the panel, and verify the manual value remains.
8. Verify Phoenix writes `launcher/data/config/control.spo` with the same `demo_end`.
9. Drag or resize a section so it ends after `demo_end`; verify the edit succeeds and does not change the configured value.
10. Disconnect Phoenix and apply again; verify Cacablu persists the setting locally and writes an Events entry instead of showing an alert.
