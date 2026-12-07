#!/usr/bin/env node
/**
 * Generate src/design/spacing.css from src/design/spacing.ts.
 *
 * The TypeScript module is the single source of truth for the Spacing_Scale
 * (Requirement 1.12); this script only renders it. A guard test regenerates the
 * CSS in memory and fails on any difference from the committed file, so the two
 * cannot drift.
 *
 * Usage: npm run gen:tokens
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const SOURCE = new URL('../src/design/spacing.ts', import.meta.url)
const TARGET = new URL('../src/design/spacing.css', import.meta.url)

const { module: spacing } = await runnerImport(fileURLToPath(SOURCE))
const css = spacing.renderSpacingCss()

const existing = await readFile(TARGET, 'utf8').catch(() => null)
if (existing === css) {
  console.log('spacing.css already up to date')
} else {
  await writeFile(TARGET, css, 'utf8')
  console.log(`wrote ${fileURLToPath(TARGET)}`)
}
