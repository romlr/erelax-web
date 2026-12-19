# erelax-web

Local, read-only dashboard for a Vaillant eRELAX / vSMART thermostat. Stdlib Python 3, no dependencies.

    cp .env.example .env   # fill in credentials
    python3 server.py      # http://127.0.0.1:8765

Shows measured/target temperature, mode, boiler state, outdoor temp, programs (timetable) and history.

## Ecosystem notes
The eRELAX is cloud-only: it talks to Netatmo's backend (`api.netatmo.com`, device type `NAVaillant`). No local LAN API exists.
- Auth: OAuth2 password grant on `oauth2/token` with extra Vaillant params `user_prefix=vaillant`, `app_version`; refresh tokens last.
- Endpoints used: `api/getthermostatsdata`, `api/homesdata`, `api/getmeasure`. Write endpoints (not exposed here): `api/setminormode`, `api/setsystemmode`, `api/switchschedule`, `api/syncschedule`, `syncapi/v1/setstate`.
- Refs: OToussaint/vaillant-netatmo-api-reloaded, MislavMandaric/vaillant-netatmo-api, pjmaenh/pyvaillant, Home Assistant `vaillant_vsmart` custom component.
- Newer multi-zone systems may need `homesdata`/`homestatus` data (see raw JSON panel) — the UI shows raw payloads to help adapt.

Tokens cached in `.token.json` (chmod 600). Server binds to localhost only.
