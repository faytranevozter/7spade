import { type FormEvent, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  getApplicationSettings,
  updateApplicationSetting,
} from '../api/settings'
import { useAuth } from '../hooks/useAuth'
import { ToggleField } from '../components/ToggleField'
import { Notice } from '../components/Feedback'
import { AdminPage, AdminPageHeader, AdminPanel } from '../components/AdminPage'
import type { FeatureSetting } from '../api/settings'

const spadesInputClass =
  'border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input min-w-0 border px-3 py-2'
const spadesSaveClass =
  'bg-admin-accent border-admin-accent-border text-admin-button-ink rounded-admin-input w-full border px-5 py-2.5 font-bold disabled:opacity-50 sm:w-fit'

function SettingsFeedback({
  error,
  status,
}: {
  error?: string
  status?: string
}) {
  if (error) return <Notice variant="error">{error}</Notice>
  if (!status) return null
  return (
    <div
      role="status"
      className="border-admin-success-border bg-admin-success-bg text-admin-success rounded-admin-input mt-4 flex items-start gap-2 border px-3 py-2 text-sm"
    >
      <span aria-hidden="true" className="shrink-0">
        ✓
      </span>
      <span className="min-w-0 wrap-break-word">{status}</span>
    </div>
  )
}

function SpadesSaveFields({
  title,
  reason,
  onReasonChange,
  saving,
  disabled,
  error,
  status,
}: {
  title: string
  reason: string
  onReasonChange: (reason: string) => void
  saving: boolean
  disabled: boolean
  error?: string
  status?: string
}) {
  return (
    <>
      <div className="border-admin-border-divider mt-6 grid gap-3 border-t pt-5">
        <label className="text-admin-ink grid gap-2 text-sm font-medium">
          Reason for change
          <textarea
            aria-label={`${title} reason for change`}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
            rows={2}
            required
            disabled={disabled || saving}
            className={`${spadesInputClass} focus-visible:outline-admin-accent`}
          />
        </label>
        <button
          type="submit"
          disabled={disabled || saving || !reason.trim()}
          className={spadesSaveClass}
        >
          {saving ? 'Saving...' : `Save ${title}`}
        </button>
      </div>
      <SettingsFeedback error={error} status={status} />
    </>
  )
}

type DailyLoginFormula = {
  xp_base: number
  xp_step: number
  xp_max: number
  spades_base: number
  spades_step: number
  spades_max: number
}

const dailyLoginFormulaKeys = {
  xp_base: 'daily_login_xp_base',
  xp_step: 'daily_login_xp_step',
  xp_max: 'daily_login_xp_max',
  spades_base: 'daily_login_spades_base',
  spades_step: 'daily_login_spades_step',
  spades_max: 'daily_login_spades_max',
} as const

const numericControls = [
  {
    key: 'leaderboard_min_games',
    title: 'Leaderboard minimum games',
    min: 0,
    max: 100,
    description: 'Completed games required to qualify for the leaderboard.',
  },
  {
    key: 'quick_play_cooldown_ms',
    title: 'Quick Play cooldown (ms)',
    min: 1000,
    max: 60000,
    description: 'Minimum delay between matchmaking attempts.',
  },
  {
    key: 'default_turn_timer_seconds',
    title: 'Default room turn timer',
    min: 30,
    max: 120,
    description:
      'Timer for new rooms when no timer is supplied. Allowed values: 30, 60, 90, 120 seconds.',
  },
  {
    key: 'game_xp_participation',
    title: 'Game participation XP',
    min: 0,
    max: 1000,
    description: 'XP awarded for completing a non-practice game.',
  },
  {
    key: 'game_xp_winner_bonus',
    title: 'Game winner bonus XP',
    min: 0,
    max: 1000,
    description: 'Additional XP awarded to winners.',
  },
  {
    key: 'friend_request_daily_limit',
    title: 'Daily friend request limit',
    min: 1,
    max: 500,
    description:
      'Maximum friend request attempts per player in a 24-hour window.',
  },
  {
    key: 'player_emote_cooldown_ms',
    title: 'Player emote cooldown (ms)',
    min: 250,
    max: 30000,
    description: 'Minimum gap between emotes from one seated player.',
  },
  {
    key: 'spectator_emote_cooldown_ms',
    title: 'Spectator emote cooldown (ms)',
    min: 250,
    max: 30000,
    description: 'Minimum gap between emotes from one spectator.',
  },
  {
    key: 'spades_welcome_amount',
    title: 'Welcome Spades reward',
    min: 0,
    max: 1_000_000_000,
    description:
      "Spades granted once on a new account's first authenticated request, when the welcome reward is enabled.",
  },
] as const

const tabs = [
  { id: 'access', label: 'Access' },
  { id: 'matchmaking', label: 'Matchmaking' },
  { id: 'experience', label: 'Experience' },
  { id: 'spades', label: 'Spades' },
  { id: 'defaults', label: 'Defaults' },
  { id: 'announcements', label: 'Announcements' },
] as const

