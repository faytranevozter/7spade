import { expect, test } from 'vitest'
import { skinEventAvailability } from './skinUnlockRequirements'
import type { SkinUnlockRuleDto } from '../api/skins'

test('event availability separates discovery from earning windows', () => {
  const rule: SkinUnlockRuleDto = { rule_type: 'event_check_in_count', event_check_in_count: 7, event: { slug: 'season', name: 'Season', starts_at: '2026-10-23T00:00:00Z', ends_at: '2026-11-03T00:00:00Z' } }
  expect(skinEventAvailability(rule, Date.parse('2026-10-07'))).toMatch(/^Upcoming/)
  expect(skinEventAvailability(rule, Date.parse(rule.event!.starts_at))).toMatch(/^Active/)
  expect(skinEventAvailability(rule, Date.parse(rule.event!.ends_at))).toMatch(/^Ended/)
  expect(skinEventAvailability({ rule_type: 'minimum_level', minimum_level: 2 })).toBeNull()
})
