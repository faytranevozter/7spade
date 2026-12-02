import '@testing-library/jest-dom/vitest'
import {
  act,
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import { HashRouter } from 'react-router'
import {
  getApplicationSettings,
  updateApplicationSetting,
} from '../api/settings'
import { AuthContext } from '../hooks/useAuth'
import { SettingsPage } from './SettingsPage'

vi.mock('../api/settings', () => ({
  getApplicationSettings: vi.fn(),
  updateApplicationSetting: vi.fn(),
}))

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/#/settings')
  vi.resetAllMocks()
})

function openSettingsTab(label: string) {
  fireEvent.click(screen.getByRole('button', { name: label }))
}

function render(ui: ReactNode) {
  return testingRender(<HashRouter>{ui}</HashRouter>)
}

test('settings persists the selected tab in the URL after remounting', async () => {
  window.history.replaceState(null, '', '/#/settings?other=kept')
  const view = renderSettings()
  openSettingsTab('Spades')
  expect(window.location.hash).toBe('#/settings?other=kept&tab=spades')
  view.unmount()
  renderSettings()
  expect(screen.getByRole('button', { name: 'Spades' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await screen.findByRole('heading', { name: 'Spades rewards' })
})

test('unknown URL settings tab falls back to Access', async () => {
  window.history.replaceState(null, '', '/#/settings?tab=unknown')
  renderSettings()
  expect(screen.getByRole('button', { name: 'Access' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await screen.findByRole('heading', { name: 'Account access' })
})

test('welcome reward saves with compact consistent feedback', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'spades_welcome_enabled', type: 'boolean', value: false },
    { key: 'spades_welcome_amount', type: 'integer', value: 25 },
  ])
  vi.mocked(updateApplicationSetting).mockResolvedValue({
    key: 'spades_welcome_enabled',
    type: 'boolean',
    value: true,
  })
  renderSettingsWithDailyLogin()
  openSettingsTab('Spades')
  const form = screen.getByRole('form', {
    name: 'Welcome Spades reward enabled',
  })
  const toggle = await within(form).findByRole('checkbox')
  await waitFor(() => expect(toggle).toBeEnabled())
  fireEvent.click(toggle)
  fireEvent.change(within(form).getByRole('textbox'), {
    target: { value: 'Enable welcome rewards' },
  })
  fireEvent.click(
    within(form).getByRole('button', { name: 'Save Welcome Spades reward' }),
  )
  const feedback = await within(form).findByRole('status')
  expect(feedback).toHaveTextContent('Welcome Spades reward enabled')
  expect(feedback).toHaveClass(
    'border-admin-success-border',
    'rounded-admin-input',
  )
  expect(updateApplicationSetting).toHaveBeenCalledWith(
    'token',
    'spades_welcome_enabled',
    true,
    'Enable welcome rewards',
  )
  expect(screen.queryByText(/there is no cutoff date/)).not.toBeInTheDocument()
})

test('administrator disables room creation with an audit reason', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'daily_login', type: 'boolean', value: true },
    { key: 'new_registrations', type: 'boolean', value: true },
    { key: 'guest_access', type: 'boolean', value: true },
    { key: 'room_creation', type: 'boolean', value: true },
    { key: 'quick_play', type: 'boolean', value: true },
    { key: 'new_game_starts', type: 'boolean', value: true },
    { key: 'spectator_access', type: 'boolean', value: true },
    { key: 'emotes', type: 'boolean', value: true },
  ])
  vi.mocked(updateApplicationSetting).mockResolvedValue({
    key: 'room_creation',
    type: 'boolean',
    value: false,
  })
  render(
    <AuthContext.Provider
      value={{
        token: 'token',
        admin: {
          id: '1',
          email: 'ops@example.com',
          display_name: 'Ops',
          status: 'active',
          permissions: ['settings.read', 'settings.write'],
        },
        challengeToken: '',
        isLoading: false,
        error: '',
        signIn: vi.fn(),
        completeMFA: vi.fn(),
        signOut: vi.fn(),
        refreshSession: vi.fn(),
        expireSession: vi.fn(),
      }}
    >
      <SettingsPage />
    </AuthContext.Provider>,
  )

  openSettingsTab('Matchmaking')
  const toggle = await screen.findByRole('checkbox', {
    name: 'Room creation enabled',
  })
  expect(toggle).toBeChecked()
  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText('Room creation reason for change'), {
    target: { value: 'Maintenance window' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save Room creation' }))

  await waitFor(() =>
    expect(updateApplicationSetting).toHaveBeenCalledWith(
      'token',
      'room_creation',
      false,
      'Maintenance window',
    ),
  )
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Room creation disabled',
  )
})

