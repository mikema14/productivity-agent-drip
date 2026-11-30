"""Batch 1, part A (30 Nov): a session starts knowing its project.

  1. A folder whose CLAUDE.md has a Connections block gives the session its Easy8 task; the session runs in that folder, in auto mode.
  2. A card with a screenshot: the step agent's input and the session prompt both carry the image.

Made-up data only; the real database is never opened.

  python3 -m unittest discover -s agenda/tests
"""
import json, struct, sys, tempfile, unittest, zlib
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import drip_v2 as dv  # noqa: E402
import server  # noqa: E402
import step_agent as sa  # noqa: E402


def png() -> bytes:
    raw = b"".join(b"\x00" + bytes((220, 20, 20)) * 8 for _ in range(8))

    def ch(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")


def card(**kw):
    c = {"id": 41, "state": "new", "source": "easy8", "title": "#1 Made-up card", "who": "Petra", "url": "u",
         "snippet": "Prosím o kontrolu", "folder": None, "task_id": None, "session_id": None, "facts": {},
         "suggested_step": {"label": "research", "prompt": "Look into it.", "rule": "agent"},
         "alt_step": None}
    c.update(kw)
    return c


class Connections(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.proj = self.tmp / "Delcap"
        self.proj.mkdir()
        (self.proj / "CLAUDE.md").write_text("# Delcap\n\n## Connections\n\neasy8:\n  enabled: true\n  issue_id: 704233\n  billable: true\n")
        dv._task_cache.clear()

    def test_task_comes_from_the_connections_block(self):
        self.assertEqual(dv.folder_task(str(self.proj)), "704233")

    def test_no_block_no_file_or_per_session_gives_no_task(self):
        loose = self.tmp / "Loose"
        loose.mkdir()
        (loose / "CLAUDE.md").write_text("# x\nissue_id: 704999\n")  # outside a Connections block: finds a folder, never fills a field
        per = self.tmp / "Actum"
        per.mkdir()
        (per / "CLAUDE.md").write_text("## Connections\n\neasy8:\n  issue_id: per-session\n")
        self.assertIsNone(dv.folder_task(str(loose)))
        self.assertIsNone(dv.folder_task(str(per)))
        self.assertIsNone(dv.folder_task(str(self.tmp / "missing")))
        self.assertIsNone(dv.folder_task(None))

    def test_an_edited_file_is_read_again(self):
        self.assertEqual(dv.folder_task(str(self.proj)), "704233")
        f = self.proj / "CLAUDE.md"
        f.write_text(f.read_text().replace("704233", "705000"))
        import os
        os.utime(f, (f.stat().st_atime, f.stat().st_mtime + 5))
        self.assertEqual(dv.folder_task(str(self.proj)), "705000")

    def test_card_out_offers_the_folder_task_only_when_the_card_has_none(self):
        import sqlite3
        conn = sqlite3.connect(str(self.tmp / "t.db"))
        conn.row_factory = sqlite3.Row
        dv.ensure_schema(conn)
        for i, (src, issue) in enumerate((("teams", None), ("easy8", 5)), 1):
            conn.execute("INSERT INTO agenda_items (key, source, title, state, folder, issue_id, created_at, updated_at) VALUES (?, ?, 'x', 'new', ?, ?, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
                         (f"k{i}", src, str(self.proj), issue))
        conn.commit()
        rows = {r["id"]: dv.card_out(conn, r) for r in conn.execute("SELECT * FROM agenda_items")}
        self.assertEqual(rows[1]["connection_task"], "704233")
        self.assertIsNone(rows[2]["connection_task"])

    def test_the_session_prompt_names_the_task_and_the_preview_shows_it(self):
        c = card(folder=str(self.proj))
        text = server.editable_prompt(c, "Look into it.", [], str(self.proj))
        self.assertIn("Easy8 task of this work: #704233 (from the Connections block", text)
        with mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "card_folder", return_value=str(self.proj)):
            self.assertEqual(server.preview(41)["task"], "704233")
        own = card(folder=str(self.proj), task_id=555)
        self.assertIn("Easy8 task of this work: #555\n", server.editable_prompt(own, "x", [], str(self.proj)) + "\n")

    def test_a_card_for_that_folder_starts_a_session_there_in_auto_mode(self):
        c = card(folder=str(self.proj))
        calls = []

        def fake_run(args, **k):
            calls.append((args, k.get("cwd")))
            return mock.Mock(returncode=0, stdout="backgrounded · abc12345", stderr="")
        with mock.patch.object(server, "find_card", return_value=c), mock.patch.object(server, "drip", return_value={"ok": True}), \
                mock.patch.object(server, "agents", return_value=[]), mock.patch.object(server, "fetch_images", return_value=[]), \
                mock.patch.object(server, "set_card_folder"), mock.patch.object(server, "card_folder", return_value=str(self.proj)), \
                mock.patch.object(server, "check_folder", return_value={"ok": True, "folder": str(self.proj)}), \
                mock.patch.object(server.subprocess, "run", side_effect=fake_run):
            out = server._start(41, None)
        self.assertTrue(out["ok"], out)
        args, cwd = [a for a in calls if "--bg" in a[0]][0]
        self.assertEqual(cwd, str(self.proj))
        self.assertEqual(args[args.index("--permission-mode") + 1], "auto")
        self.assertIn("Easy8 task of this work: #704233", args[-1])


class Screenshots(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.shots = self.tmp / "shots"
        self.drafts = self.tmp / "drafts"
        self.shots.mkdir()
        self.drafts.mkdir()
        self.shot = self.shots / "2026-11-30_101555-1.png"
        self.shot.write_bytes(png())
        self.patches = [mock.patch.object(server, "DRAFTS", self.drafts), mock.patch.object(dv, "shots_dir", return_value=self.shots),
                        mock.patch.object(server, "fetch_images", return_value=[])]
        for p in self.patches:
            p.start()
        self.addCleanup(lambda: [p.stop() for p in self.patches])
        self.note = card(id=7, source="plan", title="Drip fix: summary preview",
                         snippet=f"From Drip feedback (2026-11-30 10:15): screenshot missing\nScreenshots (1):\n{self.shot}")

    def test_the_session_prompt_carries_the_image_and_asks_what_it_shows(self):
        images = server.card_images(self.note)
        self.assertEqual(len(images), 1)
        self.assertTrue(images[0].startswith(str(self.drafts)))  # copied where a session may read it
        text = server.editable_prompt(self.note, "Look into it.", images, "/fx")
        self.assertIn(images[0], text)
        self.assertIn("say in your first answer what it shows", text)

    def test_the_note_format_of_the_feedback_file_works_too(self):
        c = card(id=8, snippet=f"note [screenshots: {self.shot}; {self.shots}/missing.png]")
        self.assertEqual(len(server.card_images(c)), 1)

    def test_a_path_outside_the_screenshot_folders_is_never_read(self):
        outside = self.tmp / "secret.png"
        outside.write_bytes(png())
        self.assertEqual(server.card_images(card(id=9, snippet=f"look at {outside}\n{outside}")), [])
        self.assertEqual(server.card_images(card(id=9, snippet=f"{self.shots}/../secret.png")), [])

    def test_the_step_agent_input_carries_the_image(self):
        images = server.card_images(self.note)
        blocks = sa.image_blocks(images)
        self.assertEqual(blocks[0]["source"]["media_type"], "image/png")
        msg = json.loads(sa.stdin_message({"source": "plan"}, None, None, blocks))
        kinds = [b["type"] for b in msg["message"]["content"]]
        self.assertEqual(kinds, ["text", "image"])
        self.assertIn("1 image(s) follow this text", msg["message"]["content"][0]["text"])
        args = sa.command_line("claude", {"source": "plan"}, images=True)
        self.assertEqual(args[args.index("--input-format") + 1], "stream-json")
        self.assertNotIn("--tools", [a for a in args if a == "Read"])  # still no tools: the image is in the message
        self.assertEqual(args[args.index("--tools") + 1], "")
        self.assertEqual(sa.command_line("claude", {"source": "plan"})[1:3][0], "-p")  # no image: unchanged

    def test_the_stream_answer_is_read_like_the_plain_one(self):
        answer = {"first_step": "research", "backup_step": "/post", "chain": ["research", "/finish"], "prompt": "Look into the Teams message.", "reason": "r"}
        stream = "\n".join(json.dumps(x) for x in (
            {"type": "system", "subtype": "init"}, {"type": "assistant", "message": {}},
            {"type": "result", "subtype": "success", "is_error": False, "result": json.dumps(answer)}))
        self.assertEqual(sa.parse(stream, "teams")["first_step"], "research")

    def test_run_step_agent_sends_the_image_on_stdin(self):
        seen = {}

        def fake_run(args, **k):
            seen.update(args=args, input=k.get("input"))
            return mock.Mock(returncode=0, stderr="", stdout=json.dumps({"type": "result", "is_error": False, "result": json.dumps(
                {"first_step": "research", "backup_step": "/grill-me", "chain": [], "prompt": "Look into it please.", "reason": "r"})}))
        with mock.patch.object(server, "drip", return_value={}), mock.patch.object(server.subprocess, "run", side_effect=fake_run), \
                mock.patch.object(server, "card_folder", return_value=None):
            server.agent_inflight.add(7)
            server.run_step_agent(self.note)
        self.assertIn("--input-format", seen["args"])
        content = json.loads(seen["input"])["message"]["content"]
        self.assertEqual([b["type"] for b in content], ["text", "image"])


if __name__ == "__main__":
    unittest.main()
