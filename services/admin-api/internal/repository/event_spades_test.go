package repository

import (
	"encoding/json"
	"github.com/faytranevozter/7spade/services/admin-api/internal/model"
	"testing"
)

func TestEventSpadesStoredBesideXP(t *testing.T) {
	event := model.Event{RewardConfig: json.RawMessage(`{"daily_login":{"enabled":true,"xp_per_claim":100},"other":"keep"}`)}
	if err := setEventSpades(&event, 40); err != nil {
		t.Fatal(err)
	}
	var config struct {
		Daily struct {
			XP     int   `json:"xp_per_claim"`
			Spades int64 `json:"spades_per_claim"`
		} `json:"daily_login"`
		Other string `json:"other"`
	}
	if err := json.Unmarshal(event.RewardConfig, &config); err != nil {
		t.Fatal(err)
	}
	if config.Daily.XP != 100 || config.Daily.Spades != 40 || config.Other != "keep" {
		t.Fatalf("bad config: %s", event.RewardConfig)
	}
	if err := setEventSpades(&event, -1); err == nil {
		t.Fatal("negative amount accepted")
	}
}
