package repository

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestEventSkinDiscoveryAcrossLifecycleWindows(t *testing.T) {
	db := openSkinRuleIntegrationDB(t)
	for _, state := range []string{"upcoming", "active", "ended", "draft", "scheduled", "archived"} {
		t.Run(state, func(t *testing.T) {
			eventID, skinID := uuid.New(), uuid.New()
			start := time.Now().Add(-time.Hour)
			if state == "upcoming" {
				start = time.Now().Add(time.Hour)
			}
			if state == "ended" {
				start = time.Now().Add(-3 * time.Hour)
			}
			end := start.Add(2 * time.Hour)
			published := state == "upcoming" || state == "active" || state == "ended"
			lifecycle := state
			if published {
				lifecycle = "published"
			}
			if _, err := db.Exec(`INSERT INTO events(id,slug,name,summary,description,starts_at,ends_at,enabled,lifecycle_state) VALUES($1,$2,'Discovery','','',$3,$4,$5,$6)`, eventID, eventID.String(), start, end, published, lifecycle); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO skins(id,skin_type,name,description,asset_key,enabled,catalog_visible) VALUES($1,'profile_background','Discovery','','test.png',TRUE,TRUE)`, skinID); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO skin_unlock_rules(id,skin_id,name,rule_type,event_id,event_check_in_count,enabled) VALUES($1,$2,'Attendance','event_check_in_count',$3,7,TRUE)`, uuid.New(), skinID, eventID); err != nil {
				t.Fatal(err)
			}
			catalog, err := GetSkinCatalog(db)
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, skin := range catalog {
				if skin.ID == skinID.String() {
					found = true
					if len(skin.UnlockRules) != 1 || skin.UnlockRules[0].Event == nil {
						t.Fatal("missing event requirement")
					}
				}
			}
			if found != published {
				t.Fatalf("catalog visible=%v, want %v", found, published)
			}
			if published {
				detail, err := GetEventDetail(db, eventID.String(), nil, time.Now(), time.UTC)
				if err != nil {
					t.Fatal(err)
				}
				if detail == nil || len(detail.SkinRewards) != 1 {
					t.Fatal("published event reward missing")
				}
				if state != "active" {
					_, err := ClaimEventCheckIn(db, eventID.String(), uuid.New(), time.Now(), time.UTC)
					if err != ErrEventNotActive {
						t.Fatalf("nonactive claim error=%v", err)
					}
				}
			}
		})
	}
}
