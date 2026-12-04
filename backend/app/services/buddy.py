"""Buddy: a work buddy you talk to, built as a team of Microsoft Foundry prompt agents.

The agents live in the Foundry project (buddy_team.py says who they are; setup() saves them). A conversation is held
with Buddy; when Buddy calls one of its hand-over tools (ask_researcher, ask_analyst), the lab gives the task to that
specialist in a fresh conversation of its own, and sends the specialist's answer back to Buddy as the tool's result.
Every step (a hand-over, a web search, code run) is streamed to the page as it happens, so the work is never hidden.

Each model response is charged to the spend tracker at the Foundry model's price. Web searches and Code Interpreter
sessions have their own Azure charges, which are not counted here.
"""
from __future__ import annotations

import json
import logging
import threading
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from ..core.errors import ApiError
from ..gateways.foundry_agent import AgentTeam
from .buddy_team import BUDDY, DELEGATES, TEAM
from .runs import Run, RunStreamer
from .spend import SpendTracker

MAX_CHATS = 20  # the oldest conversation is ended when another starts
MAX_ROUNDS = 6  # tool rounds in one agent's turn before it is stopped
MAX_MESSAGE = 4000
MAX_HANDOVERS = 6  # hand-overs to specialists in one turn, so one message cannot fan out without limit
log = logging.getLogger("llm_lab")
NOTE = "The person is talking to you by voice on a call, through the LLM Lab's Buddy page."
ROLE = {a["name"]: a["role"] for a in TEAM}  # how the page and the messages name each agent


class Stopped(Exception):
    """The page went away part-way through a turn."""


@dataclass
class Chat:
    conversation: str  # Foundry's conversation with Buddy; the page only sees our own id
    cost_usd: float = 0.0
    lock: threading.Lock = field(default_factory=threading.Lock)
    closing: bool = False  # ended (New conversation): whoever next holds the lock ends the Foundry conversation
    ended: bool = False  # the Foundry conversation has been ended
    stale: bool = False  # a turn stopped with tool calls unanswered: Foundry would refuse the next turn on it
    unanswered: bool = False  # Buddy's tool calls are out and their results not yet sent back
    handovers: int = 0  # in the turn running now


def reply_text(response: Any) -> str:
    """The text of an agent's reply: its message items, each once (the model sometimes sends one twice)."""
    parts: list[str] = []
    for item in getattr(response, "output", None) or []:
        if getattr(item, "type", "") == "message":
            text = "".join(getattr(c, "text", "") for c in getattr(item, "content", None) or []
                           if getattr(c, "type", "") == "output_text")
            if text.strip() and text.strip() not in parts:
                parts.append(text.strip())
    return "\n\n".join(parts)


