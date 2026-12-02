# HTTP API Reference

Base URL: `http://localhost:8080` (local) — set by the `PORT` environment variable.

The Go API entry point is `services/api/cmd/api`; application code lives under `services/api/internal/*`. Database migrations are embedded from `services/api/internal/database/migrations/` and run automatically on startup.

All authenticated endpoints require an `Authorization: Bearer <JWT>` header.

### Rate limiting

Public and authenticated routes use Redis fixed-window limits (fail-open if Redis errors). Exceeding a tier returns:

- Status `429 Too Many Requests`
- Header `Retry-After: <seconds>`
- Body `{"error":"Too many requests, please wait"}` (or a route-specific message, e.g. quick-play)

| Tier | Default | Identity | Routes (examples) |
|------|---------|----------|-------------------|
| auth | 10 / min | IP | `/guest`, `/register`, `/login`, `/refresh`, OAuth, password/email token endpoints |
| rooms_write | 5 / min | user | `POST /rooms`, `POST /rooms/:code/join` |
| social | 30 / min | user | `GET /users/search`, friend request mutations |
| general | 60 / min | IP (public) or user (authed) | reads: rooms list, history, stats, `/me`, … |
| rooms_match | 3s cooldown | user | `POST /rooms/quick-play` (`AllowOnce`) |
| email_recovery | 3/hr reset, 5/hr verify | email | still **200** when throttled (enumeration-safe) |

`GET /health` and `/internal/*` are **not** rate-limited. Env vars: `RATE_LIMIT_*` (see [development.md](./development.md)).

---

## Health

### `GET /health`

Returns service liveness status and dependency reachability.

**Response**
```json
{ "status": "ok", "service": "api", "dependencies": { "postgres": "ok", "redis": "ok" } }
```

---

## Authentication

### Application controls

`GET /application-controls` is public and returns the current availability of
new registrations, guest sessions, room creation, quick play, new game starts,
spectator access, and emotes. Player clients use this to disable unavailable
entry points, but the API and WebSocket owner remain authoritative.

The response also includes `oauth_{google,github,telegram}_enabled` and
`oauth_{google,github,telegram}_configured` booleans. A provider is available
only when both are true. Credential values are never returned. Disabling a
provider rejects web authorization URLs and callbacks, and native Google or
Telegram token exchanges, with `503` and `code: "feature_disabled"`. Existing
player sessions and email/password sign-in remain available.

The response also includes `player_emote_cooldown_ms` and
`spectator_emote_cooldown_ms`. The WebSocket owner refreshes these settings
alongside availability controls and silently drops emotes sent too quickly.

`GET /public-settings` is public and returns the active player announcement
(`enabled`, `message`, and `severity`) plus the default turn timer used when a
new room omits a timer. Scheduled announcements are filtered by the API.

When a disabled action is attempted directly, the API returns `503 Service
Unavailable` with `code: "feature_disabled"`. Disabling a control affects new
actions only; existing sessions, rooms, and games are not interrupted.

`new_registrations` is checked before creating a new OAuth account for both web
and mobile sign-in. Existing accounts remain usable; existing web email-linking
and mobile email-conflict rules are unchanged. OAuth start endpoints remain
available because the account is not known until provider identity resolution.

When `room_creation` is disabled but `quick_play` is enabled, matchmaking may
still join an existing compatible room. Only fallback room creation is rejected
with `503` and `code: "feature_disabled"`. A failed settings lookup returns `500`
and does not permit the guarded action. The web app refreshes availability on
window focus and retains last-known flags if that refresh fails.

```json
{
  "new_registrations": true,
  "guest_access": true,
  "room_creation": true,
  "quick_play": true,
  "new_game_starts": true,
  "spectator_access": true,
  "emotes": true
}
```

The WS service reads the same controls from authenticated
`GET /internal/application-controls`. It refreshes every 5 seconds, accepts the
last complete response for up to 30 seconds, and then fails controlled actions
closed until the API returns a complete response. A disabled `new_game_starts`
control blocks lobby starts and rematches without interrupting active games or
reconnects. `spectator_access` blocks only new spectators. `emotes` blocks new
player and spectator emotes. Authoritative owner checks also cover requests
relayed from another WS replica.

### Mobile Google and Telegram

Native Google login uses `POST /auth/mobile/google` with a Google ID token whose
audience is `GOOGLE_OAUTH_CLIENT_ID`. The API verifies the token and email before
returning Seven Spade access and refresh tokens.

Native Telegram login uses `POST /auth/mobile/telegram` with the signed `id_token`
returned by the Telegram Login SDK.
Access, refresh, and provider tokens are never placed in the deep link.

Mobile login resolves an existing account by its already-linked provider ID.
Matching email alone does not silently link a new identity; the API returns
`409` and requires the player to sign in to the existing account first.

### Guest Login

#### `POST /guest`

Issues a short-lived JWT without creating a user account.

**Request body**
```json
{ "display_name": "Alice" }
```

`display_name` is required, trimmed, max 50 characters.

**Response**
```json
{ "token": "<jwt>" }
```

JWT payload includes `sub` (random UUID), `display_name`, `is_guest: true`, and `exp`. No database write occurs.

---

### Email / Password

#### `POST /register`

Registers a new account. Hashes password with bcrypt, creates a row in `users`, and sets the refresh token as an HttpOnly cookie.

**Request body**
```json
{
  "email": "alice@example.com",
  "password": "hunter2",
  "display_name": "Alice",
  "username": "alice"
}
```

`username` must be 3–32 characters, lowercase letters, numbers, or underscores only.
`password` must be at least 8 characters and at most 72 bytes (bcrypt limit).
`display_name` max 50 characters.

