package repository

import (
	"database/sql"
	"encoding/json"
	"fmt"
)

// ApplicationSetting reads a typed runtime setting from the shared database.
func ApplicationSetting(db *sql.DB, key string, target any) error {
	if db == nil {
		return fmt.Errorf("get application setting %s: database unavailable", key)
	}
	var raw []byte
	if err := db.QueryRow(`SELECT value FROM feature_settings WHERE key = $1`, key).Scan(&raw); err != nil {
		return fmt.Errorf("get application setting %s: %w", key, err)
	}
	return json.Unmarshal(raw, target)
}

func loadGameXPConfig(db *sql.DB, cfg *GameXPConfig) error {
	loaded := *cfg
	for _, setting := range []struct {
		key    string
		target any
	}{
		{"game_xp_participation", &loaded.Participation},
		{"game_xp_winner_bonus", &loaded.WinnerBonus},
		{"game_xp_bot_games_enabled", &loaded.BotGameEnabled},
	} {
		if err := ApplicationSetting(db, setting.key, setting.target); err != nil {
			return err
		}
	}
	*cfg = loaded
	return nil
}

const (
	SettingNewRegistrations     = "new_registrations"
	SettingGuestAccess          = "guest_access"
	SettingRoomCreation         = "room_creation"
	SettingQuickPlay            = "quick_play"
	SettingNewGameStarts        = "new_game_starts"
	SettingSpectatorAccess      = "spectator_access"
	SettingEmotes               = "emotes"
	SettingDailyLogin           = "daily_login"
	SettingDailyLoginXPBase     = "daily_login_xp_base"
	SettingDailyLoginXPStep     = "daily_login_xp_step"
	SettingDailyLoginXPMax      = "daily_login_xp_max"
	SettingDailyLoginSpadesBase = "daily_login_spades_base"
	SettingDailyLoginSpadesStep = "daily_login_spades_step"
	SettingDailyLoginSpadesMax  = "daily_login_spades_max"
)

func FeatureSettingEnabled(db *sql.DB, key string) (bool, error) {
	if db == nil {
		return false, fmt.Errorf("get feature setting %s: database unavailable", key)
	}
	var enabled bool
	if err := db.QueryRow(`SELECT (value #>> '{}')::boolean FROM feature_settings WHERE key = $1 AND type = 'boolean'`, key).Scan(&enabled); err != nil {
		return false, fmt.Errorf("get feature setting %s: %w", key, err)
	}
	return enabled, nil
}
