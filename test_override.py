import http.client
import json
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import server


class OverrideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.H)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.thread.join()
        cls.httpd.server_close()

    def setUp(self):
        self.port = self.httpd.server_address[1]
        self.host = f"127.0.0.1:{self.port}"
        self.payload = {"device_id": "device", "module_id": "module", "delta": 0.5,
                        "expected_target": 20.5}
        self.status = {"status": "ok", "body": {"devices": [{"_id": "device", "modules": [
            {"_id": "module", "measured": {"setpoint_temp": 20.5}}
        ]}]}}
        self.homes = {"status": "ok", "body": {"homes": [{"id": "home", "rooms": [
            {"id": "room", "module_ids": ["module"], "therm_relay": "device"}
        ]}]}}

    def api_response(self, path, *args, **kwargs):
        return self.status if path == "api/getthermostatsdata" else self.homes

    def request(self, payload=None, origin=None, content_type="application/json", host=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("POST", "/api/override", json.dumps(self.payload if payload is None else payload),
                     {"Content-Type": content_type, "Origin": origin or f"http://{self.host}",
                      "Host": host or self.host})
        response = conn.getresponse()
        result = response.status, json.loads(response.read())
        conn.close()
        return result

    def test_logo_is_served_and_used_on_all_pages(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        for path in ("/", "/history", "/program", "/setup"):
            with self.subTest(path=path):
                conn.request("GET", path)
                response = conn.getresponse()
                body = response.read()
                self.assertEqual(response.status, 200)
                self.assertIn(b'<link rel="icon" type="image/png" href="/erelax-logo.png">', body)
                self.assertIn(b'<img src="/erelax-logo.png" alt="">eRELAX', body)
        conn.request("GET", "/erelax-logo.png")
        response = conn.getresponse()
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Type"), "image/png")
        self.assertEqual(response.read(), (server.HERE / "erelax-logo.png").read_bytes())
        conn.close()

    @patch.object(server, "run_tests", return_value=[])
    @patch.object(server, "save_config")
    def test_setup_posts_require_local_json(self, save, run):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        for path in ("/api/config", "/api/test"):
            for headers, expected in [
                ({"Origin": "http://example.com", "Content-Type": "application/json"}, 403),
                ({"Origin": f"http://{self.host}", "Content-Type": "text/plain"}, 415),
                ({"Origin": f"http://{self.host}", "Content-Type": "application/json"}, 200),
            ]:
                with self.subTest(path=path, expected=expected):
                    conn.request("POST", path, "{}", {"Host": self.host, **headers})
                    response = conn.getresponse()
                    self.assertEqual(response.status, expected)
                    response.read()
        save.assert_called_once_with({})
        run.assert_called_once_with()
        conn.close()

    @patch.object(server, "api")
    def test_api_reads_reject_nonlocal_host(self, api):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", "/api/status", headers={"Host": "example.com"})
        response = conn.getresponse()
        self.assertEqual(response.status, 403)
        response.read()
        conn.close()
        api.assert_not_called()

    @patch.object(server, "api", return_value={"status": "ok", "body": {}})
    def test_raw_history_requests_unoptimized_measurements(self, api):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", "/api/measure?device_id=device&module_id=module&scale=max&type=boileron%2Cboileroff&date_begin=1&date_end=2")
        response = conn.getresponse()
        self.assertEqual(response.status, 200)
        response.read()
        conn.close()
        api.assert_called_once_with("api/getmeasure", {
            "device_id": "device", "module_id": "module", "scale": "max",
            "type": "boileron,boileroff", "real_time": "true", "limit": "1024",
            "optimize": "false", "date_begin": "1", "date_end": "2",
        }, ttl=60)

    def test_custom_client_secret_is_preserved_and_can_be_reset(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env").write_text("# Keep local settings\nPORT=9999\n")
            settings = {"USERNAME": "user", "PASSWORD": "password", "CLIENT_ID": "custom",
                        "CLIENT_SECRET": "secret", "USER_PREFIX": "vaillant", "APP_VERSION": "1"}
            with patch.object(server, "HERE", root), patch.object(server, "TOKEN_FILE", root / "token"), \
                    patch.dict(server.CFG, settings, clear=True), patch.dict(server._token, {}, clear=True), \
                    patch.dict(server._cache, {}, clear=True):
                server.save_config({"USERNAME": "user", "CLIENT_ID": "custom"})
                self.assertEqual(server.CFG["CLIENT_SECRET"], "secret")
                self.assertIn("PORT=9999", (root / ".env").read_text())
                self.assertEqual((root / ".env").stat().st_mode & 0o777, 0o600)
                previous = (root / ".env").read_text()
                with patch.object(server.os, "replace", side_effect=OSError("disk error")):
                    with self.assertRaises(OSError):
                        server.save_config({"USERNAME": "changed"})
                self.assertEqual((root / ".env").read_text(), previous)
                self.assertEqual(server.CFG["USERNAME"], "user")
                with self.assertRaises(ValueError):
                    server.save_config({"USERNAME": "user\nPASSWORD=bad"})
                self.assertEqual(server.CFG["USERNAME"], "user")
                server.save_config({"USERNAME": "user"})
                self.assertEqual((server.CFG["CLIENT_ID"], server.CFG["CLIENT_SECRET"]), server.DEFAULT_CLIENT)
                password = '"quoted\\password"'
                server.save_config({"PASSWORD": password})
                with patch.dict(server.os.environ, {}, clear=True):
                    server.load_env()
                    self.assertEqual(server.os.environ["PASSWORD"], password)
                    self.assertEqual(server.os.environ["PORT"], "9999")

    def test_expired_token_refresh_is_serialized(self):
        entered, release = threading.Event(), threading.Event()
        results = []
        def refresh():
            entered.set()
            self.assertTrue(release.wait(5))
            server._token.update(access_token="new", expires_at=server.time.time() + 3600)
        with patch.dict(server._token, {"access_token": "old", "refresh_token": "refresh", "expires_at": 0}, clear=True), \
                patch.object(server, "refresh", side_effect=refresh) as mocked:
            first = threading.Thread(target=lambda: results.append(server.access_token()))
            second = threading.Thread(target=lambda: results.append(server.access_token()))
            first.start()
            self.assertTrue(entered.wait(5))
            second.start()
            release.set()
            first.join(5)
            second.join(5)
            self.assertFalse(first.is_alive() or second.is_alive())
            self.assertEqual(results, ["new", "new"])
            mocked.assert_called_once()

    def test_rejected_cached_token_is_not_reloaded_from_disk(self):
        def login():
            server._token.update(access_token="new", expires_at=server.time.time() + 3600)
        with patch.dict(server._token, {"access_token": "old", "expires_at": server.time.time() + 3600}, clear=True), \
                patch.dict(server._cache, {}, clear=True), patch.object(server, "login", side_effect=login) as mocked, \
                patch.object(server, "post", side_effect=[RuntimeError("HTTP 401"), {"status": "ok"}]) as post:
            self.assertEqual(server.api("read", {}, ttl=0), {"status": "ok"})
            self.assertEqual([call.args[2] for call in post.call_args_list], ["old", "new"])
            mocked.assert_called_once()

    def test_refresh_network_failure_does_not_trigger_login(self):
        with patch.dict(server._token, {"access_token": "old", "refresh_token": "refresh", "expires_at": 0}, clear=True), \
                patch.object(server, "refresh", side_effect=TimeoutError("timeout")), \
                patch.object(server, "login") as login:
            with self.assertRaises(TimeoutError):
                server.access_token()
            login.assert_not_called()

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_manual_override_is_rejected_in_summer(self, api, post):
        self.status["body"]["devices"][0]["system_mode"] = "summer"
        api.return_value = self.status
        code, result = self.request()
        self.assertEqual(code, 409)
        self.assertIn("summer", result["error"])
        post.assert_not_called()

    @patch.object(server, "api", return_value={"status": "ok", "body": {"devices": []}})
    def test_explicit_status_refresh_bypasses_cache(self, api):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", "/api/status?fresh=1")
        response = conn.getresponse()
        self.assertEqual(response.status, 200)
        response.read()
        conn.close()
        api.assert_called_once_with("api/getthermostatsdata", server.THERMOSTAT_DATA, ttl=0)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=[{"status": "old"}, {"status": "fresh"}, {"status": "new"}])
    def test_explicit_refresh_invalidates_older_cached_status(self, post, token):
        with patch.dict(server._cache, {"other": "retained"}, clear=True):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            for path, expected in [("/api/status", "old"), ("/api/status?fresh=1", "fresh"),
                                   ("/api/status", "new")]:
                conn.request("GET", path)
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.loads(response.read())["status"], expected)
            conn.close()
            self.assertEqual(server._cache["other"], "retained")
            self.assertEqual(post.call_count, 3)

    def test_refresh_prevents_inflight_status_read_repopulating_cache(self):
        entered, release = threading.Event(), threading.Event()
        def read(*args, **kwargs):
            if threading.current_thread() is worker:
                entered.set()
                if not release.wait(5):
                    raise TimeoutError("test read timed out")
                return {"status": "old"}
            return {"status": "fresh"}
        worker = threading.Thread(target=lambda: server.api("api/getthermostatsdata", server.THERMOSTAT_DATA))
        with patch.dict(server._cache, {}, clear=True), patch.object(server, "access_token", return_value="token"), \
                patch.object(server, "post", side_effect=read):
            worker.start()
            try:
                self.assertTrue(entered.wait(5))
                conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                conn.request("GET", "/api/status?fresh=1")
                response = conn.getresponse()
                self.assertEqual(json.loads(response.read())["status"], "fresh")
                conn.close()
            finally:
                release.set()
                worker.join(5)
            self.assertFalse(worker.is_alive())
            self.assertFalse(server._cache)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    def test_uncached_request_does_not_replace_cached_response(self, post, token):
        server._cache.clear()
        key = ("api/getthermostatsdata", json.dumps(server.THERMOSTAT_DATA, sort_keys=True))
        server._cache[key] = (1, {"status": "old"})
        server.api("api/getthermostatsdata", server.THERMOSTAT_DATA, ttl=0)
        self.assertEqual(server._cache[key][1]["status"], "old")
        server._cache.clear()

    def test_inflight_read_cannot_repopulate_invalidated_cache(self):
        entered, release = threading.Event(), threading.Event()
        def read(*args, **kwargs):
            entered.set()
            if not release.wait(5):
                raise TimeoutError("test read timed out")
            return {"status": "old"}
        server.clear_cache()
        with patch.object(server, "access_token", return_value="token"), patch.object(server, "post", side_effect=read):
            worker = threading.Thread(target=lambda: server.api("read", {}, ttl=30))
            worker.start()
            self.assertTrue(entered.wait(5))
            server.clear_cache()
            release.set()
            worker.join(5)
            self.assertFalse(worker.is_alive())
            self.assertFalse(server._cache)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    @patch.object(server.time, "time", return_value=1000000)
    def test_sends_manual_override_and_invalidates_cache(self, clock, api, post, token):
        api.side_effect = self.api_response
        server._cache["old"] = "value"
        status, result = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(result["target"], 21)
        self.assertEqual(result["endtime"], 1007200)
        post.assert_called_once_with("api/setstate", {"home": {
            "id": "home", "rooms": [{"id": "room", "therm_setpoint_mode": "manual",
                                      "therm_setpoint_temperature": 21, "therm_setpoint_end_time": 1007200}],
        }}, "token", json_body=True)
        self.assertFalse(server._cache)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    def test_decreases_target_by_half_a_degree(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request({**self.payload, "delta": -0.5})
        self.assertEqual(code, 200)
        self.assertEqual(result["target"], 20.0)
        self.assertEqual(post.call_args.args[1]["home"]["rooms"][0]["therm_setpoint_temperature"], 20.0)

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_rejects_stale_or_unknown_target_and_limits(self, api, post):
        api.side_effect = self.api_response
        for change, expected_code in [
            ({"expected_target": 19}, 409), ({"module_id": "unknown"}, 400),
            ({"delta": 1}, 400), ({"duration_minutes": 0}, 400),
            ({"duration_minutes": 1441}, 400), ({"duration_minutes": 60}, 400),
            ({"expected_target": None}, 400), ({"action": "invalid"}, 400),
        ]:
            with self.subTest(change=change):
                self.assertEqual(self.request({**self.payload, **change})[0], expected_code)
        self.status["body"]["devices"][0]["modules"][0]["measured"]["setpoint_temp"] = 30
        self.assertEqual(self.request({**self.payload, "expected_target": 30})[0], 400)
        self.status["body"]["devices"][0]["modules"][0]["measured"]["setpoint_temp"] = 5
        self.assertEqual(self.request({**self.payload, "expected_target": 5, "delta": -0.5})[0], 400)
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    def test_return_to_schedule_sends_room_home_mode(self, api, post, token):
        api.side_effect = self.api_response
        self.status["body"]["devices"][0]["modules"][0]["setpoint_manual"] = {"setpoint_activate": True}
        code, result = self.request({"action": "resume", "device_id": "device", "module_id": "module"})
        self.assertEqual(code, 200)
        self.assertEqual(result["action"], "resume")
        post.assert_called_once_with("api/setstate", {"home": {
            "id": "home", "rooms": [{"id": "room", "therm_setpoint_mode": "home"}],
        }}, "token", json_body=True)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    def test_home_mode_commands(self, api, post, token):
        api.side_effect = self.api_response
        self.status["body"]["devices"][0]["modules"][0]["setpoint_away"] = {"setpoint_activate": True}
        for action, control, mode in [
            ("away", "heating", "away"), ("away_resume", "heating", "schedule"),
            ("winter", "heating", "schedule"), ("summer", "cooling", None),
            ("frost", "heating", "hg"),
        ]:
            with self.subTest(action=action):
                post.reset_mock()
                code, result = self.request({"action": action, "device_id": "device", "module_id": "module"})
                self.assertEqual(code, 200)
                self.assertEqual(result["action"], action)
                payload = {"home": {"id": "home", "temperature_control_mode": control},
                           "app_identifier": "app_thermostat_vaillant"}
                if mode is not None:
                    payload["home"]["therm_mode"] = mode
                post.assert_called_once_with("api/sethomedata", payload, "token", json_body=True)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    def test_hot_water_boost_requires_reported_state(self, api, post, token):
        api.side_effect = self.api_response
        device = self.status["body"]["devices"][0]
        payload = {"action": "boost_on", "device_id": "device", "module_id": "module"}
        self.assertEqual(self.request(payload)[0], 409)
        post.assert_not_called()
        device["setpoint_hwb"] = {"setpoint_activate": False}
        self.assertEqual(self.request(payload)[0], 200)
        post.assert_called_once_with("syncapi/v1/setstate", {
            "home": {"id": "home", "modules": [{"id": "device", "dhw_enabled": True}]},
            "app_identifier": "app_thermostat_vaillant",
        }, "token", json_body=True)
        post.reset_mock()
        device["setpoint_hwb"]["setpoint_activate"] = True
        self.assertEqual(self.request(payload)[0], 409)
        post.assert_not_called()
        self.assertEqual(self.request({**payload, "action": "boost_off"})[0], 200)
        self.assertFalse(post.call_args.args[1]["home"]["modules"][0]["dhw_enabled"])

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_home_commands_do_not_guess_away_or_home(self, api, post):
        api.side_effect = self.api_response
        payload = {"action": "away_resume", "device_id": "device", "module_id": "module"}
        self.assertEqual(self.request(payload)[0], 409)
        self.status["body"]["devices"][0]["modules"][0]["setpoint_away"] = {"setpoint_activate": True}
        self.homes["body"]["homes"].append({"id": "other", "rooms": [
            {"id": "other-room", "module_ids": ["module"], "therm_relay": "device"}
        ]})
        self.assertEqual(self.request(payload)[0], 409)
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=TimeoutError("timeout"))
    @patch.object(server, "api")
    def test_home_mode_timeout_is_uncertain_and_never_retried(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request({"action": "frost", "device_id": "device", "module_id": "module"})
        self.assertEqual(code, 502)
        self.assertTrue(result["uncertain"])
        post.assert_called_once()

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_return_to_schedule_requires_manual_without_away(self, api, post):
        api.side_effect = self.api_response
        module = self.status["body"]["devices"][0]["modules"][0]
        payload = {"action": "resume", "device_id": "device", "module_id": "module"}
        self.assertEqual(self.request(payload)[0], 409)
        module["setpoint_manual"] = {"setpoint_activate": False}
        self.assertEqual(self.request(payload)[0], 409)
        module["setpoint_manual"]["setpoint_activate"] = True
        module["setpoint_away"] = {"setpoint_activate": True}
        self.assertEqual(self.request(payload)[0], 409)
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=TimeoutError("timeout"))
    @patch.object(server, "api")
    def test_uncertain_return_to_schedule_does_not_retry(self, api, post, token):
        api.side_effect = self.api_response
        self.status["body"]["devices"][0]["modules"][0]["setpoint_manual"] = {"setpoint_activate": True}
        code, result = self.request({"action": "resume", "device_id": "device", "module_id": "module"})
        self.assertEqual(code, 502)
        self.assertTrue(result["uncertain"])
        post.assert_called_once()

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_rejects_cross_origin_and_non_json(self, api, post):
        self.assertEqual(self.request(origin="https://attacker.example")[0], 403)
        self.assertEqual(self.request(host=f"attacker.example:{self.port}")[0], 403)
        self.assertEqual(self.request(content_type="text/plain")[0], 415)
        api.assert_not_called()
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=TimeoutError("timeout"))
    @patch.object(server, "api")
    def test_timeout_does_not_retry_or_claim_success(self, api, post, token):
        api.side_effect = self.api_response
        server._cache["old"] = "value"
        status, result = self.request()
        self.assertEqual(status, 502)
        self.assertTrue(result["uncertain"])
        post.assert_called_once()
        self.assertFalse(server._cache)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "error"})
    @patch.object(server, "api")
    def test_api_error_is_not_success(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertFalse(result["uncertain"])

    @patch.object(server, "access_token", side_effect=RuntimeError("token unavailable"))
    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_auth_failure_before_write_is_not_uncertain(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertFalse(result["uncertain"])
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={})
    @patch.object(server, "api")
    def test_unexpected_api_response_is_uncertain(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertTrue(result["uncertain"])

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_missing_ambiguous_or_mismatched_room_never_writes(self, api, post):
        api.side_effect = self.api_response
        rooms = self.homes["body"]["homes"][0]["rooms"]
        rooms[0]["therm_relay"] = "other-device"
        self.assertEqual(self.request()[0], 409)
        rooms[0]["therm_relay"] = "device"
        rooms.append(dict(rooms[0], id="other-room"))
        self.assertEqual(self.request()[0], 409)
        rooms.clear()
        self.assertEqual(self.request()[0], 409)
        post.assert_not_called()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=RuntimeError("api/setstate: HTTP 403"))
    @patch.object(server, "api")
    def test_forbidden_reports_reason_without_retry(self, api, post, token):
        api.side_effect = self.api_response
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertIn("HTTP 403", result["error"])
        self.assertFalse(result["uncertain"])
        post.assert_called_once()

    @patch.object(server, "post")
    @patch.object(server, "api", side_effect=RuntimeError("status unavailable"))
    def test_preflight_failure_reports_no_write(self, api, post):
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertFalse(result["uncertain"])
        post.assert_not_called()

    @patch("server.urllib.request.urlopen")
    def test_room_command_uses_json_body(self, urlopen):
        response = MagicMock()
        response.read.return_value = b'{"status":"ok"}'
        urlopen.return_value.__enter__.return_value = response
        payload = {"home": {"id": "home", "rooms": [{"id": "room"}]}}
        self.assertEqual(server.post("api/setstate", payload, "token", json_body=True)["status"], "ok")
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_header("Content-type"), "application/json")
        self.assertEqual(json.loads(request.data), payload)

    @patch.object(server, "api", return_value={"status": "ok", "body": {}})
    @patch("server.sys.stderr")
    def test_disconnected_history_client_does_not_trigger_second_response(self, stderr, api):
        handler = MagicMock()
        handler.path = "/api/measure?device_id=device&module_id=module"
        handler.send = types.MethodType(server.H.send, handler)
        handler.wfile.write.side_effect = BrokenPipeError()
        server.H.do_GET(handler)
        handler.send_response.assert_called_once_with(200)
        self.assertTrue(handler.close_connection)
        self.assertIn("Client disconnected", "".join(call.args[0] for call in stderr.write.call_args_list))

    @patch("server.sys.stderr")
    def test_disconnection_while_sending_headers_is_handled(self, stderr):
        handler = MagicMock()
        handler.end_headers.side_effect = ConnectionResetError()
        server.H.send(handler, 200, {"ok": True})
        self.assertTrue(handler.close_connection)
        handler.wfile.write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
