"""Otevřít chat never stops a session Marek already has open in the Claude app (kontrola-3, 5e).

  python3 -m unittest discover -s agenda/tests
"""
import sys, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

SID = "cbfe7162-8388-42b4-b1e0-a02f3f94cfb2"
CARD = {"id": 16, "state": "waiting", "session_id": "bg:cbfe7162"}


class OpenChat(unittest.TestCase):
    def run_open(self, rows):
        calls = []

        def fake_run(args, **kw):
            calls.append(args)
            return mock.Mock(returncode=0, stdout="Opening session", stderr="")
        with mock.patch.object(server, "find_card", return_value=dict(CARD)), \
                mock.patch.object(server, "agents", return_value=rows), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run), \
                mock.patch.object(server.time, "sleep"):
            out = server.open_chat(16)
        return out, calls

    def test_second_click_does_not_stop_the_open_chat(self):
        # what `claude agents --json --all` showed on 28 Nov after the first Otevřít chat
        rows = [{"id": "cbfe7162", "kind": "background", "sessionId": SID, "state": "done"},
                {"pid": 22237, "kind": "interactive", "sessionId": SID, "status": "busy"}]
        out, calls = self.run_open(rows)
        self.assertTrue(out["ok"], out)
        self.assertTrue(out.get("already_open"))
        self.assertFalse([c for c in calls if "stop" in c or "--desktop" in c], calls)

    def test_first_click_stops_the_idle_background_session(self):
        rows = [{"id": "cbfe7162", "kind": "background", "sessionId": SID, "state": "done"}]
        out, calls = self.run_open(rows)
        self.assertTrue([c for c in calls if "stop" in c], calls)


if __name__ == "__main__":
    unittest.main()
