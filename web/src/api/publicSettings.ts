import { apiRequest } from './client'

export type PublicSettings = {
  announcement: { enabled: boolean; message: string; severity: 'info' | 'warning' }
  default_turn_timer_seconds: 30 | 60 | 90 | 120
}

export function getPublicSettings() {
  return apiRequest<PublicSettings>('/public-settings')
}
