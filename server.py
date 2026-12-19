#!/usr/bin/env python3
"""Local web UI for Vaillant eRELAX / vSMART (Netatmo backend). Stdlib only."""
import json, math, os, sys, threading, time, urllib.parse, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).parent
BASE = "https://api.netatmo.com/"
TOKEN_FILE = HERE / ".token.json"


def load_env():
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"\''))


load_env()
CFG = {k: os.environ.get(k, "") for k in
       ("CLIENT_ID", "CLIENT_SECRET", "USERNAME", "PASSWORD", "USER_PREFIX", "APP_VERSION")}
# Public values of the official Vaillant Android app (a custom dev.netatmo.com app gets its
# password login blocked with HTTP 403). Override in .env if ever needed.
CFG["CLIENT_ID"] = CFG["CLIENT_ID"] or "na_client_android_vaillant"
CFG["CLIENT_SECRET"] = CFG["CLIENT_SECRET"] or "929a9f6253babbee1a6e8d4bd51745f0"
CFG["USER_PREFIX"] = CFG["USER_PREFIX"] or "vaillant"
CFG["APP_VERSION"] = CFG["APP_VERSION"] or "1.4.4.0"
_token = {}
_cache = {}
_override_lock = threading.Lock()
THERMOSTAT_DATA = {"device_type": "NAVaillant", "data_amount": "app", "sync_device_id": "all"}