const controlGroups = [
  {
    title: 'Account access',
    description: 'Control how players enter the application.',
    controls: [
      {
        key: 'new_registrations',
        title: 'New registrations',
        description:
          'Controls email/password and first-time OAuth account creation. Existing accounts can still sign in.',
      },
      {
        key: 'guest_access',
        title: 'Guest access',
        description:
          'Controls creation of new guest sessions. Existing guest sessions remain valid.',
      },
      ...(['Google', 'GitHub', 'Telegram'] as const).map((provider) => ({
        key: `oauth_${provider.toLowerCase()}_enabled`,
        title: `${provider} sign-in`,
        description: `Allow ${provider} sign-in when its server credentials are configured. Email/password sign-in remains available.`,
      })),
    ],
  },
  {
    title: 'Rooms and games',
    description: 'Control room discovery and progression into live games.',
    controls: [
      {
        key: 'room_creation',
        title: 'Room creation',
        description:
          'Controls creation of public, private, and practice rooms. Existing rooms remain available.',
      },
      {
        key: 'quick_play',
        title: 'Quick Play',
        description:
          'Controls casual and ranked matchmaking. Manual room creation and joining remain available.',
      },
      {
        key: 'quick_play_casual',
        title: 'Casual Quick Play',
        description: 'Allow players to enter unranked matchmaking.',
      },
      {
        key: 'quick_play_ranked',
        title: 'Ranked Quick Play',
        description: 'Allow registered players to enter ranked matchmaking.',
      },
      {
        key: 'new_game_starts',
        title: 'New game starts',
        description:
          'Controls starting new games from waiting rooms. Games already in progress are not interrupted.',
      },
    ],
  },
  {
    title: 'Player experience',
    description: 'Control optional social and engagement features.',
    controls: [
      {
        key: 'spectator_access',
        title: 'Spectator access',
        description:
          'Controls new spectator connections to live games. Players can continue their games normally.',
      },
      {
        key: 'emotes',
        title: 'Emotes',
        description:
          'Controls sending emotes during games. Other game communication and actions remain available.',
      },
      {
        key: 'daily_login',
        title: 'Daily login',
        description:
          'Controls daily streak claims, XP, and login-streak cosmetic rewards. Disabled days may break streaks.',
      },
      {
        key: 'announcement_enabled',
        title: 'Maintenance announcement',
        description:
          'Enable the player-facing maintenance announcement banner.',
      },
      {
        key: 'game_xp_bot_games_enabled',
        title: 'Bot game XP',
        description:
          'Allow games containing bots to award XP to registered players.',
      },
    ],
  },
] as const

