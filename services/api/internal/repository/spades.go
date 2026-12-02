package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
)

const maxSpadesReward int64 = 1_000_000_000

// DailyLoginSpades mirrors DailyLoginXP's formula exactly: base plus a
// per-streak-day step, capped at max. A non-positive base or step keeps
// Daily Login Spades at zero without needing a separate enabled flag; the
// existing `daily_login` toggle already gates the whole claim.
func DailyLoginSpades(streakDay int, base, step, max int64) int64 {
	if streakDay < 1 || base <= 0 || step <= 0 || max < base {
		return 0
	}
	stepsUntilCap := (max - base) / step
	if int64(streakDay-1) > stepsUntilCap {
		return max
	}
	return base + int64(streakDay-1)*step
}

func loadDailyLoginSpadesConfig(q loginRowQuerier) (base, step, max int64, err error) {
	if err := q.QueryRow(`SELECT
		(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key='daily_login_spades_base' AND type='integer'),
		(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key='daily_login_spades_step' AND type='integer'),
		(SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key='daily_login_spades_max' AND type='integer')`).Scan(&base, &step, &max); err != nil {
		return 0, 0, 0, fmt.Errorf("load daily login spades settings: %w", err)
	}
	if base < 0 || base > maxSpadesReward || step < 0 || step > maxSpadesReward || max < 0 || max > maxSpadesReward {
		return 0, 0, 0, errors.New("invalid daily login spades configuration")
	}
	return base, step, max, nil
}

func loadEventSpades(q loginRowQuerier, eventID string) (int64, error) {
	var amount sql.NullInt64
	if err := q.QueryRow(`SELECT
		COALESCE((reward_config->'daily_login'->>'spades_per_claim')::bigint,0) FROM events WHERE id=$1`, eventID).Scan(&amount); err != nil {
		return 0, err
	}
	if !amount.Valid {
		return 0, nil
	}
	if amount.Int64 < 0 || amount.Int64 > maxSpadesReward {
		return 0, errors.New("invalid event spades reward")
	}
	return amount.Int64, nil
}

// CreditSpades participates in the caller's transaction. The wallet row serializes
// credits across reward sources; ledger operation keys also record zero-value awards.
func CreditSpades(tx *sql.Tx, userID uuid.UUID, key, reason, source string, amount int64) (int64, int64, error) {
	if key == "" || source == "" || amount < 0 || amount > maxSpadesReward {
		return 0, 0, errors.New("invalid spades reward")
	}
	if _, err := tx.Exec(`INSERT INTO user_wallets (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, userID); err != nil {
		return 0, 0, err
	}
	var balance int64
	if err := tx.QueryRow(`SELECT balance FROM user_wallets WHERE user_id = $1 FOR UPDATE`, userID).Scan(&balance); err != nil {
		return 0, 0, err
	}
	var existing int64
	err := tx.QueryRow(`SELECT amount FROM wallet_transactions WHERE user_id = $1 AND operation_key = $2`, userID, key).Scan(&existing)
	if err == nil {
		return 0, balance, nil
	}
	if err != sql.ErrNoRows {
		return 0, 0, err
	}
	if balance > math.MaxInt64-amount {
		return 0, 0, errors.New("spades balance overflow")
	}
	if amount > 0 {
		balance += amount
		if _, err := tx.Exec(`UPDATE user_wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2`, balance, userID); err != nil {
			return 0, 0, err
		}
	}
	if _, err := tx.Exec(`INSERT INTO wallet_transactions (id, user_id, amount, balance_after, reason, source_ref, operation_key) VALUES ($1,$2,$3,$4,$5,$6,$7)`, uuid.New(), userID, amount, balance, reason, source, key); err != nil {
		return 0, 0, err
	}
	return amount, balance, nil
}

type WalletTransaction struct {
	ID           string    `json:"id"`
	Amount       int64     `json:"amount"`
	BalanceAfter int64     `json:"balance_after"`
	Reason       string    `json:"reason"`
	Source       string    `json:"source"`
	CreatedAt    time.Time `json:"created_at"`
}

func WalletBalance(db *sql.DB, userID uuid.UUID) (int64, error) {
	var balance int64
	err := db.QueryRow(`SELECT COALESCE((SELECT balance FROM user_wallets WHERE user_id = $1), 0)`, userID).Scan(&balance)
	return balance, err
}

// ClaimWelcomeSpades grants on account authentication/registration when the
// welcome reward is enabled. Eligibility is "no prior welcome transaction for
// this user" -- CreditSpades' operation-key check already makes the grant
// one-time and idempotent. When the reward is disabled no grant and no ledger
// row are recorded, so the account stays eligible for a later enable. There is
// no stored eligibility cutoff; excluding pre-existing accounts, if desired, is
// a manual one-off data operation (inserting a zero-amount welcome transaction),
// not code.
func ClaimWelcomeSpades(db *sql.DB, userID uuid.UUID) (int64, int64, error) {
	tx, err := db.Begin()
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	var enabled bool
	if err := tx.QueryRow(`SELECT (value #>> '{}')::boolean FROM feature_settings WHERE key = 'spades_welcome_enabled' AND type = 'boolean' FOR SHARE`).Scan(&enabled); err != nil {
		return 0, 0, err
	}
	if !enabled {
		return 0, 0, nil
	}
	var amount int64
	if err := tx.QueryRow(`SELECT (value #>> '{}')::bigint FROM feature_settings WHERE key = 'spades_welcome_amount' AND type = 'integer' FOR SHARE`).Scan(&amount); err != nil {
		return 0, 0, err
	}
	if amount < 0 || amount > maxSpadesReward {
		return 0, 0, errors.New("invalid welcome configuration")
	}
	credited, balance, err := CreditSpades(tx, userID, "welcome", "welcome", "welcome", amount)
	if err != nil {
		return 0, 0, err
	}
	return credited, balance, tx.Commit()
}

func WalletHistory(db *sql.DB, userID uuid.UUID, page, perPage int) ([]WalletTransaction, int, error) {
	var total int
	if err := db.QueryRow(`SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1 AND amount <> 0`, userID).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := db.Query(`SELECT id, amount, balance_after, reason, source_ref, created_at FROM wallet_transactions WHERE user_id = $1 AND amount <> 0 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`, userID, perPage, (page-1)*perPage)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []WalletTransaction{}
	for rows.Next() {
		var item WalletTransaction
		if err := rows.Scan(&item.ID, &item.Amount, &item.BalanceAfter, &item.Reason, &item.Source, &item.CreatedAt); err != nil {
			return nil, 0, err
		}
		items = append(items, item)
	}
	return items, total, rows.Err()
}
