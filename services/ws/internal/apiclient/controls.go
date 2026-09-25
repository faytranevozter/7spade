package apiclient

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"
)

const (
	controlNewGameStarts   = "new_game_starts"
	controlSpectatorAccess = "spectator_access"
	controlEmotes          = "emotes"

	ApplicationControlsRefreshInterval = 5 * time.Second
	applicationControlsMaxStale        = 30 * time.Second
)

var requiredWSControls = []string{
	controlNewGameStarts,
	controlSpectatorAccess,
	controlEmotes,
}

// applicationControlsCache retains the last complete API response. Controlled
// operations fail closed until the first success and after that response ages
// beyond maxStale; refresh failures within that window use the last good value.
type ApplicationControlsCache struct {
	URL      string
	Secret   string
	Client   *http.Client
	maxStale time.Duration
	now      func() time.Time

	mu          sync.RWMutex
	values      map[string]bool
	cooldowns   map[string]time.Duration
	lastSuccess time.Time
}

// EmoteCooldown returns the latest validated duration, or the supplied safe
// default when the optional settings are missing or the cache has gone stale.
func (c *ApplicationControlsCache) EmoteCooldown(key string, fallback time.Duration) time.Duration {
	if c == nil {
		return fallback
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.lastSuccess.IsZero() || c.now().Sub(c.lastSuccess) > c.maxStale {
		return fallback
	}
	if value := c.cooldowns[key]; value > 0 {
		return value
	}
	return fallback
}

func NewApplicationControlsCache(apiURL, Secret string) *ApplicationControlsCache {
	return &ApplicationControlsCache{
		URL:      apiURL + "/internal/application-controls",
		Secret:   Secret,
		Client:   &http.Client{Timeout: 5 * time.Second},
		maxStale: applicationControlsMaxStale,
		now:      time.Now,
	}
}

func (c *ApplicationControlsCache) Enabled(key string) bool {
	if c == nil {
		return true
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.lastSuccess.IsZero() || c.now().Sub(c.lastSuccess) > c.maxStale {
		return false
	}
	return c.values[key]
}

func (c *ApplicationControlsCache) Refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL, nil)
	if err != nil {
		return err
	}
	setInternalSecret(req, c.Secret)
	resp, err := c.Client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch application controls: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return fmt.Errorf("fetch application controls returned status %d", resp.StatusCode)
	}
	var raw map[string]json.RawMessage
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return fmt.Errorf("decode application controls: %w", err)
	}
	values := make(map[string]bool)
	for _, key := range []string{"new_registrations", "guest_access", "room_creation", "quick_play", "new_game_starts", "spectator_access", "emotes", "quick_play_casual", "quick_play_ranked"} {
		if payload, ok := raw[key]; ok {
			var enabled bool
			if err := json.Unmarshal(payload, &enabled); err != nil {
				return fmt.Errorf("invalid application control %q: %w", key, err)
			}
			values[key] = enabled
		}
	}
	cooldowns := make(map[string]time.Duration)
	for _, key := range []string{"player_emote_cooldown_ms", "spectator_emote_cooldown_ms"} {
		if payload, ok := raw[key]; ok {
			var millis int
			if err := json.Unmarshal(payload, &millis); err != nil || millis < 250 || millis > 30000 {
				return fmt.Errorf("invalid application control %q", key)
			}
			cooldowns[key] = time.Duration(millis) * time.Millisecond
		}
	}
	for _, key := range requiredWSControls {
		if _, ok := values[key]; !ok {
			return fmt.Errorf("application controls response missing %q", key)
		}
	}
	c.mu.Lock()
	c.values = values
	c.cooldowns = cooldowns
	c.lastSuccess = c.now()
	c.mu.Unlock()
	return nil
}

func (c *ApplicationControlsCache) Start(ctx context.Context, interval time.Duration) {
	if c == nil {
		return
	}
	if interval <= 0 {
		interval = ApplicationControlsRefreshInterval
	}
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := c.Refresh(ctx); err != nil {
					log.Printf("refresh application controls: %v", err)
				}
			}
		}
	}()
}

type staticApplicationControls map[string]bool

func (c staticApplicationControls) Enabled(key string) bool { return c[key] }
