"""D-14 session watch: landed-claim rule, unclaimed exit, claim timeout, SIGTERM → SIGKILL."""

from __future__ import annotations

import subprocess
import sys
import time

import httpx
import pytest

from substrate_dispatcher.host import HostClient, RemoteTask
from substrate_dispatcher.sessions import (
    CLAIM_TIMEOUT_SECONDS,
    HERMES_RATE_LIMIT_BACKOFF_SECONDS,
    TERMINATE_GRACE_SECONDS,
    SessionRegistry,
    claim_comment_sessions,
    landed_claim,
    request_resume,
)
from test_dispatch import (  # noqa: F401 — env_file is a fixture
    GID, FakeLinear, FakeMcp, FakeProc, RecordingLaunch, cand, env_file, run_tick, session,
)


def claim_comment(sid: str, *, surface: str = "hermes", graph: str = GID, node: str = "n1") -> str:
    return f"Claimed by {surface} — session {sid} (graph {graph}, node {node})"


class FakeGraph:
    """graph_get stand-in: one node n1 whose fields the test mutates between reaps."""

    def __init__(self, fail: Exception | None = None, **node):
        self.node = {"state": "unstarted", "claimed_by": None, "claim_session": None, **node}
        self.fail = fail
        self.calls: list[str] = []

    def graph_get(self, graph_id: str) -> dict:
        self.calls.append(graph_id)
        if self.fail:
            raise self.fail
        return {"graph_id": graph_id, "nodes": [{"node_id": "n1", **self.node}]}


def setup(*, comments: list[str] | None = None, linear_fail=None, proc=None, **node):
    registry = SessionRegistry()
    s = session() if proc is None else session(proc=proc, pid=proc.pid)
    registry.add(s)
    linear = FakeLinear(comments={"i-1": list(comments or [])}, fail=linear_fail)
    mcp = FakeGraph(**node)
    lines: list[str] = []

    def reap(now: float) -> None:
        registry.reap(now, mcp=mcp, linear=linear, log=lines.append)

    return registry, s, linear, mcp, reap, lines


def posted(linear: FakeLinear) -> list[str]:
    return [c[2] for c in linear.named("comment")]


def assert_untouched(registry, s, linear):
    assert posted(linear) == []
    assert linear.named("remove_label") == []
    assert s.proc.signals == []
    assert registry.held == {}


# --- timeout -----------------------------------------------------------------------------


def test_claim_timeout_outlasts_one_hermes_rate_limit_backoff():
    # A first-call 429 makes Hermes wait this long before retrying; the claim timeout must leave
    # room for the retry and Hermes' ~35 s startup, or every rate-limited run times out unclaimed.
    assert CLAIM_TIMEOUT_SECONDS >= HERMES_RATE_LIMIT_BACKOFF_SECONDS + 120


def test_timeout_comments_removes_label_terminates_and_holds_slot():
    registry, s, linear, _, reap, _ = setup()
    reap(CLAIM_TIMEOUT_SECONDS - 1)
    assert_untouched(registry, s, linear)
    capacity = registry.capacity_left()

    reap(CLAIM_TIMEOUT_SECONDS)
    bodies = posted(linear)
    assert len(bodies) == 1 and "[claim-timeout]" in bodies[0]
    assert linear.named("remove_label") == [("remove_label", "i-1", "l-hermes")]
    assert s.proc.signals == ["terminate"]
    assert s.terminated_at == CLAIM_TIMEOUT_SECONDS
    assert set(registry.held) == {"i-1"}
    assert registry.capacity_left() == capacity and registry.active_issue_ids() == {"i-1"}

    # Exits inside the grace window: no SIGKILL, removed quietly, slot freed.
    s.proc.code = -15
    reap(CLAIM_TIMEOUT_SECONDS + 5)
    assert s.proc.signals == ["terminate"]
    assert registry.active_issue_ids() == set() and registry.capacity_left() == capacity + 1
    assert len(posted(linear)) == 1 and not any("[exited-unclaimed]" in b for b in posted(linear))
    assert len(linear.named("remove_label")) == 1


