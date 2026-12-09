"""pyxcp: Claude reads measurements from an XCP slave (an ECU stand-in written for this example) with pyxcp.

XCP (ASAM MCD-1) is how calibration tools read and write an ECU's memory. pyxcp is the Python master. A real run
needs an ECU or a slave such as Vector's XCPlite demo; to keep this runnable anywhere, `TinyXcpSlave` below is a
minimal XCP-on-TCP slave in about 50 lines. It answers CONNECT, GET_STATUS, GET_ID, SET_MTA, UPLOAD, SHORT_UPLOAD and
DISCONNECT over a byte array that holds two signals. pyxcp does everything on the master side. To use a real slave,
set XCP_HOST and XCP_PORT (and XCP_ADDRESS, XCP_DATATYPE for a signal it holds): the script then only connects,
identifies the ECU and reads that signal, because the task's signal table belongs to the stand-in.

The signals and their addresses are the task's "A2L file": coolant_temp is a float32 at 0x1000 (87.5 degC) and
engine_speed is a uint16 at 0x1004 (3250 rpm). The slave stores them with `struct`, so the check has a value that
does not depend on pyxcp.
"""
import os
import socket
import struct
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402
from common import config  # noqa: E402

NAME = "engineering/pyxcp"
HOST = os.environ.get("XCP_HOST", "127.0.0.1")
PORT = int(os.environ.get("XCP_PORT", config.PORTS["engineering"][0] + 60))  # 18960
OWN_SLAVE = "XCP_HOST" not in os.environ
ECU_ID = b"STACK-LAB-ECU-1"
FORMATS = {"float32": "<f", "uint16": "<H", "int16": "<h", "uint32": "<I"}


class TinyXcpSlave(threading.Thread):
    """A minimal XCP slave over TCP (header: length and counter, 2 bytes each, little endian)."""

    def __init__(self, host: str, port: int):
        super().__init__(daemon=True)
        self.memory = bytearray(0x2000)
        struct.pack_into("<f", self.memory, 0x1000, 87.5)   # coolant_temp
        struct.pack_into("<H", self.memory, 0x1004, 3250)   # engine_speed
        self.memory[0x1800:0x1800 + len(ECU_ID)] = ECU_ID
        self.mta = 0
        self.sock = socket.create_server((host, port))
        self.sock.settimeout(0.5)
        self.stop = threading.Event()

    def reply(self, packet: bytes) -> bytes:
        cmd = packet[0]
        if cmd == 0xFF:  # CONNECT: resources none, little endian, max CTO 64, max DTO 256, versions 1.0
            return bytes([0xFF, 0x00, 0x00, 64]) + struct.pack("<H", 256) + bytes([1, 1])
        if cmd == 0xFD:  # GET_STATUS
            return bytes([0xFF, 0, 0, 0, 0, 0])
        if cmd == 0xFA:  # GET_ID: the text is read afterwards with UPLOAD from the MTA
            self.mta = 0x1800
            return bytes([0xFF, 0, 0, 0]) + struct.pack("<I", len(ECU_ID))
        if cmd == 0xF6:  # SET_MTA
            self.mta = struct.unpack_from("<I", packet, 4)[0]
            return b"\xff"
        if cmd == 0xF5:  # UPLOAD n bytes from the MTA
            n = packet[1]
            data, self.mta = bytes(self.memory[self.mta:self.mta + n]), self.mta + n
            return b"\xff" + data
        if cmd == 0xF4:  # SHORT_UPLOAD n bytes from an address
            n, addr = packet[1], struct.unpack_from("<I", packet, 4)[0]
            return b"\xff" + bytes(self.memory[addr:addr + n])
        if cmd == 0xFE:  # DISCONNECT
            return b"\xff"
        return bytes([0xFE, 0x20])  # ERR_CMD_UNKNOWN

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                conn, _ = self.sock.accept()
            except OSError:
                continue
            conn.settimeout(0.5)
            with conn:
                while not self.stop.is_set():
                    try:
                        head = conn.recv(4)
                        if len(head) < 4:
                            break
                        length, counter = struct.unpack("<HH", head)
                        packet = conn.recv(length)
                    except socket.timeout:
                        continue
                    except OSError:
                        break
                    out = self.reply(packet)
                    conn.sendall(struct.pack("<HH", len(out), counter) + out)

    def close(self) -> None:
        self.stop.set()
        self.join(2)
        self.sock.close()


