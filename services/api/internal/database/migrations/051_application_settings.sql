-- A new filename allows installations that already applied any of the
-- superseded 048-050 migrations to pick up missing settings safely.
INSERT INTO feature_settings (key, type, value) VALUES
    ('quick_play_casual', 'boolean', 'true'::jsonb),
    ('quick_play_ranked', 'boolean', 'true'::jsonb),
    ('quick_play_cooldown_ms', 'integer', '3000'::jsonb),
    ('leaderboard_min_games', 'integer', '5'::jsonb),
    ('default_turn_timer_seconds', 'integer', '60'::jsonb),
    ('announcement_enabled', 'boolean', 'false'::jsonb),
    ('announcement_message', 'string', '""'::jsonb),
    ('announcement_severity', 'string', '"info"'::jsonb),
    ('announcement_start', 'string', '""'::jsonb),
    ('announcement_end', 'string', '""'::jsonb),
    ('game_xp_participation', 'integer', '50'::jsonb),
    ('game_xp_winner_bonus', 'integer', '25'::jsonb),
    ('game_xp_bot_games_enabled', 'boolean', 'true'::jsonb),
    ('friend_request_daily_limit', 'integer', '30'::jsonb),
    ('player_emote_cooldown_ms', 'integer', '1000'::jsonb),
    ('spectator_emote_cooldown_ms', 'integer', '2000'::jsonb),
    ('oauth_google_enabled', 'boolean', 'true'::jsonb),
    ('oauth_github_enabled', 'boolean', 'true'::jsonb),
    ('oauth_telegram_enabled', 'boolean', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;
