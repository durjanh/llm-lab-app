"""The history-compression lab's conversation: an invented customer-support chat of about thirty turns, with long tool
results, and five facts planted along the way (one of them changed later), each with a probe question that code can
grade. Every compression algorithm is run on this one conversation, so their results compare."""
from __future__ import annotations

import json
import random
from typing import Any

SYSTEM = ("You are the support assistant for Northwind Kitchen, an online shop. Help the customer with their order, "
          "check facts with the tools, and keep track of what they ask for.")

# (the user's words, the assistant's reply, an optional tool result shown between them: (tool name, its output))
Turn = tuple[str, str, "tuple[str, str] | None"]


def _orders(rng: random.Random) -> str:
    products = ["kettle", "toaster", "blender", "milk frother", "scales", "burr coffee grinder", "cafetière", "mugs"]
    rows = [{"order": f"NW-{rng.randint(10000, 99999)}", "product": rng.choice(products),
             "placed": f"2026-{rng.randint(1, 11):02d}-{rng.randint(1, 28):02d}", "status": rng.choice(
                 ["delivered", "delivered", "returned", "refunded"]), "total_gbp": round(rng.uniform(9, 140), 2)}
            for _ in range(28)]
    rows.insert(11, {"order": "NW-48213", "product": "burr coffee grinder", "placed": "2026-12-02",
                     "status": "delivered, damage reported", "total_gbp": 64.99})
    return json.dumps(rows, indent=1)


def _manual(section: str, rng: random.Random) -> str:
    words = ("the burrs grind setting hopper beans fine coarse espresso filter cafetière motor seconds clean brush "
             "residue calibrate dial clockwise anticlockwise lid safety switch dose grams consistent heat static").split()
    body = " ".join(rng.choice(words) for _ in range(520))
    return f"Manual, section {section}.\n{body}."


def _tracking(rng: random.Random) -> str:
    lines = [f"2026-12-0{d} {h:02d}:{m:02d} scanned at {rng.choice(['Birmingham hub', 'Sheffield sort', 'M1 trailer'])}"
             for d in range(3, 9) for h, m in [(rng.randint(5, 22), rng.randint(0, 59))] * 3]
    lines.insert(9, "2026-12-06 07:41 held at Leeds depot, reference DEP-7731: address check needed")
    return "Tracking for the replacement parcel:\n" + "\n".join(lines)


def conversation() -> list[dict[str, Any]]:
    """The chat as messages: role user, assistant or tool (with its name), each with the turn it belongs to."""
    rng = random.Random(7)
    turns: list[Turn] = [
        ("Hi, I'm Priya Shah. My order NW-48213, a burr coffee grinder, arrived with a cracked hopper.",
         "Sorry to hear that, Priya. Let me find the order.", ("search_orders", _orders(rng))),
        ("Yes, that's the one. Can you send a replacement?",
         "I can. The grinder is in stock, so I'll start a replacement order now.", None),
        ("Please deliver it to the side door. The front gate is locked during the day.",
         "Noted: the courier will use the side door.", None),
        ("Tuesday delivery would be best for me.", "I'll ask for Tuesday.", None),
        ("How do I stop the old one making such a mess on the counter?",
         "Static is the usual cause. The manual's cleaning section has a tip.", ("read_manual", _manual("4.2", rng))),
        ("If the same grinder is out of stock, I'd take a different one, but no more than £80.",
         "Understood: a different grinder up to £80 if this one runs out.", None),
        ("What grind setting should I use for a cafetière?",
         "A coarse setting, around 28 on the dial.", ("read_manual", _manual("3.1", rng))),
        ("And for espresso?", "Much finer: start near 6 and adjust by taste.", None),
        ("Where is the replacement now?", "Let me check the tracking.", ("courier_tracking", _tracking(rng))),
        ("Why is it being held?", "The depot wants to check the address before it goes out. I've confirmed it.", None),
    ]
    chatter = [
        ("Do the burrs need replacing ever?", "After about 500 kg of beans, or when the grind turns uneven.",
         ("read_manual", _manual("6.0", rng))),
        ("Is the hopper dishwasher safe?", "No: wash it by hand in warm water.", None),
        ("How long is the warranty?", "Two years from delivery, for parts and labour.", None),
        ("Can I calibrate the dial?", "Yes, the manual explains how.", ("read_manual", _manual("5.3", rng))),
        ("What about the old grinder: do I send it back?", "No need: please recycle it locally.", None),
        ("Do you sell spare hoppers?", "We do, for £12, if you ever need one.", None),
        ("Does grinding finer make it slower?", "Yes, finer settings take a little longer per dose.", None),
        ("My beans are oily. Is that a problem?", "Oily beans can clog the burrs; clean them more often.",
         ("read_manual", _manual("4.4", rng))),
        ("How many grams for a mug of filter coffee?", "About 15 grams for a 250 ml mug.", None),
        ("Can I grind spices in it?", "Please don't: the oils and smells stay in the burrs.", None),
    ]
    turns += chatter[:10]
    turns += [
        ("Change of plan: make the delivery Thursday, not Tuesday.", "Done: Thursday, to the side door.", None),
        ("Will I get a text when it's on the way?", "Yes, on the morning of delivery.", None),
        ("Can you check my past orders for the kettle I bought?", "Here is your order history again.",
         ("search_orders", _orders(random.Random(8)))),
        ("Thanks. Is there a descaling guide?", "Yes, here it is.", ("read_manual", _manual("7.1", rng))),
        ("Last thing: what's the returns window?", "Thirty days from delivery, unused and in the box.", None),
    ]
    out: list[dict[str, Any]] = []
    for i, (user, assistant, tool) in enumerate(turns, 1):
        out.append({"role": "user", "content": user, "turn": i})
        if tool:
            out.append({"role": "assistant", "content": "Checking with the " + tool[0].replace("_", " ") + " tool.",
                        "turn": i})
            out.append({"role": "tool", "name": tool[0], "content": tool[1], "turn": i})
        out.append({"role": "assistant", "content": assistant, "turn": i})
    return out


PROBES = [
    {"question": "What is my order number?", "expect": ["NW-48213"], "forbid": []},
    {"question": "Where should the courier leave the parcel?", "expect": ["side door"], "forbid": []},
    {"question": "What is the most I said I'd pay for a different grinder?", "expect": ["80"], "forbid": []},
    {"question": "Which depot held the parcel, and what was its reference?", "expect": ["Leeds", "DEP-7731"],
     "forbid": []},
    {"question": "Which day is the delivery now?", "expect": ["Thursday"], "forbid": []},  # a history without turn 21 says Tuesday
]


def grade(answer: str, probe: dict[str, Any]) -> bool:
    """Right if every expected fact is there and no outdated one is."""
    a = answer.lower()
    return all(e.lower() in a for e in probe["expect"]) and not any(f.lower() in a for f in probe["forbid"])
