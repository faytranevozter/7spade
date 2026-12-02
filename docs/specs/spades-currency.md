# Spades Currency

Status: Implemented, unreleased. Launch reward amounts still require approval.
This document reflects the agreed scalar-settings and single-ledger design.

## 1. Overview

Introduce **Spades**, Seven Spade's in-game currency. The internal currency identifier is `spades`.

Players earn Spades through:
- A one-time welcome reward.
- Daily Login rewards.
- Event rewards.

Skin purchasing and bet mode are deferred. The current release lets players earn and accumulate Spades; spending flows will be specified separately.

**Daily Login has one existing progression and one manual claim action, with completely separate XP and Spades reward configurations.**

**Welcome and global Daily Login configuration live in `feature_settings`. Event-specific rewards live in `events.reward_config`, alongside XP.**

## 2. Scope

### First release

1. Player wallet and transaction history.
2. One-time welcome reward.
3. Spades integrated into the existing manual Daily Login claim.
4. Independent Daily Login Spades base, per-streak-day increment, and maximum.
5. Configurable Spades event rewards.
6. Player-facing balance and reward interfaces.
7. Admin configuration and wallet visibility.
8. Duplicate protection and transactional consistency.

### Future release

- Skin prices, purchasability, purchases, and shop interfaces.
- All bet-mode behavior and configuration, including stakes, winnings, reservations, refunds, and settlement.

Ordinary match rewards are excluded from the proposed first release, interpreting completed-match earnings as belonging to future bet mode. Real-money purchases, cash-out, player transfers, and currency conversion are outside this specification.

## 3. Configuration storage: feature_settings

### Required source of truth

Application-wide Spades values are persisted in `feature_settings`, using the project's existing settings access and administration patterns. This includes:

- Welcome reward enable flag and amount.
- Independent Daily Login Spades base/step/max values, sharing the existing `daily_login` toggle.
- Event Spades amounts are the exception: they belong to `events.reward_config.daily_login.spades_per_claim`.
- Any configurable limits or rollout policies required by the current reward and wallet scope.

Do not introduce a separate Spades configuration table, environment-variable configuration, or frontend-owned configuration. Code defaults may be used to seed settings, but administrators must be able to manage the persisted configuration.

Existing Daily Login XP settings remain independent. Spades must neither reuse their keys nor derive values from XP configuration. Existing shared Daily Login rules remain authoritative; Spades must not create a second timezone, streak, or reset configuration.

### Persisted settings

Each setting holds one scalar value. There is no global Spades earning toggle.

| Setting | Value |
|---|---|
| `spades_welcome_enabled` | Boolean; when false the welcome reward is not delivered and does not consume eligibility |
| `spades_welcome_amount` | Nonnegative integer; granted once when the welcome reward is enabled |
| `daily_login_spades_base` | Nonnegative integer, seeded as zero |
| `daily_login_spades_step` | Nonnegative integer, seeded as zero |
| `daily_login_spades_max` | Nonnegative integer, seeded as zero |
| `events.reward_config.daily_login.spades_per_claim` | Event-owned nonnegative integer; zero disables Spades |

The `value` column remains JSONB for scalar storage. For `type=options`, a separate `options` column contains `{label,value}` choices and `value` stores the selected scalar; the admin editor uses a select, not a JSON editor.

### Configuration lifecycle

- Validate all writes server-side.
- Changes require appropriate existing admin permissions and audit entries.
- Each setting write and its audit entry commit atomically. Grouped UI saves currently issue separate setting writes and can partially succeed.
- Settings use last-write-wins; there is no settings version column or expected-version contract.
- Changes apply immediately to future claims; there are no pending schedules or revisions.
- Transactions record the actual applied amount for historical traceability.
- Historical audit records and applied snapshots are evidence of past operations, not live configuration sources.
- Missing or invalid configuration must not fall back to an arbitrary reward. Configuration absence must resolve to a documented disabled/unavailable state; corrupted required configuration must produce a recoverable error before any partial grant.

