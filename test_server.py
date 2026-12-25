import unittest
from unittest.mock import patch

from server import check_issue, rank


def issue(repo, title, number):
    return dict(repository_url="https://api.github.com/repos/" + repo,
                title=title, number=number, labels=[], body="", created_at="2026-12-25")


class DiscoveryTests(unittest.TestCase):
    def test_goal_and_deduplication(self):
        items = [issue("a/docs", "documentation", 1),
                 issue("b/app", "layout", 2), issue("b/app", "unit tests", 3)]
        result = rank(items, "Testing", "", 90)
        self.assertEqual([item["number"] for item in result], [3, 1])

    def test_assigned_issue_drops_out(self):
        items = [issue("a/docs", "documentation", 1), issue("b/app", "layout", 2)]
        items[0]["assignees"] = [{"login": "dev"}]
        self.assertEqual(rank(items, "Documentation", "", 45)[0]["number"], 2)

    @patch("server.github")
    def test_watch_state_changes(self, github):
        for data, expected in [
            (dict(state="open", comments=1, assignees=[]), "Discussion"),
            (dict(state="open", assignees=["dev"]), "Assigned"),
            (dict(state="closed"), "Closed"),
        ]:
            github.return_value = data
            self.assertTrue(check_issue("a/app", "1")["state"].startswith(expected))
