package main

import (
	"encoding/json"
	"log"
	"os"

	"conflux-mcp-demo/internal/model"
	"conflux-mcp-demo/internal/protocol/crossspace"
)

type result struct {
	BlockHash string              `json:"block_hash"`
	Fact      *model.TransferFact `json:"fact"`
}

func main() {
	var logs []json.RawMessage
	if err := json.NewDecoder(os.Stdin).Decode(&logs); err != nil {
		log.Fatal(err)
	}
	selected, err := crossspace.SelectNativeValueLogs(logs)
	if err != nil {
		log.Fatal(err)
	}
	results := make([]result, 0, len(selected))
	for _, raw := range selected {
		var source struct {
			BlockHash string `json:"blockHash"`
		}
		if err := json.Unmarshal(raw, &source); err != nil {
			log.Fatal(err)
		}
		facts, _, err := crossspace.DecodeScanLogs([]json.RawMessage{raw})
		if err != nil || len(facts) != 1 {
			log.Fatalf("expected one Go fact, got %d, error %v", len(facts), err)
		}
		results = append(results, result{BlockHash: source.BlockHash, Fact: facts[0]})
	}
	if err := json.NewEncoder(os.Stdout).Encode(results); err != nil {
		log.Fatal(err)
	}
}