### Operational data is separate

Wallet balances, ledger entries, existing skin ownership, event progress, and admin audit records belong in their appropriate operational tables. They are not configuration and must not be stored in `feature_settings`. `wallet_transactions` also records processed zero-amount rewards; there is no separate Spades claims table.

Existing skin metadata and event definitions remain in their domain tables. Event Spades is stored beside XP in `events.reward_config` and captured in `event_versions.reward_config` when published. No event Spades keys are stored in `feature_settings`.

## 4. Core currency rules

- Use whole-number amounts.
- Balances cannot become negative.
- All balance changes are server-authoritative.
- Every nonzero balance change creates a transaction record.
- Each reward affects the balance at most once.
- Clients cannot select authoritative reward amounts or resulting balances.
- Balances persist independently of sessions, server restarts, and login streak resets.
- Configuration changes never rewrite historical awards.
- Proposed eligibility: registered accounts only; guests register before earning.

## 5. Wallet and transaction history

### Wallet

Each eligible account has one wallet containing its user ID, current spendable balance, creation timestamp, and last-update timestamp. Wallet creation is safe to retry.

### Transactions

Each processed reward, including zero amounts, records:

| Field | Purpose |
|---|---|
| Transaction ID | Unique identifier |
| User ID | Wallet owner |
| Amount | Signed credit or debit |
| Balance after | Balance immediately after the operation |
| Reason | Welcome, Daily Login, event reward |
| Source reference | Welcome grant, Daily Login claim, or event reward occurrence |
| Operation key | Duplicate prevention |
| Created at | Server timestamp |

Balance changes and ledger inserts commit together. Concurrent grants cannot lose updates. Ledger records are immutable; future corrections must append compensating transactions. Balances and history must be reconcilable. Player debit operations are outside the current scope.

`UNIQUE (user_id, operation_key)` prevents duplicate rewards. The wallet row is locked while checking and applying an operation. Zero-amount records leave the balance unchanged and are excluded from player-visible history and its pagination total.

## 6. One-time welcome reward

- Award once per eligible account using the dedicated welcome configuration in `feature_settings`.
- Persist a unique grant identity so retries, repeat logins, and multiple devices cannot duplicate it.
- Changes to the amount do not requalify previously rewarded accounts.
- Proposed delivery: automatic grant when the account first becomes eligible, followed by an informational notification.
- Configure an enable flag (`spades_welcome_enabled`) and a nonnegative integer amount (`spades_welcome_amount`), independently from Daily Login and events.

Authentication flows (registration, sign-in, OAuth, refresh) attempt the grant; wallet reads never grant it. Eligibility is no prior `welcome` operation in `wallet_transactions`, with no account-creation cutoff. When the reward is disabled, no grant or ledger row is recorded, so the account stays eligible for a later enable; an enabled reward with a zero amount still records a zero-amount first operation, consuming eligibility and preventing later increases from backfilling. Existing-account exclusion is a manual operation outside the migration; no existing users are seeded automatically. Until that manual exclusion occurs, any account without a welcome transaction is eligible. Only the launch amount remains pending approval.

## 7. Daily Login integration

### Shared progression and manual claim

Retain the existing Daily Login claim button, eligibility, claim date, streak/progression, missed-day behavior, application timezone, and daily boundary.

The existing claim grants:
1. XP from the existing XP configuration.
2. Spades from the independent Spades formula settings in `feature_settings`.
3. Existing applicable skin rewards.

There is no separate daily Spades claim endpoint, claim button, streak, or cooldown.

### Independent Spades formula

Provide three scalar settings, shown directly below XP in the existing admin Daily login control. Do not derive amounts from XP or modify XP when editing Spades.

The existing XP keys are `daily_login_xp_base`, `daily_login_xp_step`, and `daily_login_xp_max`. Spades uses independent `daily_login_spades_base`, `daily_login_spades_step`, and `daily_login_spades_max` keys.