def test_sigterm_ignoring_session_is_killed_after_grace_and_holds_its_slot(env_file):
    registry, s, linear, mcp, reap, _ = setup()
    other = session("i-2")
    registry.add(other)
    reap(CLAIM_TIMEOUT_SECONDS)
    assert s.proc.signals == ["terminate"]

    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS - 1)
    assert s.proc.signals == ["terminate"]
    # Still terminating: the slot is held, so a new candidate is not launched.
    tick_linear = FakeLinear([cand("i-3", "SWC-3")])
    decisions, _, _, launch_fn = run_tick(
        tick_linear, FakeMcp(), env_file=env_file, registry=registry, launch_fn=RecordingLaunch()
    )
    assert registry.capacity_left() == 0
    assert decisions[0].action == "comment" and launch_fn.calls == []

    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS)
    assert s.proc.signals == ["terminate", "kill"]
    assert registry.active_issue_ids() == {"i-1", "i-2"}

    s.proc.code = -9
    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS + 30)
    assert registry.active_issue_ids() == {"i-2"} and registry.capacity_left() == 1
    assert not any("[exited-unclaimed]" in b for b in posted(linear))


IGNORE_SIGTERM = (
    "import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
    "print('ready', flush=True); time.sleep(60)"
)
HONOUR_SIGTERM = "import time; print('ready', flush=True); time.sleep(60)"


@pytest.mark.parametrize("script, killed", [(IGNORE_SIGTERM, True), (HONOUR_SIGTERM, False)])
def test_real_child_timeout_sigterm_then_sigkill_only_if_still_alive(script, killed):
    proc = subprocess.Popen([sys.executable, "-c", script], stdout=subprocess.PIPE, text=True)
    stdout = proc.stdout
    assert stdout is not None
    try:
        assert stdout.readline().strip() == "ready"
        registry, s, linear, mcp, reap, lines = setup(proc=proc)

        reap(CLAIM_TIMEOUT_SECONDS)
        assert s.terminated_at == CLAIM_TIMEOUT_SECONDS
        time.sleep(0.5)
        assert (proc.poll() is None) is killed
        reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS - 1)
        if killed:
            # SIGTERM ignored (as Hermes did in 02-09): alive, slot held, no SIGKILL yet.
            assert proc.poll() is None and registry.active_issue_ids() == {"i-1"}
            reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS)
            assert any("sent SIGKILL" in line for line in lines)
            assert proc.wait(timeout=5) == -9
            assert registry.active_issue_ids() == {"i-1"}
            reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS + 30)
        else:
            assert proc.returncode == -15
            assert not any("sent SIGKILL" in line for line in lines)
        assert registry.active_issue_ids() == set()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        stdout.close()


# --- claim watch -------------------------------------------------------------------------


def test_claimed_by_at_120_records_claim_and_never_times_out():
    registry, s, linear, mcp, reap, lines = setup()
    reap(60)
    mcp.node.update(claimed_by="hermes", claim_session="S9", state="started")
    reap(120)
    assert s.claimed_at == 120 and s.claim_session == "S9"
    assert "claim landed for SWC-i-1 (claimed_by, session S9)" in lines
    reap(900)
    assert_untouched(registry, s, linear)
    assert registry.active_issue_ids() == {"i-1"}


def test_exit_after_observed_claim_is_removed_quietly():
    registry, s, linear, mcp, reap, lines = setup(claimed_by="hermes", claim_session="S9")
    reap(30)
    s.proc.code = 0
    reap(60)
    assert registry.active_issue_ids() == set() and registry.capacity_left() == 2
    assert_untouched(registry, s, linear)
    assert any("exited (code 0) after its claim (session S9)" in l for l in lines)


def test_exit_with_landed_claim_found_at_exit_time_is_removed_quietly():
    registry, s, linear, mcp, reap, _ = setup(claimed_by="hermes", claim_session="S9")
    s.proc.code = 0
    reap(30)
    assert registry.active_issue_ids() == set()
    assert_untouched(registry, s, linear)
    assert s.claim_session == "S9"


def test_claim_then_complete_between_reaps():
    # Exited variant: graph_get shows completed with the claim nulled by releaseNode.
    registry, s, linear, mcp, reap, lines = setup()
    reap(30)
    assert s.claimed_at is None
    mcp.node.update(state="completed", claimed_by=None, claim_session=None)
    linear.comments["i-1"].append(claim_comment("S1"))
    s.proc.code = 0
    reap(60)
    assert s.claimed_at == 60 and s.claim_session == "S1"
    assert len(linear.named("comment_bodies")) == 1
    assert registry.active_issue_ids() == set()
    assert_untouched(registry, s, linear)

    # Alive variant: the same node through start+CLAIM_TIMEOUT_SECONDS never times out.
    registry, s, linear, mcp, reap, _ = setup()
    reap(30)
    mcp.node.update(state="completed", claimed_by=None, claim_session=None)
    linear.comments["i-1"].append(claim_comment("S1"))
    for now in (60, 300, CLAIM_TIMEOUT_SECONDS, CLAIM_TIMEOUT_SECONDS + 30):
        reap(now)
    assert s.claimed_at == 60
    assert_untouched(registry, s, linear)
    assert registry.active_issue_ids() == {"i-1"}


