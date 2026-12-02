import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import {
  createEvent,
  getEvent,
  getEvents,
  transitionEvent,
  updateEvent,
  type AdminEvent,
  type EventState,
} from '../api/events'
import { skinTypeLabel, type Skin } from '../api/skins'
import { useAuth } from '../hooks/useAuth'
import {
  AdminPage,
  AdminPageHeader,
  adminPageClassName,
  adminPanelClassName,
} from '../components/AdminPage'
import { Notice } from '../components/Feedback'
import { ToggleField } from '../components/ToggleField'

const inputClass =
  'rounded-admin-input border-admin-border-input bg-admin-canvas px-admin-12 py-admin-11 text-admin-ink-strong focus:border-admin-accent focus:shadow-admin-focus w-full min-w-0 border outline-none disabled:cursor-not-allowed disabled:opacity-75'

const statusTone: Record<EventState, string> = {
  draft: 'border-admin-border-input bg-admin-surface-raised text-admin-muted',
  scheduled:
    'border-admin-accent-border bg-admin-accent-soft text-admin-accent-bright',
  published:
    'border-admin-success-border bg-admin-success-bg text-admin-success',
  archived: 'border-admin-border-input bg-admin-canvas text-admin-muted-subtle',
}

function StatusPill({ state }: { state: EventState }) {
  return (
    <span
      className={`text-admin-xs gap-admin-3 inline-flex items-center rounded-full border px-2 py-1 font-mono uppercase before:size-1.25 before:rounded-full before:bg-current ${statusTone[state]}`}
    >
      {state}
    </span>
  )
}

function Panel({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string
  title: string
  children: ReactNode
}) {
  return (
    <section className={adminPanelClassName}>
      <div className="mb-5">
        <p className="text-admin-accent text-admin-label font-mono tracking-wider uppercase">
          {eyebrow}
        </p>
        <h2 className="text-admin-ink-strong text-admin-heading mt-admin-4 mb-0">
          {title}
        </h2>
      </div>
      {children}
    </section>
  )
}

export function EventsPage() {
  const { token, admin } = useAuth()
  const [events, setEvents] = useState<AdminEvent[]>([])
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    if (token)
      getEvents(token)
        .then(({ events }) => setEvents(events))
        .catch((cause) =>
          setError(
            cause instanceof Error ? cause.message : 'Failed to load events',
          ),
        )
  }, [token])
  const pageSize = 12
  const totalPages = Math.max(1, Math.ceil(events.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const visibleEvents = events.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  )
  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Live content"
        title="Events"
        description="Schedule and publish versioned player experiences without rewriting historical rewards."
        actions={
          admin?.permissions.includes('events.manage') ? (
            <Link
              to="/events/new"
              className="bg-admin-accent border-admin-accent-border rounded-admin-input px-admin-15 py-admin-11 text-admin-button-ink self-end border text-center font-bold no-underline"
            >
              Create event
            </Link>
          ) : null
        }
      />
      {error && <Notice variant="error">{error}</Notice>}
      <div className="mt-6 grid grid-cols-2 gap-4 max-[1050px]:grid-cols-1">
        {visibleEvents.map((event) => (
          <Link
            key={event.id}
            to={`/events/${event.id}`}
            className="rounded-admin-panel border-admin-border-subtle bg-admin-surface-translucent shadow-admin-card hover:border-admin-accent-border-hover hover:bg-admin-surface-raised group border p-5 text-inherit no-underline transition"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="border-admin-accent-border bg-admin-accent-soft text-admin-accent grid size-12 place-items-center rounded-lg border font-mono">
                {event.name.slice(0, 1).toUpperCase()}
              </div>
              <StatusPill state={event.state} />
            </div>
            <h2 className="text-admin-ink-strong text-admin-heading mt-5 mb-2">
              {event.name}
            </h2>
            <p className="text-admin-muted m-0 min-h-12 leading-normal">
              {event.summary}
            </p>
            <div className="border-admin-border-divider text-admin-muted-subtle text-admin-caption mt-5 flex items-center justify-between border-t pt-3">
              <span>{formatRange(event.starts_at, event.ends_at)}</span>
              <span className="text-admin-accent">Open record →</span>
            </div>
          </Link>
        ))}
      </div>
      {!error && events.length === 0 && (
        <div className="text-admin-muted rounded-admin-panel border-admin-border-input mt-6 grid min-h-70 place-items-center border border-dashed p-8 text-center">
          No event records yet. Create a draft to start planning a player
          experience.
        </div>
      )}
      {totalPages > 1 && (
        <CatalogPager
          page={currentPage}
          totalPages={totalPages}
          total={events.length}
          onPrevious={() => setPage(currentPage - 1)}
          onNext={() => setPage(currentPage + 1)}
        />
      )}
    </AdminPage>
  )
}

