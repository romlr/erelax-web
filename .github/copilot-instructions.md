# Project guidance

- This is a beginner-friendly local dashboard for Vaillant eRELAX/vSMART. The Python standard-library server binds to localhost; thermostat data and commands use Netatmo's cloud, not a local device API.
- Keep the app dependency-free. `server.py` serves the static files; `index.html` contains dashboard logic, and `program.js` is shared by the dashboard and Program page.
- Run `python3 -m unittest -q test_override test_schedule` and `node --test test_override_ui.js test_history.js test_program.js test_setup.js` for relevant changes. Tests mock Netatmo; never send live heating commands as a test without the user's explicit action.
- Never commit or expose `.env`, `.token.json`, passwords, personal tokens or device identifiers. Preserve localhost, same-origin, JSON, unique device/room mapping and serialized-write safeguards.
- A successful write response is not proof of device state. Confirm changes with fresh status reads, never automatically retry a write, and prevent stale reads from overwriting newer actions.
- Program selection is a preview; saving and activation require explicit actions. Schedule writes use community-documented legacy endpoints that may be refused. Serialize them with thermostat writes, check a fresh baseline and unique device/module/program, preserve unknown schedule and hot-water fields, and report uncertain results.
- Schedule offsets are minutes from Monday 00:00 in a cyclic week. Day copy/paste must preserve the other days, including overnight carryover. Zone temperatures are shared across every interval using that zone; do not infer missing zone names.
- Manual target changes are immediate 0.5°C steps with a fixed two-hour duration. Keep the return-to-schedule control and automatic target refresh; don't add confirmation dialogs or duration inputs unless requested.
- The dashboard's “Up to” shows the next scheduled target change or the reported manual-override end time; do not present schedule times as active during Away, Summer or Frost modes.
- Away and system modes affect the whole home. For `api/sethomedata`, put `therm_mode` inside `home`; a top-level value can be silently ignored. Only enable hot-water boost when its state is reported.
- Preserve the mode colours: schedule green, manual red, away blue, mixed purple. Support both light and dark themes and keep explanations accessible to beginners.
- Server changes require restarting `server.py`; frontend changes require reloading the browser.
