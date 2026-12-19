# erelax-web

Local dashboard for a Vaillant eRELAX / vSMART thermostat. Stdlib Python 3, no dependencies.

    cp .env.example .env   # fill in credentials
    python3 server.py      # http://127.0.0.1:8765

Shows measured/target temperature, mode, boiler state, outdoor temp, programs (timetable) and history. The + and − controls immediately send a two-hour target-temperature override, limited to 5–30°C. When a manual override is active, **Return to schedule** removes it. Away, Winter, Summer and Frost protection affect the whole home; Away enables heating in away mode, Winter and End away resume the schedule, and Summer is hot water only. Hot water boost is available only when the boiler reports its state. An accepted request is not confirmation that the device has applied it: the dashboard checks status automatically. Schedule selection is still preview-only.

## Ecosystem notes
The eRELAX is cloud-only: it talks to Netatmo's backend (`api.netatmo.com`, device type `NAVaillant`). No local LAN API exists.
- Auth: OAuth2 password grant on `oauth2/token` with extra Vaillant params `user_prefix=vaillant`, `app_version`; refresh tokens last.
- Endpoints used: `api/getthermostatsdata`, `api/homesdata`, `api/getmeasure`, `api/setstate` for room overrides, `api/sethomedata` for home modes, and `syncapi/v1/setstate` for hot water boost. Mode and boost commands follow the community Vaillant integration; availability depends on the device and account.
- Refs: OToussaint/vaillant-netatmo-api-reloaded, MislavMandaric/vaillant-netatmo-api, pjmaenh/pyvaillant, Home Assistant `vaillant_vsmart` custom component.
- Newer multi-zone systems may need `homesdata`/`homestatus` data (see raw JSON panel) — the UI shows raw payloads to help adapt.

Tokens cached in `.token.json` (chmod 600). Server binds to localhost only.