@pytest.mark.parametrize(
    "node, comments, evidence",
    [
        ({"state": "started_review"}, [], ("state", None)),
        ({"state": "unstarted"}, [claim_comment("S2")], ("comment", "S2")),
    ],
    ids=["state-without-mirror-comment", "comment-after-release"],
)
def test_each_evidence_source_counts_alone(node, comments, evidence):
    registry, s, linear, mcp, reap, _ = setup(comments=comments, **node)
    assert landed_claim(s, mcp.node, comments) == evidence
    s.proc.code = 0
    reap(30)
    assert registry.active_issue_ids() == set()
    assert_untouched(registry, s, linear)


@pytest.mark.parametrize(
    "node, comments, launch_state, prior",
    [
        ({}, [claim_comment("OLD")], "unstarted", {"OLD"}),
        ({}, [claim_comment("S3", surface="omp")], "unstarted", set()),
        ({}, [claim_comment("S3", graph="ut-other-graph")], "unstarted", set()),
        ({}, [claim_comment("S3", node="n2")], "unstarted", set()),
        ({}, ["quoted: " + claim_comment("S3")], "unstarted", set()),
        ({"state": "completed"}, [], "completed", set()),
    ],
    ids=["prior-session", "other-surface", "other-graph", "other-node", "not-at-start", "completed-at-launch"],
)
def test_not_evidence_makes_the_exit_unclaimed(node, comments, launch_state, prior):
    registry, s, linear, mcp, reap, _ = setup(comments=comments, **node)
    s.launch_state, s.prior_claim_sessions = launch_state, frozenset(prior)
    assert landed_claim(s, mcp.node, comments) is None
    s.proc.code = 1
    reap(30)
    bodies = posted(linear)
    assert len(bodies) == 1 and "[exited-unclaimed]" in bodies[0]


def test_claim_comment_sessions_matches_this_surface_graph_and_node_only():
    bodies = [
        claim_comment("A"),
        claim_comment("B", surface="omp"),
        claim_comment("C", graph="ut-x"),
        "substrate-dispatcher: [no-node] nope",
        claim_comment("D"),
    ]
    assert claim_comment_sessions(bodies, surface="hermes", graph_id=GID, node_id="n1") == {"A", "D"}


# --- unclaimed exit, deferral, label retry -------------------------------------------------


def test_unclaimed_exit_comments_once_removes_label_and_gives_up():
    registry, s, linear, mcp, reap, _ = setup()
    s.proc.code = 1
    reap(30)
    bodies = posted(linear)
    assert len(bodies) == 1
    assert "[exited-unclaimed]" in bodies[0] and "exited (code 1)" in bodies[0]
    assert linear.named("remove_label") == [("remove_label", "i-1", "l-hermes")]
    assert registry.active_issue_ids() == set() and registry.capacity_left() == 2
    assert set(registry.held) == {"i-1"}


def test_unclaimed_exit_comment_is_once_only():
    existing = "substrate-dispatcher: [exited-unclaimed] hermes session exited (code 1) earlier"
    registry, s, linear, mcp, reap, _ = setup(comments=[existing])
    s.proc.code = 1
    reap(30)
    assert posted(linear) == []
    assert len(linear.named("remove_label")) == 1 and set(registry.held) == {"i-1"}


@pytest.mark.parametrize("broken", ["graph_get", "comment_bodies"])
@pytest.mark.parametrize("trigger", ["exit", "timeout"])
def test_unread_evidence_defers_the_decision_to_the_next_reap(broken, trigger):
    registry, s, linear, mcp, reap, lines = setup()
    if broken == "graph_get":
        mcp.fail = RuntimeError("mcp down")
    else:
        linear.fail["comment_bodies"] = RuntimeError("linear 503")
    now = 30 if trigger == "exit" else CLAIM_TIMEOUT_SECONDS
    if trigger == "exit":
        s.proc.code = 1
    reap(now)
    assert_untouched(registry, s, linear)
    assert s.terminated_at is None and registry.active_issue_ids() == {"i-1"}
    assert any("claim decision deferred" in l for l in lines)

    mcp.fail = None
    linear.fail.clear()
    reap(now + 30)
    marker = "[exited-unclaimed]" if trigger == "exit" else "[claim-timeout]"
    assert len(posted(linear)) == 1 and marker in posted(linear)[0]
    assert set(registry.held) == {"i-1"}


