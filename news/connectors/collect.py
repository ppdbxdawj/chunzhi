# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.29.0"]
# ///
"""Read-only local discovery. Never publishes or reads browser credentials."""

import argparse
import asyncio
import json
import os
import re
import shutil
import sys
from contextlib import AsyncExitStack
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = Path.home() / ".config" / "chunzhi"
CONFIG = STATE / "settings.json"
DEFAULTS = HERE / "settings.example.json"
TOOLS = {"douyin": "search_videos", "xiaohongshu": "search_feeds", "douban": "list-group-topics"}
LABEL = {"douyin": "抖音", "xiaohongshu": "小红书", "douban": "豆瓣"}
PATHS = {
    "douyin": ("www.douyin.com/video/", r"[0-9]{15,22}"),
    "xiaohongshu": ("www.xiaohongshu.com/explore/", r"[a-f0-9]{24}"),
    "douban": ("www.douban.com/group/topic/", r"[0-9]{5,14}"),
}
TZ = timezone(timedelta(hours=8))
LIMIT = 8_000_000


def safe_link(site, raw):
    base, shape = PATHS[site]
    value = str(raw)
    found = re.fullmatch(shape, value)
    if not found:
        route = re.escape(base)
        if site == "xiaohongshu":
            route = r"(?:www\.xiaohongshu\.com/(?:explore|search_result|discovery/item)/|www\.rednote\.com/(?:zh/)?discovery/item/)"
        found = re.fullmatch(r"https://" + route + "(" + shape + r")/?(?:[?#].*)?", value)
        if not found:
            return
        value = found[1]
    return "https://" + base + value + ("/" if site == "douban" else "")


def clean(value):
    value = re.sub(r"[\x00-\x1f<>\u202a-\u202e]", " ", str(value or ""))
    value = re.sub(
        r"https?://\S+|@\S+|(?:cookie|xsec|token|bearer|authorization).*", "", value, flags=re.I
    )
    return " ".join(value.split())[:96]


def parse(site, obj):
    """Yield candidate URLs. Timestamps, captions and relevance still require review."""
    if isinstance(obj, str):
        if len(obj.encode()) > LIMIT:
            raise ValueError("response too large")
        try:
            decoded = json.loads(obj)
        except json.JSONDecodeError:
            if site == "douban":
                for row in obj.splitlines():
                    m = re.search(
                        r"\[(.{1,240}?)\]\((https://www\.douban\.com/group/topic/\d+/?(?:\?[^)]*)?)\)",
                        row,
                    )
                    if m:
                        yield from parse(site, {"title": m[1], "url": m[2]})
            return
        if isinstance(decoded, (dict, list)):
            yield from parse(site, decoded)
    elif isinstance(obj, list):
        for row in obj:
            yield from parse(site, row)
    elif isinstance(obj, dict):
        # Only walk search result envelopes. Ignore user, comment, device and media metadata.
        card = obj.get("noteCard") or obj.get("note_card") or {}
        url = obj.get("url") or obj.get("share_url")
        if site == "xiaohongshu":
            ident = obj.get("noteId") or obj.get("note_id") or (obj.get("id") if card else None)
        elif site == "douyin":
            ident = obj.get("aweme_id") or obj.get("awemeId") or obj.get("video_id")
        else:
            url = url or obj.get("href")
            ident = obj.get("topic_id") or (obj.get("id") if obj.get("href") else None)
        url = safe_link(site, ident) or safe_link(site, url)
        if url:
            name = clean(
                obj.get("title")
                or obj.get("desc")
                or card.get("displayTitle")
                or card.get("display_title")
            )
            yield {"url": url, "hint": name, "at": None, "basis": None, "label": ""}
            return
        for key in (
            "feeds",
            "data",
            "items",
            "list",
            "results",
            "result",
            "aweme_list",
            "aweme_info",
            "videos",
            "topics",
        ):
            if key in obj:
                yield from parse(site, obj[key])


def args_for(site, cfg, keyword):
    limit = cfg["limit"]
    if site == "douyin":
        return dict(keyword=keyword, count=limit, channel="video", sort_type="2", publish_time="7")
    if site == "xiaohongshu":
        return dict(keyword=keyword, filters={"sort_by": "最新", "publish_time": "一周内"})
    date = (datetime.now(TZ) - timedelta(days=7)).date()
    return {"id": cfg[site]["group"], "from_date": str(date)}


