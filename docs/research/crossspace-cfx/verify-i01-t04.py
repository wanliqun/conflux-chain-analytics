"""Recompute the fixed Core sample from archived responses, without RPC."""

from collections import Counter, defaultdict
from datetime import datetime, timezone
import gzip
import hashlib
import json
from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parent
ABI = {
    "Call": "Call(bytes20,bytes20,uint256,uint256,bytes)",
    "Create": "Create(bytes20,bytes20,uint256,uint256,bytes)",
    "Withdraw": "Withdraw(bytes20,address,uint256,uint256)",
    "Outcome": "Outcome(bool)",
}
EMITTER = "cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv"
FIELDS = (
    "blockHash", "epochNumber", "transactionHash", "logIndex",
    "transactionLogIndex", "blockTimestamp", "topics", "data",
)


def read_capture(name):
    with gzip.open(str(ROOT / name), "rt") as capture:
        return list(map(json.loads, capture))


def rpc_results(rows):
    return {
        json.loads(row["request_body"])["id"]: json.loads(row["response_body"])
        for row in rows if row["response_body"] is not None
    }


def event_key(log):
    return (log["blockHash"], int(log["logIndex"], 16))


def emitter(log):
    parts = log["address"].lower().split(":")
    assert parts in (EMITTER.split(":"), ["cfx", "type.builtin", EMITTER.split(":")[1]])
    return EMITTER


def compare(primary, backup):
    left, right = ({event_key(log): log for log in group} for group in (primary, backup))
    common = sorted(left.keys() & right.keys())
    return {
        "missing": sorted(left.keys() - right.keys()),
        "extra": sorted(right.keys() - left.keys()),
        "duplicates": [len(group) - len(keys) for group, keys in ((primary, left), (backup, right))],
        "payload_conflicts": [key for key in common
                              if any(left[key][field] != right[key][field] for field in FIELDS)
                              or emitter(left[key]) != emitter(right[key])],
        "address_spelling_differences": sum(left[key]["address"] != right[key]["address"] for key in common),
        "transaction_index_differences": [
            {"blockHash": key[0], "logIndex": key[1], "scanLogs": int(left[key]["transactionIndex"], 16),
             "backup_getLogs": int(right[key]["transactionIndex"], 16)}
            for key in common if left[key]["transactionIndex"] != right[key]["transactionIndex"]
        ],
    }


