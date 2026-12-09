"""cantools: Claude decodes a raw CAN frame into physical values using a DBC file.

The DBC describes one message, EngineData (id 0x100), with engine speed (16 bits, 0.25 rpm per bit) and coolant
temperature (8 bits, 1 degC per bit, offset -40). The tool decodes the frame bytes with cantools. The library check
encodes known values and compares the bytes and the decoded values with the arithmetic done by hand.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/cantools"

DBC = """VERSION ""
NS_ :
BS_:
BU_: ECU
BO_ 256 EngineData: 8 ECU
 SG_ EngineSpeed : 0|16@1+ (0.25,0) [0|16383.75] "rpm" Vector__XXX
 SG_ CoolantTemp : 16|8@1+ (1,-40) [-40|215] "degC" Vector__XXX
"""


def load_db():
    import cantools
    return cantools.database.load_string(DBC, database_format="dbc")


def decode_frame(frame_id: int, data_hex: str) -> dict:
    """Decode a frame's bytes (hex, spaces allowed) with the DBC and return each signal's physical value."""
    data = bytes.fromhex(data_hex.replace(" ", ""))
    values = load_db().decode_message(frame_id, data)
    return {"frame_id": frame_id, **{k: float(v) for k, v in values.items()}}


TOOL = shared.Tool(
    "decode_frame",
    "Decode a raw CAN frame using the vehicle's DBC file. Give the numeric frame id and the data bytes as hex "
    "(for example '40 1F 87 00 00 00 00 00'). Returns each signal's physical value (EngineSpeed in rpm, CoolantTemp in degC).",
    {"type": "object", "properties": {"frame_id": {"type": "integer"}, "data_hex": {"type": "string"}},
     "required": ["frame_id", "data_hex"]},
    decode_frame)

# Raw 8000 = 0x1F40 (little endian: 40 1F) -> 2000 rpm; raw 135 = 0x87 -> 95 degC.
EXPECTED_RPM, EXPECTED_TEMP = 2000.0, 95.0
TASK = ("A CAN frame with id 256 (0x100) arrived with the data bytes 40 1F 87 00 00 00 00 00. Decode it. "
        "What is the engine speed, and the coolant temperature?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("decode_frame")
    if not call:
        return False, "decode_frame was never called successfully"
    out = call.output
    ok = (shared.close(out["EngineSpeed"], EXPECTED_RPM) and shared.close(out["CoolantTemp"], EXPECTED_TEMP)
          and shared.number_in(r.text, EXPECTED_RPM) and shared.number_in(r.text, EXPECTED_TEMP))
    return ok, f"decoded {out['EngineSpeed']} rpm and {out['CoolantTemp']} degC"


def main() -> None:
    try:
        msg = load_db().get_message_by_name("EngineData")
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    # By hand: 3000 rpm / 0.25 = 12000 = 0x2EE0 -> E0 2E; 20 degC + 40 = 60 = 0x3C.
    frame = bytes(msg.encode({"EngineSpeed": 3000, "CoolantTemp": 20}))
    back = decode_frame(256, frame.hex())
    ok = frame[:3] == bytes([0xE0, 0x2E, 0x3C]) and back["EngineSpeed"] == 3000 and back["CoolantTemp"] == 20
    shared.finish(NAME, ok, f"encoded 3000 rpm / 20 degC as {frame[:3].hex(' ')} (expected e0 2e 3c) and decoded it back",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
