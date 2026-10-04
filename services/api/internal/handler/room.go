package handler

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/faytranevozter/7spade/services/api/internal/auth"
	"github.com/faytranevozter/7spade/services/api/internal/cache"
	"github.com/faytranevozter/7spade/services/api/internal/middleware"
	"github.com/faytranevozter/7spade/services/api/internal/repository"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type RoomHandler struct {
	DB             *sql.DB
	Redis          *cache.RedisClient
	FeatureEnabled func(*sql.DB, string) (bool, error)
	// QuickPlayCooldown is the minimum gap between quick-play attempts per user.
	// Zero falls back to the default 3s cooldown.
	QuickPlayCooldown time.Duration
}

type createRoomRequest struct {
	Name             string      `json:"name"`
	Visibility       string      `json:"visibility"`
	TurnTimerSeconds int         `json:"turn_timer_seconds"`
	BotDifficulty    string      `json:"bot_difficulty"`
	PracticeMode     bool        `json:"practice_mode"`
	MinElo           *int        `json:"min_elo"`
	MaxElo           *int        `json:"max_elo"`
	GameMode         string      `json:"game_mode"`
	MaxPlayers       int         `json:"max_players"`
	DeckCount        int         `json:"deck_count"`
	ScoringMode      string      `json:"scoring_mode"`
	CustomScores     map[int]int `json:"custom_scores,omitempty"`
	TeamMode         string      `json:"team_mode"`
}

type roomResponse struct {
	ID               string      `json:"id"`
	InviteCode       string      `json:"invite_code"`
	Name             string      `json:"name"`
	Visibility       string      `json:"visibility"`
	TurnTimerSeconds int         `json:"turn_timer_seconds"`
	BotDifficulty    string      `json:"bot_difficulty"`
	PracticeMode     bool        `json:"practice_mode"`
	MinElo           *int        `json:"min_elo"`
	MaxElo           *int        `json:"max_elo"`
	GameMode         string      `json:"game_mode"`
	MaxPlayers       int         `json:"max_players"`
	DeckCount        int         `json:"deck_count"`
	ScoringMode      string      `json:"scoring_mode"`
	CustomScores     map[int]int `json:"custom_scores,omitempty"`
	TeamMode         string      `json:"team_mode"`
	Status           string      `json:"status"`
	PlayerCount      int         `json:"player_count"`
}

type joinRoomResponse struct {
	ID          string `json:"id"`
	InviteCode  string `json:"invite_code"`
	Status      string `json:"status"`
	PlayerCount int    `json:"player_count"`
}

type quickPlayRequest struct {
	Ranked bool `json:"ranked"`
}

// activeRoomResponse mirrors repository.ActiveRoom for JSON responses (the
// /rooms/mine endpoint and the structured 409 when a player is already in a
// game).
type activeRoomResponse struct {
	ID           string `json:"id"`
	InviteCode   string `json:"invite_code"`
	Status       string `json:"status"`
	PracticeMode bool   `json:"practice_mode"`
}

func toActiveRoomResponse(room repository.ActiveRoom) activeRoomResponse {
	return activeRoomResponse{ID: room.ID.String(), InviteCode: room.InviteCode, Status: room.Status, PracticeMode: room.PracticeMode}
}

// respondInAnotherRoom writes the 409 body for a player who is already in an
// active game, including that room so the client can offer to return to it.
func respondInAnotherRoom(c *gin.Context, room repository.ActiveRoom) {
	c.JSON(http.StatusConflict, gin.H{
		"error":       "You're already in another game",
		"active_room": toActiveRoomResponse(room),
	})
}

var validTurnTimers = map[int]bool{30: true, 60: true, 90: true, 120: true}
var validBotDifficulties = map[string]bool{"easy": true, "medium": true, "hard": true}

const defaultQuickPlayCooldown = 3 * time.Second

func (h RoomHandler) quickPlayCooldown() time.Duration {
	if h.QuickPlayCooldown > 0 {
		return h.QuickPlayCooldown
	}
	return defaultQuickPlayCooldown
}