**Response** `201 Created`
```json
{ "jwt": "<access-token>" }
```

The `refresh_token` is set as an `HttpOnly; SameSite=Strict` cookie (30-day TTL). It is never included in the JSON body.

#### `POST /login`

Validates credentials, returns an access JWT, and sets a new refresh token cookie.

**Request body**
```json
{ "email": "alice@example.com", "password": "hunter2" }
```

**Response**
```json
{ "jwt": "<access-token>" }
```

Returns `401` for incorrect credentials.
Returns `403` when the account is currently suspended.

#### `POST /refresh`

Rotates the refresh token and issues a new access JWT. Reads the `refresh_token` cookie automatically — no request body required. The old refresh token is immediately revoked and a new one is set as a cookie.

**Response**
```json
{ "jwt": "<access-token>" }
```

Returns `401` if the cookie is missing, invalid, or expired.
Returns `403` when the account associated with the refresh token is suspended.

> **Native clients (no cookie jar).** When no `refresh_token` cookie is present,
> the handler accepts the token in the body instead, and echoes a rotated token
> back in the body (web clients keep using the cookie and ignore this field):
>
> ```json
> // request:  { "refresh_token": "<token>" }
> // response: { "jwt": "<access-token>", "refresh_token": "<rotated-token>" }
> ```
>
> Native clients should store both tokens securely. The same body form is
> accepted by `DELETE /auth/logout` to revoke a native session.

#### `DELETE /auth/logout`

Revokes the current refresh token and clears the cookie. No body required (web). Always returns `204`. Native clients may pass `{ "refresh_token": "<token>" }` in the body to revoke a session that was stored outside a cookie.

---

### OAuth / OIDC

All three providers follow the same Authorization Code + PKCE flow.

#### `GET /auth/{provider}/url`

`{provider}` = `google` | `github` | `telegram`

Generates a PKCE `code_verifier` + `code_challenge`, stores `{state → code_verifier}` in Redis (10-minute TTL), and returns the provider's authorization URL.

**Response**
```json
{ "url": "https://accounts.google.com/o/oauth2/v2/auth?...", "state": "<opaque>" }
```

Returns `503` if the provider is not configured.

> **Native clients.** Pass an optional `?redirect_uri=` query param (restricted
> to the `sevenspade://` / `exp://` deep-link schemes). It's stored with the PKCE
> state and replayed verbatim in the token exchange, so the provider redirects
> back into the app. Web omits it and uses the provider's configured default.

#### `POST /auth/{provider}/callback`

Validates the `state` against Redis (one-time — entry is deleted on use), exchanges the code + `code_verifier` for provider tokens, verifies the `id_token` via JWKS (Google, Telegram) or calls the GitHub user API, upserts `users` + `user_providers`, issues an app JWT, and sets a new refresh token cookie.

**Request body**
```json
{ "code": "<authorization-code>", "state": "<state-from-url-step>" }
```

**Response**
```json
{ "access_token": "<app-jwt>" }
```

The `refresh_token` is set as an HttpOnly cookie. Returns `401` for invalid/expired state, `502` for provider errors.

> **Native clients.** Pass `?redirect_uri=` on the **URL step** (`GET /auth/{provider}/url`);
> it is stored with the PKCE state and used for the token exchange. The callback
> body does **not** need (and does not use) `redirect_uri`. The callback response
> also includes a `refresh_token` field (since native has no cookie jar):
>
> ```json
> // request:  { "code": "...", "state": "..." }
> // response: { "access_token": "<app-jwt>", "refresh_token": "<token>" }
> ```

**Provider notes**

| Provider | Identity | Token verification |
|----------|----------|--------------------|
| Google | `sub` from `id_token` | JWKS at `googleapis.com/oauth2/v3/certs` |
| GitHub | Numeric `id` from `GET /user` | No `id_token` — plain OAuth 2.0 |
| Telegram | `sub` from `id_token` | JWKS at `oauth.telegram.org/.well-known/jwks.json` |

---

### Password Reset & Email Verification

Reset and verification tokens are cryptographically random; only their SHA-256
hash is stored in Redis (single-use, with a TTL), so a store leak can't be
replayed. Emails are sent via the `EmailSender` abstraction — SMTP when
`SMTP_HOST` is configured, otherwise a dev sender that logs the link to the API
console. All links use the web app URL (`FRONTEND_URL`); native clients handle
the same `token` via deep-linked screens. The email-sending endpoints are
rate-limited per email (fixed 1-hour window): `forgot-password` 3/hr,
`resend-verification` 5/hr. A limited request still returns its normal status
(enumeration-safe) but sends no email.

#### `POST /auth/forgot-password`

Starts a password reset. **Always returns `200`** (even for unknown or
OAuth-only accounts) to prevent email enumeration. A reset link is emailed only
when a matching password account exists. The token expires in 15 minutes and is
single-use. Rate-limited to 3 emails/hour per email address.

```json
// request
{ "email": "alice@example.com" }
// response (always)
{ "message": "If an account exists, a reset link has been sent." }
```

#### `POST /auth/reset-password`

Consumes a reset token, sets the new bcrypt password hash, and **revokes all of
the user's refresh tokens** (logging out every session). `password` must be at
least 8 characters and at most 72 bytes.

```json
// request
{ "token": "<token-from-email>", "password": "newpassword1" }
// response
{ "message": "Password updated. Please sign in with your new password." }
```

Returns `400` for an invalid, expired, or already-used token.

#### `POST /auth/verify-email`