def post(path, data, token=None, *, json_body=False):
    headers = {"Content-Type": "application/json" if json_body else "application/x-www-form-urlencoded"}
    if token:
        headers["Authorization"] = "Bearer " + token
    payload = json.dumps(data).encode() if json_body else urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(BASE + path, payload, headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        if body.lstrip().startswith("<"):
            body = "(HTML error page - request blocked by Netatmo or your network/VPN)"
        raise RuntimeError(f"{path}: HTTP {e.code} {body[:300]}")


def save_token():
    TOKEN_FILE.write_text(json.dumps(_token))
    os.chmod(TOKEN_FILE, 0o600)


def login():
    missing = [k for k in REQUIRED if not CFG[k]]
    if missing:
        raise RuntimeError("Missing in .env: " + ", ".join(missing))
    r = post("oauth2/token", {
        "grant_type": "password", "client_id": CFG["CLIENT_ID"], "client_secret": CFG["CLIENT_SECRET"],
        "username": CFG["USERNAME"], "password": CFG["PASSWORD"],
        "user_prefix": CFG["USER_PREFIX"], "app_version": CFG["APP_VERSION"],
        "scope": "read_thermostat write_thermostat"})
    store(r)


def refresh():
    r = post("oauth2/token", {
        "grant_type": "refresh_token", "client_id": CFG["CLIENT_ID"],
        "client_secret": CFG["CLIENT_SECRET"], "refresh_token": _token["refresh_token"]})
    store(r)


def store(r):
    _token.update(access_token=r["access_token"], refresh_token=r["refresh_token"],
                  expires_at=time.time() + int(r.get("expires_in", 10800)) - 60)
    save_token()


def access_token():
    if not _token and TOKEN_FILE.exists():
        _token.update(json.loads(TOKEN_FILE.read_text()))
    if not _token:
        login()
    elif time.time() >= _token.get("expires_at", 0):
        try:
            refresh()
        except Exception:
            login()
    return _token["access_token"]


def api(path, data, ttl=30):
    key = (path, json.dumps(data, sort_keys=True))
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:  # be gentle with Netatmo rate limits
        return hit[1]
    try:
        res = post(path, data, access_token())
    except RuntimeError as e:
        if "HTTP 403" in str(e) or "HTTP 401" in str(e):
            _token.clear()
            res = post(path, data, access_token())
        else:
            raise
    if ttl > 0:
        _cache[key] = (time.time(), res)
    return res


FIELDS = ("USERNAME", "PASSWORD", "CLIENT_ID", "CLIENT_SECRET")
REQUIRED = ("USERNAME", "PASSWORD")


DEFAULT_CLIENT = ("na_client_android_vaillant", "929a9f6253babbee1a6e8d4bd51745f0")


def save_config(new):
    # client id/secret: blank means "back to the official Vaillant app values"
    CFG["CLIENT_ID"], CFG["CLIENT_SECRET"] = DEFAULT_CLIENT
    for k in ("USERNAME", "PASSWORD", "CLIENT_ID", "CLIENT_SECRET"):
        v = (new.get(k) or "").strip()
        if v:  # empty = keep existing (lets the user leave the password blank)
            CFG[k] = v
    lines = [f"{k}={CFG[k]}" for k in FIELDS] + [
        f"USER_PREFIX={CFG['USER_PREFIX']}", f"APP_VERSION={CFG['APP_VERSION']}"]
    env = HERE / ".env"
    env.write_text("\n".join(lines) + "\n")
    os.chmod(env, 0o600)
    _token.clear()
    _cache.clear()
    TOKEN_FILE.unlink(missing_ok=True)


def run_tests():
    """Each step returns ok/fail plus a hint a beginner can act on."""
    steps = []

    def add(name, ok, msg, hint=""):
        steps.append({"name": name, "ok": ok, "msg": msg, "hint": hint})
        return ok

    missing = [k for k in REQUIRED if not CFG[k]]
    if not add("Fields filled in", not missing,
               "Email and password present" if not missing else "Missing: " + ", ".join(missing),
               "Fill the form in step 3 and click Save."):
        return steps
    try:
        _token.clear()
        login()
        add("Login (OAuth token)", True, "Netatmo accepted your credentials")
    except Exception as e:
        m = str(e)
        hint = "Unknown error - copy the message when asking for help."
        if "HTTP 403" in m:
            hint = ("Netatmo blocks password login for custom apps. Clear the Client ID / Client Secret "
                    "fields (leave the defaults of the Vaillant app) and retry. Also try without VPN.")
        elif "invalid_client" in m:
            hint = "Client ID/Secret refused. Clear them in .env to use the built-in Vaillant app values."
        elif "invalid_grant" in m or "invalid_request" in m:
            hint = "Email/password refused. Check you can log in on the Vaillant app with the same ones."
        elif "scope" in m:
            hint = "Your Netatmo app lacks the thermostat scope; Vaillant accounts may need the vSMART app credentials."
        add("Login (OAuth token)", False, m, hint)
        return steps
    try:
        _cache.clear()
        r = api("api/getthermostatsdata", {"device_type": "NAVaillant", "data_amount": "app",
                                           "sync_device_id": "all"}, ttl=0)
        devs = (r.get("body") or {}).get("devices") or []
        add("Read your thermostat", bool(devs),
            f"Found {len(devs)} device(s)" if devs else "Login works but no Vaillant device returned",
            "" if devs else "Is the eRELAX linked to this account in the Vaillant app?")
    except Exception as e:
        add("Read your thermostat", False, str(e), "Retry in a minute (rate limit) or check the account.")
    return steps


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            if self.path == "/api/override":
                return self.set_override()
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            if self.path == "/api/config":
                save_config(body)
                return self.send(200, {"ok": True})
            if self.path == "/api/test":
                return self.send(200, {"steps": run_tests()})
            self.send(404, {"error": "not found"})
        except Exception as e:
            self.send(500, {"error": str(e)})

    def set_override(self):
        port = self.server.server_address[1]
        host = self.headers.get("Host", "")
        allowed_hosts = (f"127.0.0.1:{port}", f"localhost:{port}")
        if (host not in allowed_hosts or self.headers.get("Origin") != f"http://{host}"
                or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin"):
            return self.send(403, {"error": "Only this local web app can change the thermostat."})
        if self.headers.get_content_type() != "application/json":
            return self.send(415, {"error": "Expected JSON."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 4096:
                raise ValueError("Invalid request size.")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("Expected a JSON object.")
            device_id, module_id = body.get("device_id"), body.get("module_id")
            action = body.get("action", "set")
            delta, expected = body.get("delta"), body.get("expected_target")
            if not all(isinstance(value, str) and 0 < len(value) <= 128 for value in (device_id, module_id)):
                raise ValueError("Invalid thermostat identifiers.")
            if action not in ("set", "resume", "away", "away_resume", "winter", "summer",
                              "frost", "boost_on", "boost_off"):
                raise ValueError("Invalid thermostat action.")
            if action == "set":
                if type(delta) not in (int, float) or delta not in (-0.5, 0.5):
                    raise ValueError("The adjustment must be 0.5°C.")
                if type(expected) not in (int, float) or not math.isfinite(expected):
                    raise ValueError("Current target temperature is unavailable.")
                if "duration_minutes" in body and (type(body["duration_minutes"]) is not int or body["duration_minutes"] != 120):
                    raise ValueError("Override duration is fixed at two hours.")
        except (ValueError, json.JSONDecodeError) as e:
            return self.send(400, {"error": str(e)})

        write_attempted = False
        try:
            with _override_lock:
                status = api("api/getthermostatsdata", THERMOSTAT_DATA, ttl=0)
                if status.get("status") != "ok":
                    raise RuntimeError("Could not verify the current thermostat data.")
                matches = [(device, module) for device in status.get("body", {}).get("devices", [])
                           if device.get("_id") == device_id for module in device.get("modules", [])
                           if module.get("_id") == module_id]
                if len(matches) != 1:
                    return self.send(400, {"error": "Thermostat not found."})
                device, module = matches[0]
                if action == "set":
                    current = (module.get("measured") or {}).get("setpoint_temp")
                    if type(current) not in (int, float) or not math.isfinite(current) or abs(current - expected) > 0.001:
                        return self.send(409, {"error": "The target has changed or is unavailable."})
                    target = round(current + delta, 2)
                    if not 5 <= target <= 30:
                        return self.send(400, {"error": "Target must be between 5°C and 30°C."})
                elif action == "resume":
                    manual = (module.get("setpoint_manual") or {}).get("setpoint_activate")
                    legacy_mode = (module.get("setpoint") or {}).get("setpoint_mode")
                    away = (module.get("setpoint_away") or {}).get("setpoint_activate")
                    if away is True or not (manual is True or (manual is None and legacy_mode == "manual")):
                        return self.send(409, {"error": "No removable manual override is currently reported."})
                elif action == "away_resume" and (module.get("setpoint_away") or {}).get("setpoint_activate") is not True:
                    return self.send(409, {"error": "Away mode is not currently reported."})
                elif action in ("boost_on", "boost_off"):
                    boost = (device.get("setpoint_hwb") or {}).get("setpoint_activate")
                    if type(boost) is not bool:
                        return self.send(409, {"error": "Hot water boost is not reported by this boiler."})
                    if boost == (action == "boost_on"):
                        return self.send(409, {"error": "Hot water boost is already in that state."})
                homes = api("api/homesdata", {"gateway_types": "NAVaillant"}, ttl=0)
                if homes.get("status") != "ok":
                    raise RuntimeError("Could not retrieve thermostat room data.")
                matches = [(home.get("id"), room.get("id"))
                           for home in homes.get("body", {}).get("homes", [])
                           for room in home.get("rooms", [])
                           if module_id in (room.get("module_ids") or [])
                           and room.get("therm_relay") in (None, device_id)
                           and home.get("id") and room.get("id")]
                if len(matches) != 1:
                    return self.send(409, {"error": "Could not uniquely match this thermostat to a room. No change was sent."})
                home_id, room_id = matches[0]
                if action in ("set", "resume"):
                    room = {"id": room_id, "therm_setpoint_mode": "home"}
                    if action == "set":
                        endtime = int(time.time()) + 7200
                        room.update(therm_setpoint_mode="manual", therm_setpoint_temperature=target,
                                    therm_setpoint_end_time=endtime)
                    path, payload = "api/setstate", {"home": {"id": home_id, "rooms": [room]}}
                elif action in ("boost_on", "boost_off"):
                    path = "syncapi/v1/setstate"
                    payload = {"home": {"id": home_id, "modules": [
                        {"id": device_id, "dhw_enabled": action == "boost_on"}]},
                        "app_identifier": "app_thermostat_vaillant"}
                else:
                    path = "api/sethomedata"
                    payload = {"home": {"id": home_id, "temperature_control_mode":
                               "cooling" if action == "summer" else "heating"},
                               "app_identifier": "app_thermostat_vaillant"}
                    if action != "summer":
                        payload["home"]["therm_mode"] = {"away": "away", "away_resume": "schedule",
                                                         "winter": "schedule", "frost": "hg"}[action]
                try:
                    token = access_token()
                    write_attempted = True
                    result = post(path, payload, token, json_body=True)
                except RuntimeError as e:
                    if "HTTP 403" in str(e):
                        return self.send(502, {"error": "Netatmo refused the command (HTTP 403). Check account permissions.", "uncertain": False})
                    raise
                finally:
                    _cache.clear()
                if result.get("status") != "ok":
                    return self.send(502, {"error": "Netatmo did not confirm the command.",
                                           "uncertain": result.get("status") != "error"})
                if action == "set":
                    return self.send(200, {"ok": True, "target": target, "endtime": endtime})
                return self.send(200, {"ok": True, "action": action})
        except Exception as e:
            print(f"Thermostat override error: {e}", file=sys.stderr)
            return self.send(502, {"error": "Could not confirm the command.", "uncertain": write_attempted})

    def send(self, code, body, ctype="application/json"):
        b = body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
            print("Client disconnected before receiving the response.", file=sys.stderr)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            if u.path == "/":
                return self.send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
            if u.path == "/setup":
                return self.send(200, (HERE / "setup.html").read_bytes(), "text/html; charset=utf-8")
            if u.path == "/api/config":  # never send the secrets back
                return self.send(200, {k: (bool(CFG[k]) if k in ("PASSWORD", "CLIENT_SECRET") else CFG[k])
                                       for k in FIELDS})
            if u.path == "/api/status":
                return self.send(200, api("api/getthermostatsdata", THERMOSTAT_DATA,
                                          ttl=0 if q.get("fresh") == "1" else 30))
            if u.path == "/api/homes":
                return self.send(200, api("api/homesdata", {"gateway_types": "NAVaillant"}))
            if u.path == "/style.css":
                return self.send(200, (HERE / "style.css").read_bytes(), "text/css; charset=utf-8")
            if u.path == "/history.js":
                return self.send(200, (HERE / "history.js").read_bytes(), "application/javascript; charset=utf-8")
            if u.path == "/theme.js":
                return self.send(200, (HERE / "theme.js").read_bytes(), "application/javascript; charset=utf-8")
            if u.path == "/program.js":
                return self.send(200, (HERE / "program.js").read_bytes(), "application/javascript; charset=utf-8")
            if u.path == "/program":
                return self.send(200, (HERE / "program.html").read_bytes(), "text/html; charset=utf-8")
            if u.path == "/history":
                return self.send(200, (HERE / "history.html").read_bytes(), "text/html; charset=utf-8")
            if u.path == "/api/measure":
                scale = q.get("scale", "30min")
                if scale not in ("30min", "3hours", "1day", "1week", "1month"):
                    raise ValueError("bad scale")
                d = {"device_id": q["device_id"], "module_id": q["module_id"], "scale": scale,
                     "type": q.get("type", "temperature,sp_temperature"),
                     "real_time": "true", "limit": q.get("limit", "1024")}
                for k in ("date_begin", "date_end"):  # Netatmo returns at most 1024 points per call
                    if q.get(k):
                        d[k] = str(int(q[k]))
                return self.send(200, api("api/getmeasure", d, ttl=60))
            self.send(404, {"error": "not found"})
        except Exception as e:
            self.send(502, {"error": str(e)})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    print(f"eRELAX UI on http://127.0.0.1:{port}", file=sys.stderr)
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
