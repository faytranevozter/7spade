package database

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSpadesMigrationPreservesEventRewardHistory(t *testing.T) {
	_, db := openMigrationIntegrationDB(t)
	if _, err := db.Exec(`CREATE TABLE schema_migrations(version TEXT PRIMARY KEY,applied_at TIMESTAMP NOT NULL DEFAULT NOW())`); err != nil {
		t.Fatal(err)
	}
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.IsDir() || entry.Name() >= "052_spades_currency.sql" {
			continue
		}
		content, err := migrationFiles.ReadFile("migrations/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(string(content)); err != nil {
			t.Fatalf("%s: %v", entry.Name(), err)
		}
		if _, err := db.Exec(`INSERT INTO schema_migrations(version) VALUES($1)`, entry.Name()); err != nil {
			t.Fatal(err)
		}
	}
	user, event := uuid.New(), uuid.New()
	if _, err := db.Exec(`INSERT INTO users(id,email,password_hash,display_name,username) VALUES($1,$2,'hash','History','event_history')`, user, user.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO events(id,slug,name,starts_at,ends_at) VALUES($1,'history','History',NOW(),NOW()+INTERVAL '1 day')`, event); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO event_versions(event_id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,published_at) SELECT id,revision,slug,name,summary,description,starts_at,ends_at,reward_config,NOW() FROM events WHERE id=$1`, event); err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	if _, err := db.Exec(`INSERT INTO event_check_in_xp_events(event_id,event_revision,user_id,claim_date,xp_before,xp_after,xp_delta,created_at) VALUES($1,1,$2,'2026-01-01',100,120,20,$3)`, event, user, stamp); err != nil {
		t.Fatal(err)
	}
	if err := runMigrations(db); err != nil {
		t.Fatal(err)
	}
	var xp, revision int
	var spades int64
	var created time.Time
	if err := db.QueryRow(`SELECT event_revision,xp_delta,spades_delta,created_at FROM event_check_in_reward_events WHERE event_id=$1 AND user_id=$2 AND claim_date='2026-01-01'`, event, user).Scan(&revision, &xp, &spades, &created); err != nil {
		t.Fatal(err)
	}
	if revision != 1 || xp != 20 || spades != 0 || !created.Equal(stamp) {
		t.Fatalf("historical values changed: %d %d %d %v", revision, xp, spades, created)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='event_check_in_reward_events' AND column_name IN ('xp_before','xp_after')`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("removed columns %d: %v", count, err)
	}
	if _, err := db.Exec(`INSERT INTO event_check_in_reward_events(event_id,event_revision,user_id,claim_date,xp_delta) VALUES($1,1,$2,'2026-01-01',20)`, event, user); err == nil {
		t.Fatal("duplicate history allowed")
	}
	if _, err := db.Exec(`INSERT INTO event_check_in_reward_events(event_id,event_revision,user_id,claim_date,xp_delta) VALUES($1,99,$2,'2026-01-02',20)`, event, user); err == nil {
		t.Fatal("invalid revision allowed")
	}
	if _, err := db.Exec(`INSERT INTO event_check_in_reward_events(event_id,event_revision,user_id,claim_date,xp_delta) VALUES($1,1,$2,'2026-01-02',0)`, event, user); err == nil {
		t.Fatal("nonpositive XP allowed")
	}
	var indexExists bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND tablename='event_check_in_reward_events' AND indexname='event_check_in_xp_events_user_created_idx')`).Scan(&indexExists); err != nil || !indexExists {
		t.Fatalf("history index missing: %v", err)
	}
	for _, table := range []string{"wallet_transactions", "user_wallets"} {
		if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("migration backfilled %s: %d %v", table, count, err)
		}
	}
}
