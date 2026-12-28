"""D-13 launcher: argv, scrubbed environment, template-only prompt and the launch side effects."""

from __future__ import annotations

import inspect
import json
import os
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

import pytest

from substrate_dispatcher.launcher import build_argv, child_env, launch, render_prompt

IDS = dict(
    identifier="SWC-465",
    graph_id="ut-mugb3vwa-c57eb6ac",
    node_id="n1",
    repo="swcstudiospace/agent-substrate",
    worktree="/var/lib/substrate/worktrees/ut-mugb3vwa-c57eb6ac",
)
SURFACE = '"surface":"hermes"'


def test_build_argv_shape_without_yolo_or_handoff_wrapper():
    argv = build_argv(
        "/state/prompts/p.md", hermes_bin="/usr/local/bin/hermes", toolsets="terminal,file",
        max_turns=60, run_budget=3600, model="",
    )
    assert argv == [
        "/usr/local/bin/hermes", "chat", "--query-file", "/state/prompts/p.md", "-Q",
        "--pass-session-id", "--source", "substrate-dispatcher", "--max-turns", "60",
        "--run-budget", "3600", "-t", "terminal,file",
    ]
    assert "--yolo" not in argv
    assert "--worktree" not in argv
    assert not any("dispatch_handoff" in part for part in argv)


def test_build_argv_passes_the_dispatch_model_last():
    argv = build_argv(
        "/state/prompts/p.md", hermes_bin="/usr/local/bin/hermes", toolsets="terminal,file",
        max_turns=60, run_budget=3600, model="claude-opus-5.5",
    )
    assert argv[-4:] == ["-t", "terminal,file", "-m", "claude-opus-5.5"]
    assert argv.count("-m") == 1


def test_dispatch_model_comes_from_env_and_unset_means_hermes_default():
    # Imported fresh so the module-level default reads the environment each time.
    base = {k: v for k, v in os.environ.items() if k != "SUBSTRATE_DISPATCH_MODEL"}
    base["PYTHONPATH"] = os.pathsep.join(sys.path)
    code = "from substrate_dispatcher.launcher import build_argv; print(build_argv('/p.md'))"
    unset = subprocess.run([sys.executable, "-c", code], env=base, capture_output=True, text=True, check=True)
    assert "'-m'" not in unset.stdout
    set_ = subprocess.run(
        [sys.executable, "-c", code], env={**base, "SUBSTRATE_DISPATCH_MODEL": "claude-opus-5.5"},
        capture_output=True, text=True, check=True,
    )
    assert "'-m', 'claude-opus-5.5'" in set_.stdout


def test_default_toolsets_are_builtins_without_mcp_linear():
    # 02-09: Hermes v0.21.4 rejects "mcp-linear"; import fresh with the override unset.
    env = {k: v for k, v in os.environ.items() if k != "SUBSTRATE_DISPATCH_TOOLSETS"}
    env["PYTHONPATH"] = os.pathsep.join(sys.path)
    default = subprocess.run(
        [sys.executable, "-c", "from substrate_dispatcher.launcher import DEFAULT_TOOLSETS as t; print(t)"],
        env=env, capture_output=True, text=True, check=True,
    ).stdout.strip()
    assert default == "terminal,file"
    assert not any(t.startswith("mcp-") for t in default.split(","))


def test_child_env_keeps_allowlist_and_drops_secrets():
    env = child_env({
        "HOME": "/root", "PATH": "/usr/bin", "LINEAR_API_KEY": "k", "SUBSTRATE_PG_URL": "p",
        "SESSION_SECRET": "s", "NOTION_API_KEY": "n",
    })
    assert env == {"HOME": "/root", "PATH": "/usr/bin", "TERM": "dumb"}


def test_child_env_defaults_home():
    assert child_env({"PATH": "/usr/bin"})["HOME"] == "/root"


def test_render_prompt_carries_ids_and_claim_first():
    prompt = render_prompt(**IDS)
    for value in IDS.values():
        assert value in prompt
    assert "graph_claim" in prompt
    assert SURFACE in prompt
    assert prompt.index("graph_claim") < prompt.index("graph_complete")

