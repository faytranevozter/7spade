package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
)

var ErrDailyLoginDisabled = errors.New("daily login is disabled")

type DailyLoginConfig struct {
	XPBase     int
	XPStep     int
	XPMax      int
	SpadesBase int64
	SpadesStep int64
	SpadesMax  int64
	Timezone   *time.Location
}

type LoginProgress struct {
	CurrentStreak int        `json:"current_streak"`
	BestStreak    int        `json:"best_streak"`
	LastLoginDate *time.Time `json:"last_claim_date"`
	ClaimedToday  bool       `json:"claimed_today"`
}

type DailyLoginResult struct {
	Enabled              bool
	Progress             LoginProgress
	NewlyClaimed         bool
	XPDelta              int
	XPAfter              int64
	Level                int
	HasLoginStreakReward bool
	NextRewardDay        *int
	SkinGrants           []SkinGrant
	AppTimezone          string
	SpadesAvailable      int64
	SpadesCredited       int64
	SpadesBalance        int64
}

func DailyLoginXP(streakDay int, cfg DailyLoginConfig) int {
	if streakDay < 1 || cfg.XPBase <= 0 || cfg.XPStep <= 0 || cfg.XPMax < cfg.XPBase {
		return 0
	}
	stepsUntilCap := (cfg.XPMax - cfg.XPBase) / cfg.XPStep
	if streakDay-1 > stepsUntilCap {
		return cfg.XPMax
	}
	return cfg.XPBase + (streakDay-1)*cfg.XPStep
}

func GetLoginProgress(db *sql.DB, userID uuid.UUID, now time.Time, cfg DailyLoginConfig) (DailyLoginResult, error) {
	var result DailyLoginResult
	if err := db.QueryRow(`
		SELECT
			(SELECT (value #>> '{}')::boolean FROM feature_settings WHERE key = $1 AND type = 'boolean'),
			(SELECT (value #>> '{}')::integer FROM feature_settings WHERE key = $2 AND type = 'integer'),
			(SELECT (value #>> '{}')::integer FROM feature_settings WHERE key = $3 AND type = 'integer'),
			(SELECT (value #>> '{}')::integer FROM feature_settings WHERE key = $4 AND type = 'integer'),
			(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key = $5 AND type = 'integer'),
			(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key = $6 AND type = 'integer'),
			(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key = $7 AND type = 'integer')
	`, SettingDailyLogin, SettingDailyLoginXPBase, SettingDailyLoginXPStep, SettingDailyLoginXPMax,
		SettingDailyLoginSpadesBase, SettingDailyLoginSpadesStep, SettingDailyLoginSpadesMax).Scan(
		&result.Enabled, &cfg.XPBase, &cfg.XPStep, &cfg.XPMax, &cfg.SpadesBase, &cfg.SpadesStep, &cfg.SpadesMax); err != nil {
		return DailyLoginResult{}, fmt.Errorf("get daily login setting: %w", err)
	}
	if !result.Enabled {
		return result, nil
	}
	result.AppTimezone = appTimezoneLabel(cfg.Timezone, now)
	var lastLogin sql.NullTime
	err := db.QueryRow(`
		SELECT current_streak, best_streak, last_login_date
		FROM user_login_progress
		WHERE user_id = $1
	`, userID).Scan(&result.Progress.CurrentStreak, &result.Progress.BestStreak, &lastLogin)
	if err != nil && err != sql.ErrNoRows {
		return DailyLoginResult{}, fmt.Errorf("get login progression: %w", err)
	}
	if err == nil {
		setLoginProgressDate(&result.Progress, lastLogin, now, cfg.Timezone)
		if result.Progress.LastLoginDate != nil {
			location := dailyLoginLocation(cfg.Timezone)
			previousDay := now.In(location).AddDate(0, 0, -1).Format("2006-01-02")
			lastDay := result.Progress.LastLoginDate.UTC().Format("2006-01-02")
			if !result.Progress.ClaimedToday && lastDay != previousDay {
				result.Progress.CurrentStreak = 0
			}
		}
	}
	if err := db.QueryRow(`SELECT COALESCE((SELECT xp FROM user_stats WHERE user_id = $1), 0)`, userID).Scan(&result.XPAfter); err != nil {
		return DailyLoginResult{}, fmt.Errorf("get login xp: %w", err)
	}
	result.Level = LevelFromXP(result.XPAfter)
	if err := fillLoginRewardMetadata(db, userID, result.Progress.CurrentStreak, &result); err != nil {
		return DailyLoginResult{}, err
	}
	if !result.Progress.ClaimedToday {
		result.SpadesAvailable = DailyLoginSpades(result.Progress.CurrentStreak+1, cfg.SpadesBase, cfg.SpadesStep, cfg.SpadesMax)
	}
	result.SpadesBalance, err = WalletBalance(db, userID)
	if err != nil {
		return DailyLoginResult{}, err
	}
	return result, nil
}