For valid positive base and step, the reward is `min(base + (streakDay - 1) * step, max)`, mirroring XP. A nonpositive base or step, an invalid streak day, or max below base yields zero. Values are nonnegative whole numbers, with supported Spades rewards capped at 1,000,000,000. All three Spades settings default to zero. There is no per-day array, independent cycle, or separate Spades toggle.

### Claim flow

1. Fetch claim eligibility and reward preview.
2. Display XP, Spades, and applicable skins together.
3. Player selects the existing Claim button.
4. Server determines the eligible day and resolves each reward configuration independently.
5. Commit claim progression, XP, skin grants, wallet credit, and ledger entry atomically.
6. Show awarded amounts and refresh balance.

For example: `Daily Login — Day 3: 100 XP + 60 Spades` (illustrative).

### Consistency

Global Daily Login history is stored in `daily_login_reward_events` (renamed in place from `daily_login_xp_events` by unreleased migration `052_spades_currency.sql`). Its columns are `user_id`, `claim_date`, `streak_day`, `xp_delta`, `spades_delta`, and `created_at`; unnecessary `xp_before` and `xp_after` columns are dropped in the same migration. Rows, timestamps, indexes, and remaining constraints are preserved. New `spades_delta BIGINT NOT NULL DEFAULT 0` records actual credited Spades, not the preview amount. Historical rows receive zero without retroactive grants. One row per user/claim date records both XP and Spades after the wallet credit, within the same transaction as progression, skins, XP, and ledger writes. Any insert failure rolls back all claim effects. `wallet_transactions` remains the authoritative Spades ledger and duplicate protection; the combined history is not another claims table. The claim response's current XP and level remain unchanged. `player_xp_events` is unchanged; event history is described below.

- A failure rolls back all claim effects and permits retry.
- Concurrent or repeated requests grant rewards only once.
- A lost response cannot cause a duplicate award.
- Disabled or zero Spades rewards do not block existing XP/skin claims.
- Distinguish intentionally disabled configuration from a configuration read failure; do not silently omit an enabled reward during an outage.

### Time and configuration changes

- Use existing server-side Daily Login application timezone/date rules, not client time or a separate UTC boundary.
- Formula changes apply immediately to future claims using `feature_settings`.
- Changes never reset streaks or recalculate completed claims.

### Launch behavior

- Preserve existing streaks and claim dates.
- A player who already claimed before activation cannot claim again that day.
- Do not retroactively credit historical claims.

## 8. Event rewards

- Support configurable Spades alongside existing event reward types.
- Store Spades per claim in `events.reward_config.daily_login.spades_per_claim`, alongside the event's XP and shared claim enablement.
- Follow existing event eligibility, availability, and claim mechanisms.
- Validate eligibility server-side.
- Credit once per eligible reward occurrence.
- For recurring rewards, the uniqueness identity includes the occurrence rather than only the event.
- Record the event/reward source and actual amount in wallet history.
- Multi-reward event claims must commit consistently.
- `event_check_ins` remains attendance state. `event_check_in_reward_events` records `event_id`, `event_revision`, `user_id`, `claim_date`, `xp_delta`, actual credited `spades_delta`, and `created_at`. Migration `052_spades_currency.sql` renames the old XP history in place, drops XP before/after snapshots, and adds `spades_delta BIGINT NOT NULL DEFAULT 0`. Historical XP deltas, revisions, timestamps, indexes, and remaining constraints are preserved with no Spades backfill. Uniqueness remains `(event_id, user_id, claim_date)` regardless of revision; the revision foreign key still references `event_versions`. The history insert happens after ledger credit in the same transaction as attendance, XP, and skins. A ledger or history insertion failure rolls everything back. `wallet_transactions` remains authoritative for Spades and duplicate protection.
- Configuration edits do not reopen claims or alter past awards.