test('groups and displays all application controls', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'daily_login', type: 'boolean', value: true },
    { key: 'new_registrations', type: 'boolean', value: true },
    { key: 'guest_access', type: 'boolean', value: true },
    { key: 'room_creation', type: 'boolean', value: true },
    { key: 'quick_play', type: 'boolean', value: true },
    { key: 'new_game_starts', type: 'boolean', value: true },
    { key: 'spectator_access', type: 'boolean', value: true },
    { key: 'emotes', type: 'boolean', value: true },
  ])
  render(
    <AuthContext.Provider
      value={{
        token: 'token',
        admin: {
          id: '1',
          email: 'ops@example.com',
          display_name: 'Ops',
          status: 'active',
          permissions: ['settings.read'],
        },
        challengeToken: '',
        isLoading: false,
        error: '',
        signIn: vi.fn(),
        completeMFA: vi.fn(),
        signOut: vi.fn(),
        refreshSession: vi.fn(),
        expireSession: vi.fn(),
      }}
    >
      <SettingsPage />
    </AuthContext.Provider>,
  )

  expect(
    screen.getByRole('heading', { name: 'Account access' }),
  ).toBeInTheDocument()
  for (const control of ['New registrations', 'Guest access'])
    expect(
      await screen.findByRole('form', { name: control }),
    ).toBeInTheDocument()
  openSettingsTab('Matchmaking')
  expect(
    screen.getByRole('heading', { name: 'Rooms and games' }),
  ).toBeInTheDocument()
  for (const control of ['Room creation', 'Quick Play', 'New game starts'])
    expect(
      await screen.findByRole('form', { name: control }),
    ).toBeInTheDocument()
  openSettingsTab('Experience')
  expect(
    screen.getByRole('heading', { name: 'Player experience' }),
  ).toBeInTheDocument()
  for (const control of ['Spectator access', 'Emotes', 'Daily login'])
    expect(
      await screen.findByRole('form', { name: control }),
    ).toBeInTheDocument()
})

test('administrator updates daily login XP settings', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'daily_login', type: 'boolean', value: true },
    { key: 'daily_login_xp_base', type: 'integer', value: 10 },
    { key: 'daily_login_xp_step', type: 'integer', value: 5 },
    { key: 'daily_login_xp_max', type: 'integer', value: 50 },
  ])
  vi.mocked(updateApplicationSetting).mockResolvedValue({
    key: 'daily_login_xp_max',
    type: 'integer',
    value: 80,
  })
  renderSettingsWithDailyLogin()
  openSettingsTab('Experience')

  await waitFor(() => expect(screen.getByLabelText('Base XP')).toHaveValue(10))
  fireEvent.change(screen.getByLabelText('Base XP'), {
    target: { value: '20' },
  })
  fireEvent.change(screen.getByLabelText('XP per streak day'), {
    target: { value: '8' },
  })
  fireEvent.change(screen.getByLabelText('Maximum XP'), {
    target: { value: '80' },
  })
  fireEvent.change(screen.getByLabelText('Daily login reason for change'), {
    target: { value: 'Rebalance rewards' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save Daily login' }))

  await waitFor(() => expect(updateApplicationSetting).toHaveBeenCalledTimes(3))
  expect(updateApplicationSetting).toHaveBeenNthCalledWith(
    1,
    'token',
    'daily_login_xp_max',
    80,
    'Rebalance rewards',
  )
  expect(updateApplicationSetting).toHaveBeenNthCalledWith(
    2,
    'token',
    'daily_login_xp_base',
    20,
    'Rebalance rewards',
  )
  expect(updateApplicationSetting).toHaveBeenNthCalledWith(
    3,
    'token',
    'daily_login_xp_step',
    8,
    'Rebalance rewards',
  )
})

function renderSettingsWithDailyLogin() {
  return render(
    <AuthContext.Provider
      value={{
        token: 'token',
        admin: {
          id: '1',
          email: 'ops@example.com',
          display_name: 'Ops',
          status: 'active',
          permissions: ['settings.read', 'settings.write'],
        },
        challengeToken: '',
        isLoading: false,
        error: '',
        signIn: vi.fn(),
        completeMFA: vi.fn(),
        signOut: vi.fn(),
        refreshSession: vi.fn(),
        expireSession: vi.fn(),
      }}
    >
      <SettingsPage />
    </AuthContext.Provider>,
  )
}

test('admin can disable one OAuth provider with an audit reason', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'oauth_google_enabled', type: 'boolean', value: true },
    { key: 'oauth_github_enabled', type: 'boolean', value: true },
    { key: 'oauth_telegram_enabled', type: 'boolean', value: true },
  ])
  vi.mocked(updateApplicationSetting).mockResolvedValue({
    key: 'oauth_google_enabled',
    type: 'boolean',
    value: false,
  })
  renderSettingsWithDailyLogin()
  const google = await screen.findByRole('form', { name: 'Google sign-in' })
  fireEvent.click(
    within(google).getByRole('checkbox', { name: 'Google sign-in enabled' }),
  )
  fireEvent.change(
    within(google).getByRole('textbox', {
      name: 'Google sign-in reason for change',
    }),
    { target: { value: 'Provider outage' } },
  )
  fireEvent.click(
    within(google).getByRole('button', { name: 'Save Google sign-in' }),
  )
  await waitFor(() =>
    expect(updateApplicationSetting).toHaveBeenCalledWith(
      'token',
      'oauth_google_enabled',
      false,
      'Provider outage',
    ),
  )
  expect(
    within(screen.getByRole('form', { name: 'GitHub sign-in' })).getByRole(
      'checkbox',
    ),
  ).toBeChecked()
})