def test_failed_label_removal_is_retried_and_the_issue_is_not_relaunched(env_file):
    registry, s, linear, mcp, reap, _ = setup(linear_fail={"remove_label": RuntimeError("503")})
    s.proc.code = 1
    reap(30)
    assert registry.pending_label_removal == {"i-1": "l-hermes"}
    assert set(registry.held) == {"i-1"} and registry.active_issue_ids() == set()

    # Label still on the issue: the next tick skips it and never launches.
    tick_linear = FakeLinear([cand()])
    decisions, _, _, launch_fn = run_tick(tick_linear, FakeMcp(), env_file=env_file, registry=registry)
    assert [d.action for d in decisions] == ["skip"] and launch_fn.calls == []

    reap(60)
    assert len(linear.named("remove_label")) == 2
    linear.fail.clear()
    reap(90)
    assert len(linear.named("remove_label")) == 3
    assert registry.pending_label_removal == {}
    reap(120)
    assert len(linear.named("remove_label")) == 3


# --- a VM task through the registry (D-06): RemoteTask over httpx.MockTransport --------------


class FakeHostTask:
    """substrate-host stand-in for one task: ``exit_code`` and ``fail`` are mutated between reaps."""

    def __init__(self):
        self.exit_code: int | None = None
        self.fail: Exception | None = None
        self.posts: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.fail is not None:
            raise self.fail
        if request.method == "POST":
            self.posts.append(request.url.path.rsplit("/", 1)[1])
            return httpx.Response(202, json={"accepted": True})
        return httpx.Response(200, json={"graph_id": GID, "node_id": "n1", "session_id": "n1", "exit_code": self.exit_code})


def remote_setup(**node):
    host = FakeHostTask()
    client = HostClient(transport=httpx.MockTransport(host.handler))
    proc = RemoteTask(client, GID, "n1")
    registry = SessionRegistry()
    s = session(surface="claude-code", dispatch_label_id="l-claude-code", proc=proc, pid=0)
    registry.add(s)
    linear = FakeLinear(comments={"i-1": []})
    mcp = FakeGraph(**node)
    lines: list[str] = []

    def reap(now: float) -> None:
        registry.reap(now, mcp=mcp, linear=linear, log=lines.append)

    return registry, s, linear, mcp, host, reap, lines


@pytest.mark.parametrize("code", [0, 1])
def test_remote_task_claimed_by_the_host_then_ended_is_removed_quietly(code):
    registry, s, linear, mcp, host, reap, lines = remote_setup(claimed_by="claude-code", claim_session="n1")
    reap(30)
    assert s.claimed_at == 30 and s.claim_session == "n1"
    assert "claim landed for SWC-i-1 (claimed_by, session n1)" in lines
    assert registry.active_issue_ids() == {"i-1"}

    host.exit_code = code
    reap(60)
    assert registry.active_issue_ids() == set() and registry.capacity_left() == 2
    assert posted(linear) == [] and linear.named("remove_label") == [] and registry.held == {}
    assert linear.calls == []  # the claim was proven by graph_get; Linear never consulted
    assert any(f"pid 0 exited (code {code}) after its claim (session n1)" in l for l in lines)
    assert host.posts == []


def test_remote_task_host_unreachable_three_reaps_after_the_claim_frees_the_slot_without_linear():
    registry, s, linear, mcp, host, reap, lines = remote_setup(claimed_by="claude-code", claim_session="n1")
    reap(30)
    assert s.claimed_at == 30
    host.fail = httpx.ConnectError("refused")
    reap(60)
    reap(90)
    assert registry.active_issue_ids() == {"i-1"} and registry.capacity_left() == 1
    reap(120)
    assert registry.active_issue_ids() == set() and registry.capacity_left() == 2
    assert linear.calls == [] and registry.held == {}
    assert any("exited (code 2) after its claim" in l for l in lines)