func (h RoomHandler) Create(c *gin.Context) {
	if !requireFeatureEnabled(c, h.DB, h.FeatureEnabled, repository.SettingRoomCreation, "Room creation is temporarily unavailable") {
		return
	}
	claims, ok := middleware.ClaimsFromContext(c)
	if !ok {
		JSONError(c, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req createRoomRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid request body")
		return
	}
	// Optional room name: trim, cap length, and let an empty value fall back to
	// the server-assigned "Room #<n>" default.
	name := strings.TrimSpace(req.Name)
	if utf8.RuneCountInString(name) > 60 {
		JSONError(c, http.StatusBadRequest, "Room name must be 60 characters or fewer")
		return
	}
	visibility := strings.ToLower(strings.TrimSpace(req.Visibility))
	// Practice rooms are always private solo-vs-bots games; force private and
	// allow the client to omit visibility entirely.
	if req.PracticeMode {
		visibility = "private"
	}
	if visibility != "public" && visibility != "private" {
		JSONError(c, http.StatusBadRequest, "Visibility must be 'public' or 'private'")
		return
	}
	if !validTurnTimers[req.TurnTimerSeconds] {
		if req.TurnTimerSeconds == 0 {
			if err := repository.ApplicationSetting(h.DB, "default_turn_timer_seconds", &req.TurnTimerSeconds); err != nil {
				req.TurnTimerSeconds = 60
			}
		}
	}
	if !validTurnTimers[req.TurnTimerSeconds] {
		JSONError(c, http.StatusBadRequest, "Turn timer must be 30, 60, 90, or 120 seconds")
		return
	}
	botDifficulty := strings.ToLower(strings.TrimSpace(req.BotDifficulty))
	if botDifficulty == "" {
		botDifficulty = "medium"
	}
	if !validBotDifficulties[botDifficulty] {
		JSONError(c, http.StatusBadRequest, "Bot difficulty must be 'easy', 'medium', or 'hard'")
		return
	}
	gameMode := strings.ToLower(strings.TrimSpace(req.GameMode))
	if gameMode == "" {
		gameMode = "classic"
	}
	if gameMode != "classic" && gameMode != "custom" {
		JSONError(c, http.StatusBadRequest, "Game mode must be 'classic' or 'custom'")
		return
	}
	maxPlayers := req.MaxPlayers
	if maxPlayers == 0 {
		maxPlayers = 4
	}
	if maxPlayers < 2 || maxPlayers > 8 {
		JSONError(c, http.StatusBadRequest, "Max players must be between 2 and 8")
		return
	}
	deckCount := req.DeckCount
	if deckCount == 0 {
		deckCount = 1
	}
	if deckCount < 1 || deckCount > 2 {
		JSONError(c, http.StatusBadRequest, "Deck count must be 1 or 2")
		return
	}
	scoringMode := strings.ToLower(strings.TrimSpace(req.ScoringMode))
	if scoringMode == "" {
		scoringMode = "rank_value"
	}
	if scoringMode != "rank_value" && scoringMode != "flat" && scoringMode != "custom" {
		JSONError(c, http.StatusBadRequest, "Scoring mode must be 'rank_value', 'flat', or 'custom'")
		return
	}
	customScores := req.CustomScores
	if scoringMode == "custom" {
		if len(customScores) == 0 {
			JSONError(c, http.StatusBadRequest, "Custom scoring requires at least one custom score")
			return
		}
		for rank, score := range customScores {
			if rank < 2 || rank > 14 {
				JSONError(c, http.StatusBadRequest, "Custom score ranks must be between 2 and 14")
				return
			}
			if score < 1 || score > 100 {
				JSONError(c, http.StatusBadRequest, "Custom score values must be between 1 and 100")
				return
			}
		}
	} else {
		customScores = nil
	}
	teamMode := strings.ToLower(strings.TrimSpace(req.TeamMode))
	if teamMode == "" {
		teamMode = "ffa"
	}
	if teamMode != "ffa" && teamMode != "2v2" {
		JSONError(c, http.StatusBadRequest, "Team mode must be 'ffa' or '2v2'")
		return
	}
	if teamMode == "2v2" && maxPlayers != 4 && maxPlayers != 6 {
		JSONError(c, http.StatusBadRequest, "2v2 team mode requires 4 or 6 players")
		return
	}
	minElo, maxElo, ok := validateEloRange(c, req.MinElo, req.MaxElo)
	if !ok {
		return
	}
	if req.PracticeMode {
		minElo = nil
		maxElo = nil
	}
	userID, err := uuid.Parse(claims.Sub)
	if err != nil {
		JSONError(c, http.StatusUnauthorized, "Invalid user identity")
		return
	}
	// One active game at a time: don't create a room the player can't join
	// because they're already committed to another active game.
	if active, err := repository.GetActiveRoomForUser(h.DB, userID); err != nil {
		log.Printf("rooms: check active room on create: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to create room")
		return
	} else if active != nil {
		respondInAnotherRoom(c, *active)
		return
	}
	// Resolve the creator's rating before any write so a lookup failure can't
	// leave an empty orphan room behind.
	rating, err := h.ratingForJoin(claims)
	if err != nil {
		log.Printf("rooms: load creator rating: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to create room")
		return
	}
	room, err := repository.CreateRoomWithConfigAndSeatCreator(h.DB, repository.CreateRoomParams{
		Name:             name,
		Visibility:       visibility,
		TurnTimerSeconds: req.TurnTimerSeconds,
		BotDifficulty:    botDifficulty,
		PracticeMode:     req.PracticeMode,
		MinElo:           minElo,
		MaxElo:           maxElo,
		GameMode:         gameMode,
		MaxPlayers:       maxPlayers,
		DeckCount:        deckCount,
		ScoringMode:      scoringMode,
		CustomScores:     customScores,
		TeamMode:         teamMode,
		CreatedBy:        userID,
	}, repository.JoinRoomPlayer{UserID: userID, DisplayName: claims.DisplayName, Rating: rating})
	if err != nil {
		log.Printf("rooms: create room: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to create room")
		return
	}
	c.JSON(http.StatusCreated, newRoomResponse(repository.RoomWithPlayerCount{Room: *room, PlayerCount: 1}))
}

func (h RoomHandler) ListPublic(c *gin.Context) {
	rooms, err := repository.GetPublicWaitingRooms(h.DB)
	if err != nil {
		log.Printf("rooms: list public: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to list rooms")
		return
	}
	responses := make([]roomResponse, 0, len(rooms))
	for _, room := range rooms {
		responses = append(responses, newRoomResponse(room))
	}
	c.JSON(http.StatusOK, responses)
}

// LiveGames is public: in-progress public rooms a spectator can watch. Returns
// the seated players' identities so the client can deep-link /watch/:roomId.
func (h RoomHandler) LiveGames(c *gin.Context) {
	games, err := repository.GetLiveGames(h.DB)
	if err != nil {
		log.Printf("rooms: list live games: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to list live games")
		return
	}
	c.JSON(http.StatusOK, gin.H{"games": games})
}

func (h RoomHandler) Join(c *gin.Context) {
	claims, ok := middleware.ClaimsFromContext(c)
	if !ok {
		JSONError(c, http.StatusUnauthorized, "Authentication required")
		return
	}
	code := strings.ToUpper(strings.TrimSpace(c.Param("code")))
	if code == "" {
		JSONError(c, http.StatusBadRequest, "Invite code is required")
		return
	}
	room, err := repository.GetRoomByInviteCode(h.DB, code)
	if err != nil {
		log.Printf("rooms: get by invite: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to load room")
		return
	}
	if room == nil {
		JSONError(c, http.StatusNotFound, "Room not found")
		return
	}
	userID, err := uuid.Parse(claims.Sub)
	if err != nil {
		JSONError(c, http.StatusUnauthorized, "Invalid user identity")
		return
	}
	rating, err := h.ratingForJoin(claims)
	if err != nil {
		log.Printf("rooms: load join rating: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to join room")
		return
	}
	newCount, err := repository.AddPlayerToRoom(h.DB, room.ID, repository.JoinRoomPlayer{UserID: userID, DisplayName: claims.DisplayName, Rating: rating})
	if err != nil {
		var inAnother repository.PlayerInAnotherRoomError
		if errors.As(err, &inAnother) {
			respondInAnotherRoom(c, inAnother.Room)
			return
		}
		status, msg := classifyJoinError(err)
		JSONError(c, status, msg)
		return
	}
	updated, err := repository.GetRoomByID(h.DB, room.ID)
	if err != nil || updated == nil {
		finalStatus := room.Status
		if newCount == 4 {
			finalStatus = "in_progress"
		}
		c.JSON(http.StatusOK, joinRoomResponse{ID: room.ID.String(), InviteCode: room.InviteCode, Status: finalStatus, PlayerCount: newCount})
		return
	}
	c.JSON(http.StatusOK, joinRoomResponse{ID: updated.ID.String(), InviteCode: updated.InviteCode, Status: updated.Status, PlayerCount: updated.PlayerCount})
}

func (h RoomHandler) QuickPlay(c *gin.Context) {
	if !requireFeatureEnabled(c, h.DB, h.FeatureEnabled, repository.SettingQuickPlay, "Quick Play is temporarily unavailable") {
		return
	}
	claims, ok := middleware.ClaimsFromContext(c)
	if !ok {
		JSONError(c, http.StatusUnauthorized, "Authentication required")
		return
	}
	userID, err := uuid.Parse(claims.Sub)
	if err != nil {
		JSONError(c, http.StatusUnauthorized, "Invalid user identity")
		return
	}
	var req quickPlayRequest
	if c.Request.Body != nil && c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			JSONError(c, http.StatusBadRequest, "Invalid request body")
			return
		}
	}
	if req.Ranked && claims.IsGuest {
		JSONError(c, http.StatusUnauthorized, "Logged-in user required")
		return
	}
	if h.FeatureEnabled != nil {
		mode := "quick_play_casual"
		if req.Ranked {
			mode = "quick_play_ranked"
		}
		if !requireFeatureEnabled(c, h.DB, h.FeatureEnabled, mode, "This Quick Play mode is temporarily unavailable") {
			return
		}
	}

	if h.Redis != nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		cooldown := h.quickPlayCooldown()
		var cooldownMs int
		if repository.ApplicationSetting(h.DB, "quick_play_cooldown_ms", &cooldownMs) == nil && cooldownMs > 0 {
			cooldown = time.Duration(cooldownMs) * time.Millisecond
		}
		allowed, err := h.Redis.AllowOnce(ctx, "quick_play", userID.String(), cooldown)
		if err != nil {
			log.Printf("rooms: quick-play rate limit check: %v", err)
		} else if !allowed {
			retrySec := 1
			if remaining, rerr := h.Redis.CooldownRemaining(ctx, "quick_play", userID.String()); rerr == nil && remaining > 0 {
				retrySec = int(remaining.Round(time.Second) / time.Second)
				if retrySec < 1 {
					retrySec = 1
				}
			}
			c.Header("Retry-After", strconv.Itoa(retrySec))
			JSONError(c, http.StatusTooManyRequests, "Slow down before finding another game")
			return
		}
	}

	var rating *int
	if req.Ranked {
		value, err := repository.GetUserRating(h.DB, userID)
		if err != nil {
			log.Printf("rooms: quick-play rating: %v", err)
			JSONError(c, http.StatusInternalServerError, "Failed to find a game")
			return
		}
		rating = &value
	}
	room, created, err := repository.QuickPlayRoom(h.DB, repository.QuickPlayOptions{UserID: userID, DisplayName: claims.DisplayName, Rating: rating, Ranked: req.Ranked})
	if errors.Is(err, repository.ErrRoomCreationDisabled) {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Room creation is temporarily unavailable", "code": "feature_disabled"})
		return
	}
	if err != nil {
		var inAnother repository.PlayerInAnotherRoomError
		if errors.As(err, &inAnother) {
			respondInAnotherRoom(c, inAnother.Room)
			return
		}
		log.Printf("rooms: quick play: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to find a game")
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	c.JSON(status, joinRoomResponse{ID: room.ID.String(), InviteCode: room.InviteCode, Status: room.Status, PlayerCount: room.PlayerCount})
}

