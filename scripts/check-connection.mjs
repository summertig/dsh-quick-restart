// Exercise the actual published DSH route registries against the candidate tarball.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const pkg = JSON.parse(readFileSync('package.json'))
const tar = resolve('.release', pkg.name.split('/')[1] + '-' + pkg.version + '.tgz')
for (const version of ['0.2.2-rc.3', '0.2.2-rc.5', '0.3.0-rc.1', '0.3.0-rc.5']) {
  const cwd = mkdtempSync(join(tmpdir(), 'quick-restart-connection-'))
  try {
    writeFileSync(join(cwd, 'package.json'), '{"private":true}')
    copyFileSync(tar, join(cwd, 'candidate.tgz'))
    copyFileSync('scripts/smoke-connection.mjs', join(cwd, 'check.mjs'))
    const cli = process.env.npm_execpath
    const args = [
      'install',
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--registry=https://registry.npmjs.org/',
      './candidate.tgz',
      '@deepseek-ai/dsh-client-connection@' + version,
    ]
    execFileSync(cli ? process.execPath : 'npm', cli ? [cli, ...args] : args, {
      cwd,
      shell: !cli && process.platform === 'win32',
      stdio: 'inherit',
      timeout: 120000,
    })
    execFileSync(process.execPath, ['check.mjs', version], {
      cwd,
      env: { ...process.env, HOME: cwd, USERPROFILE: cwd, NODE_PATH: '', NODE_OPTIONS: '' },
      stdio: 'inherit',
      timeout: 20000,
    })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
