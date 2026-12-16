import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch
import collect as c


class TestDiscovery(unittest.TestCase):
    def setUp(self):
        self.cfg = json.loads(c.DEFAULTS.read_text())
        self.note = "a" * 24
        self.video = "1234567890123456789"

    def test_no_account_no_io(self):
        with patch.object(c, "mcp_read") as mcp, patch.object(c, "cli_read") as cli:
            report = asyncio.run(c.run(self.cfg, "search", "纯稚"))
            self.assertEqual(report["candidates"], [])
            cli.assert_not_called()
            mcp.assert_not_called()

    def test_search_shapes(self):
        rows = list(
            c.parse(
                "douyin",
                json.dumps({"data": [{"aweme_info": {"aweme_id": self.video, "desc": "纯稚"}}]}),
            )
        )
        self.assertTrue(rows[0]["url"].endswith(self.video))
        rows = list(
            c.parse(
                "xiaohongshu",
                {
                    "feeds": [
                        {
                            "id": self.note,
                            "noteCard": {"displayTitle": "猫猫"},
                            "xsecToken": "secret",
                        }
                    ]
                },
            )
        )
        self.assertEqual(rows[0]["hint"], "猫猫")
        self.assertNotIn("secret", str(rows))

    def test_cli_shapes_and_redaction(self):
        for site, url in (
            ("douyin", "https://www.douyin.com/video/" + self.video),
            ("xiaohongshu", "https://www.xiaohongshu.com/explore/" + self.note),
        ):
            data = {
                "ok": True,
                "data": [
                    {
                        "url": url + "?xsec_token=secret",
                        "title": "嗑糖 @someone https://test.org/secret",
                        "published_at": "2026-01-01",
                        "author": "secret",
                    }
                ],
            }
            row = list(c.parse(site, data))[0]
            self.assertEqual(row["url"], url)
            self.assertEqual(row["hint"], "嗑糖")
            self.assertIsNone(row["at"])

    def test_group(self):
        rows = list(
            c.parse(
                "douban",
                "| 2026/11/10 | [纯稚](https://www.douban.com/group/topic/123456789/) | 123456789 |",
            )
        )
        self.assertEqual(rows[0]["hint"], "纯稚")
        self.cfg["douban"]["via"] = "mcp"
        self.assertIn("权限", c.permitted("douban", self.cfg))

    def test_allowlist(self):
        self.assertIsNone(
            c.safe_link("douyin", "https://www.douyin.com.example/video/" + self.video)
        )
        self.assertIsNone(
            c.safe_link("douban", "https://www.douban.com/group/topic/123456789/other")
        )
        self.cfg["douyin"].update(via="mcp", mcp="https://remote.example")
        self.assertTrue(c.permitted("douyin", self.cfg))

    def test_errors_and_duplicates(self):
        self.cfg["xiaohongshu"]["via"] = self.cfg["douyin"]["via"] = "mcp"
        items = [{"note_id": self.note}, {"note_id": self.note}, {"note_id": "b" * 24}]
        with patch.object(
            c, "mcp_read", AsyncMock(side_effect=[RuntimeError("secret"), items])
        ), patch.object(c, "public_ids", return_value={"b" * 24}):
            result = asyncio.run(c.run(self.cfg, "search", "纯稚"))
            self.assertEqual(len(result["candidates"]), 1)
            self.assertNotIn("secret", str(result))
            self.assertIn("失败", result["sources"]["douyin"]["status"])

    def test_douban_cli(self):
        payload = {
            "ok": True,
            "data": [{"id": "123456789", "href": "/group/topic/123456789/", "title": "纯稚"}],
        }
        with patch.object(
            c,
            "command_json",
            AsyncMock(side_effect=[{"ok": True, "data": {"group_id": "765667"}}, payload]),
        ):
            rows = list(c.parse("douban", asyncio.run(c.cli_read("douban", self.cfg, "纯稚"))))
            self.assertEqual(rows[0]["url"], "https://www.douban.com/group/topic/123456789/")
        with patch.object(
            c, "command_json", AsyncMock(return_value={"ok": True, "data": {"group_id": "000000"}})
        ) as cmd:
            with self.assertRaises(ValueError):
                asyncio.run(c.cli_read("douban", self.cfg, "纯稚"))
            self.assertEqual(cmd.await_count, 1)

    def test_exact_args(self):
        self.assertEqual(c.args_for("douyin", self.cfg, "纯稚")["sort_type"], "2")
        self.assertEqual(
            c.args_for("xiaohongshu", self.cfg, "纯稚")["filters"]["publish_time"], "一周内"
        )
        self.assertEqual(c.args_for("douban", self.cfg, "纯稚")["id"], "765667")


if __name__ == "__main__":
    unittest.main()
