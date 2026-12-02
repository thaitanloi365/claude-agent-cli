import asyncio
from unittest.mock import AsyncMock, MagicMock, call, patch

import pytest
from claude_agent_sdk import ResultMessage, StreamEvent

from claude_agent_cli import agent
from claude_agent_cli.config import CagentConfig


def _options(tmp_path, **flags):
    config = CagentConfig(claude_home=tmp_path, claude_settings_path=None, **flags)
    with patch.object(agent, "sync_skills_to_claude_home"), patch.object(agent, "get_active_mcp_servers", return_value={}):
        return agent.build_agent_options(config=config, api_key="k", agent_name="coder", cwd=tmp_path)


def test_session_flags_reach_the_sdk_options(tmp_path):
    options = _options(
        tmp_path,
        add_dirs=["/tmp/a"],
        allowed_tools=["Bash(git *)"],
        disallowed_tools=["Bash(rm *)"],
        append_system_prompt="Be terse.",
    )
    assert options.add_dirs == ["/tmp/a"]
    assert options.allowed_tools == ["Bash(git *)"]
    assert options.disallowed_tools == ["Bash(rm *)"]
    append = options.system_prompt["append"]
    assert "[Active Agent Persona: CODER]" in append and append.endswith("\n\nBe terse.")  # persona kept, text added last


def test_no_flags_keep_the_old_options(tmp_path):
    options = _options(tmp_path)
    assert options.allowed_tools == [] and options.disallowed_tools == [] and options.add_dirs == []
    assert not options.system_prompt["append"].endswith("Be terse.")


@pytest.mark.asyncio
async def test_resumed_one_shot_records_only_the_new_turns_cost(tmp_path):
    # The CLI reports a resumed session's total including earlier turns the ledger already holds.
    result = ResultMessage(
        subtype="success", duration_ms=1, duration_api_ms=1, is_error=False, num_turns=1,
        session_id="s1", total_cost_usd=0.50, usage={},
    )

    async def fake_query(**kwargs):
        yield result

    record = MagicMock()
    with patch.object(agent, "query", fake_query), \
         patch.object(agent, "build_agent_options"), \
         patch.object(agent, "get_session_spent", return_value=0.30), \
         patch.object(agent, "record_usage", record), \
         patch.object(agent, "print_turn_cost"):
        await agent.run_single_turn("hi", config=CagentConfig(claude_home=tmp_path), api_key="k", resume="s1")
    assert record.call_args.kwargs["cost_usd"] == pytest.approx(0.20)


def _session(**kwargs):
    session = agent.AgentInteractiveSession(config=CagentConfig(), api_key="sk-test", **kwargs)
    session.client = MagicMock(rewind_files=AsyncMock(), query=AsyncMock())
    return session


@pytest.mark.asyncio
async def test_rewind_undoes_files_then_reloads_the_conversation_up_to_the_cut():
    session = _session()
    session.active_session_id, session.session_spent = "s1", 0.4
    order = MagicMock()
    session.client.rewind_files = AsyncMock(side_effect=lambda uuid: order.files(uuid))
    session.restart = AsyncMock(side_effect=lambda: order.restart(session.resume_at))

    await session.rewind("u2", "a1", files=True, conversation=True)
    assert order.mock_calls == [call.files("u2"), call.restart("a1")]  # files first, while the old connection lives
    assert session.active_session_id == "s1" and session.session_spent == 0.4  # same session, same spend baseline


@pytest.mark.asyncio
async def test_rewind_to_the_first_prompt_starts_fresh():
    session = _session(resume="s0")
    session.active_session_id, session.session_spent = "s1", 0.4
    session.restart = AsyncMock()
    await session.rewind("u1", None, files=False, conversation=True)
    session.client.rewind_files.assert_not_awaited()
    assert session.active_session_id is None and session.resume is None and session.session_spent == 0.0


@pytest.mark.asyncio
async def test_start_turns_on_checkpoints_and_cuts_only_once(monkeypatch):
    session = _session()
    seen = []

    class FakeClient:
        def __init__(self, options, transport=None):
            seen.append((options.enable_file_checkpointing, options.resume_session_at))

        async def connect(self):
            pass

    monkeypatch.setattr(agent, "ClaudeSDKClient", FakeClient)
    monkeypatch.setattr(agent, "build_agent_options", lambda **kw: agent.ClaudeAgentOptions())
    monkeypatch.setattr(agent, "prompt_suggestions_enabled", lambda config: False)
    session.resume_at = "a1"
    await session.start()
    await session.start()  # a later restart (e.g. /agent) loads the whole conversation again
    assert seen == [(True, "a1"), (True, None)]


@pytest.mark.asyncio
async def test_a_pending_note_goes_in_its_own_block_before_the_prompt():
    session = _session()
    session.next_note = "[I ran `ls`]\nfoo\n\n"
    session.client.receive_messages = MagicMock(return_value=_no_messages())
    session.listen()
    await session.query("fix it")
    sent = [m async for m in session.client.query.await_args.args[0]]
    assert sent[0]["message"]["content"] == [
        {"type": "text", "text": "[I ran `ls`]\nfoo\n\n"},
        {"type": "text", "text": "fix it"},
    ]
    assert session.next_note == ""

    await session.query("plain")
    assert session.client.query.await_args.args[0] == "plain"  # no note: sent as a plain string, as before


async def _no_messages():
    return
    yield


