package handler

import "github.com/DATA-DOG/go-sqlmock"

func expectDisabledWelcome(mock sqlmock.Sqlmock) {
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*spades_welcome_enabled").WillReturnRows(sqlmock.NewRows([]string{"enabled"}).AddRow(false))
	mock.ExpectRollback()
}
