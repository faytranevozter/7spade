package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func spadesTestUser(t *testing.T, db *sql.DB, createdAt time.Time) uuid.UUID {
	t.Helper()
	id := uuid.New()
	_, err := db.Exec(`INSERT INTO users (id, email, password_hash, display_name, username, created_at) VALUES ($1,$2,'hash','Spades test',$3,$4)`, id, id.String()+"@example.test", "spades_"+id.String()[:8], createdAt)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// configureSpades writes one scalar feature_settings row. Boolean values must
// be passed as `true`/`false`, integers as their literal digits, and strings
// pre-quoted (e.g. via strconv.Quote), matching how the JSONB column stores them.
func configureSpades(t *testing.T, db *sql.DB, key, value string) {
	t.Helper()
	if _, err := db.Exec(`UPDATE feature_settings SET value = $1::jsonb WHERE key = $2`, value, key); err != nil {
		t.Fatal(err)
	}
}

func configureEventSpades(t *testing.T, db *sql.DB, eventID uuid.UUID, amount int64) {
	t.Helper()
	if _, err := db.Exec(`UPDATE events SET reward_config=jsonb_set(reward_config,'{daily_login,spades_per_claim}',to_jsonb($2::bigint)) WHERE id=$1`, eventID, amount); err != nil {
		t.Fatal(err)
	}
}

func configureDailyLoginSpades(t *testing.T, db *sql.DB, base, step, max int64) {
	t.Helper()
	configureSpades(t, db, "daily_login_spades_base", fmt.Sprint(base))
	configureSpades(t, db, "daily_login_spades_step", fmt.Sprint(step))
	configureSpades(t, db, "daily_login_spades_max", fmt.Sprint(max))
}

func TestSpadesConcurrentSourcesPreserveBalanceAndLedger(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	const grants = 20
	results := make(chan error, grants)
	var wg sync.WaitGroup
	for i := range grants {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tx, err := db.Begin()
			if err != nil {
				results <- err
				return
			}
			defer tx.Rollback()
			key := fmt.Sprintf("event:source-%d", i)
			credited, _, err := CreditSpades(tx, id, key, "event", key, 7)
			if err != nil {
				results <- err
				return
			}
			if credited != 7 {
				results <- fmt.Errorf("credited %d, want 7", credited)
				return
			}
			results <- tx.Commit()
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	balance, err := WalletBalance(db, id)
	if err != nil || balance != grants*7 {
		t.Fatalf("balance %d, error %v", balance, err)
	}
	var count int
	var ledgerSum int64
	if err := db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(amount),0) FROM wallet_transactions WHERE user_id = $1`, id).Scan(&count, &ledgerSum); err != nil {
		t.Fatal(err)
	}
	if count != grants || ledgerSum != balance {
		t.Fatalf("transactions %d, sum %d, balance %d", count, ledgerSum, balance)
	}
}

func TestSpadesDuplicateAndZeroGrantUnderConcurrency(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	var wg sync.WaitGroup
	results := make(chan error, 12)
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tx, err := db.Begin()
			if err != nil {
				results <- err
				return
			}
			defer tx.Rollback()
			_, _, err = CreditSpades(tx, id, "welcome", "welcome", "welcome", 50)
			if err == nil {
				err = tx.Commit()
			}
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := CreditSpades(tx, id, "daily_login:2026-09-27", "daily_login", "2026-09-27", 0); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var balance int64
	var transactionCount int
	if err := db.QueryRow(`SELECT balance FROM user_wallets WHERE user_id = $1`, id).Scan(&balance); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1`, id).Scan(&transactionCount); err != nil {
		t.Fatal(err)
	}
	if balance != 50 || transactionCount != 2 {
		t.Fatalf("balance %d, ledger %d", balance, transactionCount)
	}
	history, total, err := WalletHistory(db, id, 1, 20)
	if err != nil || total != 1 || len(history) != 1 || history[0].Amount != 50 {
		t.Fatalf("visible history: %+v, total %d, error %v", history, total, err)
	}
}