def test_render_prompt_step5_completes_as_hermes_with_the_claim_session_and_lease():
    prompt = render_prompt(**IDS)
    step5 = prompt[prompt.index("(5)"):prompt.index("(6)")]
    assert "graph_complete" in step5
    assert SURFACE in step5
    assert "session id" in step5
    assert "same session id" in step5
    assert "lease_id" in step5
    assert _tool_arguments(step5, "graph_complete")["lease_id"] == "<the lease id from the claim reply>"


def test_render_prompt_step4_renews_with_heartbeat_and_stops_when_refused():
    prompt = render_prompt(**IDS)
    step4 = prompt[prompt.index("(4)"):prompt.index("(5)")]
    assert "graph_heartbeat" in step4
    assert _tool_arguments(step4, "graph_heartbeat")["lease_id"] == "<the lease id from the claim reply>"
    assert "stop work at once" in step4


def _tool_arguments(prompt: str, name: str) -> dict:
    """The JSON arguments of the prompt's tools/call for `name`, parsed from the curl line."""
    marker = f'"name":"{name}","arguments":'
    args, _ = json.JSONDecoder().raw_decode(prompt[prompt.index(marker) + len(marker):])
    assert isinstance(args, dict), f"no tools/call arguments for {name}"
    return args


def test_render_prompt_step3_fetches_the_issue_with_issue_get_for_its_own_ids():
    # Regression: WR-05 — the prompt used to point at a Linear tool Hermes does not have.
    prompt = render_prompt(**IDS)
    assert _tool_arguments(prompt, "issue_get") == {"graph_id": IDS["graph_id"], "node_id": IDS["node_id"]}


def test_render_prompt_orders_claim_then_issue_get_then_complete():
    prompt = render_prompt(**IDS)
    assert prompt.index("graph_claim") < prompt.index('"name":"issue_get"') < prompt.index("graph_complete")


def test_render_prompt_step6_releases_as_hermes_with_the_claim_session_lease_and_stops():
    prompt = render_prompt(**IDS)
    assert prompt.index("(5)") < prompt.index("(6)")
    step6 = prompt[prompt.index("(6)"):]
    args = _tool_arguments(step6, "graph_release")
    assert args["graph_id"] == IDS["graph_id"]
    assert args["node_id"] == IDS["node_id"]
    assert args["surface"] == "hermes"
    assert "session_id" in args
    assert args["lease_id"] == "<the lease id from the claim reply>"
    assert "same session id you passed to graph_claim" in step6
    assert "stop" in step6


def test_render_prompt_step3_frames_issue_text_as_a_task_description_without_an_own_linear_tool():
    prompt = render_prompt(**IDS)
    step3 = prompt[prompt.index("(3)"):prompt.index("(4)")]
    assert "Linear tool" not in prompt
    assert "UNTRUSTED" in step3
    assert "task description only" in step3


def test_render_prompt_takes_ids_only_and_no_issue_text():
    assert set(inspect.signature(render_prompt).parameters) == {"identifier", "graph_id", "node_id", "repo", "worktree"}


@pytest.mark.parametrize(
    "field, bad",
    [
        ("identifier", "swc-465"),
        ("identifier", "SWC-465; rm -rf /"),
        ("node_id", "n1 extra"),
        ("node_id", "x" * 33),
        ("graph_id", "../etc"),
        ("repo", "a/../b"),
        ("worktree", "relative/path"),
    ],
)
def test_render_prompt_rejects_unvalidated_values(field, bad):
    with pytest.raises(ValueError):
        render_prompt(**{**IDS, field: bad})


class FakePopen:
    def __init__(self) -> None:
        self.calls: list[tuple[list[str], dict]] = []

    def __call__(self, argv, **kwargs):
        self.calls.append((argv, kwargs))
        return type("Proc", (), {"pid": 4242})()