def test_unclaimed_remote_task_hits_the_unchanged_claim_timeout_then_terminate_and_kill():
    registry, s, linear, mcp, host, reap, _ = remote_setup()
    assert CLAIM_TIMEOUT_SECONDS == 900
    reap(CLAIM_TIMEOUT_SECONDS - 1)
    assert posted(linear) == [] and host.posts == []

    reap(CLAIM_TIMEOUT_SECONDS)
    bodies = posted(linear)
    assert len(bodies) == 1 and "[claim-timeout]" in bodies[0]
    assert linear.named("remove_label") == [("remove_label", "i-1", "l-claude-code")]
    assert host.posts == ["terminate"] and s.terminated_at == CLAIM_TIMEOUT_SECONDS
    assert set(registry.held) == {"i-1"} and registry.active_issue_ids() == {"i-1"}

    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS - 1)
    assert host.posts == ["terminate"]
    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS)
    assert host.posts == ["terminate", "kill"]
    assert registry.active_issue_ids() == {"i-1"}  # slot held until the host reports an exit code

    host.exit_code = 1
    reap(CLAIM_TIMEOUT_SECONDS + TERMINATE_GRACE_SECONDS + 30)
    assert registry.active_issue_ids() == set() and len(posted(linear)) == 1


def hold_one(registry, issue_id: str = "i-9") -> None:
    registry.hold(issue_id, identifier="SWC-9", graph_id=GID, node_id="n1", reason="claim-timeout")


def test_a_held_issue_survives_a_restart_with_its_node_and_reason(tmp_path):
    state_dir = tmp_path / "dispatcher"
    hold_one(SessionRegistry(state_dir=state_dir))

    record = SessionRegistry(state_dir=state_dir).held["i-9"]
    assert (record["identifier"], record["graph_id"], record["node_id"]) == ("SWC-9", GID, "n1")
    assert (record["reason"], record["origin"]) == ("claim-timeout", "active")


def test_held_json_is_0600_and_missing_file_means_nothing_held(tmp_path):
    import stat

    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    assert registry.held == {}
    hold_one(registry)
    assert stat.S_IMODE((state_dir / "held.json").stat().st_mode) == 0o600


def test_a_legacy_given_up_list_is_held_and_replaced_on_the_next_save(tmp_path):
    state_dir = tmp_path / "dispatcher"
    state_dir.mkdir()
    (state_dir / "given_up.json").write_text('["i-1"]')

    registry = SessionRegistry(state_dir=state_dir)
    assert set(registry.held) == {"i-1"}
    hold_one(registry)
    assert not (state_dir / "given_up.json").exists()
    assert set(SessionRegistry(state_dir=state_dir).held) == {"i-1", "i-9"}


def test_a_label_still_to_be_removed_is_retried_after_a_restart(tmp_path):
    state_dir = tmp_path / "dispatcher"
    first = SessionRegistry(state_dir=state_dir)
    first.add(session(proc=FakeProc(code=1)))
    linear = FakeLinear(fail={"remove_label": RuntimeError("503")})
    first.reap(10.0, mcp=FakeGraph(), linear=linear, log=lambda _line: None)

    second = SessionRegistry(state_dir=state_dir)
    assert second.pending_label_removal == {"i-1": "l-hermes"}
    linear.fail.clear()
    second.reap(20.0, mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert SessionRegistry(state_dir=state_dir).pending_label_removal == {}


# --- restart: hermes sessions that ended with the previous dispatcher ----------------------


def restarted(tmp_path, *, launch_state: str = "unstarted"):
    """A registry started after a dispatcher that was watching one hermes session."""
    state_dir = tmp_path / "dispatcher"
    SessionRegistry(state_dir=state_dir).add(session(launch_state=launch_state))
    return state_dir, SessionRegistry(state_dir=state_dir)


def test_a_hermes_session_cut_off_by_a_restart_is_held_not_relaunched(tmp_path, env_file):
    state_dir, registry = restarted(tmp_path)
    linear = FakeLinear([cand()])
    registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)

    assert registry.held["i-1"]["reason"] == "host-restart"
    assert len(posted(linear)) == 1 and "[host-restart]" in posted(linear)[0]
    assert linear.named("remove_label") == [("remove_label", "i-1", "l-hermes")]
    decisions, _, _, launch_fn = run_tick(linear, FakeMcp(), env_file=env_file, registry=registry)
    assert [d.action for d in decisions] == ["skip"] and launch_fn.calls == []
    assert set(SessionRegistry(state_dir=state_dir).held) == {"i-1"}


def test_a_node_that_landed_before_the_restart_is_not_held(tmp_path):
    _, registry = restarted(tmp_path)
    linear = FakeLinear()
    registry.hold_orphans(mcp=FakeGraph(state="completed"), linear=linear, log=lambda _line: None)

    assert registry.held == {} and registry.active_issue_ids() == set()
    assert linear.calls == []


