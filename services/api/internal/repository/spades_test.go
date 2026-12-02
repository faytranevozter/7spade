package repository

import (
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
)

func TestZeroWelcomeAmountDoesNotBlockAuthentication(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	id := uuid.New()
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*spades_welcome_enabled").WillReturnRows(sqlmock.NewRows([]string{"enabled"}).AddRow(true))
	mock.ExpectQuery("SELECT .*spades_welcome_amount").WillReturnRows(sqlmock.NewRows([]string{"amount"}).AddRow(0))
	mock.ExpectExec("INSERT INTO user_wallets").WithArgs(id).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery("SELECT balance FROM user_wallets").WithArgs(id).WillReturnRows(sqlmock.NewRows([]string{"balance"}).AddRow(0))
	mock.ExpectQuery("SELECT amount FROM wallet_transactions").WithArgs(id, "welcome").WillReturnRows(sqlmock.NewRows([]string{"amount"}))
	mock.ExpectExec("INSERT INTO wallet_transactions").WithArgs(sqlmock.AnyArg(), id, int64(0), int64(0), "welcome", "welcome", "welcome").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	credited, balance, err := ClaimWelcomeSpades(db, id)
	if err != nil || credited != 0 || balance != 0 {
		t.Fatalf("zero welcome amount blocked authentication: credited=%d balance=%d err=%v", credited, balance, err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestDisabledWelcomeSkipsGrantWithoutLedger(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*spades_welcome_enabled").WillReturnRows(sqlmock.NewRows([]string{"enabled"}).AddRow(false))
	mock.ExpectRollback()
	credited, _, err := ClaimWelcomeSpades(db, uuid.New())
	if err != nil || credited != 0 {
		t.Fatalf("disabled welcome: credited=%d err=%v", credited, err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestInvalidWelcomeAmountFailsBeforeGrant(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*spades_welcome_enabled").WillReturnRows(sqlmock.NewRows([]string{"enabled"}).AddRow(true))
	mock.ExpectQuery("SELECT .*spades_welcome_amount").WillReturnRows(sqlmock.NewRows([]string{"amount"}).AddRow(-1))
	mock.ExpectRollback()
	if _, _, err := ClaimWelcomeSpades(db, uuid.New()); err == nil {
		t.Fatal("negative welcome amount silently succeeded")
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestCreditSpadesRecordsBalanceAndLedgerInTransaction(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	id := uuid.New()
	mock.ExpectBegin()
	mock.ExpectExec("INSERT INTO user_wallets").WithArgs(id).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery("SELECT balance FROM user_wallets").WithArgs(id).WillReturnRows(sqlmock.NewRows([]string{"balance"}).AddRow(100))
	mock.ExpectQuery("SELECT amount FROM wallet_transactions").WithArgs(id, "welcome").WillReturnRows(sqlmock.NewRows([]string{"amount"}))
	mock.ExpectExec("UPDATE user_wallets").WithArgs(int64(125), id).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec("INSERT INTO wallet_transactions").WithArgs(sqlmock.AnyArg(), id, int64(25), int64(125), "welcome", "welcome", "welcome").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	credited, balance, err := CreditSpades(tx, id, "welcome", "welcome", "welcome", 25)
	if err != nil {
		t.Fatal(err)
	}
	if credited != 25 || balance != 125 {
		t.Fatalf("credited %d, balance %d", credited, balance)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestCreditSpadesDuplicateDoesNotWriteLedger(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	id := uuid.New()
	mock.ExpectBegin()
	mock.ExpectExec("INSERT INTO user_wallets").WithArgs(id).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery("SELECT balance FROM user_wallets").WithArgs(id).WillReturnRows(sqlmock.NewRows([]string{"balance"}).AddRow(25))
	mock.ExpectQuery("SELECT amount FROM wallet_transactions").WithArgs(id, "welcome").WillReturnRows(sqlmock.NewRows([]string{"amount"}).AddRow(25))
	mock.ExpectCommit()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	credited, balance, err := CreditSpades(tx, id, "welcome", "welcome", "welcome", 50)
	if err != nil {
		t.Fatal(err)
	}
	if credited != 0 || balance != 25 {
		t.Fatalf("duplicate credited %d, balance %d", credited, balance)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestDailyLoginSpadesMirrorsXPFormulaWithCap(t *testing.T) {
	for _, tc := range []struct {
		day             int
		base, step, max int64
		want            int64
	}{
		{1, 10, 5, 50, 10},
		{2, 10, 5, 50, 15},
		{9, 10, 5, 50, 50},
		{100, 10, 5, 50, 50},
		{1, 0, 5, 50, 0},
		{1, 10, 0, 50, 0},
		{0, 10, 5, 50, 0},
	} {
		if got := DailyLoginSpades(tc.day, tc.base, tc.step, tc.max); got != tc.want {
			t.Errorf("day %d base %d step %d max %d: got %d, want %d", tc.day, tc.base, tc.step, tc.max, got, tc.want)
		}
	}
}

func TestLoadDailyLoginSpadesConfigReadsScalarSettings(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mock.ExpectQuery("SELECT.*daily_login_spades_base").WillReturnRows(sqlmock.NewRows([]string{"base", "step", "max"}).AddRow(10, 5, 50))
	base, step, max, err := loadDailyLoginSpadesConfig(db)
	if err != nil {
		t.Fatal(err)
	}
	if base != 10 || step != 5 || max != 50 {
		t.Errorf("got base=%d step=%d max=%d", base, step, max)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}

func TestLoadDailyLoginSpadesConfigRejectsOutOfRangeValues(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mock.ExpectQuery("SELECT.*daily_login_spades_base").WillReturnRows(sqlmock.NewRows([]string{"base", "step", "max"}).AddRow(-1, 5, 50))
	if _, _, _, err := loadDailyLoginSpadesConfig(db); err == nil {
		t.Fatal("negative base accepted")
	}
}