// MyActiveRoom returns the waiting/in-progress room the authenticated player is
// currently in, or null. Powers the lobby "resume your game" affordance and the
// app-wide floating active-game button.
func (h RoomHandler) MyActiveRoom(c *gin.Context) {
	claims, ok := middleware.ClaimsFromContext(c)
	if !ok {
		JSONError(c, http.StatusUnauthorized, "Authentication required")
		return
	}
	userID, err := uuid.Parse(claims.Sub)
	if err != nil {
		JSONError(c, http.StatusUnauthorized, "Invalid user identity")
		return
	}
	active, err := repository.GetActiveRoomForUser(h.DB, userID)
	if err != nil {
		log.Printf("rooms: get my active room: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to load active room")
		return
	}
	if active == nil {
		c.JSON(http.StatusOK, gin.H{"active_room": nil})
		return
	}
	c.JSON(http.StatusOK, gin.H{"active_room": toActiveRoomResponse(*active)})
}

func (h RoomHandler) Get(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid room ID")
		return
	}
	room, err := repository.GetRoomByID(h.DB, id)
	if err != nil {
		log.Printf("rooms: get by id: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to load room")
		return
	}
	if room == nil {
		JSONError(c, http.StatusNotFound, "Room not found")
		return
	}
	c.JSON(http.StatusOK, newRoomResponse(*room))
}