Consumes a verification token and marks the account's email verified. Tokens
expire in 24 hours and are single-use.

```json
// request
{ "token": "<token-from-email>" }
// response
{ "message": "Email verified." }
```

Returns `400` for an invalid or expired token.

#### `POST /auth/resend-verification` *(authenticated)*

Re-sends the verification email for the authenticated user. No-op when already
verified or for guests. Always returns `204` so it leaks no account state.
Rate-limited to 5 emails/hour per email address.

> Verification is **soft**: unverified users can still play. Clients surface a
> dismissible banner (driven by `email_verified` on `GET /me`) prompting
> verification.

---

## Profile

### `GET /me` *(authenticated)*

Returns account information for the authenticated session. Registered users get
full profile data including linked providers; guests get a minimal response.

**Response (registered user)**
```json
{
  "user_id": "uuid",
  "username": "alice",
  "display_name": "Alice",
  "avatar_url": "https://...",
  "created_at": "2024-01-01T00:00:00Z",
  "is_guest": false,
  "email_verified": true,
  "has_password": true,
  "deletion_scheduled_at": null,
  "providers": [
    { "provider": "google", "avatar_url": "https://...", "created_at": "2024-01-01T00:00:00Z" }
  ]
}
```

`has_password` is true when the account has a `password_hash`. `deletion_scheduled_at` is an ISO timestamp while deletion is pending, otherwise `null`.

**Response (guest)**
```json
{
  "display_name": "Alice",
  "is_guest": true,
  "providers": []
}
```

### `PATCH /me` *(authenticated)*

Updates the authenticated (registered) user's display name. Guests are rejected with `401`.

