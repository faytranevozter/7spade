package database

import (
	"github.com/google/uuid"
	"testing"
	"time"
)

func TestSpadesMigrationPreservesDailyLoginHistory(t *testing.T) {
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
	id := uuid.New()
	if _, err := db.Exec(`INSERT INTO users(id,email,password_hash,display_name,username) VALUES($1,$2,'hash','History','history_test')`, id, id.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	stamp := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	if _, err := db.Exec(`INSERT INTO daily_login_xp_events(user_id,claim_date,streak_day,xp_before,xp_after,xp_delta,created_at) VALUES($1,'2026-01-01',3,100,120,20,$2)`, id, stamp); err != nil {
		t.Fatal(err)
	}
	if err := runMigrations(db); err != nil {
		t.Fatal(err)
	}
	var spades int64
	var streak, xp int
	var created time.Time
	if err := db.QueryRow(`SELECT streak_day,xp_delta,spades_delta,created_at FROM daily_login_reward_events WHERE user_id=$1 AND claim_date='2026-01-01'`, id).Scan(&streak, &xp, &spades, &created); err != nil {
		t.Fatal(err)
	}
	if streak != 3 || xp != 20 || spades != 0 || !created.Equal(stamp) {
		t.Fatalf("historical row changed: %d %d %d %v", streak, xp, spades, created)
	}
	var removedColumns int
	if err := db.QueryRow(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='daily_login_reward_events' AND column_name IN ('xp_before','xp_after')`).Scan(&removedColumns); err != nil || removedColumns != 0 {
		t.Fatalf("removed column count %d: %v", removedColumns, err)
	}
	if _, err := db.Exec(`INSERT INTO daily_login_reward_events(user_id,claim_date,streak_day,xp_delta) VALUES($1,'2026-01-01',3,20)`, id); err == nil {
		t.Fatal("duplicate history allowed")
	}
	for _, table := range []string{"wallet_transactions", "user_wallets"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("migration backfilled %s: %d %v", table, count, err)
		}
	}
}