class BuddyService:
    def __init__(self, team: AgentTeam | None, spend: SpendTracker, streamer: RunStreamer):
        self.team, self.spend, self.streamer = team, spend, streamer
        self.chats: OrderedDict[str, Chat] = OrderedDict()
        self._lock = threading.Lock()
        self._setting_up = threading.Lock()

    def _team(self) -> AgentTeam:
        if self.team is None:
            raise ApiError(503, "not_configured", "Set FOUNDRY_PROJECT_ENDPOINT and FOUNDRY_MODEL in .env, run az login, "
                                                  "and restart the backend.")
        return self.team

    def info(self) -> dict[str, Any]:
        """The team, each agent's version in Foundry (None when it has not been saved yet), and whether all are there."""
        agents = [{"name": a["name"], "role": a["role"], "description": a["description"],
                   "tools": [t.get("name", t["type"]) for t in a["tools"]], "version": None} for a in TEAM]
        problem = ""
        if self.team is not None:
            try:  # looked up side by side: the page waits for all of them
                with ThreadPoolExecutor(len(agents)) as pool:
                    for a, version in zip(agents, pool.map(self.team.version, [a["name"] for a in agents])):
                        a["version"] = version
            except ApiError as exc:
                problem = exc.message
        return {"configured": self.team is not None, "model": self.team.model if self.team else None,
                "ready": self.team is not None and not problem and all(a["version"] for a in agents),
                "agents": agents, "problem": problem}

    def setup(self) -> dict[str, Any]:
        """Saves a new version of every agent in the team, so the Foundry project matches buddy_team.py. Specialists
        first: if one fails, Buddy is not left calling tools its old specialists do not match. A failure part-way is
        reported with the versions as they now are."""
        team = self._team()
        if not self._setting_up.acquire(blocking=False):  # a second press while the first is saving
            raise ApiError(409, "busy", "Buddy's agents are already being set up.")
        problem = ""
        try:
            for a in reversed(TEAM):
                team.create(a["name"], a["description"], a["instructions"], a["tools"])
        except ApiError as exc:
            problem = f"Setting up stopped part-way: {exc.message}"
        finally:
            self._setting_up.release()
        info = self.info()
        if problem:
            info["problem"], info["ready"] = problem, False
        return info

    def start(self) -> dict[str, Any]:
        team = self._team()
        chat = Chat(team.start(NOTE))
        chat_id = uuid.uuid4().hex
        with self._lock:
            self.chats[chat_id] = chat
            old = [self.chats.popitem(last=False)[1] for _ in range(max(0, len(self.chats) - MAX_CHATS))]
        for o in old:
            self._close(o)
        return {"chat_id": chat_id}

    def _close(self, chat: Chat) -> None:
        """Ends a chat's Foundry conversation, or, while a turn is using it, has that turn end it when it is done.
        closing is set first, so the turn cannot miss it however the two interleave."""
        chat.closing = True
        self._end_if_closing(chat)

    def _end_if_closing(self, chat: Chat) -> None:
        """Ends a closing chat's conversation once, by whichever of the turn and the close gets the lock last."""
        if not chat.lock.acquire(blocking=False):
            return  # a turn is running: it does this when it finishes
        try:
            if chat.closing and not chat.ended:
                chat.ended = True
                self._end_quietly(chat.conversation)
        finally:
            chat.lock.release()

    def _end_quietly(self, conversation: str) -> None:
        """Tidying up a conversation never fails a turn: Foundry deletes old ones itself in the end."""
        try:
            self._team().end(conversation)
        except Exception as exc:
            log.info("Could not end Foundry conversation %s: %s", conversation, exc)

    def _chat(self, chat_id: str) -> Chat:
        chat = self.chats.get(chat_id)
        if chat is None:
            raise ApiError(404, "not_found", "That conversation has ended. Start a new one.")
        return chat

    def turn(self, chat_id: str, text: str) -> Iterator[str]:
        """One thing said to Buddy, through to its reply, as a stream of events for the page."""
        text = text.strip()
        if not text:
            raise ApiError(400, "invalid_request", "Say or type something first.")
        if len(text) > MAX_MESSAGE:
            raise ApiError(400, "invalid_request", f"Keep it under {MAX_MESSAGE} characters.")
        chat = self._chat(chat_id)
        self._team()
        run = Run()
        return self.streamer.lines(run, lambda: self._turn(run, chat, text))

    def _turn(self, run: Run, chat: Chat, text: str) -> None:
        # Taken in the worker, so it is always released: a second message while Buddy answers is refused, because
        # both would write to the same Foundry conversation.
        if not chat.lock.acquire(blocking=False):
            run.publish({"type": "error", "message": "Buddy is still answering the last thing you said."})
            return
        try:
            if chat.closing:
                run.publish({"type": "error", "message": "That conversation has ended. Start a new one."})
                return
            if chat.stale:  # the last turn left tool calls unanswered, which Foundry would refuse
                self._end_quietly(chat.conversation)
                chat.conversation, chat.stale = self._team().start(NOTE), False
                run.publish({"type": "notice", "message": "The last turn was cut short, so Buddy has started afresh "
                                                          "and does not remember what was said before."})
            before, chat.handovers, chat.unanswered = chat.cost_usd, 0, False
            try:
                reply = self._run(run, chat, BUDDY, chat.conversation, text)
            except Stopped:
                return
            finally:
                # However the turn ended (an answer, a stop, any error), only tool calls left without results
                # spoil the conversation.
                chat.stale = chat.stale or chat.unanswered
            run.publish({"type": "reply", "text": reply, "cost_usd": round(chat.cost_usd - before, 5),
                         "total_usd": round(chat.cost_usd, 5)})
        finally:
            chat.lock.release()
            self._end_if_closing(chat)  # New conversation may have been pressed while this turn ran

    def _respond(self, run: Run, chat: Chat, agent: str, conversation: str, input: Any) -> Any:
        if run.cancelled.is_set() or chat.closing:
            raise Stopped()
        if self.spend.over_budget:  # checked before every call, not only when the turn began
            raise ApiError(429, "budget_exceeded", "The lab's spending cap was reached part-way through this turn.")
        response = self._team().respond(conversation, input, agent)
        chat.cost_usd += self.spend.charge_response(response, self._team().model)
        status = getattr(response, "status", "completed")
        if status == "failed":  # a content filter, a quota or a model error inside the response
            error = getattr(response, "error", None)
            raise ApiError(502, "foundry_failed", f"{ROLE[agent].capitalize()} could not answer: "
                                                  f"{getattr(error, 'message', None) or 'Foundry reported a failure.'}")
        return response

    def _run(self, run: Run, chat: Chat, agent: str, conversation: str, input: Any) -> str:
        """One agent's turn: its tool calls handled round by round until it answers in words."""
        response = self._respond(run, chat, agent, conversation, input)
        for round_ in range(MAX_ROUNDS + 1):  # the last response is read too, though no more tools are run
            calls = []
            for item in getattr(response, "output", None) or []:
                kind = getattr(item, "type", "")
                if kind == "web_search_call":
                    query = getattr(getattr(item, "action", None), "query", None) or ""
                    run.publish({"type": "step", "who": agent, "kind": "web_search", "detail": query})
                elif kind == "code_interpreter_call":
                    code = getattr(item, "code", None) or ""  # a call still running may have none yet
                    run.publish({"type": "step", "who": agent, "kind": "code", "detail": code})
                elif kind == "function_call":
                    calls.append(item)
            if agent == BUDDY:
                # Buddy's tool calls are out and unanswered until the next response takes their results; however
                # the turn ends from here, the turn sees this and starts the next one afresh if need be.
                chat.unanswered = bool(calls)
            # A reply cut off at its token limit may have cut its tool calls too, so it ends the turn.
            if not calls or getattr(response, "status", "completed") == "incomplete":
                return self._answer(agent, response)
            if round_ == MAX_ROUNDS:
                break  # its last tool calls are never answered
            outputs = [{"type": "function_call_output", "call_id": item.call_id,
                        "output": self._call(run, chat, agent, item.name, item.arguments)} for item in calls]
            response = self._respond(run, chat, agent, conversation, outputs)
        return f"(Stopped: {ROLE[agent]} took more than {MAX_ROUNDS} steps.)"

    def _call(self, run: Run, chat: Chat, agent: str, name: str, arguments: str) -> str:
        """Runs one function call. Only Buddy hands work over; a specialist cannot hand it on again."""
        specialist = DELEGATES.get(name) if agent == BUDDY else None
        try:
            task = str(json.loads(arguments).get("task") or "").strip()
        except (ValueError, AttributeError):
            task = ""
        problem = (f"Unknown tool {name}." if specialist is None else
                   "The task was empty." if not task else
                   f"No more than {MAX_HANDOVERS} hand-overs in one turn." if chat.handovers >= MAX_HANDOVERS else "")
        if problem:
            run.publish({"type": "step", "who": agent, "kind": "tool_error", "detail": problem})
            return json.dumps({"error": problem})
        if run.cancelled.is_set():
            raise Stopped()
        chat.handovers += 1
        run.publish({"type": "handoff", "to": specialist, "role": ROLE[specialist], "task": task})
        conversation = None
        try:
            conversation = self._team().start("You were given this task by Buddy, the work buddy someone is talking "
                                              "to.")
            answer = self._run(run, chat, specialist, conversation, task)
        except ApiError as exc:
            if exc.kind == "budget_exceeded":
                raise  # the turn stops; nothing more should be spent
            # One specialist failing is a tool result Buddy can work with, not the end of the whole answer.
            run.publish({"type": "step", "who": specialist, "kind": "tool_error", "detail": exc.message})
            return json.dumps({"error": f"{ROLE[specialist].capitalize()} could not do it: {exc.message}"})
        finally:
            if conversation is not None:
                self._end_quietly(conversation)  # each task stands alone
        run.publish({"type": "handback", "from": specialist, "role": ROLE[specialist], "answer": answer})
        return answer

    @staticmethod
    def _answer(agent: str, response: Any) -> str:
        text = reply_text(response)
        if getattr(response, "status", "completed") == "incomplete":  # cut off at its token limit
            text = (text + " (cut off)").strip()
        return text or (f"{ROLE[agent].capitalize()} gave no answer." if agent != BUDDY
                        else "Sorry, I have nothing to say to that. Could you put it another way?")

    def end(self, chat_id: str) -> dict[str, Any]:
        with self._lock:
            chat = self.chats.pop(chat_id, None)
        if chat is not None and self.team is not None:
            self._close(chat)
        return {"ended": chat is not None}
