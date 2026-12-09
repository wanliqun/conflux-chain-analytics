"""Check the four CrossSpaceCall topics and the archived native CFX fixtures."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess


GO_REF = "6677cb31e5c913da14d6a811b5ff795d80e939bd"
FIXTURES = Path(__file__).resolve().parents[1] / "legacy/testdata/crossspace"
ABI = {
    "Call": "Call(bytes20,bytes20,uint256,uint256,bytes)",
    "Outcome": "Outcome(bool)",
    "Withdraw": "Withdraw(bytes20,address,uint256,uint256)",
    "Create": "Create(bytes20,bytes20,uint256,uint256,bytes)",
}
SAMPLES = (
    ("core_to_espace", "transferEVM(bytes20)", "Call", 10**18),
    ("espace_to_core", "withdrawFromMapped(uint256)", "Withdraw", 2 * 10**18),
)


def cast(command, signature):
    return subprocess.check_output(["cast", command, signature], text=True).strip()


def expect(actual, expected, label):
    if actual != expected:
        raise SystemExit(f"{label}: expected {expected!r}, got {actual!r}")


def read_fixture(filename, legacy_repo):
    data = (FIXTURES / filename).read_bytes()
    if legacy_repo:
        pinned_data = subprocess.check_output([
            "git", "-C", str(legacy_repo), "show",
            f"{GO_REF}:testdata/crossspace/{filename}",
        ])
        expect(data, pinned_data, f"{filename} vs pinned Go blob")
    print(f"{hashlib.sha256(data).hexdigest()}  {filename}")
    return json.loads(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy-repo", type=Path, help="also compare with the pinned Go blobs")
    args = parser.parse_args()

    topics = {event: cast("keccak", signature) for event, signature in ABI.items()}
    for event, signature in ABI.items():
        print(f"{signature} {topics[event]}")
    for direction, method, event, amount in SAMPLES:
        stem = f"cfx_{direction}"
        raw = read_fixture(f"{stem}.json", args.legacy_repo)
        expected = read_fixture(f"{stem}.expected.json", args.legacy_repo)
        tx, receipt = raw["transaction"], raw["receipt"]
        logs = receipt["logs"]
        expected_events = [event, "Outcome"] if event == "Call" else [event]
        expect([log["topics"][0] for log in logs], [topics[name] for name in expected_events],
               f"{stem} event order")
        expect(tx["data"][:10], cast("sig", method), f"{stem} selector")
        expect(receipt["outcome_status"], "0x0", f"{stem} archived Core outcome")
        expect(raw["canonical_event"]["topic0"], topics[event], f"{stem} raw topic")
        expect(expected["event_identity"]["topic0"], topics[event], f"{stem} expected topic")
        expect(int(logs[0]["data"][2:66], 16), amount, f"{stem} event Drip")
        expect(expected["amount_raw"], str(amount), f"{stem} expected Drip")
        expect(expected["direction"], direction, f"{stem} direction")
        expect(expected["tx_hash"], tx["hash"], f"{stem} transaction hash")
        expect(expected["block_hash"], tx["block_hash"], f"{stem} block hash")
        expect(expected["epoch"], tx["epoch"], f"{stem} epoch")
        if event == "Call":
            expect(logs[1]["data"], "0x" + format(1, "064x"), f"{stem} Outcome(true)")
        print(f"PASS {direction} epoch={int(tx['epoch'], 16)} tx={tx['hash']} drip={amount}")

    if args.legacy_repo:
        print(f"PASS four archived files match {GO_REF}")


if __name__ == "__main__":
    main()
