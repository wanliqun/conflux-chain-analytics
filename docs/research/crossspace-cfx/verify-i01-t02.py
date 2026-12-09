"""Verify the archived Core RPC evidence offline."""

import gzip
import json
from pathlib import Path


CAPTURE = Path(__file__).with_name("i01-t02-mainnet-rpc.jsonl.gz")
LOG_FIELDS = {
    "address", "topics", "data", "blockHash", "epochNumber", "transactionHash",
    "transactionIndex", "logIndex", "transactionLogIndex", "blockTimestamp",
}


def read_capture():
    requests, responses = {}, {}
    with gzip.open(str(CAPTURE), "rt", encoding="utf-8") as capture:
        for line in capture:
            row = json.loads(line)
            request = json.loads(row["request_body"])
            response = json.loads(row["response_body"])
            label = request["id"]
            assert row["endpoint"] == "https://main.confluxrpc.com"
            assert row["http_status"] == 200
            assert label == response["id"] and label not in requests
            requests[label] = request
            responses[label] = response
    assert len(requests) == 42
    return requests, responses


def cursor_position(cursor):
    return (int(cursor["blockNumber"], 16), int(cursor["logIndex"], 16))


def validate_page(page, previous=None):
    if not page["logs"]:
        if "nextCursor" in page:
            raise ValueError("empty page has a cursor")
        return None

    cursor = page.get("nextCursor")
    if cursor is None or (previous and cursor_position(cursor) <= cursor_position(previous)):
        raise ValueError("missing or non-advancing cursor")
    if any(not LOG_FIELDS.issubset(log) for log in page["logs"]):
        raise ValueError("missing log field")
    return cursor


def compare_pages(requests, responses, labels):
    base_request = requests[labels[0]]["params"][0]
    previous = None
    logs = []
    for label in labels:
        request = requests[label]["params"][0].copy()
        assert request.pop("cursor", None) == previous
        assert request == base_request
        page = responses[label]["result"]
        previous = validate_page(page, previous)
        logs.extend(page["logs"])
    return logs


def main():
    requests, responses = read_capture()
    result = {label: body["result"] for label, body in responses.items() if "result" in body}
    assert result["core-status"]["chainId"] == result["core-status"]["networkId"] == "0x405"
    assert result["core-status"]["latestFinalized"] == result["finalized-tag"] == "0x9a9bdbc"
    assert result["initial-upper"]["hash"] == result["finalized-fence-recheck"]["hash"]
    assert result["upper-pivot"]["hash"] == result["upper-pivot-recheck"]["hash"]
    for label, request in requests.items():
        if request["method"] == "cfx_scanLogs":
            bounds = request["params"][0]["filter"]
            lower, upper = (int(bounds[key], 16) for key in ("fromEpoch", "toEpoch"))
            assert lower <= upper <= 0x9a9bd80, label

    logs = compare_pages(requests, responses, ["window-large", "window-large-exhausted"])
    assert logs == compare_pages(requests, responses, ["window-mid1", "window-mid2", "window-mid3"])
    assert [len(result[name]["logs"]) for name in ("window-mid1", "window-mid2", "window-mid3")] == [17, 17, 7]
    assert len(logs) == len({(log["blockHash"], log["logIndex"]) for log in logs}) == 41
    assert logs == result["same-getlogs"]
    assert requests["window-mid2"]["params"] == requests["window-mid2-replay"]["params"]
    assert result["window-mid2"] == result["window-mid2-replay"]
    assert compare_pages(requests, responses, ["small-1", "small-2", "small-3rd", "small-1-exhausted"]) == (
        compare_pages(requests, responses, ["small-3", "small-full-exhausted"])
    )
    assert len(result["small-3"]["logs"]) == 3
    assert result["empty-scan"] == {"logs": []} and result["empty-getlogs"] == []
    assert "invalid scan logs cursor" in responses["small-outside-cursor"]["error"]["message"]

    for name, block_name in (("recv-withdraw", "event-lower-block"), ("recv-call", "event-upper-block")):
        receipt = result[name]
        block = result[block_name]
        matching = [log for log in logs if log["transactionHash"] == receipt["transactionHash"]]
        assert matching
        for log in matching:
            position = int(log["transactionLogIndex"], 16)
            assert receipt["logs"][position] == {key: log[key] for key in ("address", "topics", "data")}
            assert log["blockTimestamp"] == block["timestamp"]
            assert log["blockHash"] == receipt["blockHash"] == block["hash"]
            assert log["epochNumber"] == receipt["epochNumber"] == block["epochNumber"]
            assert log["transactionIndex"] == receipt["index"]
        assert block["hash"] in result["blocks-lower"] + result["blocks-upper"]
    assert int(result["after-block-0"]["timestamp"], 16) < int(result["event-upper-block"]["timestamp"], 16)
    assert all(log["blockHash"] != result["after-block-0"]["hash"] for log in result["after-getlogs"])

    page = result["small-2"]
    invalid_pages = (
        {"logs": page["logs"]},
        dict(page, nextCursor=result["small-1"]["nextCursor"]),
        dict(page, logs=[{key: value for key, value in page["logs"][0].items() if key != "blockTimestamp"}]),
    )
    for invalid in invalid_pages:
        try:
            validate_page(invalid, result["small-1"]["nextCursor"])
        except ValueError:
            continue
        raise AssertionError("accepted a locally mutated page")
    print("PASS 42 archived requests, finalized fence, 41 identical logs, cursor replay, two receipts, UTC overlap")
    print("PASS three local negative controls: missing cursor, stalled cursor, missing timestamp")


if __name__ == "__main__":
    main()
