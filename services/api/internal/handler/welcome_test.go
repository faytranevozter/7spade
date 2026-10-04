package handler

import "github.com/DATA-DOG/go-sqlmock"

func expectDisabledWelcome(mock sqlmock.Sqlmock) {
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*spades_welcome_amount").WillReturnRows(sqlmock.NewRows([]string{"amount"}).AddRow(0))
	mock.ExpectExec("INSERT INTO user_wallets").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery("SELECT balance FROM user_wallets").WillReturnRows(sqlmock.NewRows([]string{"balance"}).AddRow(0))
	mock.ExpectQuery("SELECT amount FROM wallet_transactions").WillReturnRows(sqlmock.NewRows([]string{"amount"}))
	mock.ExpectExec("INSERT INTO wallet_transactions").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
}