type updateRoomStatusRequest struct {
	Status string `json:"status"`
}

// UpdateStatus is the internal endpoint the WS service calls when a game
// transitions to in_progress (host pressed start) or finished. It mirrors
// /internal/games in being unauthenticated and intended for the docker-internal
// network only.
func (h RoomHandler) UpdateStatus(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid room ID")
		return
	}
	var req updateRoomStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid request body")
		return
	}
	status := strings.ToLower(strings.TrimSpace(req.Status))
	if status != "in_progress" && status != "finished" && status != "waiting" {
		JSONError(c, http.StatusBadRequest, "Status must be 'in_progress', 'finished', or 'waiting'")
		return
	}
	if err := repository.UpdateRoomStatus(h.DB, id, status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			JSONError(c, http.StatusNotFound, "Room not found")
			return
		}
		log.Printf("rooms: update status: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to update room status")
		return
	}
	c.Status(http.StatusNoContent)
}

// RemovePlayer is the internal endpoint the WS service calls when a player
// leaves a room during the lobby phase. Removing the membership row keeps the
// public player count accurate and lets the same user re-join later instead of
// hitting "already in room". Like /internal/games and /internal/rooms/:id/status
// it is unauthenticated and intended for the docker-internal network only.
func (h RoomHandler) RemovePlayer(c *gin.Context) {
	roomID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid room ID")
		return
	}
	userID, err := uuid.Parse(c.Param("userId"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid user ID")
		return
	}
	if _, err := repository.RemovePlayerFromRoom(h.DB, roomID, userID); err != nil {
		log.Printf("rooms: remove player: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to remove player")
		return
	}
	c.Status(http.StatusNoContent)
}

