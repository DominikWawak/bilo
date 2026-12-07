import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

import { ConfirmDialog } from '../../design/ConfirmDialog'
import type { Section } from '../notes/model'
import { TOOL_CATALOG } from '../mcp/toolCatalog'
import { usePersistedStore } from './persistedStore'
import {
  activityStore,
  agentSettingsStore,
  DEFAULT_MY_TICKETS_JQL,
  fingerprint,
  updateAgentSettings,
  type JiraAccess,
  type SkillInstallation,
} from './agentStores'
import { defaultSkillFile, INSTALL_CONVENTIONS, missingToolNames, textForConvention, type InstallConvention } from './skillFile'

type RelayStatus = { socketPath: string; connectedClients: number; launchCommand: string; exePath: string }

const WEEKDAYS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
]

const relativeTime = (at: number): string => {
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const CopyBlock = ({ label, text }: { label: string; text: string }) => {
  const [copied, setCopied] = useState(false)
  return (
    <div className="agent-copy-block">
      <div className="agent-copy-head">
        <span className="sp-label">{label}</span>
        <button
          type="button"
          className="sp-btn"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="agent-code">{text}</pre>
    </div>
  )
}

type PendingInstall = { convention: InstallConvention; dir: string | null; path: string; exists: boolean }

export const AgentSettingsSection = ({ sections }: { sections: readonly Section[] }) => {
  const agent = usePersistedStore(agentSettingsStore)
  const activity = usePersistedStore(activityStore)
  const [status, setStatus] = useState<RelayStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const poll = () =>
      invoke<RelayStatus>('relay_status')
        .then((s) => { if (!cancelled) { setStatus(s); setStatusError(null) } })
        .catch((e) => { if (!cancelled) setStatusError(String(e)) })
    void poll()
    const id = window.setInterval(poll, 3000)
    return () => { cancelled = true; window.clearInterval(id) }
  }, [])

  const exe = status?.exePath ?? '/Applications/Bilo.app/Contents/MacOS/app'
  const defaultSkill = useMemo(() => defaultSkillFile(TOOL_CATALOG, `${exe} mcp`), [exe])
  const skillText = agent.skillText ?? defaultSkill
  const [draft, setDraft] = useState<string | null>(null)
  const [skillMsg, setSkillMsg] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  const [conventionId, setConventionId] = useState<InstallConvention['id']>('claude-user')
  const convention = INSTALL_CONVENTIONS.find((c) => c.id === conventionId) ?? INSTALL_CONVENTIONS[0]
  const [projectDir, setProjectDir] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingInstall | null>(null)
  const [installMsg, setInstallMsg] = useState<string | null>(null)

  const flash = (set: (m: string | null) => void, message: string) => {
    set(message)
    setTimeout(() => set(null), 3000)
  }

  const saveDraft = () => {
    if (draft === null) return
    updateAgentSettings({ skillText: draft === defaultSkill ? null : draft })
    setDraft(null)
    flash(setSkillMsg, 'Saved. Agents get this text the next time they connect.')
  }

  const check = () => {
    const text = draft ?? skillText
    if (!text.trim()) return flash(setSkillMsg, 'The skill file is empty.')
    const missing = missingToolNames(text)
    const frontmatter = /^---\n[\s\S]*?name:[\s\S]*?description:[\s\S]*?\n---/.test(text)
    const problems = [
      missing.length ? `Doesn't mention: ${missing.join(', ')}` : '',
      frontmatter ? '' : 'Missing the --- name / description --- header that Claude Code and Kiro need.',
    ].filter(Boolean)
    setSkillMsg(problems.length ? problems.join(' ') : 'Looks good: every tool is covered.')
  }

  const beginInstall = async () => {
    setInstallMsg(null)
    const text = draft ?? skillText
    if (!text.trim()) return flash(setInstallMsg, 'The skill file is empty, so there is nothing to install.')
    try {
      let dir: string | null = null
      if (convention.scope === 'project') {
        dir = projectDir ?? (await invoke<string | null>('skill_pick_folder'))
        if (!dir) return
        setProjectDir(dir)
      }
      const target = await invoke<{ path: string; exists: boolean }>('skill_install_target', { convention: convention.id, dir })
      setPending({ convention, dir, ...target })
    } catch (e) {
      setInstallMsg(`Error: ${String(e)}`)
    }
  }

  const install = async (p: { convention: InstallConvention; dir: string | null }, overwrite: boolean) => {
    const text = textForConvention(draft ?? skillText, p.convention.id)
    try {
      const path = await invoke<string>('skill_install', { convention: p.convention.id, dir: p.dir, text, overwrite })
      const record: SkillInstallation = { convention: p.convention.id, path, installedAt: Date.now(), fingerprint: fingerprint(text) }
      updateAgentSettings({ installations: [...agentSettingsStore.get().installations.filter((i) => i.path !== path), record] })
      flash(setInstallMsg, `Installed at ${path}`)
    } catch (e) {
      setInstallMsg(`Error: ${String(e)}`)
    } finally {
      setPending(null)
    }
  }

  const recent = [...activity].reverse().slice(0, 40)
  const connected = (status?.connectedClients ?? 0) > 0

  const claudeCmd = `claude mcp add --scope user bilo -- "${exe}" mcp`
  const jsonConfig = JSON.stringify({ mcpServers: { bilo: { command: exe, args: ['mcp'] } } }, null, 2)
  const codexConfig = `[mcp_servers.bilo]\ncommand = "${exe}"\nargs = ["mcp"]`

  return (
    <>
      <section className="sp-section">
        <h2 className="sp-section-title">Agent</h2>
        <p className="sp-desc">
          Let a coding agent (Claude Code, Kiro, Cursor, Codex) read and write your notes, calendar, tasks and focus sessions through
          Bilo's MCP server. It runs over stdio on this machine; there is no network port and no API key.
        </p>
        <div className="sp-fields">
          <label className="field-checkbox">
            <input type="checkbox" checked={agent.mcpEnabled} onChange={(e) => updateAgentSettings({ mcpEnabled: e.target.checked })} />
            <span>Allow agents to use Bilo</span>
          </label>
          <p className="agent-status">
            <span className={`agent-status-mark${connected ? ' agent-status-mark--on' : ''}`} aria-hidden="true">{connected ? '●' : '○'}</span>
            {statusError
              ? 'Connection status is only available in the desktop app.'
              : connected
                ? `Connected — ${status?.connectedClients} agent process${status?.connectedClients === 1 ? '' : 'es'}`
                : 'No agent connected'}
            {!agent.mcpEnabled && ' · access is off, so calls are refused'}
          </p>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Connect an agent</h2>
        <p className="sp-desc">Add Bilo once to your agent's MCP settings. Keep Bilo open while the agent works.</p>
        <div className="sp-fields">
          <CopyBlock label="Claude Code (terminal)" text={claudeCmd} />
          <CopyBlock label="Kiro (~/.kiro/settings/mcp.json) · Cursor (~/.cursor/mcp.json) · Claude Desktop" text={jsonConfig} />
          <CopyBlock label="Codex (~/.codex/config.toml)" text={codexConfig} />
          <p className="sp-hint">
            Agents also get slash prompts: standup, plan-day, focus, wrap-up, ticket-writeup (in Claude Code: /mcp__bilo__standup).
          </p>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">What agents can reach</h2>
        <div className="sp-fields">
          <div className="sp-field sp-field-row">
            <label className="sp-label" htmlFor="agent-jira">Jira</label>
            <select
              id="agent-jira"
              className="bilo-select sp-select"
              value={agent.jiraAccess}
              onChange={(e) => updateAgentSettings({ jiraAccess: e.target.value as JiraAccess })}
            >
              <option value="off">Off</option>
              <option value="read">Read tickets</option>
              <option value="write">Read, comment and move tickets</option>
            </select>
          </div>
          <p className="sp-hint">
            Jira calls are made by Bilo with the credentials in Settings → Jira. Agents never see the token.
          </p>
          <div className="sp-field">
            <span className="sp-label">Sections</span>
            <p className="sp-hint">Leave all unticked to share every note. Tick sections to share only those (plus notes agents create).</p>
            <div className="agent-chips">
              {sections.length === 0 && <span className="sp-hint">No sections yet.</span>}
              {sections.map((s) => (
                <label key={s.id} className="field-checkbox">
                  <input
                    type="checkbox"
                    checked={agent.scopedSectionIds.includes(s.id)}
                    onChange={(e) =>
                      updateAgentSettings({
                        scopedSectionIds: e.target.checked
                          ? [...agent.scopedSectionIds, s.id]
                          : agent.scopedSectionIds.filter((id) => id !== s.id),
                      })
                    }
                  />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Stand-up</h2>
        <p className="sp-desc">The Stand-up button (and the standup prompt) summarise your previous working day, today's plan, open tasks and tickets.</p>
        <div className="sp-fields">
          <div className="sp-field">
            <span className="sp-label">Working days</span>
            <div className="agent-chips">
              {WEEKDAYS.map(({ day, label }) => (
                <label key={day} className="field-checkbox">
                  <input
                    type="checkbox"
                    checked={agent.workdays.includes(day)}
                    onChange={(e) => {
                      const next = e.target.checked ? [...agent.workdays, day] : agent.workdays.filter((d) => d !== day)
                      if (next.length > 0) updateAgentSettings({ workdays: next })
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="sp-field">
            <label className="sp-label" htmlFor="agent-jql">My tickets (JQL)</label>
            <input
              id="agent-jql"
              className="sp-input"
              value={agent.myTicketsJql}
              onChange={(e) => updateAgentSettings({ myTicketsJql: e.target.value || DEFAULT_MY_TICKETS_JQL })}
              spellCheck={false}
            />
          </div>
          <label className="field-checkbox">
            <input type="checkbox" checked={agent.autoStandup} onChange={(e) => updateAgentSettings({ autoStandup: e.target.checked })} />
            <span>Create the stand-up note automatically when I open Bilo on a working day</span>
          </label>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Skill file</h2>
        <p className="sp-desc">
          The instructions that teach your agent how to work with Bilo. Connected agents receive this text automatically; install it
          as a skill so the agent also knows when to reach for Bilo.
          {agent.skillText === null ? ' You are using the default.' : ' You have customised it.'}
        </p>
        <div className="sp-fields">
          <textarea
            className="sp-input sp-textarea agent-skill-text"
            value={draft ?? skillText}
            onChange={(e) => setDraft(e.target.value.slice(0, 100_000))}
            onBlur={saveDraft}
            rows={18}
            spellCheck={false}
            aria-label="Skill file text"
          />
          <p className="sp-hint">{(draft ?? skillText).length.toLocaleString()} / 100,000 characters</p>
        </div>
        <div className="sp-actions">
          <button type="button" className="sp-btn" onClick={check}>Check</button>
          <button type="button" className="sp-btn" onClick={() => setConfirmReset(true)} disabled={agent.skillText === null && draft === null}>
            Reset to default
          </button>
        </div>
        {skillMsg && <p className="sp-msg">{skillMsg}</p>}

        <div className="sp-fields agent-install">
          <div className="sp-field sp-field-row">
            <label className="sp-label" htmlFor="agent-convention">Install for</label>
            <select
              id="agent-convention"
              className="bilo-select sp-select"
              value={conventionId}
              onChange={(e) => { setConventionId(e.target.value as InstallConvention['id']); setProjectDir(null) }}
            >
              {INSTALL_CONVENTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <p className="sp-hint">
            Writes <code>{convention.relativePath}</code>
            {convention.scope === 'project' ? (projectDir ? ` inside ${projectDir}` : ' inside a project folder you choose') : ''}.
          </p>
        </div>
        <div className="sp-actions">
          {convention.scope === 'project' && projectDir && (
            <button type="button" className="sp-btn" onClick={() => setProjectDir(null)}>Choose another folder</button>
          )}
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => void beginInstall()}>
            {convention.scope === 'project' && !projectDir ? 'Choose folder and install…' : 'Install…'}
          </button>
        </div>
        {installMsg && <p className={`sp-msg${installMsg.startsWith('Error') ? ' sp-msg--error' : ''}`}>{installMsg}</p>}

        {agent.installations.length > 0 && (
          <ul className="agent-installs">
            {agent.installations.map((i) => {
              const outdated = fingerprint(textForConvention(draft ?? skillText, i.convention as InstallConvention['id'])) !== i.fingerprint
              const conv = INSTALL_CONVENTIONS.find((c) => c.id === i.convention)
              return (
                <li key={i.path}>
                  <code>{i.path}</code>
                  <span className="sp-hint">{outdated ? ' · out of date' : ' · up to date'}</span>
                  {outdated && conv?.scope === 'personal' && (
                    <button type="button" className="sp-btn" onClick={() => void install({ convention: conv, dir: null }, true)}>Update</button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Agent activity</h2>
        {recent.length === 0 ? (
          <p className="sp-desc">Nothing yet. Every agent call shows up here.</p>
        ) : (
          <ul className="agent-activity">
            {recent.map((e) => (
              <li key={e.id} className={e.outcome === 'failure' ? 'agent-activity--failed' : ''}>
                <span className="agent-activity-mark" aria-label={e.outcome}>{e.outcome === 'success' ? '✓' : '✕'}</span>
                <span className="agent-activity-text">
                  <strong>{e.client}</strong> {e.summary || e.tool}
                  {e.outcome === 'failure' && e.reason ? <span className="agent-activity-reason"> — {e.reason}</span> : null}
                </span>
                <span className="agent-activity-time">{relativeTime(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {confirmReset && (
        <ConfirmDialog
          title="Reset the skill file?"
          message={['Your edits are replaced with the default text generated from Bilo’s current tools.']}
          confirmLabel="Reset"
          destructive
          onConfirm={() => { updateAgentSettings({ skillText: null }); setDraft(null); setConfirmReset(false) }}
          onCancel={() => setConfirmReset(false)}
        />
      )}

      {pending && (
        <ConfirmDialog
          title={pending.exists ? 'Replace the existing skill file?' : 'Install the skill file?'}
          message={[pending.path, pending.exists ? 'A file already exists there and will be overwritten.' : 'Folders are created if needed.']}
          confirmLabel={pending.exists ? 'Replace' : 'Install'}
          destructive={pending.exists}
          onConfirm={() => void install(pending, pending.exists)}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  )
}
