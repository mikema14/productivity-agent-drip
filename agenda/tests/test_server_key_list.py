"""The server hands its key to every command drip_v2.py refuses without it (1 Dec: pick-folder was refused)."""
import ast
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent


class ServerKeyList(unittest.TestCase):
    def test_server_passes_key_to_every_gated_command(self):
        src = (HERE / "drip_v2.py").read_text()
        m = re.search(r'if a\.cmd in (\([^)]*\)):  # only the Agenda server', src)
        self.assertIsNotNone(m)
        gated = set(ast.literal_eval(m.group(1)))
        server = (HERE / "server.py").read_text()
        m2 = re.search(r'SERVER_ONLY = (\([^)]*\))', server, re.S)
        self.assertIsNotNone(m2)
        self.assertEqual(gated, set(ast.literal_eval(m2.group(1))))


if __name__ == "__main__":
    unittest.main()