func ClaimDailyLogin(db *sql.DB, userID uuid.UUID, now time.Time, cfg DailyLoginConfig) (DailyLoginResult, error) {
	tx, err := db.Begin()
	if err != nil {
		return DailyLoginResult{}, fmt.Errorf("begin login progression: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	result, err := claimDailyLogin(tx, userID, now, cfg)
	if err != nil {
		return DailyLoginResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return DailyLoginResult{}, fmt.Errorf("commit login progression: %w", err)
	}
	return result, nil
}

func claimDailyLogin(tx *sql.Tx, userID uuid.UUID, now time.Time, cfg DailyLoginConfig) (DailyLoginResult, error) {
	rows, err := tx.Query(`SELECT key, value FROM feature_settings WHERE key IN ($1, $2, $3, $4, $5, $6, $7) FOR SHARE`,
		SettingDailyLogin, SettingDailyLoginXPBase, SettingDailyLoginXPStep, SettingDailyLoginXPMax,
		SettingDailyLoginSpadesBase, SettingDailyLoginSpadesStep, SettingDailyLoginSpadesMax)
	if err != nil {
		return DailyLoginResult{}, fmt.Errorf("get daily login setting: %w", err)
	}
	defer rows.Close()
	var enabled bool
	loaded := 0
	for rows.Next() {
		var key string
		var value []byte
		if err := rows.Scan(&key, &value); err != nil {
			return DailyLoginResult{}, fmt.Errorf("scan daily login setting: %w", err)
		}
		loaded++
		switch key {
		case SettingDailyLogin:
			err = json.Unmarshal(value, &enabled)
		case SettingDailyLoginXPBase:
			err = json.Unmarshal(value, &cfg.XPBase)
		case SettingDailyLoginXPStep:
			err = json.Unmarshal(value, &cfg.XPStep)
		case SettingDailyLoginXPMax:
			err = json.Unmarshal(value, &cfg.XPMax)
		case SettingDailyLoginSpadesBase:
			err = json.Unmarshal(value, &cfg.SpadesBase)
		case SettingDailyLoginSpadesStep:
			err = json.Unmarshal(value, &cfg.SpadesStep)
		case SettingDailyLoginSpadesMax:
			err = json.Unmarshal(value, &cfg.SpadesMax)
		}
		if err != nil {
			return DailyLoginResult{}, fmt.Errorf("decode daily login setting %s: %w", key, err)
		}
	}
	if err := rows.Err(); err != nil {
		return DailyLoginResult{}, fmt.Errorf("iterate daily login settings: %w", err)
	}
	if loaded != 7 {
		return DailyLoginResult{}, fmt.Errorf("get daily login setting: expected 7 values, got %d", loaded)
	}
	if !enabled {
		return DailyLoginResult{}, ErrDailyLoginDisabled
	}
	location := dailyLoginLocation(cfg.Timezone)
	day := now.In(location).Format("2006-01-02")
	if _, err := tx.Exec(`
		INSERT INTO user_login_progress (user_id, current_streak, best_streak, last_login_date, updated_at)
		VALUES ($1, 0, 0, NULL, NOW())
		ON CONFLICT (user_id) DO NOTHING
	`, userID); err != nil {
		return DailyLoginResult{}, fmt.Errorf("create login progression: %w", err)
	}

	result := DailyLoginResult{Enabled: true, SkinGrants: []SkinGrant{}}
	result.AppTimezone = appTimezoneLabel(cfg.Timezone, now)
	var lastLogin sql.NullTime
	err = tx.QueryRow(`
		SELECT current_streak, best_streak, last_login_date
		FROM user_login_progress
		WHERE user_id = $1
		FOR UPDATE
	`, userID).Scan(&result.Progress.CurrentStreak, &result.Progress.BestStreak, &lastLogin)
	if err != nil {
		return DailyLoginResult{}, fmt.Errorf("lock login progression: %w", err)
	}

	sameDay := lastLogin.Valid && lastLogin.Time.UTC().Format("2006-01-02") == day
	if !sameDay {
		previousDay := now.In(location).AddDate(0, 0, -1).Format("2006-01-02")
		if lastLogin.Valid && lastLogin.Time.UTC().Format("2006-01-02") == previousDay {
			result.Progress.CurrentStreak++
		} else {
			result.Progress.CurrentStreak = 1
		}
		if result.Progress.CurrentStreak > result.Progress.BestStreak {
			result.Progress.BestStreak = result.Progress.CurrentStreak
		}
		if _, err := tx.Exec(`
			UPDATE user_login_progress
			SET current_streak = $1, best_streak = $2, last_login_date = $3, updated_at = NOW()
			WHERE user_id = $4
		`, result.Progress.CurrentStreak, result.Progress.BestStreak, day, userID); err != nil {
			return DailyLoginResult{}, fmt.Errorf("update login progression: %w", err)
		}
		result.NewlyClaimed = true
		result.SpadesAvailable = DailyLoginSpades(result.Progress.CurrentStreak, cfg.SpadesBase, cfg.SpadesStep, cfg.SpadesMax)
	}
	claimedDate, err := time.Parse("2006-01-02", day)
	if err != nil {
		return DailyLoginResult{}, err
	}
	result.Progress.LastLoginDate = &claimedDate
	result.Progress.ClaimedToday = true

	if _, err := tx.Exec(`INSERT INTO user_stats (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, userID); err != nil {
		return DailyLoginResult{}, fmt.Errorf("create login xp stats: %w", err)
	}
	if result.NewlyClaimed {
		result.XPDelta = DailyLoginXP(result.Progress.CurrentStreak, cfg)
		if err := tx.QueryRow(`UPDATE user_stats SET xp = xp + $1, updated_at = NOW() WHERE user_id = $2 RETURNING xp`, result.XPDelta, userID).Scan(&result.XPAfter); err != nil {
			return DailyLoginResult{}, fmt.Errorf("award login xp: %w", err)
		}
		xpBefore := result.XPAfter - int64(result.XPDelta)
		if _, err := tx.Exec(`
			INSERT INTO daily_login_xp_events (user_id, claim_date, streak_day, xp_before, xp_after, xp_delta)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (user_id, claim_date) DO NOTHING
		`, userID, day, result.Progress.CurrentStreak, xpBefore, result.XPAfter, result.XPDelta); err != nil {
			return DailyLoginResult{}, fmt.Errorf("record login xp: %w", err)
		}
	} else if err := tx.QueryRow(`SELECT xp FROM user_stats WHERE user_id = $1`, userID).Scan(&result.XPAfter); err != nil {
		return DailyLoginResult{}, fmt.Errorf("read login xp: %w", err)
	}
	result.Level = LevelFromXP(result.XPAfter)

	grants, err := grantLoginStreakSkins(tx, userID, result.Progress.CurrentStreak)
	if err != nil {
		return DailyLoginResult{}, err
	}
	levelGrants, err := GrantMinimumLevelSkins(tx, userID, result.Level, now)
	if err != nil {
		return DailyLoginResult{}, err
	}
	result.SkinGrants = append(grants, levelGrants...)
	if result.NewlyClaimed {
		result.SpadesCredited, result.SpadesBalance, err = CreditSpades(tx, userID, "daily_login:"+day, "daily_login", day, result.SpadesAvailable)
		if err != nil {
			return DailyLoginResult{}, fmt.Errorf("award daily spades: %w", err)
		}
	} else if err := tx.QueryRow(`SELECT COALESCE((SELECT balance FROM user_wallets WHERE user_id = $1), 0)`, userID).Scan(&result.SpadesBalance); err != nil {
		return DailyLoginResult{}, err
	}
	if err := fillLoginRewardMetadata(tx, userID, result.Progress.CurrentStreak, &result); err != nil {
		return DailyLoginResult{}, err
	}
	return result, nil
}

type loginRowQuerier interface {
	QueryRow(query string, args ...any) *sql.Row
}

func fillLoginRewardMetadata(q loginRowQuerier, userID uuid.UUID, streak int, result *DailyLoginResult) error {
	var next sql.NullInt64
	if err := q.QueryRow(`
		SELECT EXISTS (
			SELECT 1 FROM skin_unlock_rules r JOIN skins s ON s.id = r.skin_id
			WHERE r.rule_type = 'login_streak' AND r.enabled = TRUE AND s.enabled = TRUE
		), (
			SELECT MIN(r.login_streak_days) FROM skin_unlock_rules r JOIN skins s ON s.id = r.skin_id
			WHERE r.rule_type = 'login_streak' AND r.enabled = TRUE AND s.enabled = TRUE
			  AND r.login_streak_days > $2
			  AND NOT EXISTS (SELECT 1 FROM user_skins us WHERE us.user_id = $1 AND us.skin_id = r.skin_id)
		)
	`, userID, streak).Scan(&result.HasLoginStreakReward, &next); err != nil {
		return fmt.Errorf("get login reward metadata: %w", err)
	}
	if next.Valid {
		day := int(next.Int64)
		result.NextRewardDay = &day
	}
	return nil
}

func dailyLoginLocation(location *time.Location) *time.Location {
	if location == nil {
		return time.UTC
	}
	return location
}

func appTimezoneLabel(location *time.Location, now time.Time) string {
	location = dailyLoginLocation(location)
	if location.String() == "UTC" {
		return "UTC"
	}
	return now.In(location).Format("-07:00")
}

func setLoginProgressDate(progress *LoginProgress, lastLogin sql.NullTime, now time.Time, location *time.Location) {
	if !lastLogin.Valid {
		return
	}
	date := lastLogin.Time.UTC()
	progress.LastLoginDate = &date
	location = dailyLoginLocation(location)
	progress.ClaimedToday = date.UTC().Format("2006-01-02") == now.In(location).Format("2006-01-02")
}

func grantLoginStreakSkins(tx *sql.Tx, userID uuid.UUID, streak int) ([]SkinGrant, error) {
	rows, err := tx.Query(`
		WITH inserted AS (
			INSERT INTO user_skins (user_id, skin_id, skin_unlock_rule_id, skin_revision_id)
			SELECT $1, s.id, r.id, sr.id
			FROM skin_unlock_rules r
			JOIN skins s ON s.id = r.skin_id
			JOIN skin_revisions sr ON sr.skin_id = s.id AND sr.asset_key = s.asset_key AND sr.enabled
			WHERE r.rule_type = 'login_streak'
			  AND r.login_streak_days <= $2
			  AND r.enabled = TRUE
			  AND s.enabled = TRUE
			  AND (r.event_id IS NULL OR EXISTS (SELECT 1 FROM events e WHERE e.id = r.event_id AND e.enabled AND e.starts_at <= NOW() AND NOW() < e.ends_at))
			ON CONFLICT (user_id, skin_id) DO NOTHING
			RETURNING skin_id, skin_unlock_rule_id
		)
		SELECT s.id, s.skin_type, s.name, s.description, s.asset_key, s.display_order,
		       'login_streak:' || r.login_streak_days
		FROM inserted i
		JOIN skins s ON s.id = i.skin_id
		JOIN skin_unlock_rules r ON r.id = i.skin_unlock_rule_id
		ORDER BY s.display_order, s.id
	`, userID, streak)
	if err != nil {
		return nil, fmt.Errorf("grant login streak skins: %w", err)
	}
	defer rows.Close()

	grants := []SkinGrant{}
	for rows.Next() {
		var grant SkinGrant
		if err := rows.Scan(&grant.ID, &grant.SkinType, &grant.Name, &grant.Description, &grant.AssetKey, &grant.DisplayOrder, &grant.Source); err != nil {
			return nil, fmt.Errorf("scan login streak skin grant: %w", err)
		}
		grants = append(grants, grant)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate login streak skin grants: %w", err)
	}
	return grants, nil
}
