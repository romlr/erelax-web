import copy
import http.client
import json
import threading
import unittest
from unittest.mock import patch

import server


class ScheduleTests(unittest.TestCase):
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
        self.host = f"127.0.0.1:{self.httpd.server_address[1]}"
        self.program = {"program_id": "one", "name": "Home", "selected": True,
                        "zones": [{"id": 0, "temp": 20, "hw": True, "extra": "keep"},
                                  {"id": 1, "temp": 16, "hw": False}],
                        "timetable": [{"id": 0, "m_offset": 360, "extra": "keep"},
                                      {"id": 1, "m_offset": 1320}]}
        self.other = {"program_id": "two", "name": "Other", "zones": self.program["zones"],
                      "timetable": self.program["timetable"]}
        self.status = {"status": "ok", "body": {"devices": [{"_id": "device", "modules": [
            {"_id": "module", "therm_program_list": [self.program, self.other]}]}]}}
        self.edit = {"temperatures": [{"id": 0, "temp": 20.5}, {"id": 1, "temp": 16}],
                     "timetable": [{"id": 1, "m_offset": 1320, "source": 1320},
                                   {"id": 0, "m_offset": 420, "source": 360},
                                   {"id": 1, "m_offset": 1440, "source": None}]}
        self.body = {"action": "save", "device_id": "device", "module_id": "module",
                     "program_id": "one", "baseline": copy.deepcopy(self.program),
                     "edit": copy.deepcopy(self.edit), "expected_active": "one"}

    def request(self, body=None, origin=None, content_type="application/json"):
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1], timeout=10)
        conn.request("POST", "/api/program", json.dumps(self.body if body is None else body),
                     {"Content-Type": content_type, "Origin": origin or f"http://{self.host}", "Host": self.host})
        response = conn.getresponse()
        result = response.status, json.loads(response.read())
        conn.close()
        return result

    def read(self, *args, **kwargs):
        return copy.deepcopy(self.status)

    def save(self, path, payload, token):
        self.assertEqual(path, "api/syncschedule")
        self.program["zones"] = list(reversed(json.loads(payload["zones"])))
        self.program["timetable"] = json.loads(payload["timetable"])
        return {"status": "ok"}

    def switch(self, path, payload, token):
        self.assertEqual(path, "api/switchschedule")
        self.program["selected"] = False
        self.other["selected"] = True
        return {"status": "ok"}

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_save_uses_fresh_fields_preserves_unknown_data_and_confirms(self, api, post, token):
        api.side_effect = self.read
        post.side_effect = self.save
        server._cache["old"] = "value"
        code, result = self.request()
        self.assertEqual((code, result["confirmed"]), (200, True))
        post.assert_called_once()
        payload = post.call_args.args[1]
        self.assertEqual(payload["schedule_id"], "one")
        self.assertEqual(json.loads(payload["zones"])[0], {"id": 0, "temp": 20.5, "hw": True, "extra": "keep"})
        self.assertEqual(json.loads(payload["timetable"])[0], {"id": 0, "m_offset": 420, "extra": "keep"})
        self.assertFalse(server._cache)
        self.assertEqual(api.call_count, 2)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_activate_sends_once_and_requires_reported_selection(self, api, post, token):
        api.side_effect = self.read
        post.side_effect = self.switch
        body = {**self.body, "action": "activate", "program_id": "two",
                "baseline": copy.deepcopy(self.other)}
        code, result = self.request(body)
        self.assertEqual((code, result["confirmed"]), (200, True))
        post.assert_called_once_with("api/switchschedule",
                                     {"device_id": "device", "module_id": "module", "schedule_id": "two"},
                                     "token")

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_stale_data_and_ambiguous_active_selection_never_write(self, api, post):
        api.side_effect = self.read
        self.program["zones"][0]["temp"] = 19
        self.assertEqual(self.request()[0], 409)
        body = {**self.body, "action": "activate", "program_id": "two",
                "baseline": copy.deepcopy(self.other)}
        self.other["selected"] = True
        body["baseline"] = copy.deepcopy(self.other)
        self.assertEqual(self.request(body)[0], 409)
        post.assert_not_called()

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_invalid_drafts_and_nonlocal_requests_never_write(self, api, post):
        api.side_effect = self.read
        self.assertEqual(self.request(origin="https://attacker.example")[0], 403)
        self.assertEqual(self.request(content_type="text/plain")[0], 415)
        for mutate in (
            lambda edit: edit["timetable"].append({"id": 0, "m_offset": 420, "source": None}),
            lambda edit: edit["timetable"][0].update(id=42),
            lambda edit: edit["timetable"][1].update(source=1320),
            lambda edit: edit["temperatures"][0].update(temp=31),
            lambda edit: edit["temperatures"][0].update(temp=20.1),
            lambda edit: edit["timetable"].clear(),
        ):
            body = copy.deepcopy(self.body)
            mutate(body["edit"])
            with self.subTest(draft=body["edit"]):
                self.assertEqual(self.request(body)[0], 400)
        post.assert_not_called()

    @patch.object(server.time, "sleep")
    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", return_value={"status": "ok"})
    @patch.object(server, "api")
    def test_accepted_without_reported_change_is_uncertain_and_never_retried(self, api, post, token, sleep):
        api.side_effect = self.read
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertTrue(result["uncertain"])
        post.assert_called_once()
        self.assertEqual(api.call_count, 5)

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=TimeoutError())
    @patch.object(server, "api")
    def test_timeout_is_uncertain_and_never_retried(self, api, post, token):
        api.side_effect = self.read
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertTrue(result["uncertain"])
        post.assert_called_once()

    @patch.object(server, "access_token", return_value="token")
    @patch.object(server, "post", side_effect=RuntimeError("HTTP 403"))
    @patch.object(server, "api")
    def test_forbidden_is_explained_without_retry(self, api, post, token):
        api.side_effect = self.read
        code, result = self.request()
        self.assertEqual(code, 502)
        self.assertFalse(result["uncertain"])
        self.assertIn("403", result["error"])
        post.assert_called_once()

    @patch.object(server, "post")
    @patch.object(server, "api")
    def test_writes_share_thermostat_lock(self, api, post):
        api.side_effect = self.read
        started = threading.Event()
        result = []
        def request():
            started.set()
            result.append(self.request({**self.body, "baseline": {}}))
        with server._override_lock:
            worker = threading.Thread(target=request)
            worker.start()
            self.assertTrue(started.wait(5))
            self.assertFalse(result)
            api.assert_not_called()
        worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(result[0][0], 409)
        post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
