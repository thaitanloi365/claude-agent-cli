"""Tests for listing cagent's saved sessions."""

import json
import re
from unittest.mock import MagicMock

from claude_agent_cli import sessions


def test_get_sessions_reads_cagent_claude_home(tmp_path, monkeypatch):
    """Sessions come from cagent's isolated claude_home, not ~/.claude."""
    claude_home = tmp_path / "claude_home"
    workspace = tmp_path / "work"
    workspace.mkdir()
    project = claude_home / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(workspace.resolve()))
    project.mkdir(parents=True)
    session_id = "11111111-2222-3333-4444-555555555555"
    line = {
        "type": "user",
        "sessionId": session_id,
        "cwd": str(workspace),
        "timestamp": "2026-10-25T00:00:00.000Z",
        "message": {"role": "user", "content": "hello"},
    }
    (project / f"{session_id}.jsonl").write_text(json.dumps(line) + "\n")

    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "elsewhere"))
    monkeypatch.setattr(sessions, "load_config", lambda: MagicMock(claude_home=claude_home))

    assert [s.session_id for s in sessions.get_sessions(str(workspace))] == [session_id]


def test_list_prompts_finds_typed_prompts_and_where_to_cut(tmp_path, monkeypatch):
    workspace = tmp_path / "work"
    workspace.mkdir()
    project = tmp_path / "home" / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(workspace.resolve()))
    project.mkdir(parents=True)
    session_id = "11111111-2222-3333-4444-555555555555"
    entries = [  # (uuid, type, content), each chained to the one before
        ("u1", "user", "first"),
        ("a1", "assistant", [{"type": "text", "text": "ok"}]),
        ("t1", "user", [{"type": "tool_result", "tool_use_id": "x", "content": "done"}]),
        ("a2", "assistant", [{"type": "text", "text": "ok"}]),
        ("u2", "user", [{"type": "text", "text": "[I ran `ls`...]"}, {"type": "text", "text": "second"}]),
        ("a3", "assistant", [{"type": "text", "text": "ok"}]),
        ("n1", "user", "<task-notification>done</task-notification>"),
        ("a4", "assistant", [{"type": "text", "text": "ok"}]),
        ("i1", "user", [{"type": "text", "text": "[Request interrupted by user]"}]),
        ("u3", "user", "third"),
    ]
    ids = {name: f"00000000-0000-0000-0000-{i:012d}" for i, (name, _, _) in enumerate(entries, 1)}
    lines, parent = [], None
    for name, kind, content in entries:
        lines.append(json.dumps({
            "type": kind, "uuid": ids[name], "parentUuid": parent, "sessionId": session_id, "cwd": str(workspace),
            "timestamp": "2026-10-25T00:00:00.000Z", "message": {"role": kind, "content": content},
        }))
        parent = ids[name]
    (project / f"{session_id}.jsonl").write_text("\n".join(lines) + "\n")
    monkeypatch.setattr(sessions, "load_config", lambda: MagicMock(claude_home=tmp_path / "home"))

    assert sessions.list_prompts(session_id, workspace) == [
        sessions.Prompt(ids["u1"], None, "first"),
        sessions.Prompt(ids["u2"], ids["a2"], "second"),  # the typed text, not the note sent with it
        sessions.Prompt(ids["u3"], ids["i1"], "third"),
    ]
