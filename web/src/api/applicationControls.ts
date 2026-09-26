import { apiRequest } from './client'

export type ApplicationControls = {
  new_registrations: boolean
  guest_access: boolean
  room_creation: boolean
  quick_play: boolean
  quick_play_casual?: boolean
  quick_play_ranked?: boolean
  new_game_starts: boolean
  spectator_access: boolean
  emotes: boolean
  oauth_google_enabled?: boolean
  oauth_github_enabled?: boolean
  oauth_telegram_enabled?: boolean
  oauth_google_configured?: boolean
  oauth_github_configured?: boolean
  oauth_telegram_configured?: boolean
}

export function getApplicationControls(): Promise<ApplicationControls> {
  return apiRequest<ApplicationControls>('/application-controls')
}