@pytest.mark.parametrize("broken", ["graph_get", "comment_bodies"])
def test_an_unread_restart_decision_keeps_the_record_and_its_slot(tmp_path, broken):
    _, registry = restarted(tmp_path)
    mcp, linear = FakeGraph(), FakeLinear()
    if broken == "graph_get":
        mcp.fail = RuntimeError("mcp down")
    else:
        linear.fail["comment_bodies"] = RuntimeError("linear 503")
    registry.hold_orphans(mcp=mcp, linear=linear, log=lambda _line: None)
    assert registry.held == {} and registry.active_issue_ids() == {"i-1"} and registry.capacity_left() == 1

    mcp.fail = None
    linear.fail.clear()
    registry.hold_orphans(mcp=mcp, linear=linear, log=lambda _line: None)
    assert set(registry.held) == {"i-1"} and registry.capacity_left() == 2


# --- explicit resume ----------------------------------------------------------------------


@pytest.mark.parametrize("ref", ["SWC-9", "i-9"])
def test_a_resume_request_releases_the_hold_for_the_next_tick(tmp_path, env_file, ref):
    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    hold_one(registry)
    request_resume(state_dir, ref)

    registry.apply_resumes(mcp=FakeMcp())
    assert registry.held == {} and SessionRegistry(state_dir=state_dir).held == {}
    linear = FakeLinear([cand("i-9", "SWC-9")])
    _, _, _, launch_fn = run_tick(linear, FakeMcp(), env_file=env_file, registry=registry)
    assert len(launch_fn.calls) == 1


def test_a_resume_waits_for_the_terminated_session_to_exit(tmp_path):
    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    s = session()
    registry.add(s)
    linear, mcp = FakeLinear(), FakeGraph()
    registry.reap(CLAIM_TIMEOUT_SECONDS, mcp=mcp, linear=linear, log=lambda _line: None)
    request_resume(state_dir, "i-1")

    registry.apply_resumes(mcp=mcp)
    assert set(registry.held) == {"i-1"}
    s.proc.code = -15
    registry.reap(CLAIM_TIMEOUT_SECONDS + 1, mcp=mcp, linear=linear, log=lambda _line: None)
    registry.apply_resumes(mcp=mcp)
    assert registry.held == {}


class LedgerGraph(FakeGraph):
    """FakeGraph with a transition ledger: events_query reads it, events_emit appends to it."""

    def __init__(self, *payloads: dict, **node):
        super().__init__(**node)
        self.payloads = list(payloads)

    def call(self, tool: str, arguments: dict):
        if tool == "events_query":
            return {"events": [{"payload": p} for p in reversed(self.payloads)]}
        if arguments["payload"].get("action") == "loop.transition":
            self.payloads.append(arguments["payload"])
        return {"stored": True}


def moved(node_id: str, to_state: str, seq: int) -> dict:
    return {"action": "loop.transition", "node_id": node_id, "to_state": to_state, "seq": seq}


def test_a_hold_and_its_resume_continue_the_graphs_stored_transitions(tmp_path):
    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    mcp = LedgerGraph(moved("n1", "PHASE_EXECUTING", 3), moved("n2", "PHASE_PLANNED", 4))
    registry.hold("i-9", identifier="SWC-9", graph_id=GID, node_id="n1", reason="claim-timeout", mcp=mcp)
    request_resume(state_dir, "SWC-9")
    registry.apply_resumes(mcp=mcp)

    assert [(p["from_state"], p["to_state"], p["seq"]) for p in mcp.payloads[2:]] == [
        ("PHASE_EXECUTING", "PHASE_BLOCKED", 5),
        ("PHASE_BLOCKED", "PHASE_QUEUED", 6),
    ]


def test_an_audited_node_gets_no_hold_transition():
    mcp = LedgerGraph(moved("n1", "PHASE_AUDITED", 7))
    SessionRegistry().hold("i-9", identifier="SWC-9", graph_id=GID, node_id="n1", reason="host-restart", mcp=mcp)
    assert len(mcp.payloads) == 1


def test_claude_code_remote_task_exit_without_claim_gives_up_once():
    registry, s, linear, mcp, host, reap, lines = remote_setup()
    assert CLAIM_TIMEOUT_SECONDS == 900
    host.exit_code = 1
    reap(30.0)
    bodies = posted(linear)
    assert len(bodies) == 1 and "[exited-unclaimed]" in bodies[0]
    assert bodies[0].startswith("substrate-dispatcher: ")
    assert linear.named("remove_label") == [("remove_label", "i-1", "l-claude-code")]
    assert set(registry.held) == {"i-1"} and registry.active_issue_ids() == set()
    reap(60.0)  # the session is gone: no second comment, no second removal
    assert posted(linear) == bodies and len(linear.named("remove_label")) == 1


