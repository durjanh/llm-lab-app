"""Buddy with a fake Foundry team: hand-overs to specialists, the streamed steps, the spend and the guards. No network,
no cost."""
from __future__ import annotations

import json
import threading
from pathlib import Path
from types import SimpleNamespace as NS
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.core.errors import ApiError
from backend.app.gateways import foundry_agent as G
from backend.app.main import create_app
from backend.app.services import buddy as B
from backend.app.services.buddy_team import ANALYST, BUDDY, RESEARCHER, TEAM
from backend.app.services.runs import Run, RunRegistry, RunStreamer
from backend.app.services.spend import SpendTracker
from backend.app.settings import Settings
from backend.tests.test_api import LAB


def usage() -> NS:
    return NS(input_tokens=1000, output_tokens=100, input_tokens_details=NS(cached_tokens=200))


def said(text: str, status: str = "completed") -> NS:
    return NS(output=[NS(type="message", content=[NS(type="output_text", text=text)])], usage=usage(), status=status)


def calls(name: str, args: Any) -> NS:
    arguments = args if isinstance(args, str) else json.dumps(args)
    return NS(output=[NS(type="function_call", name=name, arguments=arguments, call_id=f"call-{name}")], usage=usage())


class FakeTeam:
    """Each agent plays its script of responses in order. Records what was started, sent, saved and ended."""
    model = "gpt-5.4-mini"

    def __init__(self, scripts: dict[str, list[Any]] | None = None, versions: dict[str, str | None] | None = None):
        self.scripts = {k: list(v) for k, v in (scripts or {}).items()}
        self.versions = versions if versions is not None else {a["name"]: "3" for a in TEAM}
        self.started: list[str] = []
        self.ended: list[str] = []
        self.sent: list[tuple[str, Any]] = []
        self.created: list[str] = []

    def version(self, agent: str | None = None) -> str | None:
        return self.versions.get(agent or BUDDY)

    def create(self, agent: str, description: str, instructions: str, tools: list[dict]) -> str:
        self.created.append(agent)
        self.versions[agent] = str(len(self.created))
        return self.versions[agent]

    def start(self, note: str) -> str:
        self.started.append(note)
        return f"conv-{len(self.started)}"

    def respond(self, conversation: str, input: Any, agent: str | None = None) -> Any:
        self.sent.append((agent, input))
        step = self.scripts[agent].pop(0)
        return step(input) if callable(step) else step

    def end(self, conversation: str) -> None:
        self.ended.append(conversation)


def lab(tmp_path: Path, team: FakeTeam | None) -> TestClient:
    fake = NS(messages=None, beta=NS(messages=None), models=NS(retrieve=lambda m: {"id": m}))
    settings = Settings(port=8000, frontend_dist=tmp_path, models_dir=tmp_path / "none", sites_dir=tmp_path / "sites",
                        casework_dir=tmp_path / "casework", generated_dir=tmp_path)
    return TestClient(create_app(settings, client=fake, browser=NS(available=False), team=team),
                      base_url="http://localhost:8000")


def events(client: TestClient, chat_id: str, text: str) -> list[dict]:
    r = client.post(f"/api/buddy/chats/{chat_id}/turn", json={"text": text}, headers=LAB)
    assert r.status_code == 200, r.text
    return [json.loads(line) for line in r.text.splitlines() if line.strip()]