// KickPlayer removes a player and records the kick so they cannot rejoin the
// room. Internal endpoint called by the WS service when the host kicks someone.
func (h RoomHandler) KickPlayer(c *gin.Context) {
	roomID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid room ID")
		return
	}
	userID, err := uuid.Parse(c.Param("userId"))
	if err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid user ID")
		return
	}
	if _, err := repository.KickPlayerFromRoom(h.DB, roomID, userID); err != nil {
		log.Printf("rooms: kick player: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to kick player")
		return
	}
	c.Status(http.StatusNoContent)
}

type reconcileRoomsRequest struct {
	ActiveRoomIDs []string `json:"active_room_ids"`
}

// staleRoomTTL is how old a 'waiting' room must be before the reconcile sweep
// will delete it when the WS service reports no live presence for it. It covers
// the create->WS-connect window and brief WS restarts.
const staleRoomTTL = 2 * time.Minute

// Reconcile is the internal endpoint the WS service calls periodically with the
// set of room IDs it is actively tracking in memory. Any 'waiting' room not in
// that set (and older than staleRoomTTL) has no live presence and is deleted so
// orphaned lobbies — a DB membership row whose player never connected over
// WebSocket — stop lingering in the public list. Unauthenticated and intended
// for the docker-internal network only, like the other /internal endpoints.
func (h RoomHandler) Reconcile(c *gin.Context) {
	var req reconcileRoomsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		JSONError(c, http.StatusBadRequest, "Invalid request body")
		return
	}
	activeIDs := make([]uuid.UUID, 0, len(req.ActiveRoomIDs))
	for _, raw := range req.ActiveRoomIDs {
		id, err := uuid.Parse(raw)
		if err != nil {
			// Skip unparseable IDs rather than failing the whole sweep; a bad
			// entry shouldn't keep stale rooms alive.
			continue
		}
		activeIDs = append(activeIDs, id)
	}
	deleted, err := repository.DeleteStaleWaitingRooms(h.DB, activeIDs, time.Now().Add(-staleRoomTTL))
	if err != nil {
		log.Printf("rooms: reconcile stale rooms: %v", err)
		JSONError(c, http.StatusInternalServerError, "Failed to reconcile rooms")
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": deleted})
}

