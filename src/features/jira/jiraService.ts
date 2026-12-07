import { invoke } from '@tauri-apps/api/core'

export type JiraIssue = {
  key: string
  summary: string
  status: string
  statusCategory: 'done' | 'inProgress' | 'todo'
  issuetype: string
  created: string
  updated: string
  priority: string
}

export type JiraSettings = {
  baseUrl: string
  email: string
  apiToken: string
}

export async function searchJira(
  settings: JiraSettings,
  jql: string,
  maxResults = 30,
): Promise<JiraIssue[]> {
  if (!settings.baseUrl || !settings.email || !settings.apiToken) {
    throw new Error('Jira not configured. Add your Jira URL, email, and API token in settings.')
  }

  // Runs in Rust (no webview CORS) against POST /rest/api/3/search/jql; the
  // old GET /rest/api/3/search endpoint has been removed from Jira Cloud.
  const data = await invoke<{
    issues: { key: string; summary: string; status: string; statusCategory: JiraIssue['statusCategory']; issueType: string; updated: string; priority: string }[]
  }>('jira_search', { auth: settings, jql, maxResults })

  return data.issues.map((i) => ({
    key: i.key,
    summary: i.summary,
    status: i.status,
    statusCategory: i.statusCategory,
    issuetype: i.issueType,
    created: '',
    updated: i.updated.slice(0, 10),
    priority: i.priority || 'Medium',
  }))
}

export function issueToNoteBody(issue: JiraIssue): string {
  const statusEmoji = issue.statusCategory === 'done' ? '✓' : issue.statusCategory === 'inProgress' ? '→' : '·'
  return [
    `<h2>${issue.key} — ${issue.summary}</h2>`,
    `<p><strong>Type:</strong> ${issue.issuetype} &nbsp;|&nbsp; <strong>Status:</strong> ${statusEmoji} ${issue.status} &nbsp;|&nbsp; <strong>Priority:</strong> ${issue.priority}</p>`,
    `<p><strong>Updated:</strong> ${issue.updated}</p>`,
    '<p></p>',
  ].join('\n')
}
