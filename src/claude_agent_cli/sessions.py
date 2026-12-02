"""Session management utilities for claude-agent-cli."""

from __future__ import annotations

import os
from datetime import datetime
from pathlib import Path
from typing import Any, List, NamedTuple, Optional
from rich.table import Table
from claude_agent_sdk import SDKSessionInfo, get_session_messages, list_sessions
from claude_agent_cli.config import load_config
from claude_agent_cli.ui import console


def get_sessions(directory: Optional[str] = None, limit: int = 15) -> list[SDKSessionInfo]:
    """Retrieve sessions for the given directory or current workspace."""
    target_dir = directory or str(Path.cwd())
    # Transcripts live in cagent's isolated claude_home, and list_sessions only reads os.environ.
    os.environ["CLAUDE_CONFIG_DIR"] = str(load_config().claude_home)
    try:
        return list_sessions(directory=target_dir, limit=limit)
    except Exception:
        return []


def session_label(s: SDKSessionInfo) -> str:
    """'Oct 25 14:02 · fix the login bug', for the /resume menu."""
    when = datetime.fromtimestamp((s.last_modified or s.created_at or 0) / 1000).strftime("%b %d %H:%M")
    title = " ".join((s.custom_title or s.first_prompt or s.summary or "Interactive conversation").split())
    return f"{when} · {title[:70]}"


class Prompt(NamedTuple):
    uuid: str  # what rewind_files takes
    before: Optional[str]  # the entry just before it, where a conversation rewind cuts; None for the first prompt
    text: str


def typed_text(content: Any) -> Optional[str]:
    """What the user typed in a transcript user entry; None for tool results and entries the CLI injects."""
    if isinstance(content, list):
        if any(block.get("type") == "tool_result" for block in content):
            return None
        texts = [block.get("text", "") for block in content if block.get("type") == "text"]
        content = texts[-1] if texts else "(image)"  # a pending note goes first, the typed text last
    # shortcut: injected entries are spotted by their markers, so a prompt typed as "<tag>…" is skipped too.
    if not isinstance(content, str) or content.startswith(("<", "[Request interrupted")):
        return None
    return content


def list_prompts(session_id: str, directory: Path) -> list[Prompt]:
    """The user's prompts in a session's current conversation, oldest first."""
    os.environ["CLAUDE_CONFIG_DIR"] = str(load_config().claude_home)
    messages = get_session_messages(session_id, directory=str(directory))
    prompts = []
    for i, msg in enumerate(messages):
        text = typed_text(msg.message.get("content")) if msg.type == "user" else None
        if text is not None:
            prompts.append(Prompt(msg.uuid, messages[i - 1].uuid if i else None, text))
    return prompts


def render_sessions_table(sessions: list[SDKSessionInfo]) -> Table:
    """Render sessions list as a rich table."""
    table = Table(
        title="Saved Agent Sessions",
        border_style="dim",
        show_header=True,
        header_style="bold cyan",
    )
    table.add_column("Session ID", style="bold yellow", width=38)
    table.add_column("Created / Modified", style="dim", width=18)
    table.add_column("Branch", style="green", width=12)
    table.add_column("Summary / First Prompt", style="white", min_width=25)

    if not sessions:
        table.add_row("-", "-", "-", "No recorded sessions found in this workspace.")
        return table

    for s in sessions:
        ts = s.created_at or s.last_modified
        try:
            time_str = datetime.fromtimestamp(ts / 1000.0).strftime("%b %d %H:%M")
        except Exception:
            time_str = "-"

        summary = s.custom_title or s.first_prompt or s.summary or "Interactive conversation"
        summary = summary.strip().replace("\n", " ")
        if len(summary) > 45:
            summary = summary[:42] + "..."

        branch = s.git_branch or "-"
        table.add_row(s.session_id, time_str, branch, summary)

    return table