func TestSpadesRollbackOnLedgerFailure(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	// A ledger insertion failure must roll back the preceding wallet update.
	if _, err := db.Exec(`CREATE OR REPLACE FUNCTION reject_spades_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ledger unavailable'; END $$`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TRIGGER fail_spades_ledger BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION reject_spades_ledger()`); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = CreditSpades(tx, id, "event:broken", "event", "broken", 10)
	if err == nil {
		t.Fatal("credit unexpectedly succeeded")
	}
	if err := tx.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1`, id).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("rollback left %d claims", count)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM user_wallets WHERE user_id = $1`, id).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("rollback left %d wallets", count)
	}
}

func TestWelcomeAmountEditsDoNotReCreditAlreadyGrantedAccounts(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	configureSpades(t, db, "spades_welcome_enabled", `true`)
	configureSpades(t, db, "spades_welcome_amount", `25`)
	newUser := spadesTestUser(t, db, time.Now())
	if credited, balance, err := ClaimWelcomeSpades(db, newUser); err != nil || credited != 25 || balance != 25 {
		t.Fatalf("new user: %d %d %v", credited, balance, err)
	}
	configureSpades(t, db, "spades_welcome_amount", `50`)
	if credited, balance, err := ClaimWelcomeSpades(db, newUser); err != nil || credited != 0 || balance != 25 {
		t.Fatalf("repeat after edit: %d %d %v", credited, balance, err)
	}
}

func TestDisabledWelcomeSkipsGrantAndPreservesEligibility(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	configureSpades(t, db, "spades_welcome_amount", `25`)
	id := spadesTestUser(t, db, time.Now())
	if credited, _, err := ClaimWelcomeSpades(db, id); err != nil || credited != 0 {
		t.Fatalf("while disabled: credited %d, %v", credited, err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1 AND operation_key = 'welcome'`, id).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("disabled welcome recorded %d ledger rows, want 0", count)
	}
	configureSpades(t, db, "spades_welcome_enabled", `true`)
	if credited, balance, err := ClaimWelcomeSpades(db, id); err != nil || credited != 25 || balance != 25 {
		t.Fatalf("after enable: credited %d balance %d, %v", credited, balance, err)
	}
}

func TestZeroWelcomeAmountStillRecordsClaimSoALaterIncreaseDoesNotBackfill(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	configureSpades(t, db, "spades_welcome_enabled", `true`)
	configureSpades(t, db, "spades_welcome_amount", `0`)
	id := spadesTestUser(t, db, time.Now())
	if credited, _, err := ClaimWelcomeSpades(db, id); err != nil || credited != 0 {
		t.Fatalf("while zero: credited %d, %v", credited, err)
	}
	configureSpades(t, db, "spades_welcome_amount", `25`)
	results := make(chan struct {
		amount int64
		err    error
	}, 10)
	var wg sync.WaitGroup
	for range 10 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			amount, _, err := ClaimWelcomeSpades(db, id)
			results <- struct {
				amount int64
				err    error
			}{amount, err}
		}()
	}
	wg.Wait()
	close(results)
	var total int64
	for result := range results {
		if result.err != nil {
			t.Fatal(result.err)
		}
		total += result.amount
	}
	if total != 0 {
		t.Fatalf("raising the amount after a zero claim backfilled %d, want 0", total)
	}
	var amount int64
	if err := db.QueryRow(`SELECT amount FROM wallet_transactions WHERE user_id = $1 AND operation_key = 'welcome'`, id).Scan(&amount); err != nil {
		t.Fatal(err)
	}
	if amount != 0 {
		t.Fatalf("welcome claim amount %d, want 0 (fixed at first claim)", amount)
	}
}

func TestDailyClaimRollsBackXPProgressAndWalletOnLedgerFailure(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	configureSpades(t, db, "daily_login", `true`)
	configureDailyLoginSpades(t, db, 25, 5, 25)
	if _, err := db.Exec(`CREATE OR REPLACE FUNCTION reject_spades_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ledger unavailable'; END $$`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TRIGGER fail_spades_ledger BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION reject_spades_ledger()`); err != nil {
		t.Fatal(err)
	}
	_, err := ClaimDailyLogin(db, id, time.Now(), DailyLoginConfig{Timezone: time.UTC})
	if err == nil {
		t.Fatal("claim succeeded despite ledger failure")
	}
	for _, table := range []string{"user_login_progress", "daily_login_reward_events", "user_stats", "user_wallets", "wallet_transactions"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE user_id = $1`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Errorf("%s retained %d rows after failed claim", table, count)
		}
	}
	if _, err := db.Exec(`DROP TRIGGER fail_spades_ledger ON wallet_transactions`); err != nil {
		t.Fatal(err)
	}
	result, err := ClaimDailyLogin(db, id, time.Now(), DailyLoginConfig{Timezone: time.UTC})
	if err != nil || !result.NewlyClaimed || result.SpadesCredited != 25 {
		t.Fatalf("retry: %+v, %v", result, err)
	}
	retry, err := ClaimDailyLogin(db, id, time.Now(), DailyLoginConfig{Timezone: time.UTC})
	if err != nil || retry.NewlyClaimed || retry.SpadesCredited != 0 {
		t.Fatalf("duplicate: %+v, %v", retry, err)
	}
}

