"""python-can: Claude sends engine-speed frames over a virtual CAN bus and reads the average back from the receiver.

Two bus objects on the `virtual` interface share one channel, so no hardware is needed. One sends frames with id 0x100
whose first two bytes are the engine speed in 0.25 rpm steps (little endian). The other receives them through a
Notifier and a listener. The tool decodes what was actually received, so a lost or garbled frame changes the answer.
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/python-can"
CHANNEL = "stack-engineering-vehicle"


def send_speeds(rpm: list[float]) -> dict:
    """Send one EngineData frame per speed on a virtual bus, receive them on a second bus, and summarise the receipt."""
    import can

    if not rpm or not all(0 <= v <= 16383.75 for v in rpm):
        raise ValueError("give at least one speed, each between 0 and 16383.75 rpm")
    got: list[can.Message] = []
    tx = can.Bus(interface="virtual", channel=CHANNEL, receive_own_messages=False)
    rx = can.Bus(interface="virtual", channel=CHANNEL)
    notifier = can.Notifier(rx, [got.append])
    try:
        for v in rpm:
            raw = int(round(v / 0.25))
            tx.send(can.Message(arbitration_id=0x100, is_extended_id=False, data=list(raw.to_bytes(2, "little")) + [0] * 6))
        deadline = time.time() + 3
        while len(got) < len(rpm) and time.time() < deadline:
            time.sleep(0.01)
    finally:
        notifier.stop()
        tx.shutdown()
        rx.shutdown()
    speeds = [int.from_bytes(m.data[:2], "little") * 0.25 for m in got]
    return {"sent": len(rpm), "received": len(got), "ids": sorted({hex(m.arbitration_id) for m in got}),
            "received_rpm": speeds, "mean_rpm": float(sum(speeds) / len(speeds)) if speeds else 0.0}


TOOL = shared.Tool(
    "send_speeds",
    "Send one CAN frame (id 0x100, engine speed in the first two bytes) per speed in the list over a virtual CAN bus, "
    "receive them on a second bus, and return how many arrived and the mean of the received speeds in rpm.",
    {"type": "object", "properties": {"rpm": {"type": "array", "items": {"type": "number"}}}, "required": ["rpm"]},
    send_speeds)

EXPECTED = 2000.0  # (1000 + 1500 + 2000 + 2500 + 3000) / 5
TASK = ("Send five engine-speed readings over the CAN bus: 1000, 1500, 2000, 2500 and 3000 rpm. "
        "What is the mean engine speed that the receiving node saw?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("send_speeds")
    if not call:
        return False, "send_speeds was never called successfully"
    out = call.output
    ok = out["received"] == 5 and shared.close(out["mean_rpm"], EXPECTED) and shared.number_in(r.text, EXPECTED)
    return ok, f"received {out['received']}/{out['sent']} frames, mean {out['mean_rpm']} rpm"


def main() -> None:
    try:
        lib = send_speeds([100, 200.25, 300.5])
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    ok = lib["received"] == 3 and lib["received_rpm"] == [100.0, 200.25, 300.5] and abs(lib["mean_rpm"] - 200.25) < 1e-9
    shared.finish(NAME, ok, f"3 frames over a virtual bus, received {lib['received_rpm']} (expected [100, 200.25, 300.5])",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
