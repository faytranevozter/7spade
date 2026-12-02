package repository

import (
	"database/sql"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func insertRewardTestEvent(t *testing.T, db *sql.DB, now time.Time, amount int64) (uuid.UUID, string) {
	t.Helper()
	id := uuid.New()
	slug := "reward-" + id.String()
	config := fmt.Sprintf(`{"daily_login":{"enabled":true,"xp_per_claim":100,"spades_per_claim":%d}}`, amount)
	if _, err := db.Exec(`INSERT INTO events(id,slug,name,starts_at,ends_at,enabled,reward_config) VALUES($1,$2,'Reward test',$3,$4,true,$5::jsonb)`, id, slug, now.Add(-48*time.Hour), now.Add(48*time.Hour), config); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO event_versions(event_id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,published_at) SELECT id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,NOW() FROM events WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	return id, slug
}

func TestEventRewardHistoryRecordsActualDeltas(t *testing.T) {
	for _, amount := range []int64{0, 40} {
		t.Run(fmt.Sprint(amount), func(t *testing.T) {
			db := openSkinRuleIntegrationDB(t)
			now := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
			id, slug := insertRewardTestEvent(t, db, now, amount)
			user := spadesTestUser(t, db, now)
			claim, err := ClaimEventCheckIn(db, slug, user, now, time.UTC)
			if err != nil || !claim.NewlyClaimed {
				t.Fatalf("claim %+v: %v", claim, err)
			}
			var xp, revision int
			var spades int64
			if err := db.QueryRow(`SELECT xp_delta,spades_delta,event_revision FROM event_check_in_reward_events WHERE event_id=$1 AND user_id=$2 AND claim_date='2026-10-05'`, id, user).Scan(&xp, &spades, &revision); err != nil {
				t.Fatal(err)
			}
			if xp != 100 || xp != claim.XPDelta || spades != amount || spades != claim.SpadesCredited || revision != 1 {
				t.Fatalf("history %d %d revision %d", xp, spades, revision)
			}
			retry, err := ClaimEventCheckIn(db, slug, user, now, time.UTC)
			if err != nil || retry.NewlyClaimed || retry.XPDelta != 0 || retry.SpadesCredited != 0 {
				t.Fatalf("retry %+v: %v", retry, err)
			}
			var count int
			if err := db.QueryRow(`SELECT COUNT(*) FROM event_check_in_reward_events WHERE user_id=$1`, user).Scan(&count); err != nil || count != 1 {
				t.Fatalf("history count %d: %v", count, err)
			}
		})
	}
}

func TestEventRewardHistoryUsesCreditNotConfiguredAmount(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	now := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
	id, slug := insertRewardTestEvent(t, db, now, 40)
	user := spadesTestUser(t, db, now)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	source := id.String() + ":daily_login:2026-10-05"
	if _, _, err := CreditSpades(tx, user, "event:"+source, "event", source, 0); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	claim, err := ClaimEventCheckIn(db, slug, user, now, time.UTC)
	if err != nil || claim.SpadesCredited != 0 {
		t.Fatalf("claim %+v: %v", claim, err)
	}
	var delta int64
	if err := db.QueryRow(`SELECT spades_delta FROM event_check_in_reward_events WHERE user_id=$1`, user).Scan(&delta); err != nil || delta != 0 {
		t.Fatalf("delta %d: %v", delta, err)
	}
}

func TestConcurrentEventClaimsRecordRewardsOnce(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	now := time.Date(2026, 10, 5, 12, 0, 0, 0, time.UTC)
	_, slug := insertRewardTestEvent(t, db, now, 40)
	user := spadesTestUser(t, db, now)
	var wg sync.WaitGroup
	type outcome struct {
		claim EventClaimResult
		err   error
	}
	results := make(chan outcome, 10)
	for range 10 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			claim, err := ClaimEventCheckIn(db, slug, user, now, time.UTC)
			results <- outcome{claim, err}
		}()
	}
	wg.Wait()
	close(results)
	var xp, newClaims int
	var spades int64
	for result := range results {
		if result.err != nil {
			t.Fatal(result.err)
		}
		xp += result.claim.XPDelta
		spades += result.claim.SpadesCredited
		if result.claim.NewlyClaimed {
			newClaims++
		}
	}
	if newClaims != 1 || xp != 100 || spades != 40 {
		t.Fatalf("claims %d XP %d Spades %d", newClaims, xp, spades)
	}
	for _, table := range []string{"event_check_ins", "event_check_in_reward_events", "wallet_transactions"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE user_id=$1`, user).Scan(&count); err != nil || count != 1 {
			t.Fatalf("%s count %d: %v", table, count, err)
		}
	}
}

func TestEventRewardInsertFailuresRollbackAllEffects(t *testing.T) {
	for _, table := range []string{"wallet_transactions", "event_check_in_reward_events"} {
		t.Run(table, func(t *testing.T) {
			db := openSkinRuleIntegrationDB(t)
			now := time.Now()
			id, slug := insertRewardTestEvent(t, db, now, 40)
			user := spadesTestUser(t, db, now)
			_, skin := insertSkinRuleTestRule(t, db, "Event rollback", false)
			if _, err := db.Exec(`UPDATE skin_unlock_rules SET rule_type='event_check_in_count',event_id=$1,event_revision=1,event_check_in_count=1 WHERE skin_id=$2`, id, skin); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`CREATE FUNCTION reject_event_reward() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced insert failure'; END $$; CREATE TRIGGER reject_event_reward BEFORE INSERT ON ` + table + ` FOR EACH ROW EXECUTE FUNCTION reject_event_reward()`); err != nil {
				t.Fatal(err)
			}
			if _, err := ClaimEventCheckIn(db, slug, user, now, time.UTC); err == nil {
				t.Fatal("claim succeeded despite failure")
			}
			for _, affected := range []string{"event_check_ins", "event_check_in_reward_events", "user_stats", "user_wallets", "wallet_transactions"} {
				var count int
				if err := db.QueryRow(`SELECT COUNT(*) FROM `+affected+` WHERE user_id=$1`, user).Scan(&count); err != nil || count != 0 {
					t.Fatalf("%s retained %d: %v", affected, count, err)
				}
			}
			var count int
			if err := db.QueryRow(`SELECT COUNT(*) FROM user_skins WHERE user_id=$1 AND skin_id=$2`, user, skin).Scan(&count); err != nil || count != 0 {
				t.Fatalf("claim skin retained %d: %v", count, err)
			}
			if _, err := db.Exec(`DROP TRIGGER reject_event_reward ON ` + table); err != nil {
				t.Fatal(err)
			}
			claim, err := ClaimEventCheckIn(db, slug, user, now, time.UTC)
			if err != nil || !claim.NewlyClaimed || claim.SpadesCredited != 40 || len(claim.SkinGrants) == 0 {
				t.Fatalf("retry %+v: %v", claim, err)
			}
		})
	}
}

