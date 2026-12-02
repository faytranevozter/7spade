package handler

import (
	"encoding/json"
	"testing"
)

func TestEventRequestKeepsSpadesInsideRewardConfig(t *testing.T) {
	request := eventRequest{RewardConfig: json.RawMessage(`{"daily_login":{"enabled":true,"xp_per_claim":100,"spades_per_claim":40}}`)}
	event := request.event()
	if event.SpadesPerClaim == nil || *event.SpadesPerClaim != 40 {
		t.Fatal("nested reward was not decoded")
	}
	encoded, err := json.Marshal(event)
	if err != nil {
		t.Fatal(err)
	}
	var response map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &response); err != nil {
		t.Fatal(err)
	}
	if _, exists := response["spades_per_claim"]; exists {
		t.Fatal("duplicate top-level reward exposed")
	}
	if string(response["reward_config"]) != string(request.RewardConfig) {
		t.Fatalf("reward config changed: %s", encoded)
	}
}
