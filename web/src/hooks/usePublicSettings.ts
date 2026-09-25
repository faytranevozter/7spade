import { useEffect, useState } from 'react'
import { getPublicSettings, type PublicSettings } from '../api/publicSettings'

export function usePublicSettings() {
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  useEffect(() => {
    let active = true
    const refresh = () => {
      void getPublicSettings().then((value) => { if (active) setSettings(value) }).catch(() => {})
    }
    refresh()
    const interval = window.setInterval(refresh, 30000)
    return () => { active = false; window.clearInterval(interval) }
  }, [])
  return settings
}
