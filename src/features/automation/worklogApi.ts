import { invoke } from '@tauri-apps/api/core'

/**
 * Writes a worklog markdown file to disk via the Rust `write_worklog_file`
 * command. Moved out of `src/features/ai/runtimeApi.ts` (Requirement 7 —
 * the rest of that file was LLM-runtime plumbing that has been removed;
 * this is the one live caller, used by `AutomationSummaryCard.tsx`).
 */
export const writeWorklogFile = (
  dateKey: string,
  content: string,
  outputDir?: string,
) =>
  invoke<string>('write_worklog_file', {
    dateKey,
    content,
    outputDir,
  })