def read_signal(address: int, datatype: str) -> dict:
    """Read one value from the slave's memory with XCP SHORT_UPLOAD and decode it."""
    from pyxcp import Master
    from pyxcp.config import create_application_from_config, set_application

    fmt = FORMATS.get(datatype)
    if fmt is None or not 0 <= address < 0x2000:
        raise ValueError(f"datatype must be one of {sorted(FORMATS)} and address 0 to 0x1fff")
    app = create_application_from_config({"Transport": {"Eth": {"host": HOST, "port": PORT, "protocol": "TCP"}}})
    set_application(app)
    with Master("eth", app) as xcp:
        xcp.connect()
        ecu = xcp.identifier(0)
        raw = bytes(xcp.shortUpload(struct.calcsize(fmt), address))
        xcp.disconnect()
    return {"ecu_id": ecu, "address": hex(address), "datatype": datatype, "raw_hex": raw.hex(),
            "value": float(struct.unpack(fmt, raw)[0])}


TOOL = shared.Tool(
    "read_signal",
    "Read one measurement from the ECU over XCP (SHORT_UPLOAD). Give the memory address and its datatype "
    "(float32, uint16, int16 or uint32). Returns the decoded value and the raw bytes.",
    {"type": "object", "properties": {"address": {"type": "integer", "description": "memory address, as a number"},
                                      "datatype": {"type": "string", "enum": sorted(FORMATS)}},
     "required": ["address", "datatype"]},
    read_signal)

TASK = ("The ECU's signal table is: coolant_temp, float32 at address 0x1000 (4096), in degC; engine_speed, uint16 at "
        "address 0x1004 (4100), in rpm. Read engine_speed from the ECU. What is it, and which ECU answered?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("read_signal")
    if not call:
        return False, "read_signal was never called successfully"
    out = call.output
    ok = (out["address"] == "0x1004" and out["value"] == 3250 and out["ecu_id"] == ECU_ID.decode()
          and shared.number_in(r.text, 3250))
    return ok, f"{out['ecu_id']} reported {out['value']} at {out['address']}"


def main() -> None:
    try:
        import pyxcp  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    slave = None
    try:
        if not OWN_SLAVE:
            # A real ECU holds its own data, so check only that pyxcp connects, identifies it and uploads. The task's
            # signal table is the stand-in's, so the agent step runs only against the stand-in.
            lib = read_signal(int(os.environ.get("XCP_ADDRESS", "0x1000"), 0), os.environ.get("XCP_DATATYPE", "float32"))
            return shared.checks.report(NAME, True, f"real slave at {HOST}:{PORT}: GET_ID '{lib['ecu_id']}', "
                                                    f"{lib['address']} = {lib['value']}; the agent step needs the stand-in")
        slave = TinyXcpSlave(HOST, PORT)  # inside the try: a port already in use is reported, not a traceback
        slave.start()
        lib = read_signal(0x1000, "float32")
        ok = lib["value"] == 87.5 and lib["ecu_id"] == ECU_ID.decode()
        shared.finish(NAME, ok, f"XCP connect, GET_ID '{lib['ecu_id']}', float32 at 0x1000 = {lib['value']} (expected 87.5)",
                      TASK, [TOOL], check)
    except Exception as e:
        shared.checks.report(NAME, False, f"{type(e).__name__}: {e}"[:300])
    finally:
        if slave:
            slave.close()

if __name__ == "__main__":
    main()