func TestEventRewardHistoryPreservesRevisionAndLocalDay(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	location, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatal(err)
	}
	boundary := time.Date(2026, 10, 6, 0, 0, 0, 0, location)
	id, slug := insertRewardTestEvent(t, db, boundary, 40)
	user := spadesTestUser(t, db, time.Now())
	if _, err := ClaimEventCheckIn(db, slug, user, boundary.Add(-time.Minute), location); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO event_versions(event_id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,published_at) SELECT id,2,slug,name,summary,description,starts_at,ends_at,reward_config,NOW() FROM events WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE events SET revision=2 WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	retry, err := ClaimEventCheckIn(db, slug, user, boundary.Add(-time.Second), location)
	if err != nil || retry.NewlyClaimed {
		t.Fatalf("revision reopened day: %+v %v", retry, err)
	}
	if _, err := ClaimEventCheckIn(db, slug, user, boundary, location); err != nil {
		t.Fatal(err)
	}
	for day, revision := range map[string]int{"2026-10-05": 1, "2026-10-06": 2} {
		var got int
		if err := db.QueryRow(`SELECT event_revision FROM event_check_in_reward_events WHERE event_id=$1 AND user_id=$2 AND claim_date=$3`, id, user, day).Scan(&got); err != nil || got != revision {
			t.Fatalf("day %s revision %d: %v", day, got, err)
		}
	}
}
