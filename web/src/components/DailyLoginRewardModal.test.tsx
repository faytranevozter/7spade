import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { DailyLoginRewardModal } from './DailyLoginRewardModal'

it('presents the earned daily XP and progression total', () => {
  const onClose = vi.fn()
  render(<DailyLoginRewardModal reward={{
    enabled: true,
    current_streak: 5,
    best_streak: 7,
    last_claim_date: '2026-08-25',
    claimed_today: true,
    newly_claimed: true,
    xp_delta: 30,
    xp_after: 1230,
    level: 4,
    has_login_streak_reward: true,
    next_reward_day: 7,
    new_skin_grants: [],
    app_timezone: 'UTC',
  }} onClose={onClose} />)

  expect(screen.getByText('+30 XP')).not.toBeNull()
  expect(screen.getByText('1,230 total XP · Level 4')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(onClose).toHaveBeenCalledOnce()
})

it('shows the Spades credited when the claim granted Spades', () => {
  render(<DailyLoginRewardModal reward={{
    enabled: true,
    current_streak: 5,
    best_streak: 7,
    last_claim_date: '2026-08-25',
    claimed_today: true,
    newly_claimed: true,
    xp_delta: 30,
    xp_after: 1230,
    level: 4,
    has_login_streak_reward: false,
    next_reward_day: null,
    new_skin_grants: [],
    app_timezone: 'UTC',
    spades_credited: 1000,
  }} onClose={() => {}} />)

  expect(screen.getByText('♠ +1,000 Spades')).not.toBeNull()
})

it('omits the Spades line when nothing was credited', () => {
  const { container } = render(<DailyLoginRewardModal reward={{
    enabled: true,
    current_streak: 5,
    best_streak: 7,
    last_claim_date: '2026-08-25',
    claimed_today: true,
    newly_claimed: true,
    xp_delta: 30,
    xp_after: 1230,
    level: 4,
    has_login_streak_reward: false,
    next_reward_day: null,
    new_skin_grants: [],
    app_timezone: 'UTC',
    spades_credited: 0,
  }} onClose={() => {}} />)

  expect(container.textContent).not.toContain('Spades')
})
