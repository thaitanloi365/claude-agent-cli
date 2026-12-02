from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from typer.testing import CliRunner

from claude_agent_cli import cli


@pytest.mark.parametrize(
    "args, mode, model",
    [
        (["--mode", "bypass", "hi"], "bypass", None),  # flags before a bare prompt used to be dropped
        (["-m", "haiku", "hi"], None, "haiku"),
        (["--dangerously-skip-permissions", "hi"], "bypass", None),
        (["run", "--dangerously-skip-permissions", "hi"], "bypass", None),
        (["-m", "haiku", "run", "-m", "opus", "hi"], None, "opus"),  # the subcommand's own flag wins
    ],
)
def test_one_shot_flags_reach_the_run(args, mode, model):
    with patch.object(cli, "run_single_turn", AsyncMock()) as run:
        result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 0, result.output
    assert run.call_args.kwargs["permission_mode"] == mode
    assert run.call_args.kwargs["model"] == model


def test_skip_permissions_flag_starts_the_repl_in_bypass():
    with patch.object(cli, "run_repl", AsyncMock()) as repl:  # CliRunner's empty stdin reads as no piped input
        assert CliRunner().invoke(cli.app, ["--dangerously-skip-permissions"]).exit_code == 0
    assert repl.call_args.kwargs["permission_mode"] == "bypass"


def _invoke_run(args, sessions=()):
    with patch.object(cli, "run_single_turn", AsyncMock(return_value=MagicMock(is_error=False))) as run, \
         patch.object(cli, "get_sessions", MagicMock(return_value=list(sessions))):
        result = CliRunner().invoke(cli.app, args)
    return result, run


def test_claude_session_flags_reach_the_config():
    result, run = _invoke_run([
        "--effort", "high", "--add-dir", "/tmp/a", "--add-dir", "/tmp/b",
        "--allowedTools", "Bash(git *),Edit", "--disallowed-tools", "Bash(rm *)",
        "--append-system-prompt", "Be terse.", "hi",
    ])
    assert result.exit_code == 0, result.output
    config = run.call_args.kwargs["config"]
    assert config.effort == "high"
    assert config.add_dirs == ["/tmp/a", "/tmp/b"]
    assert config.allowed_tools == ["Bash(git *),Edit"]  # the Claude CLI splits the list itself
    assert config.disallowed_tools == ["Bash(rm *)"]
    assert config.append_system_prompt == "Be terse."
    assert "add_dirs" not in config.model_dump()  # save_config never keeps one run's flags


def test_bad_effort_is_a_usage_error():
    result, run = _invoke_run(["run", "--effort", "huge", "hi"])
    assert result.exit_code == 2 and not run.called


def test_continue_resumes_the_newest_session_in_the_folder():
    from types import SimpleNamespace

    newest = [SimpleNamespace(session_id="abc")]
    result, run = _invoke_run(["-c", "hi"], newest)
    assert result.exit_code == 0, result.output
    assert run.call_args.kwargs["resume"] == "abc"

    result, run = _invoke_run(["-r", "xyz", "-c", "hi"], newest)
    assert run.call_args.kwargs["resume"] == "xyz"  # an explicit session wins

    result, run = _invoke_run(["-c", "hi"])
    assert result.exit_code == 1 and not run.called


@pytest.mark.parametrize(
    "args, output_format",
    [
        (["hi"], None),  # the usual terminal UI
        (["-p", "hi"], "text"),
        (["--output-format", "json", "hi"], "json"),
        (["run", "-p", "--output-format", "stream-json", "hi"], "stream-json"),
    ],
)
def test_print_flags_pick_the_output_format(args, output_format):
    result, run = _invoke_run(args)
    assert result.exit_code == 0, result.output
    assert run.call_args.kwargs["output_format"] == output_format


def test_print_mode_exit_codes():
    assert _invoke_run(["--output-format", "xml", "hi"])[0].exit_code == 2
    assert _invoke_run(["-p"])[0].exit_code == 1  # nothing to print without a prompt
    with patch.object(cli, "run_single_turn", AsyncMock(return_value=MagicMock(is_error=True))):
        assert CliRunner().invoke(cli.app, ["-p", "hi"]).exit_code == 1  # scripts see a failed run
    with patch.object(cli, "run_single_turn", AsyncMock(return_value=MagicMock(is_error=False))):
        assert CliRunner().invoke(cli.app, ["-p", "hi"]).exit_code == 0