export function SettingsPage() {
  const { token, admin } = useAuth()
  const [settings, setSettings] = useState<Record<string, boolean>>({})
  const [optionSettings, setOptionSettings] = useState<
    Record<string, FeatureSetting>
  >({})
  const [optionDrafts, setOptionDrafts] = useState<Record<string, string>>({})
  const [persisted, setPersisted] = useState<Record<string, boolean>>({})
  const [dailyLoginFormula, setDailyLoginFormula] = useState<DailyLoginFormula>(
    {
      xp_base: 10,
      xp_step: 5,
      xp_max: 50,
      spades_base: 0,
      spades_step: 0,
      spades_max: 0,
    },
  )
  const [persistedDailyLoginFormula, setPersistedDailyLoginFormula] =
    useState<DailyLoginFormula>({
      xp_base: 10,
      xp_step: 5,
      xp_max: 50,
      spades_base: 0,
      spades_step: 0,
      spades_max: 0,
    })
  const [integers, setIntegers] = useState<Record<string, number>>({})
  const [persistedIntegers, setPersistedIntegers] = useState<
    Record<string, number>
  >({})
  const [strings, setStrings] = useState<Record<string, string>>({})
  const [persistedStrings, setPersistedStrings] = useState<
    Record<string, string>
  >({})
  const [searchParams, setSearchParams] = useSearchParams()
  const tab =
    tabs.find((item) => item.id === searchParams.get('tab'))?.id ?? 'access'
  const setTab = (id: (typeof tabs)[number]['id']) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', id)
    setSearchParams(next)
  }
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingKeys, setSavingKeys] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const [providerConfiguration, setProviderConfiguration] = useState<
    Record<string, boolean>
  >({})
  const canWrite = admin?.permissions.includes('settings.write') ?? false

  useEffect(() => {
    if (tab !== 'access') return
    let cancelled = false
    const refresh = () => {
      fetch(
        `${import.meta.env.VITE_API_URL ?? 'http://localhost:8080'}/application-controls`,
      )
        .then((response) => {
          if (!response.ok) throw new Error('Provider status unavailable')
          return response.json() as Promise<Record<string, boolean>>
        })
        .then((controls) => {
          if (!cancelled) setProviderConfiguration(controls)
        })
        .catch(() => {
          if (!cancelled) setProviderConfiguration({})
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refresh)
    }
  }, [tab])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    getApplicationSettings(token)
      .then((loaded) => {
        if (!cancelled) {
          const values = Object.fromEntries(
            loaded
              .filter((setting) => setting.type === 'boolean')
              .map((setting) => [setting.key, setting.value as boolean]),
          )
          setSettings(values)
          setPersisted(values)
          setOptionSettings(
            Object.fromEntries(
              loaded
                .filter((item) => item.type === 'options')
                .map((item) => [item.key, item]),
            ),
          )
          setOptionDrafts(
            Object.fromEntries(
              loaded
                .filter((item) => item.type === 'options')
                .map((item) => [item.key, JSON.stringify(item.value)]),
            ),
          )
          const integerValues = Object.fromEntries(
            loaded
              .filter((setting) => setting.type === 'integer')
              .map((setting) => [setting.key, setting.value as number]),
          )
          setIntegers(integerValues)
          setPersistedIntegers(integerValues)
          const stringValues = Object.fromEntries(
            loaded
              .filter((setting) => setting.type === 'string')
              .map((setting) => [setting.key, setting.value as string]),
          )
          setStrings(stringValues)
          setPersistedStrings(stringValues)
          if (
            Object.values(dailyLoginFormulaKeys).every(
              (key) => key in integerValues,
            )
          ) {
            const formula = {
              xp_base: integerValues[dailyLoginFormulaKeys.xp_base],
              xp_step: integerValues[dailyLoginFormulaKeys.xp_step],
              xp_max: integerValues[dailyLoginFormulaKeys.xp_max],
              spades_base: integerValues[dailyLoginFormulaKeys.spades_base],
              spades_step: integerValues[dailyLoginFormulaKeys.spades_step],
              spades_max: integerValues[dailyLoginFormulaKeys.spades_max],
            }
            setDailyLoginFormula(formula)
            setPersistedDailyLoginFormula(formula)
          }
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error ? cause.message : 'Failed to load settings',
          )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  async function save(event: FormEvent, key: string, title: string) {
    event.preventDefault()
    const reason = reasons[key]?.trim()
    if (
      !token ||
      !canWrite ||
      loading ||
      savingKeys[key] ||
      settings[key] === undefined ||
      (settings[key] === persisted[key] &&
        (key !== 'daily_login' ||
          JSON.stringify(dailyLoginFormula) ===
            JSON.stringify(persistedDailyLoginFormula))) ||
      !reason
    )
      return
    setSavingKeys((current) => ({ ...current, [key]: true }))
    setErrors((current) => ({ ...current, [key]: '' }))
    setStatuses((current) => ({ ...current, [key]: '' }))
    try {
      if (key === 'daily_login') {
        const updates: Array<[string, boolean | number]> = []
        if (dailyLoginFormula.xp_max > persistedDailyLoginFormula.xp_max)
          updates.push([dailyLoginFormulaKeys.xp_max, dailyLoginFormula.xp_max])
        if (dailyLoginFormula.xp_base !== persistedDailyLoginFormula.xp_base)
          updates.push([
            dailyLoginFormulaKeys.xp_base,
            dailyLoginFormula.xp_base,
          ])
        if (dailyLoginFormula.xp_step !== persistedDailyLoginFormula.xp_step)
          updates.push([
            dailyLoginFormulaKeys.xp_step,
            dailyLoginFormula.xp_step,
          ])
        if (dailyLoginFormula.xp_max < persistedDailyLoginFormula.xp_max)
          updates.push([dailyLoginFormulaKeys.xp_max, dailyLoginFormula.xp_max])
        if (
          dailyLoginFormula.spades_max > persistedDailyLoginFormula.spades_max
        )
          updates.push([
            dailyLoginFormulaKeys.spades_max,
            dailyLoginFormula.spades_max,
          ])
        if (
          dailyLoginFormula.spades_base !==
          persistedDailyLoginFormula.spades_base
        )
          updates.push([
            dailyLoginFormulaKeys.spades_base,
            dailyLoginFormula.spades_base,
          ])
        if (
          dailyLoginFormula.spades_step !==
          persistedDailyLoginFormula.spades_step
        )
          updates.push([
            dailyLoginFormulaKeys.spades_step,
            dailyLoginFormula.spades_step,
          ])
        if (
          dailyLoginFormula.spades_max < persistedDailyLoginFormula.spades_max
        )
          updates.push([
            dailyLoginFormulaKeys.spades_max,
            dailyLoginFormula.spades_max,
          ])
        if (settings[key] !== persisted[key]) updates.push([key, settings[key]])
        for (const [settingKey, value] of updates) {
          await updateApplicationSetting(token, settingKey, value, reason)
        }
        setPersisted((current) => ({ ...current, [key]: settings[key] }))
        setPersistedDailyLoginFormula(dailyLoginFormula)
      } else {
        const setting = await updateApplicationSetting(
          token,
          key,
          settings[key],
          reason,
        )
        setSettings((current) => ({
          ...current,
          [key]: setting.value as boolean,
        }))
        setPersisted((current) => ({
          ...current,
          [key]: setting.value as boolean,
        }))
      }
      setReasons((current) => ({ ...current, [key]: '' }))
      setStatuses((current) => ({
        ...current,
        [key]:
          key === 'daily_login'
            ? `${title} settings saved`
            : `${title} ${settings[key] ? 'enabled' : 'disabled'}`,
      }))
    } catch (cause) {
      setErrors((current) => ({
        ...current,
        [key]:
          cause instanceof Error ? cause.message : 'Failed to update setting',
      }))
    } finally {
      setSavingKeys((current) => ({ ...current, [key]: false }))
    }
  }

  async function saveNumber(event: FormEvent, key: string) {
    event.preventDefault()
    if (
      !token ||
      !canWrite ||
      !reasons[key]?.trim() ||
      !Number.isInteger(integers[key])
    )
      return
    setSavingKeys((current) => ({ ...current, [key]: true }))
    setErrors((current) => ({ ...current, [key]: '' }))
    try {
      setStatuses((current) => ({ ...current, [key]: '' }))
      const setting = await updateApplicationSetting(
        token,
        key,
        integers[key],
        reasons[key].trim(),
      )
      setPersistedIntegers((current) => ({
        ...current,
        [key]: setting.value as number,
      }))
      setReasons((current) => ({ ...current, [key]: '' }))
      setStatuses((current) => ({ ...current, [key]: 'Saved' }))
    } catch (cause) {
      setErrors((current) => ({
        ...current,
        [key]: cause instanceof Error ? cause.message : 'Failed to save',
      }))
    } finally {
      setSavingKeys((current) => ({ ...current, [key]: false }))
    }
  }

  async function saveString(event: FormEvent, key: string) {
    event.preventDefault()
    if (!token || !canWrite || !reasons[key]?.trim()) return
    setSavingKeys((current) => ({ ...current, [key]: true }))
    setErrors((current) => ({ ...current, [key]: '' }))
    try {
      setStatuses((current) => ({ ...current, [key]: '' }))
      const setting = await updateApplicationSetting(
        token,
        key,
        strings[key],
        reasons[key].trim(),
      )
      setPersistedStrings((current) => ({
        ...current,
        [key]: setting.value as string,
      }))
      setReasons((current) => ({ ...current, [key]: '' }))
      setStatuses((current) => ({ ...current, [key]: 'Saved' }))
    } catch (cause) {
      setErrors((current) => ({
        ...current,
        [key]: cause instanceof Error ? cause.message : 'Failed to save',
      }))
    } finally {
      setSavingKeys((current) => ({ ...current, [key]: false }))
    }
  }

  async function saveOption(event: FormEvent, setting: FeatureSetting) {
    event.preventDefault()
    if (!token || !canWrite || !reasons[setting.key]?.trim()) return
    setSavingKeys((state) => ({ ...state, [setting.key]: true }))
    setErrors((state) => ({ ...state, [setting.key]: '' }))
    try {
      setStatuses((state) => ({ ...state, [setting.key]: '' }))
      const saved = await updateApplicationSetting(
        token,
        setting.key,
        JSON.parse(optionDrafts[setting.key]) as FeatureSetting['value'],
        reasons[setting.key].trim(),
      )
      setOptionSettings((state) => ({ ...state, [setting.key]: saved }))
      setStatuses((state) => ({ ...state, [setting.key]: 'Saved' }))
      setReasons((state) => ({ ...state, [setting.key]: '' }))
    } catch (cause) {
      setErrors((state) => ({
        ...state,
        [setting.key]:
          cause instanceof Error ? cause.message : 'Failed to save option',
      }))
    } finally {
      setSavingKeys((state) => ({ ...state, [setting.key]: false }))
    }
  }

  return (
    <AdminPage labelledBy="settings-title">
      <AdminPageHeader
        eyebrow="Application controls"
        title="Settings"
        titleId="settings-title"
        description={
          <p className="m-0">
            Changes take effect immediately for new actions. Existing sessions,
            rooms, and games are not interrupted.
          </p>
        }
      />
      <div className="mx-auto mt-8 max-w-240">
        <nav
          aria-label="Settings sections"
          className="border-admin-border-section mb-8 flex flex-wrap gap-2 border-b pb-3"
        >
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
              className={`rounded-admin-input border px-4 py-2 font-medium ${tab === item.id ? 'border-admin-accent bg-admin-accent text-admin-button-ink' : 'border-admin-border-input text-admin-muted hover:text-admin-ink'}`}
            >
              {item.label}
            </button>
          ))}
        </nav>
        {tab === 'defaults' &&
          Object.values(optionSettings).map((setting) => (
            <form
              key={setting.key}
              onSubmit={(event) => void saveOption(event, setting)}
            >
              <AdminPanel>
                <h3 className="text-admin-ink-strong text-admin-heading">
                  {setting.key.replaceAll('_', ' ')}
                </h3>
                <label className="text-admin-ink mt-4 grid gap-2 text-sm font-medium">
                  Selected option
                  <select
                    className={spadesInputClass}
                    disabled={!canWrite || savingKeys[setting.key]}
                    value={
                      optionDrafts[setting.key] ?? JSON.stringify(setting.value)
                    }
                    onChange={(event) =>
                      setOptionDrafts((state) => ({
                        ...state,
                        [setting.key]: event.target.value,
                      }))
                    }
                  >
                    {setting.options?.map((option) => (
                      <option
                        key={JSON.stringify(option.value)}
                        value={JSON.stringify(option.value)}
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                {canWrite && (
                  <SpadesSaveFields
                    title={setting.key.replaceAll('_', ' ')}
                    reason={reasons[setting.key] ?? ''}
                    onReasonChange={(reason) =>
                      setReasons((state) => ({
                        ...state,
                        [setting.key]: reason,
                      }))
                    }
                    saving={!!savingKeys[setting.key]}
                    disabled={
                      optionDrafts[setting.key] ===
                      JSON.stringify(setting.value)
                    }
                    error={errors[setting.key]}
                    status={statuses[setting.key]}
                  />
                )}
              </AdminPanel>
            </form>
          ))}
        {tab === 'spades' && (
          <section aria-label="Spades configuration">
            <h2 className="text-admin-ink-strong text-xl font-semibold">
              Spades rewards
            </h2>
            <p className="text-admin-muted mt-1">
              Manage welcome rewards here. Daily Login rewards are on
              Experience; event rewards are on each event.
            </p>
            <div className="mt-4 grid gap-4">
              <form
                aria-label="Welcome Spades reward enabled"
                onSubmit={(event) =>
                  void save(
                    event,
                    'spades_welcome_enabled',
                    'Welcome Spades reward',
                  )
                }
              >
                <AdminPanel>
                  <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:gap-6">
                    <div className="min-w-0">
                      <h3 className="text-admin-ink-strong text-admin-heading">
                        Welcome Spades reward
                      </h3>
                      <p className="text-admin-muted mt-2 max-w-2xl leading-relaxed">
                        Grant Spades once per eligible account. Disabling
                        preserves eligibility.
                      </p>
                      <p className="text-admin-muted mt-2 text-sm">
                        {settings['spades_welcome_enabled'] === undefined
                          ? loading
                            ? 'Loading...'
                            : 'Unavailable'
                          : `Currently ${settings['spades_welcome_enabled'] ? 'enabled' : 'disabled'}`}
                      </p>
                    </div>
                    <ToggleField
                      aria-label="Welcome Spades reward enabled"
                      label="Welcome Spades reward"
                      checked={settings['spades_welcome_enabled'] ?? false}
                      disabled={
                        loading ||
                        !!savingKeys['spades_welcome_enabled'] ||
                        !canWrite ||
                        settings['spades_welcome_enabled'] === undefined
                      }
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          spades_welcome_enabled: event.target.checked,
                        }))
                      }
                      showState
                      className="min-w-0 shrink-0"
                    />
                  </div>
                  {canWrite && (
                    <div className="border-admin-border-divider mt-6 grid gap-3 border-t pt-5">
                      <label
                        className="text-admin-ink text-sm font-medium"
                        htmlFor="setting-reason-spades_welcome_enabled"
                      >
                        Reason for change
                      </label>
                      <textarea
                        id="setting-reason-spades_welcome_enabled"
                        aria-label="Welcome Spades reward enabled reason for change"
                        value={reasons['spades_welcome_enabled'] ?? ''}
                        onChange={(event) =>
                          setReasons((current) => ({
                            ...current,
                            spades_welcome_enabled: event.target.value,
                          }))
                        }
                        rows={2}
                        required
                        disabled={
                          loading ||
                          !!savingKeys['spades_welcome_enabled'] ||
                          settings['spades_welcome_enabled'] === undefined
                        }
                        className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input focus-visible:outline-admin-accent min-w-0 border px-3 py-2"
                      />
                      <button
                        type="submit"
                        disabled={
                          loading ||
                          !!savingKeys['spades_welcome_enabled'] ||
                          settings['spades_welcome_enabled'] ===
                            persisted['spades_welcome_enabled'] ||
                          !reasons['spades_welcome_enabled']?.trim()
                        }
                        className="bg-admin-accent border-admin-accent-border text-admin-button-ink rounded-admin-input w-full border px-5 py-2.5 font-bold disabled:opacity-50 sm:w-fit"
                      >
                        {savingKeys['spades_welcome_enabled']
                          ? 'Saving...'
                          : 'Save Welcome Spades reward'}
                      </button>
                    </div>
                  )}
                  <SettingsFeedback
                    error={errors['spades_welcome_enabled']}
                    status={statuses['spades_welcome_enabled']}
                  />
                </AdminPanel>
              </form>
              {numericControls
                .filter((control) => control.key === 'spades_welcome_amount')
                .map((control) => (
                  <form
                    key={control.key}
                    aria-label={control.title}
                    onSubmit={(event) => void saveNumber(event, control.key)}
                  >
                    <AdminPanel>
                      <h3 className="text-admin-ink-strong text-admin-heading">
                        {control.title}
                      </h3>
                      <p className="text-admin-muted mt-2">
                        {control.description}
                      </p>
                      <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                        Spades amount
                        <input
                          type="number"
                          min={control.min}
                          max={control.max}
                          value={integers[control.key] ?? ''}
                          disabled={
                            !canWrite ||
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] === undefined
                          }
                          onChange={(event) =>
                            setIntegers((current) => ({
                              ...current,
                              [control.key]: Number(event.target.value),
                            }))
                          }
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        />
                      </label>
                      {canWrite && (
                        <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                          Reason for change
                          <textarea
                            value={reasons[control.key] ?? ''}
                            onChange={(event) =>
                              setReasons((current) => ({
                                ...current,
                                [control.key]: event.target.value,
                              }))
                            }
                            required
                            className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                          />
                        </label>
                      )}
                      {canWrite && (
                        <button
                          type="submit"
                          disabled={
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] ===
                              persistedIntegers[control.key] ||
                            !reasons[control.key]?.trim() ||
                            integers[control.key] < control.min ||
                            integers[control.key] > control.max
                          }
                          className="bg-admin-accent text-admin-button-ink rounded-admin-input mt-4 px-5 py-2.5 font-bold disabled:opacity-50"
                        >
                          Save {control.title}
                        </button>
                      )}
                      <SettingsFeedback
                        error={errors[control.key]}
                        status={statuses[control.key]}
                      />
                    </AdminPanel>
                  </form>
                ))}
            </div>
          </section>
        )}
        {tab === 'defaults' && (
          <section aria-label="Gameplay defaults">
            <h2 className="text-admin-ink-strong text-xl font-semibold">
              Gameplay defaults
            </h2>
            <div className="mt-4 grid gap-4">
              {numericControls
                .filter(
                  (control) =>
                    !control.key.startsWith('game_xp_') &&
                    control.key !== 'friend_request_daily_limit' &&
                    !control.key.endsWith('emote_cooldown_ms') &&
                    control.key !== 'spades_welcome_amount',
                )
                .map((control) => (
                  <form
                    key={control.key}
                    onSubmit={(event) => void saveNumber(event, control.key)}
                  >
                    <AdminPanel>
                      <h3 className="text-admin-ink-strong text-admin-heading">
                        {control.title}
                      </h3>
                      <p className="text-admin-muted mt-2">
                        {control.description}
                      </p>
                      <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                        Value
                        <input
                          type="number"
                          min={control.min}
                          max={control.max}
                          step={
                            control.key === 'default_turn_timer_seconds'
                              ? 30
                              : 1
                          }
                          value={integers[control.key] ?? ''}
                          disabled={
                            !canWrite ||
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] === undefined
                          }
                          onChange={(event) =>
                            setIntegers((current) => ({
                              ...current,
                              [control.key]: Number(event.target.value),
                            }))
                          }
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        />
                      </label>
                      {canWrite && (
                        <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                          Reason for change
                          <textarea
                            value={reasons[control.key] ?? ''}
                            onChange={(event) =>
                              setReasons((current) => ({
                                ...current,
                                [control.key]: event.target.value,
                              }))
                            }
                            required
                            className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                          />
                        </label>
                      )}
                      {canWrite && (
                        <button
                          type="submit"
                          disabled={
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] ===
                              persistedIntegers[control.key] ||
                            !reasons[control.key]?.trim() ||
                            integers[control.key] < control.min ||
                            integers[control.key] > control.max ||
                            (control.key === 'default_turn_timer_seconds' &&
                              ![30, 60, 90, 120].includes(
                                integers[control.key],
                              ))
                          }
                          className="bg-admin-accent text-admin-button-ink rounded-admin-input mt-4 px-5 py-2.5 font-bold disabled:opacity-50"
                        >
                          Save {control.title}
                        </button>
                      )}
                      <SettingsFeedback
                        error={errors[control.key]}
                        status={statuses[control.key]}
                      />
                    </AdminPanel>
                  </form>
                ))}
            </div>
          </section>
        )}
        {tab === 'experience' && (
          <section aria-label="Game XP rewards" className="mb-8">
            <h2 className="text-admin-ink-strong text-xl font-semibold">
              Game XP rewards
            </h2>
            <p className="text-admin-muted mt-1">
              Changes apply to games saved after the update. Practice games do
              not award XP.
            </p>
            <div className="mt-4 grid gap-4">
              {numericControls
                .filter(
                  (control) =>
                    control.key.startsWith('game_xp_') ||
                    control.key === 'friend_request_daily_limit' ||
                    control.key.endsWith('emote_cooldown_ms'),
                )
                .map((control) => (
                  <form
                    key={control.key}
                    aria-label={control.title}
                    onSubmit={(event) => void saveNumber(event, control.key)}
                  >
                    <AdminPanel>
                      <h3 className="text-admin-ink-strong text-admin-heading">
                        {control.title}
                      </h3>
                      <p className="text-admin-muted mt-2">
                        {control.description}
                      </p>
                      <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                        {control.key.startsWith('game_xp_')
                          ? 'XP amount'
                          : control.key.endsWith('emote_cooldown_ms')
                            ? 'Cooldown (ms)'
                            : 'Requests per 24 hours'}
                        <input
                          type="number"
                          min={control.min}
                          max={control.max}
                          value={integers[control.key] ?? ''}
                          disabled={
                            !canWrite ||
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] === undefined
                          }
                          onChange={(event) =>
                            setIntegers((current) => ({
                              ...current,
                              [control.key]: Number(event.target.value),
                            }))
                          }
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        />
                      </label>
                      {canWrite && (
                        <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                          Reason for change
                          <textarea
                            value={reasons[control.key] ?? ''}
                            onChange={(event) =>
                              setReasons((current) => ({
                                ...current,
                                [control.key]: event.target.value,
                              }))
                            }
                            required
                            className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                          />
                        </label>
                      )}
                      {canWrite && (
                        <button
                          type="submit"
                          disabled={
                            loading ||
                            savingKeys[control.key] ||
                            integers[control.key] ===
                              persistedIntegers[control.key] ||
                            !reasons[control.key]?.trim() ||
                            integers[control.key] < control.min ||
                            integers[control.key] > control.max
                          }
                          className="bg-admin-accent text-admin-button-ink rounded-admin-input mt-4 px-5 py-2.5 font-bold disabled:opacity-50"
                        >
                          Save {control.title}
                        </button>
                      )}
                      <SettingsFeedback
                        error={errors[control.key]}
                        status={statuses[control.key]}
                      />
                    </AdminPanel>
                  </form>
                ))}
            </div>
          </section>
        )}
        {tab === 'announcements' && (
          <section aria-label="Announcement details">
            <h2 className="text-admin-ink-strong text-xl font-semibold">
              Announcement details
            </h2>
            <p className="text-admin-muted mt-1">
              The banner appears when enabled and within its optional UTC
              schedule. Save the message before enabling it.
            </p>
            <div className="mt-4 grid gap-4">
              {(
                [
                  ['announcement_message', 'Message', 'text'],
                  [
                    'announcement_severity',
                    'Severity (info or warning)',
                    'select',
                  ],
                  ['announcement_start', 'Start (UTC)', 'datetime-local'],
                  ['announcement_end', 'End (UTC)', 'datetime-local'],
                ] as const
              ).map(([key, title, kind]) => (
                <form
                  key={key}
                  onSubmit={(event) => void saveString(event, key)}
                >
                  <AdminPanel>
                    <label className="text-admin-ink grid gap-2 text-sm font-medium">
                      {title}
                      {kind === 'select' ? (
                        <select
                          value={strings[key] ?? 'info'}
                          disabled={
                            !canWrite || loading || strings[key] === undefined
                          }
                          onChange={(event) =>
                            setStrings((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }))
                          }
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        >
                          <option value="info">Info</option>
                          <option value="warning">Warning</option>
                        </select>
                      ) : (
                        <input
                          type={kind}
                          maxLength={
                            key === 'announcement_message' ? 240 : undefined
                          }
                          value={
                            kind === 'datetime-local'
                              ? (strings[key] ?? '').slice(0, 16)
                              : (strings[key] ?? '')
                          }
                          disabled={
                            !canWrite || loading || strings[key] === undefined
                          }
                          onChange={(event) =>
                            setStrings((current) => ({
                              ...current,
                              [key]:
                                kind === 'datetime-local' && event.target.value
                                  ? new Date(event.target.value)
                                      .toISOString()
                                      .replace('.000Z', 'Z')
                                  : event.target.value,
                            }))
                          }
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        />
                      )}
                    </label>
                    {canWrite && (
                      <label className="text-admin-ink mt-4 grid gap-2 text-sm">
                        Reason for change
                        <textarea
                          value={reasons[key] ?? ''}
                          onChange={(event) =>
                            setReasons((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }))
                          }
                          required
                          className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                        />
                      </label>
                    )}
                    {canWrite && (
                      <button
                        type="submit"
                        disabled={
                          savingKeys[key] ||
                          strings[key] === undefined ||
                          strings[key] === persistedStrings[key] ||
                          !reasons[key]?.trim()
                        }
                        className="bg-admin-accent text-admin-button-ink rounded-admin-input mt-4 px-5 py-2.5 font-bold disabled:opacity-50"
                      >
                        Save {title}
                      </button>
                    )}
                    <SettingsFeedback
                      error={errors[key]}
                      status={statuses[key]}
                    />
                  </AdminPanel>
                </form>
              ))}
            </div>
          </section>
        )}
        {controlGroups.map(
          (group, groupIndex) =>
            ((groupIndex === 0 && tab === 'access') ||
              (groupIndex === 1 && tab === 'matchmaking') ||
              (groupIndex === 2 && tab === 'experience') ||
              (groupIndex === 2 && tab === 'announcements')) && (
              <section
                key={group.title}
                aria-labelledby={
                  tab === 'announcements'
                    ? 'settings-announcement-visibility'
                    : `settings-${group.title.toLowerCase().replaceAll(' ', '-')}`
                }
                className={tab === 'announcements' ? 'mt-8' : undefined}
              >
                <h2
                  id={
                    tab === 'announcements'
                      ? 'settings-announcement-visibility'
                      : `settings-${group.title.toLowerCase().replaceAll(' ', '-')}`
                  }
                  className="text-admin-ink-strong text-xl font-semibold"
                >
                  {tab === 'announcements' ? 'Visibility' : group.title}
                </h2>
                <p className="text-admin-muted mt-1">
                  {tab === 'announcements'
                    ? 'Choose whether the announcement is visible to players during its scheduled window.'
                    : group.description}
                </p>
                <div className="mt-4 grid gap-4">
                  {group.controls
                    .filter((control) =>
                      tab === 'announcements'
                        ? control.key === 'announcement_enabled'
                        : control.key !== 'announcement_enabled',
                    )
                    .map((control) => {
                      const enabled = settings[control.key]
                      const saving = savingKeys[control.key] ?? false
                      const dirty =
                        (enabled !== undefined &&
                          (enabled !== persisted[control.key] ||
                            (control.key === 'daily_login' &&
                              JSON.stringify(dailyLoginFormula) !==
                                JSON.stringify(persistedDailyLoginFormula)))) ||
                        (control.key in integers &&
                          integers[control.key] !==
                            persistedIntegers[control.key])
                      return (
                        <form
                          key={control.key}
                          aria-label={control.title}
                          className="min-w-0"
                          onSubmit={(event) =>
                            void save(event, control.key, control.title)
                          }
                        >
                          <AdminPanel>
                            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:gap-6">
                              <div className="min-w-0">
                                <h3 className="text-admin-ink-strong text-admin-heading">
                                  {control.title}
                                </h3>
                                <p className="text-admin-muted mt-2 max-w-2xl leading-relaxed">
                                  {control.description}
                                </p>
                                {control.key.startsWith('oauth_') && (
                                  <p className="text-admin-muted mt-2 text-sm">
                                    {providerConfiguration[
                                      control.key.replace(
                                        '_enabled',
                                        '_configured',
                                      )
                                    ] === undefined
                                      ? 'Server configuration unknown'
                                      : providerConfiguration[
                                            control.key.replace(
                                              '_enabled',
                                              '_configured',
                                            )
                                          ]
                                        ? 'Server configured'
                                        : 'Server credentials missing'}
                                  </p>
                                )}
                                <p className="text-admin-muted mt-2 text-sm">
                                  {persisted[control.key] === undefined
                                    ? loading
                                      ? 'Loading...'
                                      : 'Unavailable'
                                    : `Currently ${persisted[control.key] ? 'enabled' : 'disabled'}`}
                                  {dirty ? (
                                    <span className="text-admin-accent">
                                      {' '}
                                      · Unsaved changes
                                    </span>
                                  ) : null}
                                </p>
                              </div>
                              <ToggleField
                                aria-label={`${control.title} enabled`}
                                label={control.title}
                                checked={enabled ?? false}
                                disabled={
                                  loading ||
                                  saving ||
                                  !canWrite ||
                                  enabled === undefined
                                }
                                onChange={(event) => {
                                  setSettings((current) => ({
                                    ...current,
                                    [control.key]: event.target.checked,
                                  }))
                                  setErrors((current) => ({
                                    ...current,
                                    [control.key]: '',
                                  }))
                                  setStatuses((current) => ({
                                    ...current,
                                    [control.key]: '',
                                  }))
                                }}
                                showState
                                className="min-w-0 shrink-0"
                              />
                            </div>
                            {control.key === 'daily_login' ? (
                              <>
                                <div className="border-admin-border-divider mt-6 grid gap-4 border-t pt-5 sm:grid-cols-3">
                                  <p className="text-admin-muted col-span-full text-sm font-medium">
                                    XP per streak day
                                  </p>
                                  {(
                                    [
                                      ['xp_base', 'Base XP'],
                                      ['xp_step', 'XP per streak day'],
                                      ['xp_max', 'Maximum XP'],
                                    ] as const
                                  ).map(([field, label]) => (
                                    <label
                                      key={field}
                                      className="text-admin-ink grid gap-2 text-sm font-medium"
                                    >
                                      {label}
                                      <input
                                        type="number"
                                        min={1}
                                        aria-label={label}
                                        value={dailyLoginFormula[field]}
                                        disabled={
                                          loading ||
                                          saving ||
                                          !canWrite ||
                                          enabled === undefined
                                        }
                                        onChange={(event) => {
                                          setDailyLoginFormula((current) => ({
                                            ...current,
                                            [field]: Number(event.target.value),
                                          }))
                                          setErrors((current) => ({
                                            ...current,
                                            [control.key]: '',
                                          }))
                                          setStatuses((current) => ({
                                            ...current,
                                            [control.key]: '',
                                          }))
                                        }}
                                        className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                                      />
                                    </label>
                                  ))}
                                </div>
                                <div className="border-admin-border-divider mt-6 grid gap-4 border-t pt-5 sm:grid-cols-3">
                                  <p className="text-admin-muted col-span-full text-sm font-medium">
                                    Spades per streak day (0 disables Spades
                                    earning for Daily Login)
                                  </p>
                                  {(
                                    [
                                      ['spades_base', 'Base Spades'],
                                      ['spades_step', 'Spades per streak day'],
                                      ['spades_max', 'Maximum Spades'],
                                    ] as const
                                  ).map(([field, label]) => (
                                    <label
                                      key={field}
                                      className="text-admin-ink grid gap-2 text-sm font-medium"
                                    >
                                      {label}
                                      <input
                                        type="number"
                                        min={0}
                                        max={1_000_000_000}
                                        aria-label={label}
                                        value={dailyLoginFormula[field]}
                                        disabled={
                                          loading ||
                                          saving ||
                                          !canWrite ||
                                          enabled === undefined
                                        }
                                        onChange={(event) => {
                                          setDailyLoginFormula((current) => ({
                                            ...current,
                                            [field]: Number(event.target.value),
                                          }))
                                          setErrors((current) => ({
                                            ...current,
                                            [control.key]: '',
                                          }))
                                          setStatuses((current) => ({
                                            ...current,
                                            [control.key]: '',
                                          }))
                                        }}
                                        className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input border px-3 py-2"
                                      />
                                    </label>
                                  ))}
                                </div>
                              </>
                            ) : null}
                            {canWrite ? (
                              <div className="border-admin-border-divider mt-6 grid gap-3 border-t pt-5">
                                <label
                                  className="text-admin-ink text-sm font-medium"
                                  htmlFor={`setting-reason-${control.key}`}
                                >
                                  Reason for change
                                </label>
                                <textarea
                                  id={`setting-reason-${control.key}`}
                                  aria-label={`${control.title} reason for change`}
                                  value={reasons[control.key] ?? ''}
                                  onChange={(event) =>
                                    setReasons((current) => ({
                                      ...current,
                                      [control.key]: event.target.value,
                                    }))
                                  }
                                  rows={2}
                                  required
                                  disabled={
                                    loading || saving || enabled === undefined
                                  }
                                  className="border-admin-border-input bg-admin-canvas text-admin-ink rounded-admin-input focus-visible:outline-admin-accent min-w-0 border px-3 py-2"
                                />
                                <button
                                  type="submit"
                                  disabled={
                                    loading ||
                                    saving ||
                                    !dirty ||
                                    !reasons[control.key]?.trim()
                                  }
                                  className="bg-admin-accent border-admin-accent-border text-admin-button-ink rounded-admin-input w-full border px-5 py-2.5 font-bold disabled:opacity-50 sm:w-fit"
                                >
                                  {saving
                                    ? 'Saving...'
                                    : `Save ${control.title}`}
                                </button>
                              </div>
                            ) : null}
                            <SettingsFeedback
                              error={errors[control.key]}
                              status={statuses[control.key]}
                            />
                          </AdminPanel>
                        </form>
                      )
                    })}
                </div>
              </section>
            ),
        )}
      </div>
      {error ? <Notice variant="error">{error}</Notice> : null}
    </AdminPage>
  )
}
