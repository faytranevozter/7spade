package repository

import (
	"testing"
	"time"
)

func TestDailyLoginRewardEventRecordsActualDeltas(t *testing.T) {
	for _, amount := range []int64{0, 25} {
		t.Run(time.Duration(amount).String(), func(t *testing.T) {
			db := openSkinRuleIntegrationDB(t)
			id := spadesTestUser(t, db, time.Now())
			configureSpades(t, db, "daily_login", `true`)
			configureDailyLoginSpades(t, db, amount, 5, 100)
			now := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
			claim, err := ClaimDailyLogin(db, id, now, DailyLoginConfig{Timezone: time.UTC})
			if err != nil {
				t.Fatal(err)
			}
			var spades int64
			var xp, streak int
			if err := db.QueryRow(`SELECT xp_delta,spades_delta,streak_day FROM daily_login_reward_events WHERE user_id=$1 AND claim_date='2026-10-05'`, id).Scan(&xp, &spades, &streak); err != nil {
				t.Fatal(err)
			}
			if xp != claim.XPDelta || spades != claim.SpadesCredited || spades != amount || streak != 1 {
				t.Fatalf("history differs from claim: %+v; history %d %d %d", claim, xp, spades, streak)
			}
			retry, err := ClaimDailyLogin(db, id, now, DailyLoginConfig{Timezone: time.UTC})
			if err != nil || retry.NewlyClaimed || retry.XPDelta != 0 || retry.SpadesCredited != 0 {
				t.Fatalf("retry: %+v %v", retry, err)
			}
			var count int
			if err := db.QueryRow(`SELECT COUNT(*) FROM daily_login_reward_events WHERE user_id=$1`, id).Scan(&count); err != nil || count != 1 {
				t.Fatalf("history count %d: %v", count, err)
			}
		})
	}
}

func TestDailyLoginRewardHistoryUsesCreditNotPreview(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	id := spadesTestUser(t, db, time.Now())
	configureSpades(t, db, "daily_login", `true`)
	configureDailyLoginSpades(t, db, 25, 5, 100)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := CreditSpades(tx, id, "daily_login:2026-10-05", "daily_login", "2026-10-05", 0); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	claim, err := ClaimDailyLogin(db, id, time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC), DailyLoginConfig{Timezone: time.UTC})
	if err != nil || claim.SpadesAvailable != 25 || claim.SpadesCredited != 0 {
		t.Fatalf("claim %+v: %v", claim, err)
	}
	var delta int64
	if err := db.QueryRow(`SELECT spades_delta FROM daily_login_reward_events WHERE user_id=$1`, id).Scan(&delta); err != nil || delta != 0 {
		t.Fatalf("delta %d: %v", delta, err)
	}
}

func TestDailyLoginInsertFailuresRollbackAllRewards(t *testing.T) {
	for _, table := range []string{"wallet_transactions", "daily_login_reward_events"} {
		t.Run(table, func(t *testing.T) {
			db := openSkinRuleIntegrationDB(t)
			id := spadesTestUser(t, db, time.Now())
			configureSpades(t, db, "daily_login", `true`)
			configureDailyLoginSpades(t, db, 25, 5, 100)
			_, skin := insertSkinRuleTestRule(t, db, "daily rollback", false)
			if _, err := db.Exec(`UPDATE skin_unlock_rules SET rule_type='login_streak',login_streak_days=1 WHERE skin_id=$1`, skin); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`CREATE FUNCTION reject_daily_reward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced insert failure'; END $$; CREATE TRIGGER reject_daily_reward BEFORE INSERT ON ` + table + ` FOR EACH ROW EXECUTE FUNCTION reject_daily_reward()`); err != nil {
				t.Fatal(err)
			}
			now := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
			if _, err := ClaimDailyLogin(db, id, now, DailyLoginConfig{Timezone: time.UTC}); err == nil {
				t.Fatal("claim succeeded despite insert failure")
			}
			for _, affected := range []string{"user_login_progress", "user_stats", "user_wallets", "wallet_transactions", "daily_login_reward_events"} {
				var count int
				if err := db.QueryRow(`SELECT COUNT(*) FROM `+affected+` WHERE user_id=$1`, id).Scan(&count); err != nil {
					t.Fatal(err)
				}
				if count != 0 {
					t.Fatalf("%s retained %d rows", affected, count)
				}
			}
			var granted int
			if err := db.QueryRow(`SELECT COUNT(*) FROM user_skins WHERE user_id=$1 AND skin_id=$2`, id, skin).Scan(&granted); err != nil || granted != 0 {
				t.Fatalf("claim skin retained after rollback: %d %v", granted, err)
			}
			if _, err := db.Exec(`DROP TRIGGER reject_daily_reward ON ` + table); err != nil {
				t.Fatal(err)
			}
			claim, err := ClaimDailyLogin(db, id, now, DailyLoginConfig{Timezone: time.UTC})
			if err != nil || !claim.NewlyClaimed || claim.SpadesCredited != 25 || len(claim.SkinGrants) == 0 {
				t.Fatalf("retry %+v: %v", claim, err)
			}
		})
	}
}