func TestDailyLoginSpadesFormulaAdvancesWithStreak(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	location, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatal(err)
	}
	id := spadesTestUser(t, db, time.Now())
	configureSpades(t, db, "daily_login", `true`)
	configureDailyLoginSpades(t, db, 25, 35, 60)
	boundary := time.Date(2026, 9, 28, 0, 0, 0, 0, location)
	first, err := ClaimDailyLogin(db, id, boundary.Add(-time.Minute), DailyLoginConfig{Timezone: location})
	if err != nil || first.SpadesCredited != 25 {
		t.Fatalf("before reset: %+v, %v", first, err)
	}
	duplicate, err := ClaimDailyLogin(db, id, boundary.Add(-time.Second), DailyLoginConfig{Timezone: location})
	if err != nil || duplicate.NewlyClaimed || duplicate.SpadesCredited != 0 {
		t.Fatalf("duplicate: %+v, %v", duplicate, err)
	}
	second, err := ClaimDailyLogin(db, id, boundary, DailyLoginConfig{Timezone: location})
	if err != nil || !second.NewlyClaimed || second.SpadesCredited != 60 || second.Progress.CurrentStreak != 2 {
		t.Fatalf("at reset: %+v, %v", second, err)
	}
	balance, err := WalletBalance(db, id)
	if err != nil || balance != 85 {
		t.Fatalf("balance %d, %v", balance, err)
	}
}

func TestConcurrentDailyClaimsCreditOnce(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	configureSpades(t, db, "daily_login", `true`)
	configureDailyLoginSpades(t, db, 25, 5, 25)
	now := time.Date(2026, 9, 27, 12, 0, 0, 0, time.UTC)
	var wg sync.WaitGroup
	results := make(chan struct {
		claim DailyLoginResult
		err   error
	}, 10)
	for range 10 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			result, err := ClaimDailyLogin(db, id, now, DailyLoginConfig{Timezone: time.UTC})
			results <- struct {
				claim DailyLoginResult
				err   error
			}{result, err}
		}()
	}
	wg.Wait()
	close(results)
	newlyClaimed, totalCredited := 0, int64(0)
	for result := range results {
		if result.err != nil {
			t.Fatal(result.err)
		}
		if result.claim.NewlyClaimed {
			newlyClaimed++
		}
		totalCredited += result.claim.SpadesCredited
	}
	if newlyClaimed != 1 || totalCredited != 25 {
		t.Fatalf("new claims %d, credited %d", newlyClaimed, totalCredited)
	}
	var xpDelta int
	var spadesDelta int64
	if err := db.QueryRow(`SELECT xp_delta,spades_delta FROM daily_login_reward_events WHERE user_id=$1`, id).Scan(&xpDelta, &spadesDelta); err != nil || xpDelta != 10 || spadesDelta != 25 {
		t.Fatalf("concurrent history: XP %d Spades %d: %v", xpDelta, spadesDelta, err)
	}
	for _, table := range []string{"daily_login_reward_events", "wallet_transactions"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE user_id = $1`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Errorf("%s has %d rows, want 1", table, count)
		}
	}
}

func TestEventCheckInAwardsXPAndSpadesTogetherAndRollsBack(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	eventID := uuid.New()
	now := time.Now()
	if _, err := db.Exec(`INSERT INTO events (id, slug, name, starts_at, ends_at, enabled, reward_config) VALUES ($1,'shared-claim','Shared claim',$2,$3,TRUE,'{"daily_login":{"enabled":true,"xp_per_claim":100}}'::jsonb)`, eventID, now.Add(-time.Hour), now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO event_versions (event_id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,published_at) SELECT id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,NOW() FROM events WHERE id=$1`, eventID); err != nil {
		t.Fatal(err)
	}
	configureEventSpades(t, db, eventID, 40)
	if _, err := db.Exec(`CREATE FUNCTION reject_event_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ledger unavailable'; END $$; CREATE TRIGGER fail_event_ledger BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION reject_event_ledger()`); err != nil {
		t.Fatal(err)
	}
	if _, err := ClaimEventCheckIn(db, "shared-claim", id, now, time.UTC); err == nil {
		t.Fatal("claim succeeded despite ledger failure")
	}
	for _, table := range []string{"event_check_ins", "event_check_in_reward_events", "user_stats", "wallet_transactions"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE user_id=$1`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Fatalf("%s retained %d rows", table, count)
		}
	}
	if _, err := db.Exec(`DROP TRIGGER fail_event_ledger ON wallet_transactions`); err != nil {
		t.Fatal(err)
	}
	claim, err := ClaimEventCheckIn(db, "shared-claim", id, now, time.UTC)
	if err != nil || !claim.NewlyClaimed || claim.XPDelta != 100 || claim.SpadesCredited != 40 {
		t.Fatalf("shared claim %+v, %v", claim, err)
	}
	duplicate, err := ClaimEventCheckIn(db, "shared-claim", id, now, time.UTC)
	if err != nil || duplicate.NewlyClaimed || duplicate.XPDelta != 0 || duplicate.SpadesCredited != 0 {
		t.Fatalf("duplicate %+v, %v", duplicate, err)
	}
}
