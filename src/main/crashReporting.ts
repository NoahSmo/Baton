import * as Sentry from '@sentry/electron/main'
import type { CrashReportingSettings } from '../shared/types'

/** Reads the stored choice; anything but a well-formed opt-in means off. */
export function normalizeCrashReporting(value: unknown): CrashReportingSettings {
  const v = (value ?? {}) as Partial<CrashReportingSettings>
  return { enabled: v.enabled === true, dsn: typeof v.dsn === 'string' ? v.dsn.trim() : '' }
}

/** Starts Sentry for Guru's own errors, only when the user opted in with a DSN. Must run before the app is ready. */
export function initCrashReporting(settings: CrashReportingSettings, release: string): boolean {
  if (!settings.enabled || !settings.dsn) return false
  Sentry.init({ dsn: settings.dsn, release })
  return true
}