def permitted(site, cfg):
    src = cfg[site]
    via = src.get("via", "")
    if not via:
        return "未启用"
    if site == "douban":
        if via not in ("mcp", "douban-group-cli") or src.get("authorized") is not True:
            return "未确认小组采集权限"
        if via == "douban-group-cli":
            return "" if shutil.which(via) else "未安装 douban-group-cli"
        entry = Path(src.get("entry", "")).expanduser()
        if not (
            entry.is_absolute()
            and entry.is_file()
            and entry.name == "index.js"
            and re.fullmatch(r"\d+", src["group"])
        ):
            return "待填写已构建的豆瓣 MCP 入口"
        if not shutil.which("node"):
            return "缺少 Node.js"
    elif via == "opencli":
        if not shutil.which("opencli"):
            return "尚未安装 OpenCLI"
    elif via != "mcp" or src.get("mcp") != json.loads(DEFAULTS.read_text())[site]["mcp"]:
        return "只连接模板指定的本机 MCP 地址"
    return ""


async def mcp_read(site, cfg, keyword, probe=False):
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
    from mcp.client.streamable_http import streamable_http_client
    import httpx

    async with AsyncExitStack() as stack:
        if site == "douban":
            params = StdioServerParameters(
                command="node", args=[str(Path(cfg[site]["entry"]).expanduser())]
            )
            err = stack.enter_context(open(os.devnull, "w"))
            r, w = await stack.enter_async_context(stdio_client(params, errlog=err))
        else:
            headers = {}
            if site == "douyin" and (token := os.getenv("CHUNZHI_DY_MCP_TOKEN")):
                headers["Authorization"] = "Bearer " + token
            http = await stack.enter_async_context(
                httpx.AsyncClient(
                    headers=headers, trust_env=False, follow_redirects=False, timeout=40
                )
            )
            r, w, _ = await stack.enter_async_context(
                streamable_http_client(cfg[site]["mcp"], http_client=http)
            )
        session = await stack.enter_async_context(ClientSession(r, w))
        await session.initialize()
        names = {t.name for t in (await session.list_tools()).tools}
        if TOOLS[site] not in names:
            raise LookupError("wrong MCP tool")
        if probe:
            return []
        result = await session.call_tool(TOOLS[site], args_for(site, cfg, keyword))
        if result.isError:
            raise RuntimeError("refused")
        if result.structuredContent:
            return result.structuredContent
        return [part.text for part in result.content if part.type == "text"]


async def cli_read(site, cfg, keyword, probe=False):
    if site == "douban":
        group = await command_json(["douban-group-cli", "config"])
        if not group.get("ok") or group["data"]["group_id"] != cfg["douban"]["group"]:
            raise ValueError("unexpected group")
        if probe:
            return []
        return await command_json(
            ["douban-group-cli", "search", keyword, "-limit", str(cfg["limit"])]
        )
    args = (
        ["opencli", "doctor"]
        if probe
        else ["opencli", site, "search", keyword, "--limit", str(cfg["limit"]), "-f", "json"]
    )
    if not probe and site == "xiaohongshu":
        args += ["--sort", "latest", "--publish-time", "week"]
    result = await command_json(args)
    if probe and not result.get("data", result).get("extensionConnected"):
        raise ConnectionError("bridge")
    return result


async def command_json(args):
    env = {k: v for k, v in os.environ.items() if k != "CHUNZHI_DY_MCP_TOKEN"}
    proc = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=env
    )
    try:
        data, _ = await proc.communicate()
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
    if proc.returncode or len(data) > LIMIT:
        raise RuntimeError("CLI unavailable")
    return json.loads(data)


def public_ids():
    file = HERE.parent / "feed.json"

    def key(url):
        return url.strip("/").split("/")[-1]

    return {key(l["url"]) for t in json.loads(file.read_text())["items"] for l in t["links"]}


