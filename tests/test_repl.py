"""Tests for REPL turn handling and live-display pausing."""

import asyncio
from contextlib import contextmanager
from io import StringIO
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from rich.console import Console
from rich.text import Text
from claude_agent_sdk import PermissionResultAllow, ToolPermissionContext

from claude_agent_cli import ui
from claude_agent_cli.permissions import create_permission_callback
from prompt_toolkit.completion import CompleteEvent
from prompt_toolkit.document import Document

import subprocess

from claude_agent_sdk import RateLimitInfo

from claude_agent_cli.repl import ReplCompleter, create_key_bindings, git_location, is_slash_command, limit_countdown, run_shell, run_turn


def test_tab_or_right_takes_the_suggested_prompt():
    from prompt_toolkit import PromptSession
    from prompt_toolkit.input import create_pipe_input
    from prompt_toolkit.output import DummyOutput

    with create_pipe_input() as inp:
        session = PromptSession(
            input=inp, output=DummyOutput(), key_bindings=create_key_bindings(suggestion=lambda: "run the tests")
        )
        inp.send_text("\t\r")
        assert session.prompt() == "run the tests"
        inp.send_text("\x1b[C\r")  # Right arrow
        assert session.prompt() == "run the tests"
        inp.send_text("fix\t\r")  # once you type, Tab no longer takes it
        assert session.prompt() == "fix"


@pytest.mark.asyncio
async def test_tap_shows_every_raw_frame_and_keeps_them_all(monkeypatch):
    from claude_agent_sdk import ClaudeAgentOptions
    from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport
    from claude_agent_cli.agent import AgentInteractiveSession, Tap
    from claude_agent_cli.config import CagentConfig

    frames = [{"type": "result"}, {"type": "prompt_suggestion", "suggestion": "run the tests"}]

    async def fake_read(self):
        for frame in frames:
            yield frame

    monkeypatch.setattr(SubprocessCLITransport, "read_messages", fake_read)
    session = AgentInteractiveSession(config=CagentConfig(), api_key="sk-test")
    tap = Tap(ClaudeAgentOptions(), session._on_raw)
    assert [frame async for frame in tap.read_messages()] == frames
    assert session.suggestion == "run the tests"  # the SDK's parser drops these; the tap catches them


def _complete(completer, text):
    return [(c.text, c.display_meta_text) for c in completer.get_completions(Document(text), CompleteEvent())]


def test_completer_menu(tmp_path):
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "main.py").write_text("")
    (tmp_path / ".git").mkdir()
    completer = ReplCompleter(tmp_path)
    completer.sdk_commands = [
        {"name": "compact", "description": "Clear history but keep a summary. More detail here."},
        {"name": "code-review", "description": "Review the diff"},
        {"name": "model", "description": "shadowed by cagent's own /model"},
    ]

    assert _complete(completer, "/mo") == [("/model", "Show or switch the model")]
    assert ("/compact", "Clear history but keep a summary") in _complete(completer, "/")
    assert [t for t, _ in _complete(completer, "/rev")] == ["/code-review"]  # substring match
    assert [t for t, _ in _complete(completer, "/c")][:2] == ["/credits", "/cost"]  # prefix matches first
    assert [t for t, _ in _complete(completer, "/permission a")] == ["ask", "acceptEdits"]
    assert _complete(completer, "/help me") == []
    assert _complete(completer, "explain this") == []

    assert [t for t, _ in _complete(completer, "look at @s")] == ["rc"]
    assert [t for t, _ in _complete(completer, "look at @src/")] == ["main.py"]
    assert [t for t, _ in _complete(completer, "@")] == ["src"]  # .git is hidden
    assert _complete(completer, "mail me@s") == []


def test_pasted_paths_are_prompts_not_commands():
    assert is_slash_command("/model opus")
    assert is_slash_command("/help")
    assert not is_slash_command("/var/folders/ng/T/paste-1.png also check this")
    assert not is_slash_command("/Users/me/shot.png")
    assert not is_slash_command("describe /tmp/x.png")


@pytest.mark.asyncio
async def test_second_interrupt_drops_a_stuck_turn(monkeypatch):
    presses = []

    @contextmanager
    def fake_keys(on_interrupt):
        presses.append(on_interrupt)
        yield

    monkeypatch.setattr("claude_agent_cli.repl.interrupt_keys", fake_keys)

    class StuckSession:
        interrupts = 0

        async def query(self, text, images=()):
            await asyncio.Event().wait()  # Claude never finishes

        async def interrupt(self):
            self.interrupts += 1  # and ignores the interrupt

    session = StuckSession()
    task = asyncio.ensure_future(run_turn(session, "hi"))
    await asyncio.sleep(0)

    presses[0]()
    await asyncio.sleep(0)
    assert session.interrupts == 1
    assert not task.done()

    presses[0]()
    await asyncio.wait_for(task, 1)
    assert not task.cancelled()  # the turn is dropped, the REPL keeps running
    assert task.cancelling() == 0


