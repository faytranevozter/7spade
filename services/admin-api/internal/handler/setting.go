package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/faytranevozter/7spade/services/admin-api/internal/model"
	"github.com/gin-gonic/gin"
)

const dailyLoginSettingKey = "daily_login"

var applicationSettingKeys = map[string]bool{
	"spades_welcome_enabled":      true,
	"spades_welcome_amount":       true,
	"daily_login":                 true,
	"daily_login_xp_base":         true,
	"daily_login_xp_step":         true,
	"daily_login_xp_max":          true,
	"daily_login_spades_base":     true,
	"daily_login_spades_step":     true,
	"daily_login_spades_max":      true,
	"quick_play_casual":           true,
	"quick_play_ranked":           true,
	"announcement_enabled":        true,
	"quick_play_cooldown_ms":      true,
	"leaderboard_min_games":       true,
	"default_turn_timer_seconds":  true,
	"announcement_message":        true,
	"announcement_severity":       true,
	"announcement_start":          true,
	"announcement_end":            true,
	"game_xp_participation":       true,
	"game_xp_winner_bonus":        true,
	"game_xp_bot_games_enabled":   true,
	"friend_request_daily_limit":  true,
	"player_emote_cooldown_ms":    true,
	"spectator_emote_cooldown_ms": true,
	"oauth_google_enabled":        true,
	"oauth_github_enabled":        true,
	"oauth_telegram_enabled":      true,
	"new_registrations":           true,
	"guest_access":                true,
	"room_creation":               true,
	"quick_play":                  true,
	"new_game_starts":             true,
	"spectator_access":            true,
	"emotes":                      true,
}

func (h *AdminHandler) ListApplicationSettings(c *gin.Context) {
	settings, err := h.store.ListFeatureSettings(c)
	if err != nil {
		jsonError(c, http.StatusInternalServerError, "Failed to load application settings")
		return
	}
	filtered := settings[:0]
	for _, setting := range settings {
		if applicationSettingKeys[setting.Key] {
			filtered = append(filtered, setting)
		}
	}
	c.JSON(http.StatusOK, filtered)
}

func (h *AdminHandler) UpdateApplicationSetting(c *gin.Context) {
	key := c.Param("key")
	if !applicationSettingKeys[key] {
		jsonError(c, http.StatusNotFound, "Application setting not found")
		return
	}
	h.updateApplicationSetting(c, key)
}

func (h *AdminHandler) GetDailyLoginSetting(c *gin.Context) {
	setting, err := h.store.GetFeatureSetting(c, dailyLoginSettingKey)
	if err != nil {
		jsonError(c, http.StatusInternalServerError, "Failed to load daily login setting")
		return
	}
	c.JSON(http.StatusOK, setting)
}

func (h *AdminHandler) UpdateDailyLoginSetting(c *gin.Context) {
	h.updateApplicationSetting(c, dailyLoginSettingKey)
}

func (h *AdminHandler) updateApplicationSetting(c *gin.Context, key string) {
	var req struct {
		Value  json.RawMessage `json:"value"`
		Reason string          `json:"reason"`
	}
	if c.ShouldBindJSON(&req) != nil || len(req.Value) == 0 || strings.TrimSpace(req.Reason) == "" {
		jsonError(c, http.StatusBadRequest, "value and reason are required")
		return
	}
	current, err := h.store.GetFeatureSetting(c, key)
	if err != nil {
		jsonError(c, http.StatusInternalServerError, "Failed to load application setting")
		return
	}
	value := json.RawMessage(bytes.TrimSpace(req.Value))
	if !validSettingValue(current.Type, value) {
		jsonError(c, http.StatusBadRequest, "Value does not match setting type")
		return
	}
	if !validOperationalSetting(key, value) {
		jsonError(c, http.StatusBadRequest, "Value is outside the allowed range")
		return
	}
	if strings.HasPrefix(key, "spades_") && !validSpadesSetting(key, value) {
		jsonError(c, http.StatusBadRequest, "Invalid Spades configuration")
		return
	}
	if strings.HasPrefix(key, "daily_login_xp_") {
		valid, err := h.validDailyLoginFormula(c, key, value, "daily_login_xp_base", "daily_login_xp_step", "daily_login_xp_max", true)
		if err != nil {
			jsonError(c, http.StatusInternalServerError, "Failed to validate daily login settings")
			return
		}
		if !valid {
			jsonError(c, http.StatusBadRequest, "Daily login XP values must be positive and max must be at least base")
			return
		}
	}
	if strings.HasPrefix(key, "daily_login_spades_") {
		if !validSpadesSetting(key, value) {
			jsonError(c, http.StatusBadRequest, "Daily Login Spades values must be integers from 0 to 1000000000")
			return
		}
		valid, err := h.validDailyLoginFormula(c, key, value, "daily_login_spades_base", "daily_login_spades_step", "daily_login_spades_max", false)
		if err != nil {
			jsonError(c, http.StatusInternalServerError, "Failed to validate daily login settings")
			return
		}
		if !valid {
			jsonError(c, http.StatusBadRequest, "Daily login Spades values must be zero or positive and max must be at least base")
			return
		}
	}
	admin := c.MustGet("admin").(Admin)
	audit := h.requestAudit(c, admin.ID, "setting."+key+".update", "feature_setting", key, "success")
	audit.Reason = strings.TrimSpace(req.Reason)
	setting, err := h.store.UpdateFeatureSetting(c, key, value, audit)
	if err != nil {
		jsonError(c, http.StatusInternalServerError, "Failed to update application setting")
		return
	}
	c.JSON(http.StatusOK, setting)
}