class EventGraph(FakeGraph):
    """FakeGraph with an events_emit sink."""

    def __init__(self, **node):
        super().__init__(**node)
        self.events: list[tuple[str, dict]] = []

    def call(self, tool: str, arguments: dict):
        self.events.append((tool, arguments))
        return {"stored": True}


def test_claim_timeout_give_up_emits_dispatch_failed():
    registry = SessionRegistry()
    s = session()
    registry.add(s)
    linear = FakeLinear(comments={"i-1": []})
    mcp = EventGraph()
    lines: list[str] = []
    registry.reap(CLAIM_TIMEOUT_SECONDS, mcp=mcp, linear=linear, log=lines.append)
    assert set(registry.held) == {"i-1"}
    [(tool, args)] = [e for e in mcp.events if e[1].get("kind") == "warning"]
    assert tool == "events_emit"
    assert args["payload"]["reason"] == "claim-timeout"
    assert args["graph_id"] == GID and args["surface"] == "substrate"


def test_exited_unclaimed_give_up_emits_dispatch_failed():
    registry = SessionRegistry()
    s = session(proc=FakeProc(code=1), pid=4242)
    registry.add(s)
    linear = FakeLinear(comments={"i-1": []})
    mcp = EventGraph()
    lines: list[str] = []
    registry.reap(10.0, mcp=mcp, linear=linear, log=lines.append)
    assert set(registry.held) == {"i-1"}
    warnings = [a for _, a in mcp.events if a.get("kind") == "warning"]
    assert [a["payload"]["reason"] for a in warnings] == ["exited-unclaimed"]


def test_stale_claim_by_same_surface_is_not_landed():
    from substrate_dispatcher.sessions import landed_claim

    s = session()
    node = {"node_id": "n1", "state": "unstarted", "claimed_by": "hermes",
            "lease_expires_at": "2020-01-01T00:00:00Z"}
    assert landed_claim(s, node, [], now=1_790_000_000.0) is None


def test_fresh_claim_by_same_surface_is_landed():
    from substrate_dispatcher.sessions import landed_claim

    s = session()
    node = {"node_id": "n1", "state": "unstarted", "claimed_by": "hermes",
            "claim_session": "sess-1", "lease_expires_at": "2030-01-01T00:00:00Z"}
    assert landed_claim(s, node, [], now=1_790_000_000.0) == ("claimed_by", "sess-1")


def test_missing_expiry_keeps_old_rule():
    from substrate_dispatcher.sessions import landed_claim

    s = session()
    node = {"node_id": "n1", "state": "unstarted", "claimed_by": "hermes", "claim_session": None}
    assert landed_claim(s, node, []) == ("claimed_by", None)


def test_corrupt_held_json_logs_and_starts_empty(tmp_path):
    from substrate_dispatcher.sessions import SessionRegistry

    state_dir = tmp_path / "dispatcher"
    state_dir.mkdir()
    (state_dir / "held.json").write_text("not json{[")
    lines: list[str] = []
    registry = SessionRegistry(state_dir=state_dir, log=lines.append)
    assert registry.held == {}
    assert any("corrupt" in line for line in lines)


def test_unwritable_state_dir_logs_save_failure(tmp_path, monkeypatch):
    from substrate_dispatcher.sessions import SessionRegistry

    state_dir = tmp_path / "dispatcher"
    lines: list[str] = []
    registry = SessionRegistry(state_dir=state_dir, log=lines.append)
    monkeypatch.setattr("os.replace", lambda *a, **k: (_ for _ in ()).throw(OSError("denied")))
    hold_one(registry, "i-1")
    assert set(registry.held) == {"i-1"}
    assert any("save failed" in line for line in lines)


def test_corrupt_held_json_does_not_resurrect_legacy_given_up(tmp_path):
    state_dir = tmp_path / "dispatcher"
    state_dir.mkdir()
    (state_dir / "held.json").write_text("not json{[")
    (state_dir / "given_up.json").write_text('["i-1"]')
    lines: list[str] = []
    registry = SessionRegistry(state_dir=state_dir, log=lines.append)
    assert registry.held == {}
    assert any("corrupt" in line for line in lines)


def test_hold_clears_vm_failures_for_graph_node():
    registry = SessionRegistry()
    registry._vm_failures[f"{GID}/n1"] = 60
    registry.hold("i-9", identifier="SWC-9", graph_id=GID, node_id="n1", reason="host-restart")
    assert registry._vm_failures == {}