function renderSettings(canWrite = true) {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'room_creation', type: 'boolean', value: true },
    { key: 'quick_play', type: 'boolean', value: true },
  ])
  return render(
    <AuthContext.Provider
      value={{
        token: 'token',
        admin: {
          id: '1',
          email: 'ops@example.com',
          display_name: 'Ops',
          status: 'active',
          permissions: canWrite
            ? ['settings.read', 'settings.write']
            : ['settings.read'],
        },
        challengeToken: '',
        isLoading: false,
        error: '',
        signIn: vi.fn(),
        completeMFA: vi.fn(),
        signOut: vi.fn(),
        refreshSession: vi.fn(),
        expireSession: vi.fn(),
      }}
    >
      <SettingsPage />
    </AuthContext.Provider>,
  )
}

test('cards save independently and retain their own errors, drafts and status', async () => {
  let rejectRoom!: (error: Error) => void
  let resolveQuick!: (value: {
    key: string
    type: 'boolean'
    value: boolean
  }) => void
  vi.mocked(updateApplicationSetting).mockImplementation(
    (_token, key) =>
      new Promise((resolve, reject) => {
        if (key === 'room_creation') rejectRoom = reject
        else resolveQuick = resolve
      }),
  )
  renderSettings()
  openSettingsTab('Matchmaking')
  const room = within(screen.getByRole('form', { name: 'Room creation' }))
  const quick = within(screen.getByRole('form', { name: 'Quick Play' }))
  await waitFor(() => expect(room.getByRole('checkbox')).toBeEnabled())
  for (const card of [room, quick]) {
    fireEvent.click(card.getByRole('checkbox'))
    fireEvent.change(card.getByRole('textbox'), {
      target: { value: 'Maintenance' },
    })
    expect(card.getByText(/Unsaved changes/)).toBeInTheDocument()
    expect(card.getByText(/Currently enabled/)).toBeInTheDocument()
    fireEvent.click(card.getByRole('button'))
  }
  expect(updateApplicationSetting).toHaveBeenCalledTimes(2)
  expect(room.getByRole('textbox')).toBeDisabled()
  await act(async () => rejectRoom(new Error('Room save failed')))
  expect(room.getByText('Room save failed')).toBeInTheDocument()
  expect(room.getByRole('textbox')).toHaveValue('Maintenance')
  expect(quick.getByRole('button')).toHaveTextContent('Saving...')
  await act(async () =>
    resolveQuick({ key: 'quick_play', type: 'boolean', value: false }),
  )
  expect(quick.getByRole('status')).toHaveTextContent('Quick Play disabled')
  expect(quick.getByText('Currently disabled')).toBeInTheDocument()
  expect(quick.queryByText(/Unsaved changes/)).not.toBeInTheDocument()
  expect(room.getByText('Room save failed')).toBeInTheDocument()
  expect(room.getByText(/Unsaved changes/)).toBeInTheDocument()
  expect(room.getByRole('button')).toBeEnabled()
})

test('reason-only and reverted drafts cannot submit no-op saves', async () => {
  renderSettings()
  openSettingsTab('Matchmaking')
  const form = screen.getByRole('form', { name: 'Room creation' })
  const card = within(form)
  await waitFor(() => expect(card.getByRole('checkbox')).toBeEnabled())
  fireEvent.change(card.getByRole('textbox'), {
    target: { value: 'Reason only' },
  })
  expect(card.getByRole('button')).toBeDisabled()
  fireEvent.submit(form)
  fireEvent.click(card.getByRole('checkbox'))
  expect(card.getByRole('button')).toBeEnabled()
  fireEvent.click(card.getByRole('checkbox'))
  expect(card.getByRole('button')).toBeDisabled()
  expect(card.queryByText(/Unsaved changes/)).not.toBeInTheDocument()
  fireEvent.submit(form)
  expect(updateApplicationSetting).not.toHaveBeenCalled()
})