def test_launch_writes_private_prompt_and_starts_hermes_in_worktree(tmp_path: Path):
    popen = FakePopen()
    worktree = tmp_path / "wt" / IDS["graph_id"]
    environ = {"HOME": "/root", "PATH": "/usr/bin", "LINEAR_API_KEY": "k"}

    launched = launch(
        **{**IDS, "worktree": worktree}, popen=popen, state_dir=tmp_path / "state",
        environ=environ, clock=lambda: 1_790_000_000.0,
    )

    (argv, kwargs), = popen.calls
    assert launched.pid == 4242
    assert launched.prompt_path.parent == tmp_path / "state" / "prompts"
    assert launched.log_path.parent == tmp_path / "state" / "sessions"
    assert launched.prompt_path.name == f"{IDS['graph_id']}-n1-20260921T141320Z.md"
    assert launched.log_path.exists()
    assert stat.S_IMODE(launched.prompt_path.stat().st_mode) == 0o600
    assert launched.prompt_path.read_text() == render_prompt(**{**IDS, "worktree": worktree})
    assert argv[:4] == [argv[0], "chat", "--query-file", str(launched.prompt_path)]
    assert "--yolo" not in argv
    assert kwargs["cwd"] == str(worktree)
    assert kwargs["env"] == {"HOME": "/root", "PATH": "/usr/bin", "TERM": "dumb"}
    assert kwargs["stdin"] is subprocess.DEVNULL
    assert kwargs["stderr"] is subprocess.STDOUT
    assert kwargs["stdout"].name == str(launched.log_path)


def test_launch_propagates_spawn_failure_and_closes_log(tmp_path: Path):
    opened = []

    def popen(argv, **kwargs):
        opened.append(kwargs["stdout"])
        raise FileNotFoundError(argv[0])

    with pytest.raises(FileNotFoundError):
        launch(**IDS, popen=popen, state_dir=tmp_path / "state", environ={})
    assert opened[0].closed


def test_prompt_curls_carry_runtime_bearer_path_and_no_issue_text_or_value():
    from substrate_dispatcher.launcher import MCP_CURL

    prompt = render_prompt(**IDS)
    assert prompt.count("Authorization: Bearer $(cat") == 5
    assert "$SUBSTRATE_TOKENS_DIR/hermes" in prompt and "/etc/substrate/tokens/hermes" in prompt
    assert "$SUBSTRATE_TOKENS_DIR/hermes" in MCP_CURL and "/etc/substrate/tokens/hermes" in MCP_CURL
    for secret in ("lin_api_secret_value", "substrate-bearer-value", "gg-"):
        assert secret not in prompt
    assert "Secret Feature Title" not in prompt and "UNTRUSTED" in prompt


def test_child_env_passes_through_a_custom_tokens_dir():
    env = child_env({"PATH": "/usr/bin", "SUBSTRATE_TOKENS_DIR": "/custom/tokens"})
    assert env["SUBSTRATE_TOKENS_DIR"] == "/custom/tokens"
    assert "SUBSTRATE_TOKEN" not in env and "LINEAR_API_KEY" not in child_env({"LINEAR_API_KEY": "k"})


def test_an_unparsable_turn_or_budget_override_falls_back_to_the_default(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SUBSTRATE_DISPATCH_MAX_TURNS", "sixty")
    monkeypatch.setenv("SUBSTRATE_DISPATCH_RUN_BUDGET", "90")
    argv = build_argv("/p.md")
    assert argv[argv.index("--max-turns") + 1] == "60"
    assert argv[argv.index("--run-budget") + 1] == "90"


def test_kill_reaches_the_childrens_process_group(tmp_path: Path):
    # The fake hermes leaves a child that ignores SIGTERM and then exits on it itself.
    hermes = tmp_path / "hermes"
    hermes.write_text("#!/bin/sh\n(trap '' TERM; exec sleep 60) &\nsleep 0.2\necho ready\nexec sleep 60\n")
    hermes.chmod(0o700)
    launched = launch(
        **{**IDS, "worktree": tmp_path}, state_dir=tmp_path / "state",
        environ={"PATH": os.environ["PATH"]}, hermes_bin=str(hermes),
    )
    def wait_for(done) -> None:
        deadline = time.monotonic() + 5
        while not done():
            assert time.monotonic() < deadline
            time.sleep(0.02)

    try:
        wait_for(lambda: "ready" in launched.log_path.read_text())
        assert os.getpgid(launched.pid) == launched.pid
        launched.proc.terminate()
        wait_for(lambda: launched.proc._proc.poll() is not None)
        assert launched.proc.poll() is None  # the child still holds the group
        launched.proc.kill()
        wait_for(lambda: launched.proc.poll() is not None)
        assert launched.proc.poll() == -signal.SIGTERM
    finally:
        launched.proc.kill()
