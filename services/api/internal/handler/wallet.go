package handler

import (
	"database/sql"
	"log"
	"net/http"
	"strconv"

	"github.com/faytranevozter/7spade/services/api/internal/repository"
	"github.com/gin-gonic/gin"
)

type WalletHandler struct{ DB *sql.DB }

func (h WalletHandler) Balance(c *gin.Context) {
	id, ok := registeredUserID(c)
	if !ok {
		return
	}
	balance, err := repository.WalletBalance(h.DB, id)
	if err != nil {
		log.Printf("wallet balance: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to load wallet")
		return
	}
	c.JSON(http.StatusOK, gin.H{"currency": "spades", "balance": strconv.FormatInt(balance, 10)})
}

func (h WalletHandler) History(c *gin.Context) {
	id, ok := registeredUserID(c)
	if !ok {
		return
	}
	page, perPage := positiveQueryInt(c, "page", 1), positiveQueryInt(c, "per_page", 20)
	if perPage > 50 {
		perPage = 50
	}
	items, total, err := repository.WalletHistory(h.DB, id, page, perPage)
	if err != nil {
		log.Printf("wallet history: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to load wallet history")
		return
	}
	c.JSON(http.StatusOK, gin.H{"transactions": items, "total": total, "page": page})
}