@pytest.mark.asyncio
async def test_pasted_images_go_between_the_note_and_the_prompt():
    session = _session()
    session.next_note = "note\n\n"
    session.client.receive_messages = MagicMock(return_value=_no_messages())
    session.listen()
    await session.query("what is this?", ["AAAA"])
    sent = [m async for m in session.client.query.await_args.args[0]]
    assert [b["type"] for b in sent[0]["message"]["content"]] == ["text", "image", "text"]
    assert sent[0]["message"]["content"][1]["source"] == {"type": "base64", "media_type": "image/png", "data": "AAAA"}


@pytest.mark.asyncio
async def test_switch_session_resumes_with_that_sessions_spend():
    session = _session()
    session.active_session_id, session.session_spent = "now", 0.4
    seen = []
    session.restart = AsyncMock(side_effect=lambda: seen.append(session.resume))
    with patch.object(agent, "get_session_spent", return_value=1.5):
        await session.switch_session("old")
    assert seen == ["old"] and session.active_session_id == "old" and session.session_spent == 1.5


@pytest.mark.asyncio
async def test_failed_switch_reconnects_to_the_conversation_you_were_in():
    session = _session()
    session.active_session_id, session.session_spent = "now", 0.4
    seen = []

    async def restart():  # the real one resumes active_session_id
        seen.append(session.active_session_id)
        if session.active_session_id == "bad":
            raise RuntimeError("No conversation found")

    session.restart = restart
    with patch.object(agent, "get_session_spent", return_value=0.0), pytest.raises(RuntimeError):
        await session.switch_session("bad")
    assert seen == ["bad", "now"] and session.active_session_id == "now" and session.session_spent == 0.4


@pytest.mark.parametrize(
    "output_format, expected",
    [
        ("text", "the answer\n"),
        ("json", '{"type": "result", "result": "the answer"}\n'),
        ("stream-json", '{"type": "assistant"}\n{"type": "result", "result": "the answer"}\n'),
    ],
)
def test_print_mode_writes_what_claude_p_writes(capsys, output_format, expected):
    write = agent.print_mode_writer(output_format)
    frames = (
        {"type": "control_request"},
        {"type": "system", "subtype": "session_state_changed", "sdk_host_only": True},
        {"type": "assistant"},
        {"type": "result", "result": "the answer"},
    )
    for frame in frames:
        write(frame)  # control and host-only frames are the SDK's own protocol and never printed
    assert capsys.readouterr().out == expected


@pytest.mark.asyncio
async def test_print_mode_skips_the_terminal_ui_and_never_asks(tmp_path):
    result = ResultMessage(subtype="success", duration_ms=1, duration_api_ms=1, is_error=False, num_turns=1,
                           session_id="s1", total_cost_usd=0.01, usage={})
    seen = {}

    class FakeTap:
        def __init__(self, options, on_message):
            self.on_message = on_message

    async def fake_query(prompt, options, transport):
        seen["tap"] = isinstance(transport, FakeTap)
        yield result

    with patch.object(agent, "query", fake_query), \
         patch.object(agent, "Tap", FakeTap), \
         patch.object(agent, "build_agent_options") as build, \
         patch.object(agent, "record_usage"), \
         patch.object(agent, "LiveStreamHandler") as handler, \
         patch.object(agent.sys.stdin, "isatty", return_value=True):
        await agent.run_single_turn("hi", config=CagentConfig(claude_home=tmp_path), api_key="k", output_format="json")
    assert build.call_args.kwargs["is_interactive"] is False  # a tool needing permission is denied, as with claude -p
    assert build.call_args.kwargs["include_partial_messages"] is False
    handler.assert_not_called()
    assert seen["tap"]


@pytest.mark.asyncio
async def test_a_turn_claude_begins_on_its_own_is_read_while_idle_and_ends_apart():
    # Unread, these messages filled the SDK's buffer and stalled its control requests (Shift+Tab timed out).
    session = _session()
    sent: asyncio.Queue = asyncio.Queue()

    async def messages():
        while True:
            yield await sent.get()

    def result(session_id):
        return ResultMessage(subtype="success", duration_ms=1, duration_api_ms=1, is_error=False,
                             num_turns=1, session_id=session_id, total_cost_usd=0.0, usage={})

    session.client.receive_messages = MagicMock(return_value=messages())
    woke = []
    session.on_own_turn = lambda: woke.append(session.own_turn)
    session.listen()

    for _ in range(150):  # a background task finished and Claude answers it, more than the SDK buffers
        sent.put_nowait(StreamEvent(uuid="e", session_id="s1", event={}, parent_tool_use_id=None))
    sent.put_nowait(result("s1"))
    await asyncio.sleep(0.01)
    assert sent.empty() and session.inbox.qsize() == 151
    assert woke[0] is True

    # The prompt was sent before that turn was shown: it is shown first, so its result doesn't end this turn.
    session.client.query = AsyncMock(side_effect=lambda prompt: sent.put_nowait(result("s2")))
    with patch.object(agent, "record_usage", MagicMock()), patch.object(agent, "print_turn_cost"), \
         patch.object(agent, "LiveStreamHandler"):
        await session.query("hi")
    assert session.active_session_id == "s2" and session.inbox.empty()
    assert not session.own_turn and len(woke) == 150  # a turn being shown is not Claude's own


@pytest.mark.asyncio
async def test_a_closed_connection_ends_every_later_turn():
    session = _session()
    session.client.receive_messages = MagicMock(return_value=_no_messages())
    session.listen()
    assert (await session.follow()).cost_usd == 0
    assert (await session.query("hi")).cost_usd == 0  # instead of waiting forever
