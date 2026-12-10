"""Compare a CFX snapshot with a fixed archive or an authorized independent Core Fullnode."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


DIRECTORY = Path(__file__).resolve().parent
RESEARCH = DIRECTORY.parents[3] / "research/crossspace-cfx"
sys.dont_write_bytecode = True
sys.path.insert(0, str(RESEARCH))
from importlib import import_module

oracle = import_module("verify-i01-t04")
FIRST, LAST = 162118060, 162118161
UTC_FROM, UTC_TO = 1796716561, 1796716849
GENESIS = "0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def decoded_facts(logs, pivots, utc_from, utc_to):
    topics = {subprocess.check_output(["cast", "keccak", signature], text=True).strip(): name
              for name, signature in oracle.ABI.items()}
    facts = []
    for log in logs:
        oracle.emitter(log)
        name, amount = oracle.decode(log, topics)
        if name not in ("Call", "Withdraw") or not amount:
            continue
        epoch = int(log["epochNumber"], 16)
        pivot = pivots[epoch]
        timestamp = int(pivot["timestamp"], 16)
        assert utc_from <= timestamp < utc_to
        facts.append({
            "block_hash": log["blockHash"], "log_index": str(int(log["logIndex"], 16)),
            "epoch": str(epoch), "tx_hash": log["transactionHash"],
            "tx_log_index": str(int(log["transactionLogIndex"], 16)),
            "event_name": name, "amount_drip": str(amount), "event_timestamp": str(timestamp),
            "physical_timestamp": str(int(log["blockTimestamp"], 16)), "pivot_hash": pivot["hash"],
            "source_address": log["topics"][1][:42],
            "destination_address": log["topics"][2][:42] if name == "Call" else "0x" + log["topics"][2][-40:],
        })
    return facts


def sort_facts(facts):
    return sorted(facts, key=lambda fact: (fact["block_hash"], int(fact["log_index"])))


def statistics(facts):
    days = defaultdict(Counter)
    for fact in facts:
        day = datetime.fromtimestamp(int(fact["event_timestamp"]), timezone.utc).date().isoformat()
        name = fact["event_name"]
        days[day][name + "_count"] += 1
        days[day][name + "_drip"] += int(fact["amount_drip"])
    return {day: dict(counts, net_drip=counts["Call_drip"] - counts["Withdraw_drip"])
            for day, counts in sorted(days.items())}


def cfx_review_input(pivots, first, last, utc_from, utc_to):
    def convert(epoch):
        pivot = pivots[epoch]
        assert int(pivot["epochNumber"], 16) == epoch
        return dict(epoch=str(epoch), timestamp=str(int(pivot["timestamp"], 16)),
                    hash=pivot["hash"], parentHash=pivot["parentHash"])

    def boundary(epoch, target):
        previous, at = convert(epoch - 1), convert(epoch)
        assert at["parentHash"] == previous["hash"]
        assert int(previous["timestamp"]) < target <= int(at["timestamp"])
        return dict(at=at, previous=previous)

    return dict(utcFrom=str(utc_from), utcTo=str(utc_to),
                lower=boundary(first, utc_from), upper=boundary(last + 1, utc_to))


def core_rpc(endpoint, trace, captured=None):
    opener = build_opener(NoRedirect())

    def call(method, params):
        assert len(trace) < 32, "RPC request limit exceeded"
        request = dict(jsonrpc="2.0", id=len(trace) + 1, method=method, params=params)
        if captured is not None:
            entry = captured[len(trace)]
            assert entry["request"] == request and entry["httpStatus"] == 200, method
            trace.append(entry)
        else:
            entry = dict(request=request)
            trace.append(entry)
            try:
                with opener.open(Request(endpoint, json.dumps(request).encode(),
                                         {"Content-Type": "application/json"}), timeout=8) as response:
                    entry["httpStatus"] = response.status
                    entry["headers"] = {key.lower(): value for key, value in response.headers.items()
                                        if key.lower() in ("content-type", "server", "via", "age", "x-cache")}
                    entry["response"] = json.load(response)
            except HTTPError as error:
                entry["httpStatus"] = error.code
                raise RuntimeError("{} HTTP {}".format(method, error.code)) from None
            except (URLError, TimeoutError) as error:
                entry["transportError"] = type(getattr(error, "reason", error)).__name__
                raise RuntimeError("{} transport failure ({})".format(method, entry["transportError"])) from None
        payload = entry["response"]
        assert payload.get("jsonrpc") == "2.0" and payload.get("id") == request["id"], method
        assert "error" not in payload and payload.get("result") is not None, method
        return payload["result"]

    return call


def check_epoch_receipts(call, logs, pivots, first, last):
    positions = []
    for epoch in dict.fromkeys((first, last)):
        pivot = pivots[epoch]
        block_receipts = call("cfx_getEpochReceipts", [hex(epoch), False])
        for block in block_receipts:
            if not block:
                continue
            block_hash = block[0]["blockHash"]
            if block_hash == pivot["hash"]:
                assert [receipt["transactionHash"] for receipt in block] == pivot["transactions"]
            log_index = 0
            for receipt in block:
                assert receipt["blockHash"] == block_hash
                for tx_log_index, receipt_log in enumerate(receipt["logs"]):
                    address = receipt_log["address"].lower().replace(":type.builtin:", ":")
                    if address == oracle.EMITTER:
                        matches = [log for log in logs if oracle.event_key(log) == (block_hash, log_index)]
                        assert len(matches) == 1, (block_hash, log_index)
                        raw = matches[0]
                        assert raw["transactionHash"] == receipt["transactionHash"]
                        assert int(raw["transactionLogIndex"], 16) == tx_log_index
                        assert all(receipt_log[field] == raw[field] for field in ("topics", "data"))
                        positions.append(dict(blockHash=block_hash, logIndex=log_index,
                                              receiptTransactionIndex=int(receipt["index"], 16),
                                              getLogsTransactionIndex=int(raw["transactionIndex"], 16)))
                    log_index += 1
    assert {(row["blockHash"], row["logIndex"]) for row in positions} == {
        oracle.event_key(log) for log in logs if int(log["epochNumber"], 16) in (first, last)}
    return positions


def read_fullnode(call, first, last, utc_from, utc_to):
    status = call("cfx_getStatus", [])
    assert int(status["chainId"], 16) == int(status["networkId"], 16) == 1029
    version = call("cfx_clientVersion", [])
    assert isinstance(version, str) and version
    assert call("cfx_getBlockByEpochNumber", ["0x0", False])["hash"] == GENESIS
    assert int(call("cfx_epochNumber", ["latest_finalized"]), 16) >= last + 1
    pivots = {epoch: call("cfx_getBlockByEpochNumber", [hex(epoch), False])
              for epoch in dict.fromkeys((first - 1, first, last, last + 1))}
    logs = []
    for start in range(first, last + 1, 16):
        end = min(start + 15, last)
        chunk = call("cfx_getLogs", [dict(fromEpoch=hex(start), toEpoch=hex(end), address=oracle.EMITTER)])
        assert isinstance(chunk, list) and all(start <= int(log["epochNumber"], 16) <= end for log in chunk)
        logs.extend(dict(log) for log in chunk)
    event_topics = {subprocess.check_output(["cast", "keccak", oracle.ABI[name]], text=True).strip()
                    for name in ("Call", "Withdraw")}
    blocks = {}
    for log in logs:
        if log.get("blockTimestamp") is None:
            block_hash = log["blockHash"]
            if block_hash not in blocks:
                blocks[block_hash] = call("cfx_getBlockByHash", [block_hash, False])
            block = blocks[block_hash]
            assert block["hash"] == log["blockHash"] and block["epochNumber"] == log["epochNumber"]
            log["blockTimestamp"] = block["timestamp"]
        epoch = int(log["epochNumber"], 16)
        if epoch not in pivots and log["topics"][0] in event_topics and int(log["data"][2:66], 16) > 0:
            pivots[epoch] = call("cfx_getBlockByEpochNumber", [hex(epoch), False])
            assert int(pivots[epoch]["epochNumber"], 16) == epoch
    receipts = {}
    for fact in decoded_facts(logs, pivots, utc_from, utc_to):
        tx_hash = fact["tx_hash"]
        if tx_hash not in receipts:
            receipts[tx_hash] = call("cfx_getTransactionReceipt", [tx_hash])
        receipt = receipts[tx_hash]
        assert receipt["transactionHash"] == fact["tx_hash"] and receipt["blockHash"] == fact["block_hash"]
        assert int(receipt["outcomeStatus"], 16) == 0
        raw = next(log for log in logs if oracle.event_key(log) == (fact["block_hash"], int(fact["log_index"])))
        receipt_log = receipt["logs"][int(fact["tx_log_index"])]
        assert oracle.emitter(receipt_log) == oracle.emitter(raw)
        assert all(receipt_log[field] == raw[field] for field in ("topics", "data"))
    return logs, pivots, {"chainId": status["chainId"], "networkId": status["networkId"],
                          "clientVersion": version, "latestFinalized": status["latestFinalized"]}


def read_archive():
    captures = oracle.rpc_results(oracle.read_capture("i01-t04-mainnet-rpc.jsonl.gz"))
    logs = captures["backup-left-logs"]["result"] + captures["backup-right-logs"]["result"]
    archived = json.loads((DIRECTORY.parent / "03-cfx-indexing/mainnet-probe-facts-only.json").read_text())["utcBounds"]
    pivots = {int(pivot["epoch"], 16): {**pivot, "epochNumber": pivot["epoch"]}
              for key, pivot in archived.items() if key != "kind"}
    return logs, pivots


def compare_go(path, expected):
    fields = ("block_hash", "log_index", "tx_hash", "epoch", "event_name", "amount_drip",
              "physical_timestamp", "source_address", "destination_address")
    facts = []
    for row in json.loads(path.read_text()):
        fact = row["fact"]
        assert fact["asset_type"] == "native" and fact["status"] == "completed"
        facts.append(dict(block_hash=row["block_hash"], log_index=str(fact["log_index"]),
                          tx_hash=fact["tx_hash"], epoch=str(fact["block_number"]),
                          event_name={"core_to_espace": "Call", "espace_to_core": "Withdraw"}[fact["direction"]],
                          amount_drip=fact["amount_raw"],
                          physical_timestamp=str(int(datetime.fromisoformat(fact["block_timestamp"].replace("Z", "+00:00")).timestamp())),
                          source_address=fact["source_address"].split(":")[-1],
                          destination_address=fact["destination_address"].split(":")[-1]))
    assert sort_facts(facts) == sort_facts([{field: row[field] for field in fields} for row in expected])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--go", type=Path)
    parser.add_argument("--snapshot", type=Path, help="JSON exported from the candidate database")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--fullnode", action="store_true", help="Read the authorized node URL from CCA_INDEPENDENT_CORE_ENDPOINT")
    source.add_argument("--rpc-capture", type=Path, help="Replay captured internal Core JSON-RPC from JSON or gzip")
    parser.add_argument("--trace", type=Path, help="Record fullnode requests and responses, including RPC errors")
    parser.add_argument("--with-epoch-receipts", action="store_true", help="Check block log positions at the two boundary epochs")
    parser.add_argument("--window", type=int, nargs=4, metavar=("FIRST", "LAST", "UTC_FROM", "UTC_TO"),
                        help="Compare a real finalized window of at most 128 epochs with UTC boundaries in Unix seconds")
    args = parser.parse_args()
    first, last, utc_from, utc_to = args.window or (FIRST, LAST, UTC_FROM, UTC_TO)
    if args.window and (not (args.fullnode or args.rpc_capture) or not args.snapshot or args.go
                        or not (last - 127 <= first <= last and first > 0 and 0 <= utc_from < utc_to)):
        parser.error("--window requires a bounded epoch and UTC range, a fullnode capture and a snapshot")
    endpoint = os.environ.get("CCA_INDEPENDENT_CORE_ENDPOINT")
    if args.fullnode and (not endpoint or not args.trace or not args.snapshot):
        parser.error("--fullnode requires CCA_INDEPENDENT_CORE_ENDPOINT, --snapshot and --trace")
    if args.with_epoch_receipts and not (args.fullnode or args.rpc_capture):
        parser.error("--with-epoch-receipts requires --fullnode or --rpc-capture")
    archive = DIRECTORY.parent / "03-cfx-indexing/i03-t05-mainnet-evidence.json.gz"
    if args.snapshot:
        snapshot = json.loads(args.snapshot.read_text())
    else:
        with gzip.open(archive, "rt") as evidence:
            snapshot = json.load(evidence)["fixed"]["db"]
    trace = []
    node_info = {}
    receipt_positions = []
    if args.fullnode or args.rpc_capture:
        captured = None
        if args.rpc_capture:
            read = gzip.open if args.rpc_capture.suffix == ".gz" else open
            with read(args.rpc_capture, "rt") as capture:
                captured = json.load(capture)
        call = core_rpc(endpoint, trace, captured)
        try:
            logs, pivots, node_info = read_fullnode(call, first, last, utc_from, utc_to)
            if args.with_epoch_receipts:
                receipt_positions = check_epoch_receipts(call, logs, pivots, first, last)
            if captured is not None:
                assert len(captured) == len(trace), "unconsumed RPC responses"
        finally:
            if args.trace:
                args.trace.write_text(json.dumps(trace, indent=2) + "\n")
    else:
        logs, pivots = read_archive()
    comparison = oracle.compare([item["raw_log"] for item in snapshot["raw"]], logs)
    assert not any(comparison[key] for key in ("missing", "extra", "payload_conflicts")), comparison
    assert comparison["duplicates"] == [0, 0], comparison
    facts = decoded_facts(logs, pivots, utc_from, utc_to)
    if not args.window:
        assert len(logs) == 41 and len(facts) == 2, "unexpected fixed-window event or fact count"
    expected_keys = {(fact["block_hash"], int(fact["log_index"])) for fact in facts}
    for item in snapshot["raw"]:
        expected = "resolved" if oracle.event_key(item["raw_log"]) in expected_keys else "raw-only"
        assert item["parse_status"] == expected and item["parse_error"] is None
    assert len(facts) == len(snapshot["facts"])
    if facts:
        keys = facts[0].keys()
        assert sort_facts(facts) == sort_facts([{key: item[key] for key in keys} for item in snapshot["facts"]])
    if args.go:
        compare_go(args.go, facts)
    daily = statistics(facts)
    metadata = {}
    source_name = "Confura archive"
    if node_info:
        source_name = "internal Core RPC"
        metadata = dict(node=node_info, receiptPositions=receipt_positions)
        for counters in daily.values():
            for key in counters:
                if key.endswith("_drip"):
                    counters[key] = str(counters[key])
        for row in comparison["transaction_index_differences"]:
            row["internal_getLogs"] = row.pop("backup_getLogs")
    print(json.dumps(dict(source=source_name, goCompared=bool(args.go), logs=len(logs), facts=sort_facts(facts),
                          comparison=comparison, daily=daily, review=cfx_review_input(pivots, first, last, utc_from, utc_to), **metadata), indent=2))


if __name__ == "__main__":
    main()