def test_resume_defers_while_label_pending_then_releases_after_removal(tmp_path):
    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    registry.hold(
        "i-9", identifier="SWC-9", graph_id=GID, node_id="n1", reason="claim-timeout", label_id="l-hermes"
    )
    request_resume(state_dir, "SWC-9")
    registry.apply_resumes(mcp=FakeMcp())
    assert set(registry.held) == {"i-9"}
    linear = FakeLinear(fail={"remove_label": RuntimeError("503")})
    registry.apply_resumes(mcp=FakeMcp(), linear=linear)
    assert set(registry.held) == {"i-9"} and registry.pending_label_removal == {"i-9": "l-hermes"}
    linear.fail.clear()
    registry.apply_resumes(mcp=FakeMcp(), linear=linear)
    assert registry.held == {}


def test_fail_closed_restart_hold_posts_no_comment_when_bodies_unread(tmp_path):
    _, registry = restarted(tmp_path)
    linear = FakeLinear(fail={"comment_bodies": RuntimeError("linear 503")})
    for _ in range(60):
        registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert set(registry.held) == {"i-1"}
    assert posted(linear) == []
    assert registry._vm_failures == {}


def test_transition_key_is_per_graph_node_seq_and_hashes_long_ids():
    from substrate_dispatcher.dispatch import _transition_key

    assert _transition_key(GID, "n1", 6) == _transition_key(GID, "n1", 6)
    assert _transition_key(GID, "n1", 6) != _transition_key(GID, "n1", 7)
    key_a = _transition_key("a" * 120 + "-graph", "n1", 6)
    key_b = _transition_key("b" * 120 + "-graph", "n1", 6)
    assert len(key_a) <= 128 and len(key_b) <= 128 and key_a != key_b


def test_transition_key_is_graph_scoped_for_the_seq_slot():
    from substrate_dispatcher.dispatch import _transition_key

    assert _transition_key(GID, "n1", 6) == _transition_key(GID, "n2", 6)
    assert _transition_key(GID, "n1", 6) != _transition_key("other-graph", "n1", 6)


def test_resume_save_failure_keeps_hold_and_request(tmp_path, monkeypatch):
    state_dir = tmp_path / "dispatcher"
    registry = SessionRegistry(state_dir=state_dir)
    registry.hold("i-9", identifier="SWC-9", graph_id=GID, node_id="n1", reason="claim-timeout")
    request_resume(state_dir, "SWC-9")
    monkeypatch.setattr(SessionRegistry, "_save_held", lambda self: False)
    registry.apply_resumes(mcp=FakeMcp())
    assert set(registry.held) == {"i-9"}
    assert (state_dir / "resume" / "SWC-9").exists()
    monkeypatch.undo()
    registry.apply_resumes(mcp=FakeMcp())
    assert registry.held == {} and not (state_dir / "resume" / "SWC-9").exists()


def test_host_restart_comment_failure_holds_after_the_limit(tmp_path):
    _, registry = restarted(tmp_path)
    linear = FakeLinear(fail={"comment": RuntimeError("linear 400")})
    for _ in range(59):
        registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert registry.held == {} and registry.active_issue_ids() == {"i-1"}
    registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert set(registry.held) == {"i-1"} and registry._vm_failures == {}


def test_a_hermes_orphan_with_a_persisted_claim_is_not_held(tmp_path):
    state_dir = tmp_path / "dispatcher"
    first = SessionRegistry(state_dir=state_dir)
    s = session()
    first.add(s)
    s.claimed_at, s.claim_session = 10.0, "S1"
    first._remember_claim(s)
    registry = SessionRegistry(state_dir=state_dir)
    linear = FakeLinear()
    registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert registry.held == {} and registry.active_issue_ids() == set() and linear.named("remove_label") == []


def test_a_hermes_orphan_with_landed_claim_evidence_is_not_held(tmp_path):
    _, registry = restarted(tmp_path)
    linear = FakeLinear()
    registry.hold_orphans(
        mcp=FakeGraph(claimed_by="hermes", lease_expires_at="2030-01-01T00:00:00Z"),
        linear=linear, log=lambda _line: None,
    )
    assert registry.held == {} and registry.active_issue_ids() == set()
    _, registry = restarted(tmp_path)
    linear = FakeLinear(comments={"i-1": [claim_comment("NEW1")]})
    registry.hold_orphans(mcp=FakeGraph(), linear=linear, log=lambda _line: None)
    assert registry.held == {} and registry.active_issue_ids() == set()
