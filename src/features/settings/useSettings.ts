import { useCallback, useMemo, useState } from 'react'

/**
 * Post-change settings shape (Requirement 7): no LLM provider API key field,
 * no preferred-agent field, no third-party transcripts-directory field.
 * Only `personalContext` (kept — used as free-text context, not an API
 * integration) and the Jira fields survive from the pre-change
 * `AIRuntimeSettings` shape in the now-deleted `useAIRuntimeSettings.ts`.
 */
export type Settings = {
  personalContext: string
  jiraBaseUrl: string
  jiraEmail: string
  jiraApiToken: string
}

const STORAGE_KEY = 'bilo-ai-runtime-settings'

const defaultSettings: Settings = {
  personalContext: '',
  jiraBaseUrl: '',
  jiraEmail: '',
  jiraApiToken: '',
}

const readSettings = (): Settings => {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return defaultSettings
  try {
    const p = JSON.parse(raw) as Partial<Settings>
    return {
      personalContext: p.personalContext ?? defaultSettings.personalContext,
      jiraBaseUrl: p.jiraBaseUrl ?? defaultSettings.jiraBaseUrl,
      jiraEmail: p.jiraEmail ?? defaultSettings.jiraEmail,
      jiraApiToken: p.jiraApiToken ?? defaultSettings.jiraApiToken,
    }
  } catch {
    return defaultSettings
  }
}

export const useSettings = () => {
  const [settings, setSettings] = useState<Settings>(() => readSettings())

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  return useMemo(() => ({ settings, update }), [settings, update])
}
