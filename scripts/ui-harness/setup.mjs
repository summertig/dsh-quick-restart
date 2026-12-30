// Pulls React UMD builds for the offline UI harness (not shipped in the npm package).
// Run from the repo root: node scripts/ui-harness/setup.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const work = join(here, '.stage')
if (!existsSync(work)) {
  mkdirSync(work, { recursive: true })
  console.log(execFileSync('npm', ['pack', 'react@18.3.1', 'react-dom@18.3.1'], { cwd: work, encoding: 'utf8' }))
  for (const f of ['react-18.3.1.tgz', 'react-dom-18.3.1.tgz']) {
    execFileSync('tar', ['xzf', f], { cwd: work })
  }
}
copyFileSync(join(work, 'package/umd/react.production.min.js'), join(here, 'react.min.js'))
copyFileSync(join(work, 'package/umd/react-dom.production.min.js'), join(here, 'react-dom.min.js'))
rmSync(work, { recursive: true, force: true })
console.log('ui-harness ready: react.min.js + react-dom.min.js')
