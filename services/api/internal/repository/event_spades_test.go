package repository

import (
	"github.com/DATA-DOG/go-sqlmock"
	"testing"
)

func TestEventSpadesUsesAmountOnly(t *testing.T) {
	for _, amount := range []any{nil, int64(0), int64(40), int64(-1)} {
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatal(err)
		}
		mock.ExpectQuery("SELECT.*FROM events").WithArgs("event-id").WillReturnRows(sqlmock.NewRows([]string{"amount"}).AddRow(amount))
		got, err := loadEventSpades(db, "event-id")
		if amount == int64(-1) {
			if err == nil {
				t.Fatal("negative amount accepted")
			}
		} else {
			want := int64(0)
			if amount != nil {
				want = amount.(int64)
			}
			if err != nil || got != want {
				t.Fatalf("amount %v: got %d, %v", amount, got, err)
			}
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatal(err)
		}
		db.Close()
	}
}
