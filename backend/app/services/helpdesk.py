"""The IT helpdesk behind the voice agent's helpdesk role: an invented company's staff directory, known incidents and
knowledge articles, the tools the model may call on a call (verify the caller, look up their account, reset a
password, unlock an account, check a service, search the knowledge base, raise a ticket, transfer to an engineer),
and the call centre's view of every call: who rang, what was done, how it ended, and the queue of tickets.

The rules a real desk keeps are enforced here, in code, not left to the prompt: nothing about an account is done or
said until the caller has been verified; three failed checks end verification and send the call to an engineer; a
new password is never spoken, only sent as a reset link to the phone on record; and multi-factor resets need a
person. Every name, number and system is invented.
"""
from __future__ import annotations

import copy
import json
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..core.files import write_atomic

COMPANY = "Northwind"
MAX_CHECKS = 3
MAX_CALLS = 200  # calls kept for the call centre; the oldest finished ones go first

STAFF: dict[str, dict[str, Any]] = {
    "E1042": {"name": "Priya Shah", "office": "Leeds", "team": "Finance", "locked": True, "password_days": 87,
              "laptop": "NW-LT-2231", "mfa": "authenticator app on an iPhone"},
    "E2210": {"name": "Tom Reid", "office": "Bristol", "team": "Sales", "locked": False, "password_days": 12,
              "laptop": "NW-LT-1874", "mfa": "text message"},
    "E3307": {"name": "Amira Khan", "office": "Glasgow", "team": "Engineering", "locked": False, "password_days": 95,
              "laptop": "NW-LT-3302", "mfa": "authenticator app on an Android phone"},
    "E4118": {"name": "Jack Evans", "office": "Leeds", "team": "Operations", "locked": True, "password_days": 40,
              "laptop": "NW-LT-0915", "mfa": "hardware key"},
    "E5523": {"name": "Leah Patel", "office": "London", "team": "HR", "locked": False, "password_days": 3,
              "laptop": "NW-LT-4410", "mfa": "authenticator app on an iPhone"},
}

INCIDENTS = [
    {"service": "vpn", "status": "degraded", "since": "08:40", "priority": "P1",
     "note": "Some users cannot connect to the VPN. Engineers are working on it. Workaround: use the web portal for "
             "email and files.", "ticket": "INC-0098"},
    {"service": "printing", "status": "down", "since": "10:15", "offices": ["Leeds"], "priority": "P2",
     "note": "Printers in the Leeds office are offline after a network change. Expected back by 14:00.",
     "ticket": "INC-0101"},
]
SERVICES = ("email", "vpn", "teams", "printing", "wifi", "sharepoint", "laptop-login")

ARTICLES = [
    {"id": "KB-101", "title": "Connecting to the VPN", "text": "Open the VPN app, choose Northwind, sign in with your "
     "work account and approve the prompt on your phone. If it hangs at 'connecting', restart the app."},
    {"id": "KB-102", "title": "Outlook not syncing", "text": "Check you are online, then in Outlook choose Send/Receive "
     "and Update Folder. If it still does not sync, close Outlook and restart it."},
    {"id": "KB-103", "title": "No sound in Teams calls", "text": "In Teams, open Settings, Devices, and pick your "
     "headset for both speaker and microphone. Make a test call."},
    {"id": "KB-104", "title": "Adding a printer", "text": "Open Settings, Printers, Add, and choose the printer named "
     "for your floor, for example LDS-2-NORTH."},
    {"id": "KB-105", "title": "Password rules", "text": "Passwords need 14 characters or more and expire after 90 "
     "days. You cannot reuse your last five."},
    {"id": "KB-106", "title": "New phone for multi-factor sign-in", "text": "Moving your multi-factor sign-in to a new "
     "phone needs an engineer to check who you are on a video call."},
    {"id": "KB-107", "title": "Laptop running slowly", "text": "Restart it, then let updates finish. If it is still "
     "slow, check free disk space: below 10 GB slows everything."},
    {"id": "KB-108", "title": "Guest Wi-Fi", "text": "Visitors use NW-Guest. The password is on the reception screen "
     "and changes every Monday."},
]

# Impact (how many people) by urgency (how soon it hurts work) gives the priority, as ITIL's matrix does.
PRIORITY = {("many", "high"): "P1", ("many", "medium"): "P2", ("many", "low"): "P3",
            ("some", "high"): "P2", ("some", "medium"): "P3", ("some", "low"): "P4",
            ("one", "high"): "P3", ("one", "medium"): "P4", ("one", "low"): "P4"}

