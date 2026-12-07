#!/usr/bin/env node
/**
 * Generate shared/contract.json from src/features/mcp/toolCatalog.ts and
 * docs/positioning.md.
 *
 * `shared/contract.json` is the cross-repository contract artifact (design.md
 * AD-5): `bilo` owns it, embeds it into the Rust binary via
 * `include_str!("../../shared/contract.json")` (src-tauri/src/contract.rs),
 * and `bilo-landing` vendors a copy of it. A vitest guard (task 12.3,
 * src/features/mcp/__tests__/contract.test.ts) regenerates the contract in
 * memory using this same logic and fails on any difference from the
 * committed file, so it can never be stale within this repository.
 *
 * Extraction convention for docs/positioning.md:
 *   Each extracted string is preceded by its own HTML comment marker on its
 *   own line, immediately followed by exactly one Markdown heading line and
 *   then exactly one paragraph (the extracted sentence). Markers:
 *     <!-- data-locality-statement -->   →  positioning.dataLocality
 *     <!-- positioning-statement -->     →  positioning.statement
 *   This is more robust to incidental edits than matching on heading text
 *   alone (headings may be rephrased later in task 26.1; the marker should
 *   not move independently of the sentence it labels).
 *
 * `version` is a simple, independently-maintained semver string for the
 * contract *schema* itself (not the app's package.json version, which today
 * is a placeholder "0.0.0" and tracks release builds, not this artifact's
 * shape). Bump it by hand if the shape of contract.json ever changes.
 *
 * Usage: npm run gen:contract
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const CONTRACT_VERSION = '1.0.0'

const CATALOG_SOURCE = new URL('../src/features/mcp/toolCatalog.ts', import.meta.url)
const POSITIONING_SOURCE = new URL('../docs/positioning.md', import.meta.url)
const TARGET = new URL('../shared/contract.json', import.meta.url)

/**
 * Extract the single paragraph following `<!-- marker -->` + one heading
 * line in `markdown`. Throws with a clear message if the marker, the
 * heading, or the paragraph is missing, so a broken doc fails loudly instead
 * of silently writing an empty string into the contract.
 */
function extractLabelled(markdown, marker) {
  const markerIndex = markdown.indexOf(`<!-- ${marker} -->`)
  if (markerIndex === -1) {
    throw new Error(`docs/positioning.md is missing the "${marker}" marker`)
  }
  const after = markdown.slice(markerIndex)
  const lines = after.split('\n').map((line) => line.trim())
  // lines[0] is the marker itself; lines[1] is expected to be the heading.
  const headingLine = lines[1] ?? ''
  if (!headingLine.startsWith('#')) {
    throw new Error(`"${marker}" marker in docs/positioning.md must be followed by a heading line`)
  }
  const paragraph = lines.slice(2).find((line) => line.length > 0)
  if (!paragraph) {
    throw new Error(`"${marker}" marker in docs/positioning.md has no paragraph after its heading`)
  }
  return paragraph
}

const { module: catalogModule } = await runnerImport(fileURLToPath(CATALOG_SOURCE))
const tools = catalogModule.TOOL_CATALOG

const positioningMarkdown = await readFile(fileURLToPath(POSITIONING_SOURCE), 'utf8')
const dataLocality = extractLabelled(positioningMarkdown, 'data-locality-statement')
const statement = extractLabelled(positioningMarkdown, 'positioning-statement')

const contract = {
  version: CONTRACT_VERSION,
  tools,
  positioning: {
    dataLocality,
    statement,
  },
}

const json = `${JSON.stringify(contract, null, 2)}\n`

await mkdir(new URL('../shared/', import.meta.url), { recursive: true })

const existing = await readFile(TARGET, 'utf8').catch(() => null)
if (existing === json) {
  console.log('shared/contract.json already up to date')
} else {
  await writeFile(TARGET, json, 'utf8')
  console.log(`wrote ${fileURLToPath(TARGET)}`)
}
