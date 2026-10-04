import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { claimEventCheckIn, getEvent, type EventDetail } from '../api/events'
import { EventPage } from './EventPage'

vi.mock('../api/events', () => ({ getEvent: vi.fn(), claimEventCheckIn: vi.fn() }))
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ token: 'registered-token' }) }))
vi.mock('../auth/claims', () => ({ decodeJwtClaims: () => ({ isGuest: false }) }))

afterEach(() => { cleanup(); vi.resetAllMocks() })

const detail: EventDetail = {
  event: {
    id: 'event-1', slug: 'harvest', name: 'Harvest', summary: '', description: 'Event rewards',
    starts_at: '2026-09-01T00:00:00Z', ends_at: '2026-10-01T00:00:00Z',
    app_timezone: 'UTC', status: 'active', server_time: '2026-09-28T12:00:00Z',
    daily_login: { enabled: true, xp_per_claim: 100, spades_per_claim: '40' },
  },
  check_in: { authenticated: true, count: 0, claimed_today: false },
  skin_rewards: [],
}

test('one event claim button requests and confirms XP and Spades together', async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(detail).mockResolvedValue({ ...detail, check_in: { authenticated: true, count: 1, claimed_today: true } })
  vi.mocked(claimEventCheckIn).mockResolvedValue({
    newly_claimed: true, check_in: { authenticated: true, count: 1, claimed_today: true },
    xp_delta: 100, xp_after: 100, level: 1, spades_credited: '40', spades_balance: '65', skin_grants: [],
  })
  render(<MemoryRouter initialEntries={['/events/harvest']}><Routes><Route path="/events/:slug" element={<EventPage />} /></Routes></MemoryRouter>)
  const claim = await screen.findByRole('button', { name: 'Claim today · +100 XP + 40 Spades' })
  expect(screen.getAllByRole('button', { name: /Claim today/ })).toHaveLength(1)
  fireEvent.click(claim)
  await waitFor(() => expect(claimEventCheckIn).toHaveBeenCalledExactlyOnceWith('registered-token', 'harvest'))
  expect(await screen.findByRole('status')).toHaveTextContent('Claimed 100 XP + 40 Spades')
  expect(await screen.findByRole('button', { name: 'Checked in today' })).toBeDisabled()
})
