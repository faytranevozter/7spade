-- Spades: an in-game currency. Every configurable amount is one scalar row in
-- feature_settings (BIGINT balances/ledger; Go int64; integers in JSON).
--
-- Daily Login Spades reuses the existing `daily_login` toggle and follows the
-- same base/step/max formula as Daily Login XP, so it needs no toggle of its
-- own. Welcome reward has an enable flag and a separate integer amount. Welcome
-- eligibility is "no prior welcome transaction", not a stored cutoff date --
-- excluding pre-launch accounts is a manual one-off data operation, not code.
-- Event check-in Spades use one per-event amount (zero disables credits); there
-- is no separate global "Spades earning" toggle.

-- Rename in place: retain all historical XP rows, timestamps, indexes and constraints.
-- Historical rows get zero Spades; no wallet grants or historical inference.
ALTER TABLE daily_login_xp_events RENAME TO daily_login_reward_events;
ALTER TABLE daily_login_reward_events DROP COLUMN xp_before, DROP COLUMN xp_after;
ALTER TABLE daily_login_reward_events ADD COLUMN spades_delta BIGINT NOT NULL DEFAULT 0;

-- Event attendance remains separate; reward history stores actual deltas only.
ALTER TABLE event_check_in_xp_events RENAME TO event_check_in_reward_events;
ALTER TABLE event_check_in_reward_events
    DROP COLUMN xp_before,
    DROP COLUMN xp_after,
    ADD COLUMN spades_delta BIGINT NOT NULL DEFAULT 0;

ALTER TABLE feature_settings ADD COLUMN options JSONB;

ALTER TABLE feature_settings DROP CONSTRAINT feature_settings_value_matches_type;
ALTER TABLE feature_settings ADD CONSTRAINT feature_settings_value_matches_type CHECK (
    (type = 'boolean' AND jsonb_typeof(value) = 'boolean')
    OR (type = 'integer' AND jsonb_typeof(value) = 'number' AND value::text ~ '^-?[0-9]+$')
    OR (type = 'float' AND jsonb_typeof(value) = 'number')
    OR (type = 'string' AND jsonb_typeof(value) = 'string')
    OR (type = 'options' AND jsonb_typeof(value) IN ('string', 'number', 'boolean'))
);
ALTER TABLE feature_settings ADD CONSTRAINT feature_settings_options_valid CHECK (
    (type <> 'options' AND options IS NULL)
    OR (type = 'options' AND jsonb_typeof(options) = 'array' AND jsonb_array_length(options) > 0)
);

INSERT INTO feature_settings (key, type, value) VALUES
    ('daily_login_spades_base', 'integer', '0'::jsonb),
    ('daily_login_spades_step', 'integer', '0'::jsonb),
    ('daily_login_spades_max', 'integer', '0'::jsonb),
    ('spades_welcome_enabled', 'boolean', 'false'::jsonb),
    ('spades_welcome_amount', 'integer', '0'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE user_wallets (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Zero-amount rows record processed rewards without changing the balance.
-- The operation key prevents retries from crediting the same reward twice.
CREATE TABLE wallet_transactions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES user_wallets(user_id) ON DELETE CASCADE,
    amount BIGINT NOT NULL,
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
    reason TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    operation_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, operation_key)
);
CREATE INDEX wallet_transactions_history ON wallet_transactions(user_id, created_at DESC, id DESC);
