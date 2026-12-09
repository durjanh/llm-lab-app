"""The cocotb test: drive a and b from the environment, wait for the logic to settle and write what the pins show."""
import json
import os

import cocotb
from cocotb.triggers import Timer


@cocotb.test()
async def add_once(dut):
    dut.a.value = int(os.environ["ADDER_A"])
    dut.b.value = int(os.environ["ADDER_B"])
    await Timer(1, unit="ns")
    with open(os.environ["ADDER_OUT"], "w") as f:
        json.dump({"sum": int(dut.sum.value), "carry": int(dut.carry.value)}, f)
