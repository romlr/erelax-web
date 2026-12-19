# erelax-web

Local dashboard for a Vaillant eRELAX / vSMART thermostat. Stdlib Python 3, no dependencies.

    cp .env.example .env   # fill in credentials
    python3 server.py      # http://127.0.0.1:8765

Shows measured/target temperature, mode, boiler state, outdoor temp, programs (timetable) and history. The + and − controls immediately send a two-hour target-temperature override, limited to 5–30°C. When a manual override is active, **Return to schedule** removes it. Away, Winter, Summer and Frost protection affect the whole home; Away enables heating in away mode, Winter and End away resume the schedule, and Summer is hot water only. Hot water boost is available only when the boiler reports its state. An accepted request is not confirmation that the device has applied it: the dashboard checks status automatically.

On **Program**, selecting a program only previews it; use **Activate this program** to switch. **Edit schedule** creates a draft: select a day, change, add or remove its start times and zones, then choose **Save schedule**. To reuse a day, copy it, select another day and paste; this replaces the destination day while preserving the other days. A zone temperature applies wherever that zone appears throughout the week. The previous day's last zone continues until the first change of the next day. Saving an active program changes its live schedule. The app checks for changes made elsewhere before sending and checks reported state afterward. If the result is uncertain, reload and inspect the schedule before trying again. Schedule controls use community-documented legacy Vaillant API endpoints; Netatmo may refuse them for some accounts.

## Ecosystem notes
The eRELAX is cloud-only: it talks to Netatmo's backend (`api.netatmo.com`, device type `NAVaillant`). No local LAN API exists.
- Auth: OAuth2 password grant on `oauth2/token` with extra Vaillant params `user_prefix=vaillant`, `app_version`; refresh tokens last.
- Endpoints used: `api/getthermostatsdata`, `api/homesdata`, `api/getmeasure`, `api/setstate` for room overrides, `api/sethomedata` for home modes, `syncapi/v1/setstate` for hot water boost, and the legacy `api/syncschedule` and `api/switchschedule` for programs. These commands follow the community Vaillant integration; availability depends on the device and account.
- Refs: OToussaint/vaillant-netatmo-api-reloaded, MislavMandaric/vaillant-netatmo-api, pjmaenh/pyvaillant, Home Assistant `vaillant_vsmart` custom component.
- Newer multi-zone systems may need `homesdata`/`homestatus` data (see raw JSON panel) — the UI shows raw payloads to help adapt.

Tokens cached in `.token.json` (chmod 600). Server binds to localhost only.