func validSpadesSetting(key string, raw json.RawMessage) bool {
	switch key {
	case "spades_welcome_amount", "daily_login_spades_base", "daily_login_spades_step", "daily_login_spades_max":
		var v int64
		return json.Unmarshal(raw, &v) == nil && v >= 0 && v <= 1_000_000_000
	case "spades_welcome_enabled":
		var v bool
		return json.Unmarshal(raw, &v) == nil
	}
	return false
}

func validSettingValue(settingType string, value json.RawMessage) bool {
	switch settingType {
	case "boolean":
		var decoded bool
		return json.Unmarshal(value, &decoded) == nil
	case "integer":
		var decoded int
		return json.Unmarshal(value, &decoded) == nil
	case "float":
		var decoded float64
		return json.Unmarshal(value, &decoded) == nil
	case "string":
		var decoded string
		return json.Unmarshal(value, &decoded) == nil
	case "options":
		var decoded any
		if json.Unmarshal(value, &decoded) != nil {
			return false
		}
		switch decoded.(type) {
		case string, float64, bool:
			return true
		}
	}
	return false
}

func validOperationalSetting(key string, value json.RawMessage) bool {
	var number int
	switch key {
	case "game_xp_participation", "game_xp_winner_bonus":
		return json.Unmarshal(value, &number) == nil && number >= 0 && number <= 1000
	case "friend_request_daily_limit":
		return json.Unmarshal(value, &number) == nil && number >= 1 && number <= 500
	case "player_emote_cooldown_ms", "spectator_emote_cooldown_ms":
		return json.Unmarshal(value, &number) == nil && number >= 250 && number <= 30000
	case "leaderboard_min_games":
		return json.Unmarshal(value, &number) == nil && number >= 0 && number <= 100
	case "quick_play_cooldown_ms":
		return json.Unmarshal(value, &number) == nil && number >= 1000 && number <= 60000
	case "default_turn_timer_seconds":
		return json.Unmarshal(value, &number) == nil && (number == 30 || number == 60 || number == 90 || number == 120)
	case "announcement_message":
		var message string
		return json.Unmarshal(value, &message) == nil && len([]rune(message)) <= 240
	case "announcement_severity":
		var severity string
		return json.Unmarshal(value, &severity) == nil && (severity == "info" || severity == "warning")
	case "announcement_start", "announcement_end":
		var timestamp string
		if json.Unmarshal(value, &timestamp) != nil {
			return false
		}
		if timestamp == "" {
			return true
		}
		_, err := time.Parse(time.RFC3339, timestamp)
		return err == nil
	}
	return true
}

// validDailyLoginFormula checks the sibling base/step/max settings after
// applying changedKey's pending changedValue, without persisting anything.
// XP requires strictly positive base/step; Spades allows zero so it can stay
// at its seeded default without a separate enabled flag.
func (h *AdminHandler) validDailyLoginFormula(c *gin.Context, changedKey string, changedValue json.RawMessage, baseKey, stepKey, maxKey string, requirePositive bool) (bool, error) {
	values := map[string]int{}
	for _, key := range []string{baseKey, stepKey, maxKey} {
		setting, err := h.store.GetFeatureSetting(c, key)
		if err != nil {
			return false, err
		}
		value := setting.Value
		if key == changedKey {
			value = changedValue
		}
		var decoded int
		if err := json.Unmarshal(value, &decoded); err != nil {
			return false, err
		}
		values[key] = decoded
	}
	if requirePositive && (values[baseKey] <= 0 || values[stepKey] <= 0) {
		return false, nil
	}
	return values[baseKey] >= 0 && values[stepKey] >= 0 && values[maxKey] >= values[baseKey], nil
}

func featureSettingState(setting model.FeatureSetting) json.RawMessage {
	value, _ := json.Marshal(struct {
		Key   string          `json:"key"`
		Type  string          `json:"type"`
		Value json.RawMessage `json:"value"`
	}{Key: setting.Key, Type: setting.Type, Value: setting.Value})
	return value
}