def test_buddy_hands_a_question_to_the_researcher_and_answers_in_its_own_words(tmp_path: Path) -> None:
    searched = NS(output=[NS(type="web_search_call", action=NS(query="UK inflation October 2026")),
                          NS(type="message", content=[NS(type="output_text", text="CPI was 2.1% (ONS).")])],
                  usage=usage(), status="completed")
    team = FakeTeam({BUDDY: [calls("ask_researcher", {"task": "UK CPI for October 2026, with source"}),
                             lambda outputs: said(f"It was 2.1%, according to the ONS. [{outputs[0]['output']}]")],
                     RESEARCHER: [searched]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "  What was UK inflation last month?  ")
    kinds = [e["type"] for e in ev]
    assert kinds == ["run", "handoff", "step", "handback", "reply"]
    assert ev[1] == {"type": "handoff", "to": RESEARCHER, "role": "the researcher",
                     "task": "UK CPI for October 2026, with source"}
    assert ev[2] == {"type": "step", "who": RESEARCHER, "kind": "web_search", "detail": "UK inflation October 2026"}
    assert ev[3]["answer"] == "CPI was 2.1% (ONS)."
    assert ev[4]["text"] == "It was 2.1%, according to the ONS. [CPI was 2.1% (ONS).]"
    assert ev[4]["cost_usd"] > 0 and ev[4]["total_usd"] == ev[4]["cost_usd"]
    assert team.sent[0] == (BUDDY, "What was UK inflation last month?")  # trimmed
    assert team.started == [B.NOTE, "You were given this task by Buddy, the work buddy someone is talking to."]
    assert team.ended == ["conv-2"]  # the researcher's own conversation, once its task was done
    assert client.app.state.container.spend.calls == 3


def test_the_analyst_runs_code_and_a_cut_off_or_empty_answer_is_said(tmp_path: Path) -> None:
    # Foundry runs a hosted tool itself, so the code and the answer come back in one response
    coded = NS(output=[NS(type="code_interpreter_call", code="print(1200*1.035**3)"),
                       NS(type="message", content=[NS(type="output_text", text="About 1,330.46.")])],
               usage=usage(), status="incomplete")
    team = FakeTeam({BUDDY: [calls("ask_analyst", {"task": "Grow 1200 by 3.5% a year for 3 years"}), said("", "incomplete"),
                             said("")],
                     ANALYST: [coded]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "What will 1200 be after three years at 3.5%?")
    assert ev[2] == {"type": "step", "who": ANALYST, "kind": "code", "detail": "print(1200*1.035**3)"}
    assert ev[3]["answer"] == "About 1,330.46. (cut off)"
    assert ev[-1]["text"] == "(cut off)"
    assert events(client, chat, "And again?")[-1]["text"].startswith("Sorry, I have nothing to say")
    team.scripts[BUDDY] = [calls("ask_analyst", {"task": "t"}), said("Done.")]
    team.scripts[ANALYST] = [said("")]
    back = next(e for e in events(client, chat, "Once more") if e["type"] == "handback")
    assert back["answer"] == "The analyst gave no answer."


def test_a_bad_hand_over_is_refused_and_a_specialist_cannot_hand_on(tmp_path: Path) -> None:
    team = FakeTeam({BUDDY: [NS(output=[NS(type="function_call", name="ask_nobody", arguments="{}", call_id="a"),
                                        NS(type="function_call", name="ask_analyst", arguments="not json", call_id="b"),
                                        NS(type="function_call", name="ask_analyst", arguments="[]", call_id="c"),
                                        NS(type="function_call", name="ask_researcher", arguments='{"task": "find x"}',
                                           call_id="d")], usage=usage()),
                             lambda outputs: said(json.dumps([o["output"] for o in outputs]))],
                     RESEARCHER: [calls("ask_analyst", {"task": "sneaky"}), said("Found x.")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "Do things")
    errors = [e["detail"] for e in ev if e["type"] == "step" and e["kind"] == "tool_error"]
    assert errors == ["Unknown tool ask_nobody.", "The task was empty.", "The task was empty.", "Unknown tool ask_analyst."]
    outputs = json.loads(ev[-1]["text"])
    assert json.loads(outputs[0]) == {"error": "Unknown tool ask_nobody."} and outputs[3] == "Found x."


def test_too_many_steps_are_stopped(tmp_path: Path) -> None:
    team = FakeTeam({BUDDY: [calls("ask_nobody", {})] * (B.MAX_ROUNDS + 1)})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    assert events(client, chat, "Loop")[-1]["text"] == f"(Stopped: Buddy took more than {B.MAX_ROUNDS} steps.)"


def test_one_turn_at_a_time_and_a_turn_stops_when_the_page_goes(tmp_path: Path) -> None:
    # Found in review of MedAssist: two messages at once would write to one Foundry conversation.
    team = FakeTeam({BUDDY: [said("Hi.")]})
    service = B.BuddyService(team, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    chat_id = service.start()["chat_id"]
    chat = service.chats[chat_id]
    chat.lock.acquire()
    run = Run()
    service._turn(run, chat, "Hello")
    assert run.next_event(1) == {"type": "error", "message": "Buddy is still answering the last thing you said."}
    chat.lock.release()
    gone = Run()
    gone.cancel()
    service._turn(gone, chat, "Hello")
    assert gone._events.empty() and not chat.lock.locked() and team.sent == []


def test_info_setup_and_the_guards(tmp_path: Path) -> None:
    team = FakeTeam(versions={})
    client = lab(tmp_path, team)
    info = client.get("/api/buddy/info", headers=LAB).json()
    assert info["configured"] and not info["ready"] and info["model"] == "gpt-5.4-mini"
    assert [a["role"] for a in info["agents"]] == ["Buddy", "the researcher", "the analyst"]
    assert info["agents"][1]["tools"] == ["web_search"] and info["agents"][0]["tools"] == ["ask_researcher", "ask_analyst"]
    info = client.post("/api/buddy/setup", headers=LAB).json()
    assert info["ready"] and team.created == [a["name"] for a in reversed(TEAM)]  # the specialists before Buddy
    assert client.post("/api/buddy/setup").status_code == 403  # the lab-page guard
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    assert client.post(f"/api/buddy/chats/{chat}/turn", json={"text": ""}, headers=LAB).status_code == 400
    assert client.post("/api/buddy/chats/nope/turn", json={"text": "hi"}, headers=LAB).status_code == 404
    assert client.delete(f"/api/buddy/chats/{chat}", headers=LAB).json() == {"ended": True}
    assert client.delete(f"/api/buddy/chats/{chat}", headers=LAB).json() == {"ended": False}
    assert team.ended == ["conv-1"]
    service = client.app.state.container.buddy
    service._setting_up.acquire()  # a second press while the first is still saving
    assert client.post("/api/buddy/setup", headers=LAB).status_code == 409
    service._setting_up.release()


def test_without_foundry_settings_the_page_says_what_to_set(tmp_path: Path) -> None:
    client = lab(tmp_path, None)
    info = client.get("/api/buddy/info", headers=LAB).json()
    assert info == {**info, "configured": False, "ready": False, "model": None}
    r = client.post("/api/buddy/chats", headers=LAB)
    assert r.status_code == 503 and "FOUNDRY_PROJECT_ENDPOINT" in r.json()["error"]["message"]
    assert client.post("/api/buddy/setup", headers=LAB).status_code == 503
    assert client.delete("/api/buddy/chats/x", headers=LAB).json() == {"ended": False}
    service = B.BuddyService(None, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    with pytest.raises(ApiError):
        service.turn("x", "hi")


def test_a_foundry_problem_shows_on_the_page_and_long_text_is_refused(tmp_path: Path) -> None:
    class Refusing(FakeTeam):
        def version(self, agent: str | None = None) -> str | None:
            raise ApiError(502, "azure_auth", "Foundry refused the sign-in.")

    client = lab(tmp_path, Refusing())
    info = client.get("/api/buddy/info", headers=LAB).json()
    assert info["problem"] == "Foundry refused the sign-in." and not info["ready"]
    service = client.app.state.container.buddy
    chat = service.start()["chat_id"]
    with pytest.raises(ApiError) as err:
        service.turn(chat, "x" * (B.MAX_MESSAGE + 1))
    assert "under" in err.value.message
    with pytest.raises(ApiError):
        service.turn(chat, "   ")


def test_old_conversations_are_ended_when_there_are_too_many(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(B, "MAX_CHATS", 2)
    team = FakeTeam()
    service = B.BuddyService(team, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    for _ in range(3):
        service.start()
    assert team.ended == ["conv-1"] and len(service.chats) == 2


# ----- the gateway: Buddy's team on the same Foundry client as MedAssist -----

class FakeProject:
    def __init__(self) -> None:
        self.made: list[dict] = []
        self.missing: set[str] = set()
        self.metadata: dict[str, dict] = {}  # each agent's latest version's metadata
        self.agents = NS(get=self.get, create_version=self.create_version)

    def get(self, agent_name: str) -> Any:
        if agent_name in self.missing:
            from azure.core.exceptions import ResourceNotFoundError
            raise ResourceNotFoundError("no such agent")
        return NS(versions=NS(latest=NS(version=4 + len(self.made), metadata=self.metadata.get(agent_name))))

    def create_version(self, agent_name: str, description: str, definition: Any, metadata: dict) -> Any:
        self.made.append({"name": agent_name, "definition": definition})
        self.metadata[agent_name] = metadata
        return NS(version=4 + len(self.made))


def test_the_gateway_names_the_agent_per_call_and_saves_definitions() -> None:
    gateway = G.FoundryAgent("https://example.invalid/api/projects/p", "gpt-5.4-mini")
    project, sent = FakeProject(), []
    gateway._project = project
    gateway._openai = NS(responses=NS(create=lambda **k: sent.append(k) or "response"))
    assert gateway.version() == "4" and gateway.version(BUDDY) == "4"
    project.missing = {BUDDY, "MedAssist"}
    assert gateway.version(BUDDY) is None and gateway.version() is None
    project.missing = set()
    assert gateway.create(RESEARCHER, "d", "i", TEAM[1]["tools"]) == "5"
    definition = project.made[0]["definition"]
    assert definition.model == "gpt-5.4-mini" and definition.tools[0].type == "web_search"
    assert gateway.respond("conv", "hi", ANALYST) == "response"
    assert sent[0]["extra_body"] == {"agent_reference": {"name": ANALYST, "type": "agent_reference"}}
    gateway.respond("conv", "hi")
    assert sent[1]["extra_body"]["agent_reference"]["name"] == "MedAssist"
    tools = [G.foundry_tool(t) for a in TEAM for t in a["tools"]]
    assert [t.type for t in tools] == ["function", "function", "web_search", "code_interpreter"]
    with pytest.raises(ValueError):
        G.foundry_tool({"type": "mystery"})


def test_a_missing_agent_says_how_to_create_it() -> None:
    from azure.core.exceptions import ResourceNotFoundError

    gateway = G.FoundryAgent("https://example.invalid/api/projects/p", "gpt-5.4-mini")

    def missing() -> None:
        raise ResourceNotFoundError("gone")

    for agent, hint in ((None, "medassist.py create"), (BUDDY, "Set up on the Buddy page")):
        with pytest.raises(ApiError) as err:
            gateway._call("agent lookup", missing, agent)
        assert hint in err.value.message and err.value.kind == "agent_missing"
    # found in review: a conversation Foundry had deleted was reported as a missing agent, to be fixed by Set up
    with pytest.raises(ApiError) as err:
        gateway._call("response", missing, BUDDY)
    assert err.value.kind == "not_found" and "Start a new conversation. If that fails too: Press Set up" in err.value.message
    with pytest.raises(ApiError) as err:
        gateway._call("agent update", missing, BUDDY)
    assert err.value.kind == "foundry_error"


def test_a_reply_without_usage_is_not_charged() -> None:
    spend = SpendTracker(1.0)
    assert spend.charge_response(NS(output=[]), "gpt-5.4-mini") == 0.0 and spend.calls == 0


def test_found_in_review_a_failed_response_says_why_and_a_turn_respects_the_budget(tmp_path: Path) -> None:
    failed = NS(output=None, usage=usage(), status="failed", error=NS(message="The content filter stopped it."))
    team = FakeTeam({BUDDY: [failed, NS(output=None, usage=None, status="failed", error=None),
                             NS(output=None, usage=usage(), status="completed")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    assert events(client, chat, "Hi")[-1] == {"type": "error", "message": "Buddy could not answer: The content filter "
                                                                         "stopped it."}
    assert events(client, chat, "Hi")[-1]["message"] == "Buddy could not answer: Foundry reported a failure."
    assert events(client, chat, "Hi")[-1]["text"].startswith("Sorry")  # no output at all is handled, not a crash
    spend = client.app.state.container.spend
    spend.spent_usd = spend.budget_usd  # spent part-way through a turn
    service = client.app.state.container.buddy
    with pytest.raises(ApiError) as err:  # the next call in the turn is refused, and the stream says so
        service._respond(Run(), service.chats[chat], BUDDY, "conv-1", "Hi")
    assert err.value.kind == "budget_exceeded"


def test_found_in_review_hand_overs_are_limited_in_one_turn(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(B, "MAX_HANDOVERS", 2)
    many = NS(output=[NS(type="function_call", name="ask_analyst", arguments=json.dumps({"task": f"t{i}"}),
                         call_id=f"c{i}") for i in range(3)], usage=usage())
    team = FakeTeam({BUDDY: [many, said("Done.")], ANALYST: [said("a"), said("b")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "Fan out")
    assert [e["type"] for e in ev].count("handoff") == 2
    assert ev[-2] == {"type": "step", "who": BUDDY, "kind": "tool_error",
                      "detail": "No more than 2 hand-overs in one turn."}


def test_found_in_review_ending_a_chat_mid_turn_waits_for_the_turn_and_tidying_never_fails_it() -> None:
    class Flaky(FakeTeam):
        def end(self, conversation: str) -> None:
            super().end(conversation)
            raise ApiError(502, "foundry_error", "delete failed")

    team = Flaky({BUDDY: [calls("ask_researcher", {"task": "x"}), said("Done.")], RESEARCHER: [said("X.")]})
    service = B.BuddyService(team, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    chat_id = service.start()["chat_id"]
    chat = service.chats[chat_id]
    run = Run()
    service._turn(run, chat, "Go")  # the researcher's conversation fails to delete: the turn still answers
    seen = []
    while not run._events.empty():
        seen.append(run.next_event(1))
    assert seen[-1]["text"] == "Done." and team.ended == ["conv-2"]
    chat.lock.acquire()  # a turn is running when New conversation is pressed
    assert service.end(chat_id) == {"ended": True}
    assert chat.closing and team.ended == ["conv-2"]  # not deleted under the running turn
    with pytest.raises(B.Stopped):
        service._respond(Run(), chat, BUDDY, chat.conversation, "more")  # the turn stops at its next call
    chat.lock.release()
    team.scripts[BUDDY] = [said("late")]
    chat.closing = True
    later = Run()
    service._turn(later, chat, "x")
    assert team.ended[-1] == "conv-1"  # the turn ended the conversation when it finished
    stopped = Run()
    stopped.cancel()
    with pytest.raises(B.Stopped):
        service._call(stopped, B.Chat("conv"), BUDDY, "ask_analyst", json.dumps({"task": "t"}))


def test_found_in_review_a_setup_that_fails_part_way_says_so_with_the_versions() -> None:
    class Failing(FakeTeam):
        def create(self, agent: str, description: str, instructions: str, tools: list[dict]) -> str:
            if agent == RESEARCHER:
                raise ApiError(502, "foundry_error", "Foundry agent update failed: quota")
            return super().create(agent, description, instructions, tools)

    team = Failing(versions={})
    service = B.BuddyService(team, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    info = service.setup()
    assert not info["ready"] and info["problem"] == "Setting up stopped part-way: Foundry agent update failed: quota"
    assert team.created == [ANALYST] and [a["version"] for a in info["agents"]] == [None, None, "1"]


def test_found_in_review_one_failed_specialist_is_a_tool_result_not_the_end_of_the_answer(tmp_path: Path) -> None:
    class StartFails(FakeTeam):
        def start(self, note: str) -> str:
            if note != B.NOTE:
                raise ApiError(502, "foundry_error", "Foundry conversation failed: 503")
            return super().start(note)

    failed = NS(output=None, usage=usage(), status="failed", error=NS(message="filtered"))
    team = FakeTeam({BUDDY: [calls("ask_researcher", {"task": "x"}), lambda outputs: said(outputs[0]["output"])],
                     RESEARCHER: [failed]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "Go")
    assert ev[-2] == {"type": "step", "who": RESEARCHER, "kind": "tool_error",
                      "detail": "The researcher could not answer: filtered"}
    assert json.loads(ev[-1]["text"]) == {"error": "The researcher could not do it: The researcher could not answer: "
                                                   "filtered"}
    assert team.ended == ["conv-2"]
    starts = StartFails({BUDDY: [calls("ask_analyst", {"task": "x"}), said("Sorry.")]})
    service = B.BuddyService(starts, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    out = service._call(Run(), B.Chat("conv"), BUDDY, "ask_analyst", json.dumps({"task": "x"}))
    assert "Foundry conversation failed" in out and starts.ended == []  # nothing to end: it never started


def test_found_in_review_a_turn_cut_short_starts_the_next_one_afresh(tmp_path: Path) -> None:
    # Foundry refuses a conversation with tool calls left unanswered, so every later message would have failed.
    team = FakeTeam({BUDDY: [calls("ask_nobody", {})] * (B.MAX_ROUNDS + 1) + [said("Hello again.")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    assert events(client, chat, "Loop")[-1]["text"].startswith("(Stopped")
    ev = events(client, chat, "Hi")
    assert ev[1]["type"] == "notice" and "started afresh" in ev[1]["message"]
    assert ev[-1]["text"] == "Hello again." and team.ended == ["conv-1"] and team.started[-1] == B.NOTE
    service = client.app.state.container.buddy
    c = service.chats[chat]
    for script, expect in (([NS(output=[NS(type="function_call", name="ask_analyst", arguments="{}", call_id="z")],
                                usage=usage(), status="incomplete")], True),
                           ([said("fine")], False)):
        c.stale = False
        team.scripts[BUDDY] = script
        service._turn(Run(), c, "x")
        assert c.stale is expect  # a cut-off reply that held tool calls leaves them unanswered
    gone = Run()
    gone.cancel()
    c.stale = False
    service._turn(gone, c, "x")
    assert not c.stale  # found in review: stopped before any tool call, the conversation is still sound
    team.scripts[BUDDY] = [NS(output=None, usage=usage(), status="failed", error=None)]
    with pytest.raises(ApiError):
        service._turn(Run(), c, "x")
    assert not c.stale  # and so after a failure on the first call
    # stopped while a specialist works: Buddy's tool call has no result yet, so the next turn starts afresh
    midway = Run()
    team.scripts[BUDDY] = [calls("ask_analyst", {"task": "t"})]
    team.scripts[ANALYST] = [lambda _input: midway.cancel() or said("done")]
    service._turn(midway, c, "x")
    assert c.stale


def test_found_in_review_a_closed_chat_is_ended_once_whoever_finishes_last() -> None:
    team = FakeTeam({BUDDY: [said("Hi.")]})
    service = B.BuddyService(team, SpendTracker(1.0), RunStreamer(RunRegistry(), 0.05))
    chat_id = service.start()["chat_id"]
    chat = service.chats[chat_id]
    chat.lock.acquire()
    service.end(chat_id)  # while a turn holds the lock
    assert team.ended == []
    chat.lock.release()
    service._end_if_closing(chat)  # the turn finishing
    service._end_if_closing(chat)  # and again: still only once
    assert team.ended == ["conv-1"]


def test_found_in_review_a_project_that_cannot_be_reached_says_what_to_check(monkeypatch: pytest.MonkeyPatch) -> None:
    import azure.ai.projects as projects

    def broken(**kwargs: Any) -> Any:
        raise ValueError("bad endpoint")

    monkeypatch.setattr(projects, "AIProjectClient", broken)
    with pytest.raises(ApiError) as err:
        G.FoundryAgent("not a url", "gpt-5.4-mini").version()
    assert err.value.kind == "azure_auth" and "FOUNDRY_PROJECT_ENDPOINT" in err.value.message


def test_the_client_is_built_once_and_a_specialist_over_budget_stops_the_turn(monkeypatch: pytest.MonkeyPatch) -> None:
    import azure.ai.projects as projects

    built = []
    monkeypatch.setattr(projects, "AIProjectClient", lambda **k: built.append(k) or NS(get_openai_client=lambda: "oai"))
    gateway = G.FoundryAgent("https://example.invalid/api/projects/p", "gpt-5.4-mini")
    assert gateway._clients()[1] == "oai" and gateway._clients()[1] == "oai" and len(built) == 1
    spend = SpendTracker(1.0)
    team = FakeTeam({BUDDY: [calls("ask_analyst", {"task": "x"})], ANALYST: [said("never")]})
    service = B.BuddyService(team, spend, RunStreamer(RunRegistry(), 0.05))
    spend.spent_usd = spend.budget_usd
    with pytest.raises(ApiError) as err:
        service._call(Run(), B.Chat("conv"), BUDDY, "ask_analyst", json.dumps({"task": "x"}))
    assert err.value.kind == "budget_exceeded" and team.ended == ["conv-1"]  # its conversation is still tidied


def test_found_in_review_an_answer_on_the_last_allowed_step_is_kept(tmp_path: Path) -> None:
    team = FakeTeam({BUDDY: [calls("ask_nobody", {})] * B.MAX_ROUNDS + [said("Got there.")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    assert events(client, chat, "Many steps")[-1]["text"] == "Got there."
    assert not client.app.state.container.buddy.chats[chat].stale


def test_found_in_review_pressing_set_up_again_saves_no_new_versions() -> None:
    # Each press saved three more permanent agent versions, however many times it was pressed.
    gateway = G.FoundryAgent("https://example.invalid/api/projects/p", "gpt-5.4-mini")
    project = FakeProject()
    gateway._project, gateway._openai = project, NS()
    project.missing = {RESEARCHER}
    tools = TEAM[1]["tools"]
    assert gateway.version(RESEARCHER) is None
    project.missing = set()
    assert gateway.create(RESEARCHER, "d", "i", tools) == "5"  # saved: the latest had no mark
    assert gateway.create(RESEARCHER, "d", "i", tools) == "5"  # the same again: nothing saved
    assert len(project.made) == 1
    assert gateway.create(RESEARCHER, "d", "changed", tools) == "6"  # a changed definition is saved
    project.metadata[RESEARCHER] = None  # saved by hand in the portal, without our mark: saved again
    assert gateway.create(RESEARCHER, "d", "changed", tools) == "7"
    assert G.fingerprint("m", "d", "i", tools) != G.fingerprint("other", "d", "i", tools)


def test_found_in_review_any_error_mid_hand_over_starts_the_next_turn_afresh(tmp_path: Path) -> None:
    # Only ApiError and a stop marked the conversation; any other error left Buddy's tool call unanswered for good.
    team = FakeTeam({BUDDY: [calls("ask_analyst", {"task": "t"}), said("Hello again.")]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    service = client.app.state.container.buddy

    def broken(_input: Any) -> Any:
        raise RuntimeError("an SDK surprise")

    team.scripts[ANALYST] = [broken]
    with pytest.raises(RuntimeError):
        service._turn(Run(), service.chats[chat], "x")
    assert service.chats[chat].stale
    ev = events(client, chat, "Hi")
    assert ev[1]["type"] == "notice" and ev[-1]["text"] == "Hello again."


def test_found_in_review_a_code_step_without_code_or_a_message_without_content_is_read(tmp_path: Path) -> None:
    # A code call still running has no code yet, and a message may come with no content: both failed the turn.
    odd = NS(output=[NS(type="code_interpreter_call"), NS(type="message", content=None),
                     NS(type="message", content=[NS(type="output_text", text="42.")])], usage=usage())
    team = FakeTeam({BUDDY: [calls("ask_analyst", {"task": "sum"}), said("It is 42.")], ANALYST: [odd]})
    client = lab(tmp_path, team)
    chat = client.post("/api/buddy/chats", headers=LAB).json()["chat_id"]
    ev = events(client, chat, "Sum it")
    assert {"type": "step", "who": ANALYST, "kind": "code", "detail": ""} in ev
    assert [e["answer"] for e in ev if e["type"] == "handback"] == ["42."]
    assert ev[-1]["text"] == "It is 42."