test('read-only administrators see persisted values without editing or saving', async () => {
  renderSettings(false)
  openSettingsTab('Matchmaking')
  const form = screen.getByRole('form', { name: 'Room creation' })
  const card = within(form)
  await waitFor(() => expect(card.getByRole('checkbox')).toBeChecked())
  expect(card.getByRole('checkbox')).toBeDisabled()
  expect(card.getByText('Currently enabled')).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(within(form).queryByRole('button')).not.toBeInTheDocument()
  fireEvent.submit(form)
  expect(updateApplicationSetting).not.toHaveBeenCalled()
})

test('experience section exposes separate player and spectator emote cooldowns', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'emotes', type: 'boolean', value: true },
    { key: 'player_emote_cooldown_ms', type: 'integer', value: 1000 },
    { key: 'spectator_emote_cooldown_ms', type: 'integer', value: 2000 },
  ])
  vi.mocked(updateApplicationSetting).mockResolvedValue({
    key: 'player_emote_cooldown_ms',
    type: 'integer',
    value: 1500,
  })
  renderSettingsWithDailyLogin()
  openSettingsTab('Experience')
  const player = within(
    screen.getByRole('form', { name: 'Player emote cooldown (ms)' }),
  )
  const spectator = within(
    screen.getByRole('form', { name: 'Spectator emote cooldown (ms)' }),
  )
  await waitFor(() => expect(player.getByRole('spinbutton')).toHaveValue(1000))
  expect(
    player.getByRole('spinbutton', { name: 'Cooldown (ms)' }),
  ).toBeInTheDocument()
  expect(
    spectator.getByRole('spinbutton', { name: 'Cooldown (ms)' }),
  ).toBeInTheDocument()
  expect(spectator.getByRole('spinbutton')).toHaveValue(2000)
  fireEvent.change(player.getByRole('spinbutton'), {
    target: { value: '1500' },
  })
  fireEvent.change(player.getByRole('textbox'), {
    target: { value: 'Reduce emote spam' },
  })
  fireEvent.click(
    player.getByRole('button', { name: 'Save Player emote cooldown (ms)' }),
  )
  await waitFor(() =>
    expect(updateApplicationSetting).toHaveBeenCalledWith(
      'token',
      'player_emote_cooldown_ms',
      1500,
      'Reduce emote spam',
    ),
  )
  expect(spectator.getByRole('spinbutton')).toHaveValue(2000)
})

test('announcements section separates visibility from announcement details', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'announcement_enabled', type: 'boolean', value: false },
    { key: 'announcement_message', type: 'string', value: '' },
  ])
  renderSettingsWithDailyLogin()
  openSettingsTab('Announcements')
  expect(
    screen.getByRole('region', { name: 'Announcement details' }),
  ).toBeInTheDocument()
  const visibility = screen.getByRole('region', { name: 'Visibility' })
  expect(
    within(visibility).getByRole('form', { name: 'Maintenance announcement' }),
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('heading', { name: 'Player experience' }),
  ).not.toBeInTheDocument()
})

test('Spades settings fold into Daily login and keep Welcome on its own panel', async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue([
    { key: 'daily_login', type: 'boolean', value: true },
    { key: 'daily_login_xp_base', type: 'integer', value: 10 },
    { key: 'daily_login_xp_step', type: 'integer', value: 5 },
    { key: 'daily_login_xp_max', type: 'integer', value: 50 },
    { key: 'daily_login_spades_base', type: 'integer', value: 20 },
    { key: 'daily_login_spades_step', type: 'integer', value: 10 },
    { key: 'daily_login_spades_max', type: 'integer', value: 100 },
    { key: 'spades_welcome_amount', type: 'integer', value: 25 },
  ])
  renderSettingsWithDailyLogin()
  openSettingsTab('Experience')
  const daily = await screen.findByRole('form', { name: 'Daily login' })
  expect(within(daily).getByLabelText('Base XP')).toHaveValue(10)
  expect(within(daily).getByLabelText('Base Spades')).toHaveValue(20)
  expect(within(daily).getByLabelText('Spades per streak day')).toHaveValue(10)
  expect(within(daily).getByLabelText('Maximum Spades')).toHaveValue(100)

  openSettingsTab('Spades')
  const section = screen.getByRole('region', { name: 'Spades configuration' })
  expect(
    within(section).queryByRole('checkbox', { name: 'Spades earning enabled' }),
  ).not.toBeInTheDocument()
  const welcome = within(section).getByRole('form', {
    name: 'Welcome Spades reward',
  })
  expect(within(welcome).getByLabelText('Spades amount')).toHaveValue(25)
  expect(within(welcome).queryByRole('checkbox')).not.toBeInTheDocument()
  expect(
    within(section).queryByRole('textbox', { name: /JSON/i }),
  ).not.toBeInTheDocument()
  expect(
    within(section).queryByRole('form', { name: 'Event Spades rewards' }),
  ).not.toBeInTheDocument()
})
