"""The filter: a task Marek creates for himself stays out, except a fake test task (subject prefix).

  python3 -m unittest discover -s agenda/tests
"""
import json, sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import drip_v2 as d  # noqa: E402

MAREK = {"id": d.MAREK_ID, "name": d.MAREK_NAME}


def issue(subject, author=MAREK, journals=()):
    return {"issue": {"id": 704235, "subject": subject, "author": author, "assigned_to": MAREK,
                      "project": {"id": 6328, "name": "Next level"}, "tracker": {"name": "Task"},
                      "created_on": "2026-11-28T10:58:46Z", "description": "<p>What is wrong with the node?</p>"},
            "journals": list(journals)}


class Filter(unittest.TestCase):
    def setUp(self):
        self.cfg = {"test_task_prefix": d.TEST_TASK_PREFIX, "routines": [], "easy8_bot_user_ids": []}

    def test_own_task_stays_out(self):
        self.assertEqual(d.easy8_events(issue("Moje poznámka"), self.cfg), [])

    def test_fake_test_task_becomes_card(self):
        evs = d.easy8_events(issue(d.TEST_TASK_PREFIX + " ACME 401"), self.cfg)
        self.assertEqual(len(evs), 1)
        self.assertFalse(evs[0]["from_marek"])
        self.assertEqual(d.classify(evs[0], self.cfg), ("card", "assigned to you with a note"))

    def test_prefix_must_start_the_subject(self):
        self.assertEqual(d.easy8_events(issue("Re: " + d.TEST_TASK_PREFIX), self.cfg), [])

    def test_task_from_someone_else_unchanged(self):
        evs = d.easy8_events(issue("Real request", author={"id": 5, "name": "Petra"}), self.cfg)
        self.assertEqual(d.classify(evs[0], self.cfg)[0], "card")

    def test_marek_comment_on_real_own_task_is_still_his(self):
        j = {"id": 9, "user": MAREK, "notes": "<p>done</p>", "created_on": "2026-11-28T11:00:00Z"}
        i = issue("Real own task", journals=[j])
        i["issue"]["assigned_to"] = {"id": 5, "name": "Petra"}
        self.assertEqual([e["from_marek"] for e in d.easy8_events(i, self.cfg)], [True])

    def test_replay_704255_creation_attachment_comment_makes_a_card(self):
        # captured 28 Nov: made by Marek's account, attachment journal, then his comment; once no card (cause: the
        # creation event only existed without journals, and his journals closed the thread)
        pl = json.load(open(Path(__file__).parent / "fixtures" / "easy8_704255.json"))
        evs = d.normalise({"easy8_issues": [pl]}, self.cfg)
        self.assertTrue(evs[0]["key"].startswith("easy8:704255:assigned:"))
        self.assertFalse(any(e["from_marek"] for e in evs))
        self.assertEqual(d.classify(evs[0], self.cfg)[0], "card")

    def test_step_prompt_fills_text(self):
        step = d.fill({"label": "oprava", "prompt": "Najdi příčinu a oprav: {text}"}, {"text": "401 since Thursday"})
        self.assertEqual(step["prompt"], "Najdi příčinu a oprav: 401 since Thursday")


if __name__ == "__main__":
    unittest.main()