def test_pause_and_resume_live(monkeypatch):
    monkeypatch.setattr(ui, "console", Console(file=StringIO(), force_terminal=True))
    ui.start_live(Text("partial reply"))
    ui.pause_live()
    assert ui._live is None

    ui.resume_live()
    assert ui._live is not None
    ui.stop_live()
    assert ui._live is None and ui._paused is None


@pytest.mark.asyncio
async def test_permission_prompt_hides_streaming_reply():
    cb = create_permission_callback(permission_mode="default", is_interactive=True)
    order = MagicMock()

    with patch("sys.stdin.isatty", return_value=True), \
         patch("claude_agent_cli.permissions.pause_live", order.pause), \
         patch("claude_agent_cli.permissions.resume_live", order.resume), \
         patch("claude_agent_cli.permissions._ask", AsyncMock(side_effect=lambda name: (order.ask(), "y")[1])):
        result = await cb("Bash", {"command": "ls"}, ToolPermissionContext(tool_use_id="t1"))

    assert isinstance(result, PermissionResultAllow)
    assert [c[0] for c in order.mock_calls] == ["pause", "ask", "resume"]


@pytest.mark.asyncio
async def test_switch_agent_keeps_conversation_and_sends_persona(monkeypatch):
    from claude_agent_cli.agent import AgentInteractiveSession
    from claude_agent_cli.config import CagentConfig

    session = AgentInteractiveSession(config=CagentConfig(), api_key="sk-test")
    session.active_session_id = "s1"
    sent = []

    class FakeClient:
        async def query(self, prompt):
            # A pending note arrives as a one-message stream of text blocks; flatten it to compare.
            if not isinstance(prompt, str):
                prompt = "".join(b["text"] for m in [m async for m in prompt] for b in m["message"]["content"])
            sent.append(prompt)

        async def receive_messages(self):
            return
            yield

        async def disconnect(self):
            pass

    session.client = FakeClient()
    session.listen()

    async def fake_start():
        session.client = FakeClient()
        session.listen()

    monkeypatch.setattr(session, "start", fake_start)

    await session.switch_agent("reviewer")
    assert session.resume == "s1"
    assert session.agent_name == "reviewer"

    await session.query("look at main.py")
    await session.query("and utils.py")
    assert sent[0].startswith("[Agent persona switched to REVIEWER.")
    assert sent[0].endswith("look at main.py")
    assert sent[1] == "and utils.py"  # the note rides on one message only


def test_run_command_reports_errors_before_streaming(monkeypatch):
    from typer.testing import CliRunner
    from claude_agent_cli.cli import app

    async def boom(**kwargs):
        raise RuntimeError("options failed")

    monkeypatch.setattr("claude_agent_cli.cli.run_single_turn", boom)
    result = CliRunner().invoke(app, ["run", "hello"])

    assert result.exit_code == 1
    assert "options failed" in result.output


def test_git_location(tmp_path):
    def git(*args, cwd=tmp_path / "repo"):
        subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)

    assert git_location(tmp_path) == ""
    git("init", "-q", "-b", "main", "repo", cwd=tmp_path)
    assert git_location(tmp_path / "repo") == "main"  # no commits yet
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init")
    git("worktree", "add", "-q", "-b", "feat", str(tmp_path / "wt"))
    assert git_location(tmp_path / "wt") == "feat (worktree wt)"
    git("checkout", "-q", "--detach")
    assert git_location(tmp_path / "repo") == "detached"


def test_limit_countdown():
    info = RateLimitInfo(status="allowed", resets_at=10_000, rate_limit_type="five_hour")
    assert limit_countdown(info, now=10_000 - 2 * 3600 - 5 * 60 - 30) == "five hour resets in 2h 05m"
    assert limit_countdown(info, now=10_001) == ""
    assert limit_countdown(RateLimitInfo(status="allowed"), now=0) == ""
    assert limit_countdown(None) == ""


def test_bang_command_output_goes_to_claude_next_turn(tmp_path, monkeypatch):
    monkeypatch.setenv("SHELL", "/bin/sh")
    (tmp_path / "marker.txt").write_text("")
    note = run_shell("ls; echo oops >&2; exit 3", tmp_path)
    assert note.startswith("[I ran `ls; echo oops >&2; exit 3` in the shell (exit code 3)")
    assert "marker.txt" in note and "oops" in note  # runs in the work dir, keeps stderr

    note = run_shell("yes x | head -c 50000", tmp_path)
    assert len(note) < 31_000  # huge output is cut to its tail before it reaches Claude