The backend persists the new name to `users.display_name` and **re-issues the access JWT** carrying the new name (the display name is embedded in the JWT, which the WS server reads to label the player's seat). The refresh token is **not** rotated.

**Request body**
```json
{ "display_name": "New Name" }
```

`display_name` is trimmed and must be 1–50 characters.

**Response**
```json
{ "jwt": "<re-issued-access-token>" }
```

Returns `400` for an empty/over-length name, `401` for guests or an invalid token.

> **Caveat:** a rename does not relabel the player's seat in an *in-progress* WS game — the seat name is captured from the JWT at connection time. It applies to the next connection/game.

### `POST /me/delete` *(authenticated, registered only)*

Schedules account deletion with a **7-day grace period**. Guests receive `403`.

- Email/password users must send `{ "password": "..." }`; missing → `400`, wrong → `401`.
- OAuth-only users (no `password_hash`) may omit the password.
- Already pending: **idempotent** `200` with the existing `deletion_scheduled_at`.
- On success: sets `users.deletion_scheduled_at`, revokes all refresh tokens, clears the refresh cookie. The access JWT stays valid so the client can call cancel-deletion.
- Login remains allowed during the grace period so the user can cancel.

**Response**
```json
{
  "deletion_scheduled_at": "2026-07-19T12:00:00Z",
  "grace_days": 7
}
```

After grace, a background ticker in the API process finalizes due rows: anonymize `game_players.display_name` to `"Deleted User"`, clear `room_players` / `room_kicked_players`, null `game_result_details.subject_id`, then `DELETE FROM users` (cascades personal tables).

### `POST /me/cancel-deletion` *(authenticated, registered only)*

Clears `deletion_scheduled_at` if still pending. Returns `200` `{ "cancelled": true }`, or `409` when not pending. Guests get `403`.

---

## Rooms

Creating and joining rooms require authentication. Listing public rooms and fetching a room by ID are public.

### `POST /rooms` *(authenticated)*

Creates a new room.

**Request body**
```json
{
  "name": "My Room",
  "visibility": "public",
  "turn_timer_seconds": 60,
  "bot_difficulty": "medium",
  "practice_mode": false,
  "min_elo": 800,
  "max_elo": 1200,
  "game_mode": "custom",
  "max_players": 6,
  "deck_count": 2,
  "scoring_mode": "flat",
  "team_mode": "2v2",
  "custom_scores": { "2": 1, "3": 1, "11": 10, "12": 10, "13": 10, "14": 20 }
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `name` | No | Room name, max 60 characters. Server assigns a default if omitted. |
| `visibility` | Yes | `"public"` or `"private"`. Forced to `"private"` when `practice_mode` is true. |
| `turn_timer_seconds` | Yes | One of `30`, `60`, `90`, or `120`. |
| `bot_difficulty` | No | `"easy"`, `"medium"`, or `"hard"`. Defaults to `"medium"`. |
| `practice_mode` | No | Solo-vs-bots. Forces private, excluded from lists, no history/stats. |
| `min_elo` / `max_elo` | No | Both required together. Non-negative, `min_elo <= max_elo`. Ignored in practice mode. |
| `game_mode` | No | `"classic"` (default) or `"custom"`. |
| `max_players` | No | 2–8. Defaults to 4. |
| `deck_count` | No | `1` (52 cards) or `2` (104 cards, double deck). Defaults to 1. |
| `scoring_mode` | No | `"rank_value"` (classic), `"flat"` (1 pt per card), or `"custom"` (per-rank). Defaults to `"rank_value"`. |
| `team_mode` | No | `"ffa"` (free for all) or `"2v2"` (teams of 2). Defaults to `"ffa"`. Only valid when `max_players` is 4 or 6. |
| `custom_scores` | Required when `scoring_mode` is `"custom"` | Map of rank (2–14) to penalty points (values 1–100). Keys are stringified integers. At least one entry required for custom scoring. |

**Response** `201 Created`
```json
{
  "id": "<room-id>",
  "invite_code": "<code>",
  "name": "My Room",
  "visibility": "public",
  "turn_timer_seconds": 60,
  "bot_difficulty": "medium",
  "practice_mode": false,
  "min_elo": 800,
  "max_elo": 1200,
  "game_mode": "custom",
  "max_players": 6,
  "deck_count": 2,
  "scoring_mode": "flat",
  "custom_scores": null,
  "team_mode": "2v2",
  "status": "waiting",
  "player_count": 1
}
```

Returns `409` with `{ "error": "You're already in another game", "active_room": {...} }` if the player is already in an active room.

### `GET /rooms`

Lists public rooms with `waiting` status.

**Response**
```json
[
  {
    "id": "...",
    "invite_code": "...",
    "name": "Room #1",
    "visibility": "public",
    "turn_timer_seconds": 60,
    "bot_difficulty": "medium",
    "practice_mode": false,
    "min_elo": null,
    "max_elo": null,
    "game_mode": "classic",
    "max_players": 4,
    "deck_count": 1,
    "scoring_mode": "rank_value",
    "team_mode": "ffa",
    "status": "waiting",
    "player_count": 2
  }
]
```

### `GET /rooms/{id}`

Returns a room's current status and player count.

**Response**
```json
{
  "id": "...",
  "invite_code": "ABC123",
  "name": "Room #1",
  "visibility": "public",
  "turn_timer_seconds": 60,
  "bot_difficulty": "medium",
  "practice_mode": false,
  "min_elo": null,
  "max_elo": null,
  "game_mode": "classic",
  "max_players": 4,
  "deck_count": 1,
  "scoring_mode": "rank_value",
  "team_mode": "ffa",
  "status": "waiting",
  "player_count": 3
}
```

Room `status` values: `waiting` → `in_progress` (when the host starts the
match) → `finished` (when the game ends). A `waiting` room is automatically
deleted once its last player leaves.

### `POST /rooms/{code}/join` *(authenticated)*

Joins a room by invite code. Returns an error if the room is full (`max_players`) or not in `waiting` status.

**Response**
```json
{ "id": "<room-id>", "invite_code": "ABC123", "status": "waiting", "player_count": 2 }
```

| Error | Status | Description |
|-------|--------|-------------|
| Room full | `409` | Room already has `max_players` seated |
| Not accepting | `409` | Room not in `waiting` status |
| Already in room | `409` | Player already joined this room |
| Kicked | `403` | Host removed the player from this room |
| Rating restricted | `403` | Player's rating outside the room's ELO range |
| Already in another | `409` | Player is in another active room (body includes `active_room`) |

### `POST /rooms/quick-play` *(authenticated)*

Finds or creates a public room for instant matchmaking. Joins the first available `waiting` public room, or creates one if none exist.

**Request body** (optional)
```json
{ "ranked": true }
```

When `ranked` is true, the player's rating is used for matchmaking (guests cannot use ranked). Rate-limited to one request per 3 seconds per user.

**Response** `200 OK` (joined existing) or `201 Created` (new room)
```json
{ "id": "<room-id>", "invite_code": "ABC123", "status": "waiting", "player_count": 2 }
```

Returns `409` if already in another active room, `429` if rate-limited (3s
cooldown by default; includes `Retry-After`).

### `GET /my/active-room` *(authenticated)*

Returns the `waiting` or `in_progress` room the player is currently in, or `null`.

**Response**
```json
{ "active_room": { "id": "...", "invite_code": "ABC123", "status": "waiting", "practice_mode": false } }
```

```json
{ "active_room": null }
```

### `GET /live-games`

Lists public rooms currently `in_progress` (for spectator / watch features).

**Response**
```json
{
  "games": [
    {
      "room_id": "...",
      "invite_code": "ABC123",
      "started_at": "2024-01-01T10:00:00Z",
      "player_count": 4,
      "players": [
        { "user_id": "...", "display_name": "Alice" },
        { "user_id": "...", "display_name": "Bob" }
      ]
    }
  ]
}
```

---

## Game History

Requires authentication. Guest players' results are stored by display name only (no `user_id`).

### `GET /history` *(authenticated)*

Returns the authenticated player's past games, paginated. Guests are rejected with `401`.

**Query params**: `page` (default 1), `per_page` (default 10, max 50)

**Response**
```json
{
  "games": [
    {
      "game_id": "...",
      "room_id": "...",
      "room_name": "Room #12",
      "started_at": "2024-01-01T10:00:00Z",
      "finished_at": "2024-01-01T10:30:00Z",
      "penalty_points": 15,
      "rank": 1,
      "is_winner": true,
      "rating_delta": 12,
      "replay_available": true
    }
  ],
  "total": 42,
  "page": 1
}
```

- `rating_delta` is `null` when the game did not affect rating (or no event was recorded).
- `replay_available` is true when move history is still retained for this game.

### `GET /games/{id}/results` *(authenticated, registered only)*

Returns retained post-game details for one of the caller's games. The payload includes every seat's score, revealed face-down cards, team, bot/guest flags, and rating/XP changes when applicable. `is_me` identifies the authenticated player.

```json
{
  "game_id": "...",
  "room_id": "...",
  "room_name": "Room #12",
  "started_at": "2024-01-01T10:00:00Z",
  "finished_at": "2024-01-01T10:30:00Z",
  "replay_available": true,
  "players": [
    {
      "player_index": 0,
      "user_id": "...",
      "display_name": "Alice",
      "penalty_points": 5,
      "rank": 1,
      "is_winner": true,
      "is_bot": false,
      "is_guest": false,
      "is_me": true,
      "team": 1,
      "facedown_cards": [{ "suit": "hearts", "rank": 5, "points": 5 }],
      "rating_delta": 12,
      "rating_after": 1212,
      "xp_delta": 40,
      "xp_after": 1240,
      "level": 4
    }
  ]
}
```

Returns `400` for an invalid game ID. Returns `404` for guests, games that do not belong to the caller, unavailable legacy details, or games outside the configured detail-retention window.

### `GET /games/{id}/replay` *(authenticated, registered only)*

Returns the full move list and initial hands for one of the caller's retained finished games. Returns `404` when replay data does not exist, is outside the caller's retention window, or belongs to another player.

**Response**
```json
{
  "game_id": "...",
  "room_name": "Room #12",
  "started_at": "2024-01-01T10:00:00Z",
  "finished_at": "2024-01-01T10:30:00Z",
  "players": [
    {
      "player_index": 0,
      "display_name": "Alice",
      "is_bot": false,
      "is_winner": true,
      "rank": 1
    }
  ],
  "initial_hands": [
    [{ "suit": "spades", "rank": 7 }, { "suit": "hearts", "rank": 14 }]
  ],
  "moves": [
    {
      "index": 0,
      "player_index": 0,
      "suit": "spades",
      "rank": 7,
      "type": "play"
    },
    {
      "index": 1,
      "player_index": 1,
      "suit": "clubs",
      "rank": 10,
      "type": "face_down"
    },
    {
      "index": 2,
      "player_index": 0,
      "suit": "spades",
      "rank": 14,
      "type": "ace_close",
      "ace_direction": "high"
    }
  ]
}
```

- Card `rank` is engine int (2–14, Ace = 14).
- Move `type` is `play`, `face_down`, or `ace_close`.
- `ace_direction` is `"low"` or `"high"` on `ace_close` moves only.
- Only the most recent ~20 finished games retain full replay payloads.

---

## Stats & Leaderboard

### `GET /leaderboard`

Public paginated leaderboard of qualifying players (`games_played >= min_games`).

**Query params**

| Param | Default | Description |
|-------|---------|-------------|
| `page` | `1` | 1-based page |
| `per_page` | `10` (max 50) | Page size |
| `sort` | `win_rate` | See allowlist below |
| `season` | all-time | `"all"` / `"all-time"` / omit = lifetime; `"active"` / `"current"` = open season; or a season id (`YYYY-MM`) |

**Allowed `sort` values:** `win_rate`, `total_wins`, `avg_penalty`, `best_penalty`, `games_played`, `rating`, `avg_rank`, `top2_rate`, `xp`.

- Unknown sort keys fall back to `win_rate`.
- `xp` is lifetime-only; season-scoped requests coerce off `xp` sort.

**Response**
```json
{
  "entries": [
    {
      "rank": 1,
      "user_id": "...",
      "display_name": "Alice",
      "avatar_url": "https://...",
      "games_played": 40,
      "wins": 18,
      "win_rate": 0.45,
      "avg_penalty": 12.5,
      "best_penalty": 0,
      "rating": 1280,
      "avg_rank": 2.1,
      "top2_rate": 0.6,
      "first_place_count": 12,
      "human_only_games": 20,
      "bot_mixed_games": 20,
      "xp": 4200,
      "level": 8
    }
  ],
  "total": 100,
  "page": 1,
  "min_games": 5,
  "sort": "win_rate",
  "season": ""
}
```

### `GET /seasons`

Public list of seasons (newest first) for the leaderboard season selector.

**Response**
```json
{
  "seasons": [
    {
      "id": "2026-07",
      "label": "July 2026",
      "started_at": "2026-07-01T00:00:00Z",
      "ended_at": null,
      "active": true
    }
  ]
}
```

Season ids are UTC month buckets (`YYYY-MM`). The active season has `ended_at: null`.

### `GET /stats` *(authenticated)*

Returns the authenticated player's own stats. Guests are rejected with `401`. Returns zeroed counters if the player has no recorded games.

**Query params**: `season` (same options as leaderboard)

**Response**
```json
{
  "user_id": "...",
  "display_name": "Alice",
  "avatar_url": "https://...",
  "games_played": 40,
  "wins": 18,
  "win_rate": 0.45,
  "avg_penalty": 12.5,
  "best_penalty": 0,
  "worst_penalty": 42,
  "rating": 1280,
  "rank": 3,
  "qualified": true,
  "avg_rank": 2.1,
  "first_place_count": 12,
  "second_place_count": 8,
  "third_place_count": 10,
  "fourth_place_count": 10,
  "zero_penalty_games": 2,
  "low_penalty_games": 5,
  "high_penalty_games": 3,
  "human_only_games": 20,
  "bot_mixed_games": 20,
  "current_win_streak": 2,
  "best_win_streak": 5,
  "current_top2_streak": 3,
  "best_top2_streak": 7,
  "close_wins": 4,
  "close_losses": 3,
  "blowout_wins": 2,
  "blowout_losses": 1,
  "xp": 4200,
  "level": 8,
  "xp_into_level": 40,
  "xp_for_next_level": 100,
  "xp_to_next_level": 60
}
```

- `qualified` is true when `games_played >= min_games` (default 5, `LEADERBOARD_MIN_GAMES`).
- `rank` is null when not qualified.
- XP / level fields are lifetime-only; season-scoped reads leave XP at 0 / level 1.
- Default rating for new accounts is **1200**.

### `GET /users/{id}/stats`

Public endpoint returning a specific user's stats. Returns `404` if the user has never played.

**Query params**: `season`

**Response**: same shape as `GET /stats`.

### `GET /users/{id}/achievements`

Public endpoint returning a player's earned achievements and the full catalog.

**Response**
```json
{
  "earned": [
    { "achievement_id": "first_win", "earned_at": "2024-01-01T10:30:00Z" }
  ],
  "catalog": [
    {
      "id": "first_win",
      "name": "First Win",
      "description": "Win your first game",
      "icon": "trophy"
    }
  ]
}
```

### `GET /users/{id}/rating-history`

Public paginated history of a player's per-game rating changes (newest first).

**Query params**: `page` (default 1), `per_page` (default 20, max 50)

**Response**
```json
{
  "events": [
    {
      "game_id": "...",
      "rating_before": 1200,
      "rating_after": 1212,
      "rating_delta": 12,
      "created_at": "2024-01-01T10:30:00Z"
    }
  ],
  "total": 50,
  "page": 1
}
```

---

## Daily Login Rewards

Both endpoints require a registered account; guests receive `401`. Calendar days are evaluated in the configured application timezone. `app_timezone` is `"UTC"` or the numeric UTC offset currently used by the server.

### `GET /me/login-streak` *(authenticated, registered only)*

Returns whether daily login is enabled plus the caller's current and best streak, whether today's reward has been claimed, current XP/level, the next unowned streak-skin milestone, and no claim side effects. When disabled, `enabled` is `false` and reward details are zero-valued.

### `POST /me/login-streak/claim` *(authenticated, registered only)*

Claims the current calendar day's reward. The operation is idempotent within a day: a repeated call returns `newly_claimed: false`, `xp_delta: 0`, `spades_credited: 0`, and does not duplicate skin grants or Spades credits. Spades are configured independently of XP in `feature_settings`.

Returns `409` with `{"error":"Daily login is disabled"}` when an administrator has disabled the feature. No streak, XP, or entitlement changes occur.

Both operations return the same shape:

Global Daily Login persistence uses one `daily_login_reward_events` row per user and claim date, containing `user_id`, `claim_date`, `streak_day`, `xp_delta`, `spades_delta`, and `created_at`. XP before/after snapshots are not stored in this history. Historical rows retain their XP delta and default to zero Spades; no backfill credits occur. The row commits atomically with streak progression, XP, skins, and `wallet_transactions`, which remains the authoritative Spades ledger. Duplicate claims create no additional history row. This internal history change does not alter either endpoint's response contract; `xp_after` still reports the player's current XP.

```json
{
	"enabled": true,
  "current_streak": 3,
  "best_streak": 5,
  "last_claim_date": "2026-08-27",
  "claimed_today": true,
  "newly_claimed": true,
  "xp_delta": 30,
  "xp_after": 1240,
  "level": 4,
  "has_login_streak_reward": true,
  "next_reward_day": 7,
  "new_skin_grants": [],
  "app_timezone": "+07:00",
  "spades_available": 60,
  "spades_credited": 60,
  "spades_balance": 160
}
```

### `GET /me/wallet` *(authenticated, registered only)*

Returns `{"currency":"spades","balance":160}`. Balances are whole-number integers; a player without a wallet has balance `0`. This read does not grant rewards. Authenticated registration, sign-in, OAuth, and refresh flows attempt the one-time welcome grant for eligible accounts and return `welcome_credited` (integer, `0` on retry) with the token response.

Welcome reward is gated by a boolean setting, `spades_welcome_enabled`, with a separate integer amount `spades_welcome_amount`; when disabled no grant or ledger row is recorded, so the account stays eligible for a later enable. Eligibility is "no prior welcome transaction for this account" — there is no stored cutoff date, so any account without a `welcome` operation in `wallet_transactions` is eligible on its next authenticated request. An enabled reward with a zero amount still records a zero-amount transaction, consuming eligibility so a later amount increase does not backfill those accounts. Excluding pre-existing accounts is a manual data operation (inserting a zero-amount welcome transaction), not something the migration seeds. A successful authentication response carries the awarded amount; wallet reads never retrigger grants.

Daily Login Spades follow the same base/step/max formula as Daily Login XP (`daily_login_spades_base`, `daily_login_spades_step`, `daily_login_spades_max`), gated by the existing `daily_login` toggle — there is no separate Spades enabled flag, and a base or step of zero simply yields zero Spades. Event check-in Spades belong to `events.reward_config.daily_login.spades_per_claim`, alongside XP; zero disables Spades while the shared event Daily Login enablement controls the whole claim. Admin event create/update requests and responses use `reward_config.daily_login.spades_per_claim` (integer, 0–1,000,000,000), not a top-level field. It is persisted atomically with the event audit and shown on event detail. Publication snapshots include the amount in `event_versions.reward_config`. There are no event Spades feature settings. For `type: options`, the selected scalar is stored in `value`; available `{label,value}` choices are stored separately in `options` and displayed as a select control.

### `GET /me/wallet/transactions` *(authenticated, registered only)*

Accepts `page` (default 1) and `per_page` (default 20, maximum 50). Returns `transactions`, `total`, and `page`. Each transaction includes `id`, signed integer `amount`, integer `balance_after`, `reason`, `source`, and `created_at`. Zero-amount reward-processing records are excluded from both the list and total. These endpoints only expose the caller's wallet; guests receive `401`.

`last_claim_date` and `next_reward_day` are `null` when unavailable. `new_skin_grants` contains skin metadata plus its unlock `source`; `unlock_rules` is `null` on these grant entries because the claim response does not reload the catalog rules.

---

## Skins

### `GET /skins` *(authenticated)*

Returns enabled, catalog-visible skins and ordered unlock alternatives. Event-only skins appear when their event is published/enabled, including upcoming and ended events; earning remains restricted to the active event window.

```json
{ "skins": [{ "id": "...", "skin_type": "avatar_frame", "name": "...", "description": "...", "asset_key": "...", "display_order": 10, "unlock_rules": [] }] }
```

### `GET /users/{id}/skins`

Public endpoint returning only the player's currently equipped appearance. An unknown but valid user ID produces an empty `equipped` array.

```json
{ "equipped": [{ "skin_type": "avatar_frame", "skin_id": "...", "asset_key": "..." }] }
```

Returns `400` for an invalid user ID.

### `GET /me/skins` *(authenticated, registered only)*

Returns the caller's enabled owned skins and current equipment. Each owned skin
includes `source` and `equipped` in addition to the catalog fields. Its
`asset_key` is the revision pinned when ownership was granted, not necessarily
the catalog's latest revision. Disabled skins and disabled revisions are omitted.
Owned/equip responses do not reload catalog rules, so `unlock_rules` is `null`.

```json
{
  "owned": [{ "id": "...", "skin_type": "avatar_frame", "name": "...", "description": "...", "asset_key": "...", "display_order": 10, "unlock_rules": null, "source": "achievement:first_win", "equipped": true }],
  "equipped": [{ "skin_type": "avatar_frame", "skin_id": "...", "asset_key": "..." }]
}
```

### `PUT /me/skins/{type}` *(authenticated, registered only)*

Equips an enabled, owned skin revision of the requested type.

```json
{ "skin_id": "<uuid>" }
```

`type` is one of `profile_background`, `player_card_background`, `avatar_frame`, or `display_picture`. Returns the same updated shape as `GET /me/skins`. Returns `400` for a missing skin ID or invalid type and `403` when the skin is not owned by the caller.

### `DELETE /me/skins/{type}` *(authenticated, registered only)*

Unequips the current skin of that type and returns the same updated shape as `GET /me/skins`. The operation succeeds even when no skin of that type is equipped. Returns `400` for an invalid type.

---

## Events

### `GET /events` *(public)*

Returns every enabled event as a lightweight discovery summary. Events are ordered with active events first, upcoming events by nearest start, and ended events by most recent end. Each item includes timing and presentation metadata, its computed status, and the number of enabled skin rewards.

```json
{
  "events": [
    {
      "id": "...",
      "slug": "summer-2026",
      "name": "Summer 2026",
      "summary": "...",
      "starts_at": "2026-08-01T00:00:00Z",
      "ends_at": "2026-09-01T00:00:00Z",
      "app_timezone": "+07:00",
      "status": "active",
      "server_time": "2026-08-27T10:00:00Z",
      "reward_count": 4
    }
  ]
}
```

`hero_asset_key` and `accent_color` are omitted when unavailable. An empty catalog returns `{ "events": [] }`.

### `GET /events/{slug}` *(optional authentication)*

Returns an enabled event, its status (`upcoming`, `active`, or `ended`), server timing information, event daily-login configuration, check-in state, and enabled skin rewards in all three timing states, including unowned rewards. With a registered bearer token, check-in progress and skin ownership are personalized. Anonymous and guest requests receive `authenticated: false` and zero check-in progress. Upcoming and ended rewards are discoverable but cannot be earned outside the active window.

```json
{
  "event": {
    "id": "...",
    "slug": "summer-2026",
    "name": "Summer 2026",
    "summary": "...",
    "description": "...",
    "starts_at": "2026-08-01T00:00:00Z",
    "ends_at": "2026-09-01T00:00:00Z",
    "app_timezone": "+07:00",
    "status": "active",
    "daily_login": { "enabled": true, "xp_per_claim": 100, "spades_per_claim": 40 },
    "server_time": "2026-08-27T10:00:00Z"
  },
  "check_in": { "authenticated": true, "count": 3, "claimed_today": false, "next_claim_at": "2026-08-28T00:00:00Z" },
  "skin_rewards": []
}
```

`hero_asset_key`, `accent_color`, and `next_claim_at` are omitted when unavailable. Returns `404` when the event does not exist or is disabled. Enabled skin rewards appear on the event page before and during the event. After it ends, only rewards the caller owns are returned. Check-ins still open at the scheduled start.

### `POST /events/{slug}/check-ins` *(authenticated, registered only)*

Event attendance stays in `event_check_ins`. Combined history is stored in `event_check_in_reward_events`, one row per event/user/application-local claim date, with the event revision, XP delta, actual credited Spades delta, and timestamp. XP before/after snapshots are not stored in this history. Historical XP rows retain their deltas and revisions with `spades_delta = 0`; no wallet backfill occurs. Attendance, XP, skins, wallet/ledger changes, and reward history commit atomically. Retries and concurrent claims do not create another reward row or credit again, including after event republishing on the same day. `wallet_transactions` remains the authoritative Spades ledger. The endpoint response, including current `xp_after`, is unchanged.

One claim awards today's event XP, configured Spades, and applicable skins together in one database transaction. There is no separate Spades claim button or endpoint. The operation is idempotent within the application-local day; duplicates return zero `xp_delta` and `spades_credited`. Spades amounts and balances are whole-number integers.

```json
{
  "newly_claimed": true,
  "check_in": { "authenticated": true, "count": 4, "claimed_today": true, "next_claim_at": "2026-08-28T00:00:00Z" },
  "xp_delta": 100,
  "spades_credited": 40,
  "spades_balance": 65,
  "xp_after": 1250,
  "level": 6,
  "skin_grants": []
}
```

Returns `404` for an unknown event and `409` when the event is upcoming, ended, or its daily-login rewards are disabled.

---

## Friends

All friends endpoints require authentication and a registered (non-guest) account.

### `GET /friends` *(authenticated)*

Returns the caller's accepted friends and pending requests, enriched with live presence from Redis.

**Response**
```json
{
  "friends": [
    {
      "user_id": "...",
      "display_name": "Bob",
      "username": "bob",
      "avatar_url": "https://...",
      "status": "accepted",
      "online": true,
      "room_id": "..."
    }
  ]
}
```

`status` values: `accepted`, `incoming` (pending request from them), `outgoing` (pending request to them).

### `GET /users/search` *(authenticated)*

Searches registered users by partial username or display name for the add-friend flow. Excludes the caller and blocked relationships. Rate-limited to 30 requests/minute per user. Max 20 results. Short `q` (< 2 chars) returns an empty `results` list (not an error).

**Query params**: `q` (minimum 2 characters for matches)

**Response**
```json
{
  "results": [
    {
      "user_id": "...",
      "username": "bob",
      "display_name": "Bob",
      "avatar_url": "https://..."
    }
  ]
}
```

### `POST /friends/requests` *(authenticated)*

Sends a friend request. Resolves the target by `user_id` or exact `username`. If the target already sent the caller a request, it's auto-accepted.

**Request body**
```json
{ "user_id": "<uuid>" }
```
or
```json
{ "username": "bob" }
```

**Response**
```json
{ "status": "pending" }
```

`status` is `"pending"` for a new outgoing request, or `"accepted"` when a reverse request was auto-accepted.

| Error | Status |
|-------|--------|
| Adding yourself | `400` |
| Blocked | `403` |
| User not found | `404` |

### `POST /friends/requests/{userId}/accept` *(authenticated)*

Accepts an incoming friend request.

**Response**: `204 No Content`

Returns `404` if no pending request from that user.

### `DELETE /friends/{userId}` *(authenticated)*

Removes a friendship, cancels a pending request, or declines an incoming request.

**Response**: `204 No Content`

### `POST /friends/{userId}/block` *(authenticated)*

Blocks a user. Removes any existing friendship or pending request and prevents future requests.

**Response**: `204 No Content`

Returns `400` if trying to block yourself.

---

## Internal Endpoints

These service-to-service endpoints are called by the WebSocket server, not by
browsers, and are intended for the docker-internal network. `INTERNAL_API_SECRET`
is required (the API fails fast at startup if it is unset). Each request must
carry a matching `X-Internal-Secret` header; otherwise the API responds `401`.

### `POST /internal/games`

Persists a completed game and its per-player results. Updates stats, seasons,
rating, XP, and achievements for registered players. Guest players are stored
by display name only (no `user_id`). Practice games should not call this.

**Request body**
```json
{
  "room_id": "...",
  "started_at": "2024-01-01T10:00:00Z",
  "finished_at": "2024-01-01T10:30:00Z",
  "players": [
    {
      "user_id": "...",
      "display_name": "Alice",
      "penalty_points": 5,
      "rank": 1,
      "is_winner": true,
      "is_bot": false,
      "index": 0
    }
  ],
  "initial_hands": [[{ "suit": "spades", "rank": 7 }]],
  "moves": [
    {
      "index": 0,
      "player_index": 0,
      "suit": "spades",
      "rank": 7,
      "type": "play"
    }
  ]
}
```

- `players[].index` is the stable seat (0-based).
- `initial_hands` / `moves` are optional; when present they enable replay.
- Rating is updated and `rating_delta` / `rating_after` are returned only when
  at least two registered players participated. Games against guests or bots
  still update stats and XP but do not create rating events.

**Response** `201 Created`
```json
{
  "game_id": "<uuid>",
  "deltas": [
    {
      "user_id": "...",
      "rating_delta": 12,
      "rating_after": 1212,
      "xp_delta": 40,
      "xp_after": 1240,
      "level": 4
    }
  ]
}
```

### `POST /internal/rooms/{id}/status`

Updates a room's lifecycle status. Body: `{ "status": "in_progress" }`,
`{ "status": "finished" }`, or `{ "status": "waiting" }`.

Supported transitions (including rematch lifecycle):

| From | To | When |
|------|-----|------|
| `waiting` | `in_progress` | Host starts the match |
| `in_progress` | `finished` | Game ends |
| `finished` | `in_progress` | Full rematch (new deal in place) |
| `finished` | `waiting` | Partial rematch / return to lobby |
| `waiting` | `finished` | Edge cleanup paths |
| same status | same | No-op |

**Response**: `204 No Content`

### `DELETE /internal/rooms/{id}/players/{userId}`

Drops a player's membership row when they leave the lobby. Idempotent — removing
a player who is already gone is not an error. Deletes the room when its last
`waiting`-phase player leaves.

**Response**: `204 No Content`

### `POST /internal/rooms/{id}/kick/{userId}`

Removes a player and records the kick so they cannot rejoin the room. Called by
the WS service when the host kicks someone.

**Response**: `204 No Content`

### `POST /internal/rooms/reconcile`

Receives the set of room IDs the WS server currently tracks in memory and
deletes presence-less `waiting` rooms (orphaned lobbies). Body:
`{ "active_room_ids": ["...", "..."] }`. Only `waiting` rooms that are absent
from the set **and** older than a short TTL (2 minutes) are removed.

**Response**
```json
{ "deleted": 1 }
```

### `GET /internal/users/{id}/access`

Returns the current access decision used by the WS server before admitting a
player. A suspended account is denied even when its JWT is otherwise valid.
Like every endpoint in this section, this route requires `X-Internal-Secret`.