func newRoomResponse(room repository.RoomWithPlayerCount) roomResponse {
	return roomResponse{
		ID:               room.ID.String(),
		InviteCode:       room.InviteCode,
		Name:             room.Name,
		Visibility:       room.Visibility,
		TurnTimerSeconds: room.TurnTimerSeconds,
		BotDifficulty:    room.BotDifficulty,
		PracticeMode:     room.PracticeMode,
		MinElo:           room.MinElo,
		MaxElo:           room.MaxElo,
		GameMode:         room.GameMode,
		MaxPlayers:       room.MaxPlayers,
		DeckCount:        room.DeckCount,
		ScoringMode:      room.ScoringMode,
		CustomScores:     room.CustomScores,
		TeamMode:         room.TeamMode,
		Status:           room.Status,
		PlayerCount:      room.PlayerCount,
	}
}

func classifyJoinError(err error) (int, string) {
	switch {
	case errors.Is(err, repository.ErrRoomFull):
		return http.StatusConflict, "Room is full"
	case errors.Is(err, repository.ErrRoomNotAcceptingPlayers):
		return http.StatusConflict, "Room is not accepting players"
	case errors.Is(err, repository.ErrPlayerAlreadyInRoom):
		return http.StatusConflict, "Already in room"
	case errors.Is(err, repository.ErrPlayerKicked):
		return http.StatusForbidden, "You were removed from this room by the host"
	case errors.Is(err, repository.ErrRoomRatingRestricted):
		return http.StatusForbidden, "Your rating is outside this room's range"
	case errors.Is(err, sql.ErrNoRows):
		return http.StatusNotFound, "Room not found"
	default:
		log.Printf("rooms: unexpected join error: %v", err)
		return http.StatusInternalServerError, "Failed to join room"
	}
}

func validateEloRange(c *gin.Context, minElo, maxElo *int) (*int, *int, bool) {
	if minElo == nil && maxElo == nil {
		return nil, nil, true
	}
	if minElo == nil || maxElo == nil {
		JSONError(c, http.StatusBadRequest, "Both min_elo and max_elo are required")
		return nil, nil, false
	}
	if *minElo < 0 || *maxElo < 0 || *minElo > *maxElo {
		JSONError(c, http.StatusBadRequest, "ELO range must be non-negative and min_elo must be <= max_elo")
		return nil, nil, false
	}
	return minElo, maxElo, true
}

func (h RoomHandler) ratingForJoin(claims *auth.Claims) (*int, error) {
	if claims.IsGuest {
		return nil, nil
	}
	userID, err := uuid.Parse(claims.Sub)
	if err != nil {
		return nil, err
	}
	rating, err := repository.GetUserRating(h.DB, userID)
	if err != nil {
		return nil, err
	}
	return &rating, nil
}