def decode(log, topics):
    name = topics[log["topics"][0]]
    data = bytes.fromhex(log["data"][2:])
    indexed = [bytes.fromhex(topic[2:]) for topic in log["topics"][1:]]
    def word(offset):
        return int.from_bytes(data[offset:offset + 32], "big")

    if name == "Outcome":
        if indexed or len(data) != 32 or word(0) not in (0, 1):
            raise ValueError("invalid Outcome ABI")
        return name, word(0)
    if len(indexed) != 2 or any(len(value) != 32 for value in indexed) or any(indexed[0][20:]):
        raise ValueError("invalid indexed arguments")
    if name == "Withdraw":
        if len(data) != 64 or any(indexed[1][:12]):
            raise ValueError("invalid Withdraw ABI")
    else:
        if len(data) < 128 or word(64) != 96 or any(indexed[1][20:]):
            raise ValueError("invalid dynamic event head")
        size = word(96)
        if len(data) != 128 + ((size + 31) // 32) * 32 or any(data[128 + size:]):
            raise ValueError("invalid dynamic event tail")
    return name, word(0)


def totals(logs, topics):
    counts = Counter()
    days = defaultdict(Counter)
    facts = []
    for log in logs:
        name, value = decode(log, topics)
        counts[name] += 1
        if name == "Outcome" or value == 0:
            continue
        timestamp = int(log["blockTimestamp"], 16)
        date = datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()
        days[date][name + "_count"] += 1
        days[date][name + "_drip"] += value
        facts.append(dict(event=name, transaction_hash=log["transactionHash"],
                          transaction_log_index=int(log["transactionLogIndex"], 16),
                          epoch=int(log["epochNumber"], 16), event_time_utc=datetime.fromtimestamp(
                              timestamp, timezone.utc).isoformat(), drip=str(value)))
    by_day = {}
    for date, day in sorted(days.items()):
        by_day[date] = {kind.lower() + "_" + unit: str(day[kind + "_" + unit]) if unit == "drip"
                        else day[kind + "_" + unit]
                        for kind in ("Call", "Withdraw", "Create") for unit in ("count", "drip")}
        by_day[date]["net_drip"] = str(day["Call_drip"] - day["Withdraw_drip"])
    return {"events": dict(counts), "facts_with_create": facts, "daily_utc": by_day}


def main():
    capture_names = ["i01-t02-mainnet-rpc.jsonl.gz", "i01-t03-evidence.json.gz", "i01-t04-mainnet-rpc.jsonl.gz"]
    t02 = rpc_results(read_capture(capture_names[0]))
    with gzip.open(str(ROOT / capture_names[1]), "rt") as capture:
        t03 = rpc_results(json.load(capture)["mainnet"])
    t04 = rpc_results(read_capture(capture_names[2]))
    topics = {
        subprocess.check_output(["cast", "keccak", signature], text=True).strip(): name
        for name, signature in ABI.items()
    }
    main_logs = t02["window-large"]["result"]["logs"]
    backup_logs = t04["backup-left-logs"]["result"] + t04["backup-right-logs"]["result"]
    comparison = compare(main_logs, backup_logs)
    assert all(not comparison[field] for field in ("missing", "extra", "payload_conflicts"))
    assert comparison["duplicates"] == [0, 0]
    assert totals(main_logs, topics) == totals(backup_logs, topics)
    assert t04["backup-genesis"]["result"]["hash"] == t02["genesis"]["result"]["hash"]
    assert t04["backup-status"]["result"]["chainId"] == "0x405"
    assert int(t04["backup-status"]["result"]["latestFinalized"], 16) >= 0x9a9ba12
    assert t04["backup-lower"]["result"]["hash"] == t02["lower-pivot"]["result"]["hash"]
    assert t04["backup-upper"]["result"]["hash"] == t02["upper-pivot"]["result"]["hash"]

    txids = t04["backup-lower"]["result"]["transactions"]
    for name in ("backup-lower-withdraw-receipt", "backup-lower-zero-call-receipt"):
        receipt = t04[name]["result"]
        assert txids[int(receipt["index"], 16)] == receipt["transactionHash"]
        for log in main_logs:
            if log["transactionHash"] == receipt["transactionHash"]:
                assert int(log["transactionIndex"], 16) == int(receipt["index"], 16)
    assert len(comparison["transaction_index_differences"]) == 3

    tail = t04["primary-next-scan"]["result"]["logs"]
    expanded = t04["primary-expanded-scan"]["result"]["logs"]
    assert not t04["backup-before-logs"]["result"]
    assert len(expanded) == len({event_key(log) for log in expanded}) == 43
    assert expanded == main_logs + tail
    tail_comparison = compare(tail, t04["backup-next-logs"]["result"])
    assert all(not tail_comparison[field] for field in ("missing", "extra", "payload_conflicts"))
    assert tail_comparison["duplicates"] == [0, 0]
    nonpivot = t04["backup-next-nonpivot"]["result"]
    last_time = int(main_logs[-1]["blockTimestamp"], 16)
    assert nonpivot["hash"] in t04["backup-next-blocks"]["result"]
    assert last_time - int(nonpivot["timestamp"], 16) == 4

    strict = {}
    for label in ("historic-forward", "historic-back"):
        strict[label] = [decode(log, topics) for log in t03[label]["result"]["logs"]]
    old = json.loads((ROOT.parent / "legacy/testdata/crossspace/cfx_core_to_espace.json").read_text())
    try:
        decode(old["receipt"]["logs"][0], topics)
    except ValueError:
        strict["legacy_short_call"] = "rejected"
    else:
        raise AssertionError("legacy short payload accepted")

    output = {
        "source_independence": "unverified",
        "chain_id": 1029,
        "first_epoch": t04["backup-lower"]["result"]["epochNumber"],
        "last_epoch": t04["backup-upper"]["result"]["epochNumber"],
        "lower_pivot": t04["backup-lower"]["result"]["hash"],
        "upper_pivot": t04["backup-upper"]["result"]["hash"],
        "archive_sha256": {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
                           for name in capture_names},
        "event_comparison": comparison,
        "statistics": totals(backup_logs, topics),
        "continuation": {"expanded_logs": len(expanded), "next_epoch_logs": len(tail),
                         "next_nonpivot_earlier_by_seconds": 4, "verified_time_coverage": None},
        "strict_abi_replay": strict,
    }
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