If an event Daily Login reward supports Spades, configure it independently from the global Daily Login Spades schedule while preserving the event's existing claim behavior.

## 9. Player interface

### Balance and history

- Display Spades balance in the navigation or lobby header.
- Format amounts consistently and refresh after reward grants and claims.
- Preserve last-known balance on temporary failures; do not display failed loads as zero.
- Provide paginated transaction history with reason, signed amount, timestamp, and source label.
- Include loading, empty, and error states.

### Daily Login

Extend the existing card/modal to show XP, Spades, applicable skin rewards, shared claim status, progression, and next-claim timing. One click claims all applicable rewards.

### Welcome

Show the amount actually granted. Notification display or dismissal must never itself trigger another grant.

## 10. Admin interface

- Welcome settings: a separate enable toggle and integer amount. The toggle defaults off. An enabled reward at zero consumes eligibility without adding Spades. There is no cutoff editor.
- Daily Login Spades base/step/max appear below XP in the existing Daily login configuration.
- Existing XP settings remain independently editable.
- Event editors manage Spades configuration through the event create/update API, not application settings.
- Frontend `EventRewardConfig.daily_login` contains `spades_per_claim` beside `xp_per_claim`; admin requests and responses use `reward_config.daily_login.spades_per_claim`, not a duplicate top-level property.
- Create and edit event forms show Spades per claim directly below XP. The amount saves in the same transaction as the event and its audit record. Admin event detail displays it read-only; no separate Spades toggle or save action is required.
- Wallet views show player balance and transaction/source history.
- Follow existing authorization conventions.
- Audit configuration changes with administrator, before/after values, timestamp, resource, and effective time.

Manual admin balance adjustments are optional and deferred from the core release.

## 11. API contract

New route names below are proposed; existing Daily Login routes are retained.

### Wallet

- `GET /me/wallet`: authenticated player's balance.
- `GET /me/wallet/transactions`: paginated authenticated player's history.

Players cannot use these routes to access another player's wallet.

### Daily Login

Extend:
- `GET /me/login-streak`
- `POST /me/login-streak/claim`

Preserve existing fields and add available Spades reward, amount newly credited, and current balance as JSON integers. Reward preview and newly granted amount must be distinct. Duplicate claims report no new credit. There is no configuration revision field.

### Configuration administration

Use the existing feature-settings administration flow for welcome and global Daily Login values. Event create/update operations persist event-specific Spades in `events.reward_config`, and publishing snapshots that configuration with the event revision.

### Errors

Follow existing HTTP/error conventions with stable codes for authentication, account eligibility, unavailable rewards, and invalid configuration.

## 12. Backend and persistence

- PostgreSQL is authoritative for balances, ledger operation identities, and configuration.
- Redis may cache or notify but cannot be the authoritative balance/configuration source.
- Wallet operations must join caller-owned database transactions so Daily Login and event reward claims can commit atomically.
- Enforce operation uniqueness in the database, not only application checks.

| Operation | Duplicate-prevention identity |
|---|---|
| Welcome | User + welcome reward |
| Daily Login | User + existing claim date |
| Event | User + event reward + occurrence |

Use integer storage and validated numeric limits, and serialize amounts as JSON integers (numbers). Amounts are bounded well below JavaScript's safe-integer limit (2^53), so exact whole-number values are preserved end to end without overflow or precision loss.

The unreleased feature is contained in `052_spades_currency.sql`, creating `user_wallets`, `wallet_transactions`, the options column, and scalar default settings including `spades_welcome_enabled`. It creates no separate claims table, settings version column, configuration revision column, or existing-user seed data.

## 13. Existing integration points

