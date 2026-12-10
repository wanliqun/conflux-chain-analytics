import importlib.util
import json
import os
from pathlib import Path
import signal
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, build_opener


sys.dont_write_bytecode = True
source, evidence, first_text, last_text = sys.argv[1:]
first, last = int(first_text), int(last_text)
assert first in (162118060, 162118316) and last == first + 255
directory = Path(evidence)
spec = importlib.util.spec_from_file_location("phase1", source)
phase1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(phase1)
snapshot = json.loads((directory / f"snapshot-{first}.json").read_text())
trace = []
last_start = float("-inf")
started = time.monotonic()
total_bytes = 0
opener = build_opener(phase1.NoRedirect())


def time_limit(signum, frame):
    raise TimeoutError("independent Core wall budget exceeded")


signal.signal(signal.SIGALRM, time_limit)
signal.alarm(75)


def call(method, params):
    global last_start, total_bytes
    assert len(trace) < 64, "independent Core request budget exceeded"
    if method == "cfx_getBlockByEpochNumber":
        epoch = int(params[0], 16)
        assert epoch == 0 or first - 1 <= epoch <= last + 1
        assert params[1:] == [False]
    elif method == "cfx_getLogs":
        filters = params[0]
        start, end = int(filters["fromEpoch"], 16), int(filters["toEpoch"], 16)
        assert first <= start <= end <= last and end - start < 16
        assert filters["address"] == phase1.oracle.EMITTER
    elif method == "cfx_getEpochReceipts":
        assert int(params[0], 16) in (first, last)
    else:
        assert method in ("cfx_getStatus", "cfx_clientVersion", "cfx_epochNumber",
                          "cfx_getBlockByHash", "cfx_getTransactionReceipt")
    time.sleep(max(0.0, last_start + 0.26 - time.monotonic()))
    last_start = time.monotonic()
    request = dict(jsonrpc="2.0", id=len(trace) + 1, method=method, params=params)
    entry = dict(request=request, startedMs=(last_start - started) * 1000, responseBytes=0)
    trace.append(entry)
    try:
        with opener.open(Request(os.environ["CCA_INDEPENDENT_CORE_ENDPOINT"], json.dumps(request).encode(),
                                 {"Content-Type": "application/json"}), timeout=8) as response:
            entry["httpStatus"] = response.status
            remaining = 12 * 1024 ** 2 - total_bytes
            raw = response.read(remaining + 1)
            entry["responseBytes"] = len(raw)
            total_bytes += len(raw)
            assert len(raw) <= remaining, "independent Core response byte budget exceeded"
            payload = json.loads(raw)
            entry["response"] = payload
            assert payload["jsonrpc"] == "2.0" and payload["id"] == request["id"]
            assert "error" not in payload and payload.get("result") is not None, method
            return payload["result"]
    except HTTPError as error:
        entry["httpStatus"] = error.code
        raise RuntimeError(f"{method} HTTP {error.code}") from None
    except Exception as error:
        entry["failure"] = type(error).__name__
        raise RuntimeError(f"independent Core {method} failed: {type(error).__name__}") from None
    finally:
        entry["elapsedMs"] = (time.monotonic() - last_start) * 1000


try:
    logs, pivots, node = phase1.read_fullnode(call, first, last, 0, 9_999_999_999)
    phase1.check_epoch_receipts(call, logs, pivots, first, last)
    comparison_started = time.monotonic()
    utc_from = int(pivots[first]["timestamp"], 16)
    utc_to = int(pivots[last + 1]["timestamp"], 16)
    review = phase1.cfx_review_input(pivots, first, last, utc_from, utc_to)
    comparison = phase1.oracle.compare([row["raw_log"] for row in snapshot["raw"]], logs)
    assert not any(comparison[key] for key in ("missing", "extra", "payload_conflicts")), comparison
    assert comparison["duplicates"] == [0, 0], comparison
    facts = phase1.decoded_facts(logs, pivots, utc_from, utc_to)
    assert len(facts) == len(snapshot["facts"])
    if facts:
        assert phase1.sort_facts(facts) == phase1.sort_facts([
            {key: row[key] for key in facts[0]} for row in snapshot["facts"]])
    expected_keys = {(row["block_hash"], int(row["log_index"])) for row in facts}
    for row in snapshot["raw"]:
        assert row["parse_status"] == ("resolved" if phase1.oracle.event_key(row["raw_log"]) in expected_keys else "raw-only")
        assert row["parse_error"] is None
    result = dict(first=first, last=last, logs=len(logs), facts=len(facts), node=node, comparison=comparison,
                  utcFrom=utc_from, utcTo=utc_to, daily=phase1.statistics(facts), review=review,
                  comparisonMs=(time.monotonic() - comparison_started) * 1000)
    (directory / f"reconcile-{first}.json").write_text(json.dumps(result, indent=2) + "\n")
finally:
    signal.alarm(0)
    capture = dict(timeMs=(time.monotonic() - started) * 1000, responseBytes=total_bytes, trace=trace)
    (directory / f"independent-{first}.json").write_text(json.dumps(capture, indent=2) + "\n")