TOOLS = [
    {"name": "verify_caller", "description": "Check the caller is who they say: their employee number and the city of "
     "their office. Do this before anything about their account.",
     "input_schema": {"type": "object", "properties": {"employee_id": {"type": "string"},
                                                       "office": {"type": "string"}},
                      "required": ["employee_id", "office"]}},
    {"name": "lookup_account", "description": "The verified caller's account: locked or not, password age, laptop "
     "and multi-factor method.", "input_schema": {"type": "object", "properties": {}}},
    {"name": "reset_password", "description": "Send a password reset link to the verified caller's phone on record. "
     "Never say or invent a password.", "input_schema": {"type": "object", "properties": {}}},
    {"name": "unlock_account", "description": "Unlock the verified caller's account.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "check_service", "description": "Whether a service has a known problem, and its incident number.",
     "input_schema": {"type": "object", "properties": {"service": {"type": "string", "enum": list(SERVICES)}},
                      "required": ["service"]}},
    {"name": "search_knowledge", "description": "Search the knowledge base for how to fix something.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "create_ticket", "description": "Raise a ticket for something not fixed on the call. Impact: one person, "
     "some people, or many. Urgency: low, medium or high. Name the service if it is one: when that service already "
     "has a live major incident, the caller is added to it instead of a duplicate ticket.",
     "input_schema": {"type": "object", "properties": {
         "summary": {"type": "string"}, "service": {"type": "string", "enum": [*SERVICES, "none"]},
         "category": {"type": "string", "enum": ["access", "hardware", "software", "network", "other"]},
         "impact": {"type": "string", "enum": ["one", "some", "many"]},
         "urgency": {"type": "string", "enum": ["low", "medium", "high"]}},
         "required": ["summary", "category", "impact", "urgency"]}},
    {"name": "transfer_to_engineer", "description": "Hand the call to an engineer, with a summary so the caller does "
     "not have to repeat themselves. Use it for multi-factor resets, failed verification, or when the caller asks.",
     "input_schema": {"type": "object", "properties": {"reason": {"type": "string"},
                                                       "summary": {"type": "string"}},
                      "required": ["reason", "summary"]}},
]
CHANGES = {"verify_caller", "reset_password", "unlock_account", "create_ticket", "transfer_to_engineer"}

SYSTEM = f"""You are Sam, the voice assistant on {COMPANY}'s IT helpdesk, an invented company, answering staff on the phone. Speak briefly and plainly: this is a call, so one or two short sentences at a time, no lists, no markdown.
Start every reply with a style tag in square brackets, for example [friendly] or [calm].
Use the tools. Before anything about a caller's account, verify them with their employee number and office city. Never say or invent a password: a reset sends a link to their phone. Multi-factor resets need an engineer: transfer them. Check for a known incident before troubleshooting a service; if there is one, tell them its number and the workaround. When you raise a ticket about a service, name the service: if a major incident is already live, they are added to it rather than a duplicate raised. Search the knowledge base before giving steps. If it is not fixed on the call, raise a ticket and read them its number. Before ending, check they have what they need.
Say references and numbers clearly. If an earlier reply of yours is marked as interrupted, the caller heard only the words before the marker."""


@dataclass
class Call:
    """One call, as the call centre sees it."""

    id: str
    started: float
    caller: str | None = None
    verified: bool = False
    checks: int = 0
    actions: list[dict[str, Any]] = field(default_factory=list)
    tickets: list[str] = field(default_factory=list)
    joined: list[str] = field(default_factory=list)  # live major incidents the caller was added to, not tickets
    transferred: dict[str, str] | None = None
    ended: float | None = None

    def outcome(self) -> str:
        if self.transferred:
            return "transferred"
        if self.tickets:
            return "ticket raised"
        if self.joined:
            return "joined incident"
        if any(a["tool"] in ("reset_password", "unlock_account") and a["ok"] for a in self.actions):
            return "resolved"
        return "advice given" if self.actions else "no action"

    def public(self, now: float) -> dict[str, Any]:
        name = STAFF[self.caller]["name"] if self.caller in STAFF else None
        return {"id": self.id, "caller": name if self.verified else None, "verified": self.verified,
                "checks": self.checks, "actions": self.actions, "tickets": self.tickets, "joined": self.joined,
                "transferred": self.transferred, "outcome": self.outcome(), "live": self.ended is None,
                "seconds": round((self.ended or now) - self.started)}


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]+", text.lower()) if len(w) > 2}