| Area | Location |
|---|---|
| Daily Login repository | `services/api/internal/repository/login_progress.go` |
| Daily Login handlers/response | `services/api/internal/handler/stats.go` |
| Player Daily Login client | `web/src/api/loginProgress.ts` |
| Daily Login DTO | `web/src/api/auth.ts` |
| Daily Login card | `web/src/components/DailyLoginCard.tsx` |
| Daily Login modal | `web/src/components/DailyLoginXPModal.tsx` |
| Lobby integration | `web/src/pages/LobbyPage.tsx` |
| Admin settings UI | `admin-web/src/pages/SettingsPage.tsx` |
| Admin settings operations | `services/admin-api/internal/handler/admin.go` |
| Event repository | `services/api/internal/repository/events.go` |

Extend existing flows and settings infrastructure rather than introducing a parallel Daily Login system or configuration store.

## 14. Acceptance criteria

### Configuration

- [ ] Application-wide Spades values are in `feature_settings`; event-specific values are in `events.reward_config`.
- [ ] No separate authoritative Spades configuration table, environment variable, or frontend setting exists.
- [ ] XP and Spades schedules/settings are independent.
- [ ] Event Spades reward amounts resolve from `events.reward_config`.
- [ ] Configuration writes are validated, authorized, audited, and last-write-wins.
- [ ] Operational wallet/claim data is not stored in `feature_settings`.

### Wallet and welcome

- [ ] Eligible players can view their balance and history.
- [ ] Every nonzero change has a ledger entry.
- [ ] Concurrent grants cannot lose balance updates.
- [ ] Retries cannot duplicate credits.
- [ ] Welcome reward is granted at most once under the approved eligibility policy.

### Daily Login

- [ ] One manual claim grants XP, Spades, and applicable existing rewards.
- [ ] Spades amounts come from independent base/step/max configuration.
- [ ] Changing either reward configuration does not change the other.
- [ ] Existing timezone, progression, and missed-day rules remain authoritative.
- [ ] Failures roll back all claim effects.
- [ ] Concurrent/repeated claims award once.
- [ ] Zero/disabled Spades rewards do not block existing claims.
- [ ] Previously claimed days do not reopen at launch.

### Events

- [ ] Event eligibility is enforced and each occurrence awards at most once.

### Administration

- [ ] Authorized admins can configure rewards and inspect wallets.
- [ ] Invalid formula values and reward amounts are rejected.
- [ ] Configuration changes retain audit history.

## 15. Verification

Integration tests cover:
- Concurrent claims and duplicate welcome/event grants.
- Daily boundaries, timezone behavior, missed-day progression, formula increments and caps.
- Independent XP/Spades configuration.
- Failure rollback across claim state, XP, skins, wallet, and ledger.
- Audited last-write-wins settings updates and configuration read failures.
- Concurrent grants from different reward sources without lost balance updates.
- Zero-amount welcome processing, prevention of later backfill, and filtering zero transactions from visible history.

End-to-end checks cover shared Daily Login display/claim, wallet refresh/history, independent admin configuration, and recovery after lost claim responses.

## 16. Delivery sequence

1. Wallet storage, atomic operations, duplicate protection, and history.
2. Validated `feature_settings` entries and independent Spades administration.
3. Shared Daily Login transaction and UI.
4. Welcome and event grants.
5. Admin wallet visibility, rollout, and verification.

## 17. Remaining product decisions

| Decision | Proposed default/status |
|---|---|
| Account eligibility | Registered accounts only |
| Welcome delivery | Automatic once eligible |
| Welcome eligibility milestone | First authentication flow with no prior welcome transaction |
| Existing-account welcome grant | Manual exclusion outside migration; unmarked accounts remain eligible |
| Accounts authenticated while welcome is zero | Zero transaction consumes welcome eligibility; no later backfill |
| Welcome amount | Requires approval |
| Daily Login base/step/max amounts | Requires approval; seeded as zero |
| Formula edits | Immediate for future claims, no streak reset |
| Ordinary match earnings | None; bet-mode earnings later |
| Manual admin adjustments | Deferred |

Confirmed foundation: **Spades**, shared manual Daily Login claims, independent base/step/max application settings, event-owned reward configuration, and one wallet ledger for both zero and nonzero processed rewards.