function CatalogPager({
  page,
  totalPages,
  total,
  onPrevious,
  onNext,
}: {
  page: number
  totalPages: number
  total: number
  onPrevious: () => void
  onNext: () => void
}) {
  return (
    <nav
      className="border-admin-border-divider mt-6 flex items-center justify-between gap-4 border-t pt-4 max-[500px]:flex-col"
      aria-label="Event catalog pages"
    >
      <span className="text-admin-muted text-admin-field">
        Showing {(page - 1) * 12 + 1}–{Math.min(page * 12, total)} of {total}{' '}
        events
      </span>
      <div className="flex gap-2">
        <button
          className="border-admin-border-input text-admin-ink-soft hover:border-admin-accent-border hover:text-admin-accent rounded-admin-input cursor-pointer border bg-transparent px-4 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-45"
          type="button"
          disabled={page === 1}
          onClick={onPrevious}
        >
          Previous
        </button>
        <button
          className="border-admin-border-input text-admin-ink-soft hover:border-admin-accent-border hover:text-admin-accent rounded-admin-input cursor-pointer border bg-transparent px-4 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-45"
          type="button"
          disabled={page === totalPages}
          onClick={onNext}
        >
          Next
        </button>
      </div>
    </nav>
  )
}

export function EventCreatePage() {
  const { id } = useParams()
  return <EventEditor key={id ?? 'new'} id={id} />
}

