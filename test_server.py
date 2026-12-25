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
            github.side_effect = [data, []]
            self.assertTrue(check_issue("a/app", "1")["state"].startswith(expected))

    @patch("server.github")
    def test_open_pull_request_with_closing_reference(self, github):
        watched = dict(state="open", comments=0, assignees=[])
        pr = dict(state="open", pull_request={}, body="See #1",
                  repository_url="https://api.github.com/repos/a/app",
                  html_url="https://github.com/a/app/pull/2")
        pr["pull_request"] = {"url": "https://api.github.com/repos/a/app/pulls/2"}
        timeline = [{"event": "cross-referenced", "source": {"issue": pr}}]
        github.side_effect = [watched, timeline]
        self.assertEqual(check_issue("a/app", "1")["availability"], "open")
        pr["body"] = "Fixes #1"
        github.side_effect = [watched, timeline]
        result = check_issue("a/app", "1")
        self.assertEqual(result["availability"], "unavailable")
        self.assertEqual(result["evidence"], pr["html_url"])
        pr["state"] = "closed"
        github.side_effect = [watched, timeline]
        self.assertEqual(check_issue("a/app", "1")["availability"], "open")
