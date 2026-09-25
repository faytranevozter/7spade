package room

import (
	"testing"
	"time"
)

type emoteControlSettings struct{ cooldowns map[string]time.Duration }

func (c emoteControlSettings) Enabled(string) bool { return true }
func (c emoteControlSettings) EmoteCooldown(key string, fallback time.Duration) time.Duration {
	if value := c.cooldowns[key]; value > 0 {
		return value
	}
	return fallback
}

func TestEmoteHandlersUseConfiguredCooldowns(t *testing.T) {
	settings := emoteControlSettings{cooldowns: map[string]time.Duration{
		"player_emote_cooldown_ms":    10 * time.Second,
		"spectator_emote_cooldown_ms": 12 * time.Second,
	}}
	gameRoom := &room{applicationControls: settings}
	seated := &player{displayName: "Player", lastEmoteAt: time.Now().Add(-2 * time.Second)}
	gameRoom.handleEmote(seated, "gg")
	if time.Since(seated.lastEmoteAt) < time.Second {
		t.Fatal("player emote bypassed configured cooldown")
	}
	viewer := &spectator{id: "viewer", lastEmoteAt: time.Now().Add(-3 * time.Second)}
	gameRoom.handleSpectatorEmote(viewer, "gg")
	if time.Since(viewer.lastEmoteAt) < time.Second {
		t.Fatal("spectator emote bypassed configured cooldown")
	}
}