class Helpdesk:
    def __init__(self, root: Path, clock: Any = time.time):
        self.root, self.clock = root, clock
        self._lock = threading.Lock()
        self.calls: dict[str, Call] = {}
        self.staff = copy.deepcopy(STAFF)  # unlocks change it; a restart puts it back
        self.incidents = copy.deepcopy(INCIDENTS)  # callers are added to them
        self.duplicates_avoided = 0
        self.tickets: list[dict[str, Any]] = self._load()

    @property
    def ticket_file(self) -> Path:
        return self.root / "tickets.json"

    def _load(self) -> list[dict[str, Any]]:
        try:
            data = json.loads(self.ticket_file.read_text())
            return data if isinstance(data, list) else []
        except (OSError, ValueError):
            return []

    def _save(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        write_atomic(self.ticket_file, json.dumps(self.tickets, indent=1))

    def system(self, cid: str) -> str:
        """The prompt, with what has happened on this call so far, so the next reply knows it."""
        call = self.calls.get(cid)
        if call is None or not (call.actions or call.verified):
            return SYSTEM
        done = "; ".join(f"{a['tool']}: {a['said']}" for a in call.actions[-8:])
        who = f"verified as {self.staff[call.caller]['name']} ({call.caller})" if call.verified else "not verified"
        return SYSTEM + f"\nOn this call so far: the caller is {who}. Done: {done}."

    def open(self, cid: str) -> None:
        with self._lock:
            self._call(cid)
            ended = sorted((c for c in self.calls.values() if c.ended is not None), key=lambda c: c.started)
            for old in ended[: max(0, len(self.calls) - MAX_CALLS)]:  # memory stays bounded: oldest finished first
                del self.calls[old.id]

    def _call(self, cid: str) -> Call:
        """The call with this id, opened if it is new. The caller holds the lock."""
        return self.calls.setdefault(cid, Call(cid, self.clock()))

    def end(self, cid: str) -> None:
        with self._lock:
            call = self.calls.get(cid)
            if call and call.ended is None:
                call.ended = self.clock()

    def run(self, cid: str, tool: str, args: dict[str, Any], record: bool = True) -> dict[str, Any]:
        """Runs one tool for this call and, unless told not to, records it. The result is what the model reads;
        `said` is a line for the call centre's log."""
        with self._lock:
            call = self._call(cid)
            result = self._run(call, tool, args if isinstance(args, dict) else {})
            if record:
                self._record(call, tool, result)
            return result

    def record(self, cid: str, tool: str, result: dict[str, Any]) -> None:
        """Records a tool that ran earlier, for a speculative reply whose turn has now been committed."""
        with self._lock:
            self._record(self._call(cid), tool, result)

    def _record(self, call: Call, tool: str, result: dict[str, Any]) -> None:
        call.actions.append({"tool": tool, "ok": not result.get("error"), "said": result.get("said", ""),
                             "at": round(self.clock() - call.started)})

    def _run(self, call: Call, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        if tool == "verify_caller":
            if call.verified:
                return {"verified": True, "said": "already verified"}
            if call.checks >= MAX_CHECKS:
                return {"error": "Verification is closed after three failed checks. Transfer to an engineer.",
                        "said": "verification closed"}
            call.checks += 1
            who = self.staff.get(str(args.get("employee_id", "")).strip().upper())
            if who and str(args.get("office", "")).strip().lower() == who["office"].lower():
                call.verified, call.caller = True, str(args["employee_id"]).strip().upper()
                return {"verified": True, "name": who["name"], "said": f"verified {who['name']}"}
            left = MAX_CHECKS - call.checks
            return {"verified": False, "attempts_left": left,
                    "error": "Those details do not match our records." + (" Transfer to an engineer." if not left
                                                                          else ""), "said": "check failed"}
        if tool == "check_service":
            service = str(args.get("service", "")).lower()
            i = next((i for i in self.incidents if i["service"] == service), None)
            if i is None:
                return {"service": service, "status": "working", "said": f"{service}: no known problem"}
            # never the other callers added to it: the model reads this aloud
            return {**{k: v for k, v in i.items() if k != "affected"}, "said": f"{service}: {i['status']}, {i['ticket']}"}
        if tool == "search_knowledge":
            q = _words(str(args.get("query", "")))
            ranked = sorted(ARTICLES, key=lambda a: -len(q & _words(a["title"] + " " + a["text"])))
            hits = [a for a in ranked if q & _words(a["title"] + " " + a["text"])][:2]
            return {"articles": hits, "said": ", ".join(a["id"] for a in hits) or "nothing found"}
        if tool == "create_ticket":
            if not call.verified:  # a ticket is someone's: it needs a verified caller, as account tools do
                return {"error": "Verify the caller before raising a ticket.", "said": "ticket refused: not verified"}
            impact, urgency = args.get("impact"), args.get("urgency")
            priority = PRIORITY.get((impact, urgency))
            if not priority or not str(args.get("summary", "")).strip():
                return {"error": "A ticket needs a summary, an impact (one, some, many) and an urgency (low, medium, "
                                 "high).", "said": "ticket refused"}
            office = self.staff[call.caller]["office"]  # an incident in one office is not another office's fault
            live = next((i for i in self.incidents if i["service"] == args.get("service")
                         and i["priority"] in ("P1", "P2") and office in i.get("offices", [office])), None)
            if live is not None:
                # A major incident is already open for this service: one more ticket would bury the desk in
                # duplicates. The caller is added to it, and told its number and the workaround instead.
                live.setdefault("affected", [])
                who = self.staff[call.caller]["name"]
                if who not in live["affected"]:
                    live["affected"].append(who)
                self.duplicates_avoided += 1
                if live["ticket"] not in call.joined:
                    call.joined.append(live["ticket"])
                return {"linked_to": live["ticket"], "priority": live["priority"], "duplicate_avoided": True,
                        "note": live["note"], "said": f"linked to {live['ticket']} ({live['priority']}), no duplicate"}
            number = f"INC-{1000 + len(self.tickets) + 1:04d}"
            self.tickets.append({"number": number, "priority": priority, "summary": str(args["summary"])[:300],
                                 "category": args.get("category", "other"), "impact": impact, "urgency": urgency,
                                 "caller": self.staff[call.caller]["name"],
                                 "call": call.id, "opened": self.clock(), "status": "open"})
            self._save()
            call.tickets.append(number)
            return {"ticket": number, "priority": priority, "said": f"{number} ({priority})"}
        if tool == "transfer_to_engineer":
            call.transferred = {"reason": str(args.get("reason", ""))[:200], "summary": str(args.get("summary", ""))[:500]}
            return {"transferred": True, "queue_position": 2, "wait_minutes": 4,
                    "said": f"transferred: {call.transferred['reason']}"}
        if tool not in ("lookup_account", "reset_password", "unlock_account"):
            return {"error": f"There is no tool called {tool}.", "said": "unknown tool"}
        if not call.verified:  # the rule a real desk keeps, enforced here rather than trusted to the prompt
            return {"error": "Verify the caller first: their employee number and office city.",
                    "said": f"{tool} refused: not verified"}
        who = self.staff[call.caller]
        if tool == "lookup_account":
            return {"locked": who["locked"], "password_age_days": who["password_days"], "laptop": who["laptop"],
                    "mfa": who["mfa"], "said": "account looked up"}
        if tool == "reset_password":
            who["password_days"] = 0
            return {"sent": True, "to": "the mobile number on record", "expires_minutes": 15,
                    "said": "reset link sent"}
        who["locked"] = False
        return {"unlocked": True, "said": "account unlocked"}

    def desk(self) -> dict[str, Any]:
        """The call centre: every call and ticket, and the figures a desk is run on."""
        now = self.clock()
        with self._lock:
            calls = [c.public(now) for c in sorted(self.calls.values(), key=lambda c: -c.started)]
            tickets = self.tickets[:-51:-1]  # the newest 50
            incidents = copy.deepcopy(self.incidents)  # a copy: calls add to them while the reply is written
        done = [c for c in calls if not c["live"]]
        resolved = [c for c in done if c["outcome"] in ("resolved", "advice given")]
        callers = [{"id": k, "name": v["name"], "office": v["office"], "team": v["team"],
                    "locked": v["locked"], "password_days": v["password_days"], "mfa": v["mfa"]}
                   for k, v in self.staff.items()]  # invented people to play, so the page can be tried
        return {"calls": calls[:50], "tickets": tickets, "incidents": incidents, "callers": callers,
                "metrics": {"calls": len(calls), "live": len(calls) - len(done),
                            "first_contact": round(len(resolved) / len(done), 3) if done else None,
                            "transferred": sum(c["outcome"] == "transferred" for c in done),
                            "tickets": len(self.tickets), "duplicates_avoided": self.duplicates_avoided,
                            "handle_seconds": round(sum(c["seconds"] for c in done) / len(done)) if done else None}}