async def run(cfg, action, keyword, only=None):
    if (
        type(cfg.get("limit")) is not int
        or not 1 <= cfg["limit"] <= 20
        or not re.fullmatch(r"[\w \u3400-\u9fff]{1,48}", keyword)
    ):
        raise ValueError("关键词或数量不符合要求")
    seen = public_ids()
    report = {
        "checked": datetime.now(TZ).isoformat(timespec="minutes"),
        "sources": {},
        "candidates": [],
    }
    for site in TOOLS:
        if only and site != only:
            continue
        reason = permitted(site, cfg)
        state = report["sources"][site] = {"status": reason, "new": 0}
        if reason:
            continue
        reader = mcp_read if cfg[site]["via"] == "mcp" else cli_read
        try:
            probe = action == "doctor"
            data = await asyncio.wait_for(reader(site, cfg, keyword, probe), timeout=55)
            if probe:
                state["status"] = (
                    "小组配置已核对，尚未验证平台登录"
                    if cfg[site]["via"] == "douban-group-cli"
                    else "工具已连接，尚未验证平台登录"
                )
                continue
            rows = list(parse(site, data))
            state["status"] = (
                "已解析，需核对原帖" if rows else "未解析到作品，请核对平台访问和返回格式"
            )
            for row in rows:
                key = row["url"].rstrip("/").split("/")[-1]
                if key in seen:
                    continue
                if site == "douban" and not re.search(
                    r"纯稚|白小纯|青稚|cczz|bxc|qzz|" + re.escape(keyword), row["hint"], re.I
                ):
                    continue
                seen.add(key)
                report["candidates"].append(row)
                state["new"] += 1
                if state["new"] >= cfg["limit"]:
                    break
        except (ImportError, ModuleNotFoundError):
            state["status"] = "请用 uv run collect.py 启动 MCP 依赖"
        except ConnectionError:
            state["status"] = "未连接浏览器扩展"
        except TimeoutError:
            state["status"] = "工具响应超时"
        except Exception:
            state["status"] = "读取失败，请在本机核对服务、登录和工具版本"
    return report


def setup(cfg):
    print("采集工具只在本机运行。直接按回车可保留原设置。不要填写账号、密码或 Cookie。")
    for site, label in LABEL.items():
        choices = {"0": "", "1": "mcp"}
        if site != "douban":
            choices["2"] = "opencli"
        else:
            choices["2"] = "douban-group-cli"
        options = "，".join(k + " " + (v or "关闭") for k, v in choices.items())
        src = cfg[site]
        selected = input(f"{label}（当前 {src.get('via') or '关闭'}） {options} › ").strip()
        if not selected:
            continue
        if selected not in choices:
            print("未识别选项，保持不变。")
            continue
        src["via"] = choices[selected]
        if site == "douban":
            src["authorized"] = False
            src["entry"] = ""
            if selected in {"1", "2"}:
                if (
                    input("你已有相应的小组采集许可吗？确认后输入 yes，回车跳过 › ").strip()
                    == "yes"
                ):
                    if selected == "1":
                        src["entry"] = input("本机豆瓣 MCP 的 dist/index.js 绝对路径 › ").strip()
                    src["authorized"] = True
                else:
                    src["via"] = ""
    import tempfile

    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(mode="w", dir=STATE, delete=False) as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    os.replace(f.name, CONFIG)
    print("已保存到本机", CONFIG)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["init", "setup", "doctor", "search"])
    p.add_argument("--site", choices=list(TOOLS))
    p.add_argument("--keyword")
    a = p.parse_args()
    if a.action == "init":
        STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not CONFIG.exists():
            with CONFIG.open("x") as f:
                os.chmod(CONFIG, 0o600)
                f.write(DEFAULTS.read_text())
        print(CONFIG)
        return
    cfg = json.loads((CONFIG if CONFIG.exists() else DEFAULTS).read_text())
    if a.action == "setup":
        setup(cfg)
        return
    data = asyncio.run(run(cfg, a.action, a.keyword or cfg["keywords"][0], a.site))
    if a.action == "search" and data["candidates"]:
        STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        file = STATE / ("review-" + datetime.now(TZ).strftime("%Y%m%d-%H%M%S-%f") + ".json")
        with file.open("x") as f:
            os.chmod(file, 0o600)
            json.dump(data, f, ensure_ascii=False, indent=2)
        print("本机待核对文件", file)
    for site, row in data["sources"].items():
        print(LABEL[site], row["status"], "·", row["new"], "个新链接")
    if a.action == "search" and not any(
        s["status"].startswith("已解析") for s in data["sources"].values()
    ):
        sys.exit(2)


if __name__ == "__main__":
    main()
