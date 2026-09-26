package handler

import (
	"database/sql"
	"net/http"
	"time"

	"github.com/faytranevozter/7spade/services/api/internal/repository"
	"github.com/gin-gonic/gin"
)

// PublicSettings exposes only player-facing presentation and room defaults.
func (h FeatureSettingHandler) PublicSettings(c *gin.Context) {
	var enabled bool
	var message, severity, start, end string
	var timer int
	for _, item := range []struct {
		key    string
		target any
	}{
		{"announcement_enabled", &enabled}, {"announcement_message", &message},
		{"announcement_severity", &severity}, {"announcement_start", &start},
		{"announcement_end", &end}, {"default_turn_timer_seconds", &timer},
	} {
		if err := repository.ApplicationSetting(h.DB, item.key, item.target); err != nil {
			JSONError(c, http.StatusInternalServerError, "Failed to load public settings")
			return
		}
	}
	now := time.Now()
	if start != "" {
		parsed, err := time.Parse(time.RFC3339, start)
		if err != nil || now.Before(parsed) {
			enabled = false
		}
	}
	if end != "" {
		parsed, err := time.Parse(time.RFC3339, end)
		if err != nil || !now.Before(parsed) {
			enabled = false
		}
	}
	if message == "" {
		enabled = false
	}
	if !enabled {
		message = ""
	}
	c.JSON(http.StatusOK, gin.H{
		"announcement":               gin.H{"enabled": enabled, "message": message, "severity": severity},
		"default_turn_timer_seconds": timer,
	})
}

type FeatureSettingHandler struct {
	DB             *sql.DB
	OAuthProviders map[string]OAuthProviderConfig
}

func (h FeatureSettingHandler) ApplicationControls(c *gin.Context) {
	keys := []string{
		repository.SettingNewRegistrations,
		repository.SettingGuestAccess,
		repository.SettingRoomCreation,
		repository.SettingQuickPlay,
		repository.SettingNewGameStarts,
		repository.SettingSpectatorAccess,
		repository.SettingEmotes,
	}
	controls := make(map[string]bool, len(keys))
	for _, key := range keys {
		enabled, err := repository.FeatureSettingEnabled(h.DB, key)
		if err != nil {
			JSONError(c, http.StatusInternalServerError, "Failed to load application controls")
			return
		}
		controls[key] = enabled
	}
	for _, key := range []string{"quick_play_casual", "quick_play_ranked"} {
		// Older test fixtures can omit recently added controls; deployments run the migration first.
		if enabled, err := repository.FeatureSettingEnabled(h.DB, key); err == nil {
			controls[key] = enabled
		}
	}
	response := gin.H{}
	for key, value := range controls {
		response[key] = value
	}
	for _, name := range []string{"google", "github", "telegram"} {
		key := "oauth_" + name + "_enabled"
		enabled, err := repository.FeatureSettingEnabled(h.DB, key)
		if err != nil {
			JSONError(c, http.StatusInternalServerError, "Failed to load sign-in settings")
			return
		}
		config := h.OAuthProviders[name]
		response[key] = enabled
		response["oauth_"+name+"_configured"] = config.ClientID != "" && config.ClientSecret != "" && config.RedirectURL != ""
	}
	for _, key := range []string{"player_emote_cooldown_ms", "spectator_emote_cooldown_ms"} {
		var value int
		if err := repository.ApplicationSetting(h.DB, key, &value); err == nil {
			response[key] = value
		}
	}
	c.JSON(http.StatusOK, response)
}