export function EventDetailPage() {
  const { id = '' } = useParams()
  const { token, admin } = useAuth()
  const [event, setEvent] = useState<AdminEvent | null>(null)
  const [skins, setSkins] = useState<Skin[]>([])
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState<{
    kind: 'error' | 'success'
    text: string
  } | null>(null)
  useEffect(() => {
    if (token)
      getEvent(token, id)
        .then((response) => {
          setEvent(response.event)
          setSkins(response.skin_rewards)
        })
        .catch((cause) =>
          setNotice({
            kind: 'error',
            text:
              cause instanceof Error ? cause.message : 'Failed to load event',
          }),
        )
  }, [id, token])
  if (!event)
    return (
      <AdminPage>
        {notice ? (
          <Notice variant={notice.kind}>{notice.text}</Notice>
        ) : (
          <div
            className="text-admin-muted rounded-admin-panel border-admin-border-input grid min-h-70 place-items-center border border-dashed p-8"
            role="status"
          >
            Loading event details...
          </div>
        )}
      </AdminPage>
    )
  const canManage = admin?.permissions.includes('events.manage') ?? false
  const eventSkins = skins.flatMap((skin) => {
    const rules = skin.unlock_rules.filter((rule) => rule.event_id === event.id)
    return rules.length ? [{ skin, rules }] : []
  })
  const dailyLogin = event.reward_config.daily_login ?? {
    enabled: true,
    xp_per_claim: 100,
  }
  const act = async (action: 'schedule' | 'publish' | 'archive') => {
    if (!token || !reason.trim()) {
      setNotice({ kind: 'error', text: 'A change reason is required' })
      return
    }
    try {
      const next = await transitionEvent(
        token,
        event.id,
        action,
        event.version,
        reason,
      )
      setEvent(next)
      setReason('')
      setNotice({
        kind: 'success',
        text: `Event ${action === 'archive' ? 'archived' : `${action}d`}`,
      })
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: cause instanceof Error ? cause.message : 'Failed to update event',
      })
    }
  }
  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Event record"
        title={event.name}
        variant="detail"
        backLink={
          <Link
            className="text-admin-accent hover:text-admin-accent-bright text-admin-field inline-block"
            to="/events"
          >
            ← Back to events
          </Link>
        }
        description={
          <p className="text-admin-muted-subtle text-admin-note m-0 font-mono">
            {event.slug} · revision {event.revision}
          </p>
        }
      />
      {notice && <Notice variant={notice.kind}>{notice.text}</Notice>}
      <div className="gap-admin-17 mt-6 grid grid-cols-[minmax(0,1fr)_minmax(280px,360px)] items-start max-[1050px]:grid-cols-1">
        <div className="grid gap-5">
          <Panel eyebrow="Player-facing" title="Experience preview">
            <div
              className="rounded-admin-preview border-admin-accent-border-faint bg-admin-surface-preview border p-6"
              style={{ borderTopColor: event.accent_color ?? undefined }}
            >
              <p className="text-admin-accent text-admin-label font-mono tracking-wider uppercase">
                {formatRange(event.starts_at, event.ends_at)}
              </p>
              <p className="text-admin-ink-strong text-admin-detail-hero mt-5 mb-3 leading-[0.98] tracking-tighter">
                {event.name}
              </p>
              <p className="text-admin-ink-soft text-admin-preview m-0">
                {event.summary}
              </p>
              <p className="text-admin-muted mt-6 mb-0 max-w-150 leading-[1.65]">
                {event.description}
              </p>
            </div>
          </Panel>
          <Panel eyebrow="Attendance rewards" title="Daily login configuration">
            <div className="grid gap-4 sm:grid-cols-2">
              <div
                className={`rounded-admin-preview border p-4 ${dailyLogin.enabled ? 'border-admin-success-border bg-admin-success-bg' : 'border-admin-border-input bg-admin-canvas'}`}
              >
                <span className="text-admin-muted-subtle text-admin-caption font-mono tracking-wider uppercase">
                  Availability
                </span>
                <strong
                  className={`mt-2 block text-lg ${dailyLogin.enabled ? 'text-admin-success' : 'text-admin-muted'}`}
                >
                  {dailyLogin.enabled ? 'Claims enabled' : 'Claims disabled'}
                </strong>
                <p className="text-admin-muted text-admin-caption mt-2 mb-0 leading-normal">
                  {dailyLogin.enabled
                    ? 'Registered players can claim once each event day.'
                    : 'Players can view the event, but cannot claim attendance rewards.'}
                </p>
              </div>
              <div className="rounded-admin-preview border-admin-accent-border-faint bg-admin-surface-preview border p-4">
                <span className="text-admin-muted-subtle text-admin-caption font-mono tracking-wider uppercase">
                  Reward per claim
                </span>
                <div className="mt-2 flex items-baseline gap-2">
                  <strong className="text-admin-accent text-3xl">
                    {dailyLogin.xp_per_claim}
                  </strong>
                  <span className="text-admin-ink-soft font-semibold">XP</span>
                </div>
                <div
                  className="mt-3 flex items-baseline gap-2"
                  aria-label="Spades per claim"
                >
                  <strong className="text-admin-accent text-3xl">
                    {event.reward_config?.daily_login?.spades_per_claim ?? 0}
                  </strong>
                  <span className="text-admin-ink-soft font-semibold">
                    Spades
                  </span>
                  {(event.reward_config?.daily_login?.spades_per_claim ?? 0) ===
                    0 && <span className="text-admin-muted">Disabled</span>}
                </div>
                <p className="text-admin-muted text-admin-caption mt-2 mb-0 leading-normal">
                  Awarded atomically with the player's daily event check-in.
                </p>
              </div>
            </div>
          </Panel>
          <Panel
            eyebrow="Linked catalog"
            title={`Skin rewards (${eventSkins.length})`}
          >
            {eventSkins.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {eventSkins.map(({ skin, rules }) => (
                  <Link
                    key={skin.id}
                    to={`/skins/${skin.id}`}
                    className="border-admin-border-input bg-admin-canvas hover:border-admin-accent-border rounded-lg border p-4 text-inherit no-underline transition"
                  >
                    <div className="flex items-start gap-3">
                      {skin.asset_url ? (
                        <img
                          className="bg-admin-surface-raised size-14 rounded-md object-contain"
                          src={skin.asset_url}
                          alt=""
                        />
                      ) : (
                        <div className="bg-admin-surface-raised text-admin-accent grid size-14 place-items-center rounded-md">
                          S
                        </div>
                      )}
                      <div className="min-w-0">
                        <strong className="text-admin-ink-strong block">
                          {skin.name}
                        </strong>
                        <span className="text-admin-muted-subtle text-admin-caption">
                          {skinTypeLabel(skin.skin_type)}
                        </span>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-1">
                      {rules.map((rule, index) => (
                        <p
                          key={rule.id ?? index}
                          className="text-admin-muted text-admin-caption m-0"
                        >
                          {formatRewardRule(rule)} ·{' '}
                          {rule.enabled ? 'Rule enabled' : 'Rule disabled'}
                        </p>
                      ))}
                      <p className="text-admin-muted-subtle text-admin-caption m-0">
                        Skin {skin.enabled ? 'enabled' : 'disabled'} · Catalog{' '}
                        {skin.catalog_visible ? 'visible' : 'hidden'}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-admin-muted m-0">
                No skins are linked to this event.
              </p>
            )}
          </Panel>
        </div>
        <aside className="grid gap-5">
          <Panel eyebrow="Release control" title="Lifecycle">
            <div className="text-admin-muted text-admin-field grid gap-3">
              <div className="border-admin-border-divider flex justify-between border-b pb-3">
                <span>State</span>
                <StatusPill state={event.state} />
              </div>
              <div className="border-admin-border-divider flex justify-between border-b pb-3">
                <span>Resource version</span>
                <code className="text-admin-ink">{event.version}</code>
              </div>
              <div className="border-admin-border-divider flex justify-between border-b pb-3">
                <span>Daily login</span>
                <strong className="text-admin-ink">
                  {dailyLogin.enabled
                    ? `${dailyLogin.xp_per_claim} XP`
                    : 'Disabled'}
                </strong>
              </div>
              <div>
                <span className="text-admin-muted-subtle text-admin-caption block">
                  Window
                </span>
                <strong className="text-admin-ink text-admin-field mt-1 block">
                  {formatRange(event.starts_at, event.ends_at)}
                </strong>
              </div>
            </div>
            {canManage ? (
              <div className="mt-5 grid gap-3">
                <label className="gap-admin-5 text-admin-field text-admin-muted grid">
                  <span className="text-admin-label font-mono tracking-wider uppercase">
                    Change reason
                  </span>
                  <textarea
                    aria-label="Change reason"
                    className={`${inputClass} min-h-24 resize-y`}
                    value={reason}
                    placeholder="Why is this lifecycle change needed?"
                    onChange={(next) => setReason(next.target.value)}
                  />
                </label>
                <div className="grid gap-2">
                  {event.state === 'draft' && (
                    <button
                      className="border-admin-border-input text-admin-ink-soft hover:border-admin-accent-border hover:text-admin-accent rounded-admin-input cursor-pointer border bg-transparent px-4 py-3 font-semibold disabled:opacity-50"
                      disabled={!reason.trim()}
                      onClick={() => void act('schedule')}
                    >
                      Schedule
                    </button>
                  )}
                  {(event.state === 'draft' || event.state === 'scheduled') && (
                    <button
                      className="bg-admin-accent border-admin-accent-border text-admin-button-ink rounded-admin-input cursor-pointer border px-4 py-3 font-semibold disabled:opacity-50"
                      disabled={!reason.trim()}
                      onClick={() => void act('publish')}
                    >
                      Publish
                    </button>
                  )}
                  {event.state === 'published' && (
                    <button
                      className="border-admin-danger-border bg-admin-danger-bg text-admin-danger rounded-admin-input cursor-pointer border px-4 py-3 font-semibold disabled:opacity-50"
                      disabled={!reason.trim()}
                      onClick={() => void act('archive')}
                    >
                      Archive
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-admin-muted text-admin-note mt-5">
                Read-only access. Your role can inspect this event but cannot
                change its lifecycle.
              </p>
            )}
          </Panel>
          <Link
            to={`/events/${event.id}/edit`}
            className="border-admin-border-input text-admin-ink-soft hover:border-admin-accent-border hover:text-admin-accent rounded-admin-input border px-4 py-3 text-center font-semibold no-underline"
          >
            Edit draft configuration
          </Link>
        </aside>
      </div>
    </AdminPage>
  )
}

const emptyEvent: Partial<AdminEvent> = {
  slug: '',
  name: '',
  summary: '',
  description: '',
  starts_at: '',
  ends_at: '',
  reward_config: { daily_login: { enabled: true, xp_per_claim: 100 } },
}

function EventEditor({ id }: { id?: string }) {
  const { token } = useAuth()
  const navigate = useNavigate()
  const [event, setEvent] = useState<Partial<AdminEvent>>(emptyEvent)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (token && id)
      getEvent(token, id)
        .then((response) =>
          setEvent({
            ...response.event,
            starts_at: toLocalDateTime(response.event.starts_at),
            ends_at: toLocalDateTime(response.event.ends_at),
          }),
        )
        .catch((cause) =>
          setError(
            cause instanceof Error ? cause.message : 'Failed to load event',
          ),
        )
  }, [id, token])
  const update = (key: keyof AdminEvent, value: string) =>
    setEvent((current) => ({
      ...current,
      [key]: value,
    }))
  const submit = async (form: React.FormEvent<HTMLFormElement>) => {
    form.preventDefault()
    if (!token || !form.currentTarget.checkValidity()) return
    const startsAt = localDateTimeToISO(event.starts_at)
    const endsAt = localDateTimeToISO(event.ends_at)
    if (!startsAt || !endsAt) {
      setError('Valid start and end times are required')
      return
    }
    try {
      const payload = {
        ...event,
        starts_at: startsAt,
        ends_at: endsAt,
        version: event.version ?? 0,
        reward_config: event.reward_config ?? {},
        reason,
      } as Parameters<typeof createEvent>[1]
      const saved = id
        ? await updateEvent(token, id, payload)
        : await createEvent(token, payload)
      navigate(`/events/${saved.id}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to save event')
    }
  }
  return (
    <form onSubmit={submit} className={adminPageClassName}>
      <AdminPageHeader
        eyebrow="Live content"
        title={id ? 'Edit event' : 'Create event'}
        description="Schedule and publish versioned player experiences without rewriting historical rewards."
        variant={id ? 'detail' : 'page'}
        backLink={
          <Link
            className="text-admin-accent hover:text-admin-accent-bright text-admin-field inline-block"
            to="/events"
          >
            ← Back to events
          </Link>
        }
        actions={
          <span className="text-admin-muted-subtle text-admin-caption self-end">
            {id ? `Version ${event.version ?? '...'}` : 'New draft'}
          </span>
        }
      />
      {error && <Notice variant="error">{error}</Notice>}
      <div className="gap-admin-17 mt-6 grid grid-cols-[minmax(0,1fr)_minmax(280px,360px)] items-start max-[1050px]:grid-cols-1">
        <div className="grid gap-5">
          <Panel eyebrow="Catalog record" title="Player copy">
            <div className="grid grid-cols-[minmax(0,1fr)_180px] gap-4 max-[760px]:grid-cols-1">
              <Field label="Name">
                <input
                  className={inputClass}
                  value={event.name ?? ''}
                  onChange={(next) => update('name', next.target.value)}
                />
              </Field>
              <Field label="Slug">
                <input
                  className={inputClass}
                  value={event.slug ?? ''}
                  onChange={(next) => update('slug', next.target.value)}
                />
              </Field>
              <Field label="Summary" wide>
                <input
                  className={inputClass}
                  value={event.summary ?? ''}
                  onChange={(next) => update('summary', next.target.value)}
                />
              </Field>
              <Field label="Description" wide>
                <textarea
                  className={`${inputClass} min-h-32 resize-y`}
                  value={event.description ?? ''}
                  onChange={(next) => update('description', next.target.value)}
                />
              </Field>
            </div>
          </Panel>
          <Panel eyebrow="Attendance rewards" title="Daily login configuration">
            <div className="grid gap-5">
              <ToggleField
                label="Enable daily login rewards"
                description="Allow registered players to claim one reward per event day."
                checked={event.reward_config?.daily_login?.enabled ?? true}
                onChange={(next) =>
                  setEventRewardConfig(setEvent, event, {
                    enabled: next.target.checked,
                    xp_per_claim:
                      event.reward_config?.daily_login?.xp_per_claim ?? 100,
                  })
                }
                showState
              />
              <div className="rounded-admin-preview border-admin-accent-border-faint bg-admin-surface-preview grid gap-4 border p-4 sm:grid-cols-[1fr_180px] sm:items-center">
                <div>
                  <strong className="text-admin-ink-strong block">
                    XP reward
                  </strong>
                  <p className="text-admin-muted text-admin-caption mt-1 mb-0 leading-normal">
                    Added to the player's total after each successful daily
                    claim.
                  </p>
                </div>
                <label className="grid gap-2">
                  <span className="text-admin-label text-admin-muted-subtle font-mono tracking-wider uppercase">
                    XP per claim
                  </span>
                  <div className="relative">
                    <input
                      aria-label="XP per daily claim"
                      className={`${inputClass} pr-12 text-right text-lg font-semibold`}
                      type="number"
                      min={1}
                      max={1000000}
                      disabled={
                        !(event.reward_config?.daily_login?.enabled ?? true)
                      }
                      value={
                        event.reward_config?.daily_login?.xp_per_claim ?? 100
                      }
                      onChange={(next) =>
                        setEventRewardConfig(setEvent, event, {
                          enabled:
                            event.reward_config?.daily_login?.enabled ?? true,
                          xp_per_claim: Number(next.target.value),
                        })
                      }
                    />
                    <span className="text-admin-accent pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-xs font-bold">
                      XP
                    </span>
                  </div>
                </label>
              </div>
              <div className="rounded-admin-preview border-admin-accent-border-faint bg-admin-surface-preview grid gap-4 border p-4 sm:grid-cols-[1fr_180px] sm:items-center">
                <div>
                  <strong className="text-admin-ink-strong block">
                    Spades reward
                  </strong>
                  <p className="text-admin-muted text-admin-caption mt-1 mb-0">
                    Added to the wallet with each daily claim. Set to 0 to
                    disable.
                  </p>
                </div>
                <label className="grid gap-2">
                  <span className="text-admin-label text-admin-muted-subtle font-mono uppercase">
                    Spades per claim
                  </span>
                  <input
                    aria-label="Spades per daily claim"
                    className={`${inputClass} text-right text-lg font-semibold`}
                    type="number"
                    min={0}
                    max={1_000_000_000}
                    step={1}
                    value={
                      event.reward_config?.daily_login?.spades_per_claim ?? 0
                    }
                    disabled={
                      !(event.reward_config?.daily_login?.enabled ?? true)
                    }
                    onChange={(next) =>
                      setEventRewardConfig(setEvent, event, {
                        spades_per_claim: Number(next.target.value),
                      })
                    }
                  />
                </label>
              </div>
              <div className="border-admin-border-divider text-admin-muted text-admin-caption flex gap-3 border-t pt-4 leading-normal">
                <span className="text-admin-accent font-mono">01</span>
                <p className="m-0">
                  Claims reset at the application timezone. Existing attendance
                  milestone skins remain linked separately below the event
                  record.
                </p>
              </div>
              {id ? (
                <p className="text-admin-muted-subtle text-admin-caption m-0">
                  Saving a published event returns it to draft. Republish it for
                  this setting to take effect.
                </p>
              ) : null}
            </div>
          </Panel>
        </div>
        <aside className="grid gap-5">
          <Panel eyebrow="Scheduling" title="Publication window">
            <div className="grid gap-4">
              <Field label="Starts at">
                <input
                  className={inputClass}
                  type="datetime-local"
                  required
                  value={event.starts_at ?? ''}
                  onChange={(next) => update('starts_at', next.target.value)}
                />
              </Field>
              <Field label="Ends at">
                <input
                  className={inputClass}
                  type="datetime-local"
                  required
                  value={event.ends_at ?? ''}
                  onChange={(next) => update('ends_at', next.target.value)}
                />
              </Field>
            </div>
          </Panel>
          <Panel eyebrow="Audit record" title="Save draft">
            <Field label="Change reason">
              <textarea
                className={`${inputClass} min-h-24 resize-y`}
                value={reason}
                placeholder="Why is this configuration changing?"
                onChange={(next) => setReason(next.target.value)}
              />
            </Field>
            <button
              className="bg-admin-accent border-admin-accent-border text-admin-button-ink rounded-admin-input mt-4 w-full cursor-pointer border px-4 py-3 font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!reason.trim()}
              type="submit"
            >
              {id ? 'Save new revision' : 'Create draft'}
            </button>
          </Panel>
        </aside>
      </div>
    </form>
  )
}

function toLocalDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function localDateTimeToISO(value: string | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function setEventRewardConfig(
  setEvent: React.Dispatch<React.SetStateAction<Partial<AdminEvent>>>,
  event: Partial<AdminEvent>,
  dailyLogin: Partial<NonNullable<AdminEvent['reward_config']['daily_login']>>,
) {
  setEvent({
    ...event,
    reward_config: {
      ...(event.reward_config ?? {}),
      daily_login: {
        enabled: true,
        xp_per_claim: 100,
        spades_per_claim: 0,
        ...event.reward_config?.daily_login,
        ...dailyLogin,
      },
    },
  })
}

function formatRewardRule(rule: Skin['unlock_rules'][number]): string {
  if (rule.rule_type === 'event_check_in_count')
    return `Check in ${rule.event_check_in_count} days`
  if (rule.rule_type === 'minimum_level')
    return `Reach level ${rule.minimum_level}`
  if (rule.rule_type === 'login_streak')
    return `Reach a ${rule.login_streak_days}-day streak`
  return rule.name
}

function Field({
  label,
  children,
  wide = false,
}: {
  label: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <label
      className={`gap-admin-5 text-admin-field text-admin-muted grid min-w-0 ${wide ? 'col-span-full max-[760px]:col-auto' : ''}`}
    >
      <span className="text-admin-label font-mono tracking-wider uppercase">
        {label}
      </span>
      {children}
    </label>
  )
}
function formatRange(startsAt: string, endsAt: string) {
  return `${new Date(startsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(endsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
}