def test_esc_esc_on_an_empty_prompt_opens_rewind():
    from prompt_toolkit import PromptSession
    from prompt_toolkit.input import create_pipe_input
    from prompt_toolkit.output import DummyOutput

    import threading

    with create_pipe_input() as inp:
        session = PromptSession(input=inp, output=DummyOutput(), key_bindings=create_key_bindings())
        inp.send_text("\x1b\x1b")
        assert session.prompt() == "/rewind"
        # With text typed, Esc Esc leaves it alone. Enter comes later, as from a person: sent with the
        # escapes, the parser would read the second Esc and Enter as Esc+Enter (new line).
        session.app.timeoutlen = session.app.ttimeoutlen = 0.05  # how long a lone Esc waits for a second key
        inp.send_text("draft\x1b\x1b")
        threading.Timer(0.5, inp.send_text, ["\r"]).start()
        assert session.prompt() == "draft"


@pytest.mark.asyncio
async def test_rewind_menu_restores_what_was_picked(monkeypatch):
    from claude_agent_cli import repl
    from claude_agent_cli.sessions import Prompt

    prompts = [Prompt("u1", None, "first"), Prompt("u2", "a1", "second\nline")]
    monkeypatch.setattr(repl, "list_prompts", lambda session_id, work_dir: prompts)
    session = MagicMock(active_session_id="s1", rewind=AsyncMock())

    monkeypatch.setattr(repl, "choose", AsyncMock(side_effect=[1, "both"]))
    assert await repl.rewind(session, Path(".")) == "second\nline"  # back in the input to edit
    session.rewind.assert_awaited_once_with("u2", "a1", files=True, conversation=True)

    session.rewind.reset_mock()
    monkeypatch.setattr(repl, "choose", AsyncMock(side_effect=[0, "code"]))
    assert await repl.rewind(session, Path(".")) == ""  # the conversation stays, so nothing to re-edit
    session.rewind.assert_awaited_once_with("u1", None, files=True, conversation=False)

    session.rewind.reset_mock()
    monkeypatch.setattr(repl, "choose", AsyncMock(side_effect=[1, "cancel"]))
    assert await repl.rewind(session, Path(".")) == ""
    session.rewind.assert_not_awaited()


def test_ctrl_v_attaches_the_clipboard_image():
    from prompt_toolkit import PromptSession
    from prompt_toolkit.input import create_pipe_input
    from prompt_toolkit.output import DummyOutput

    clipboard = ["[Image #1]", None]
    with create_pipe_input() as inp:
        session = PromptSession(
            input=inp, output=DummyOutput(), key_bindings=create_key_bindings(paste_image=lambda: clipboard.pop(0))
        )
        inp.send_text("what is \x16 \x16?\r")  # Ctrl+V twice; the second time the clipboard holds no image
        assert session.prompt() == "what is [Image #1] ?"


@pytest.mark.asyncio
async def test_resume_menu_switches_to_the_picked_conversation(monkeypatch):
    from types import SimpleNamespace

    from claude_agent_cli import repl
    from claude_agent_cli.sessions import Prompt

    found = [SimpleNamespace(session_id=i, custom_title=t, first_prompt=None, summary=None, last_modified=0, created_at=0)
             for i, t in (("now", "this one"), ("old", "fix the login bug"))]
    monkeypatch.setattr(repl, "get_sessions", lambda directory, limit: found)
    monkeypatch.setattr(repl, "list_prompts", lambda session_id, work_dir: [Prompt("u1", None, "fix the login bug")])
    menu = AsyncMock(return_value="old")
    monkeypatch.setattr(repl, "choose", menu)
    session = MagicMock(active_session_id="now", resume=None, switch_session=AsyncMock())

    await repl.resume(session, Path("."))
    assert [value for value, _ in menu.await_args.args[1]] == ["old"]  # the conversation you're in isn't offered
    session.switch_session.assert_awaited_once_with("old")

    session.switch_session.reset_mock()
    await repl.resume(session, Path("."), "given-id")  # /resume ID skips the menu
    session.switch_session.assert_awaited_once_with("given-id")


@pytest.mark.parametrize("edge, resized", [(64, False), (5120, True)])
def test_clipboard_image_shrinks_only_big_screenshots(monkeypatch, edge, resized):
    import re
    import struct
    import sys
    from types import SimpleNamespace

    from claude_agent_cli import repl

    png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + struct.pack(">II", edge, edge // 2) + b"rest"
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append(cmd[0])
        if cmd[0] == "osascript":  # writes the clipboard's PNG where the script says
            Path(re.search(r'POSIX file "([^"]+)"', " ".join(cmd)).group(1)).write_bytes(png)
        return SimpleNamespace(returncode=0, stdout=b"")

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(repl.subprocess, "run", fake_run)
    assert repl.clipboard_image() == png
    assert calls == (["osascript", "sips"] if resized else ["osascript"])  # sips -Z would enlarge a small image


def test_clipboard_without_an_image_gives_none(monkeypatch):
    import sys
    from types import SimpleNamespace

    from claude_agent_cli import repl

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(repl.subprocess, "run", lambda cmd, **kwargs: SimpleNamespace(returncode=1, stdout=b""))
    assert repl.clipboard_image() is None
