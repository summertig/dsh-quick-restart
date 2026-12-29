// Run from the plugin root. Only an archive that passed the installed smoke test may ship.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const manifest = json('package.json')
assert.match(manifest.name, /^@summertig\/[a-z0-9-]+$/)
const npm = (args, cwd = process.cwd()) => {
  const cli = process.env.npm_execpath
  const cmd = cli ? process.execPath : 'npm'
  return execFileSync(cmd, cli ? [cli, ...args] : args, {
    cwd,
    encoding: 'utf8',
    shell: !cli && process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
const digest = (file) => 'sha512-' + createHash('sha512').update(readFileSync(file)).digest('base64')
const dir = resolve('.release')
mkdirSync(dir, { recursive: true })
const temp = mkdtempSync(join(tmpdir(), 'plugin-test-'))
try {
  let archive = process.argv[2]
  if (!archive) {
    const [result] = JSON.parse(npm(['pack', '--json', '--pack-destination', temp]))
    console.log(result.files.map((f) => f.path).join('\n'))
    archive = join(temp, result.filename)
    assert.equal(digest(archive), result.integrity)
  }
  archive = resolve(archive)
  const integrity = digest(archive)
  const work = join(temp, 'installation')
  mkdirSync(work)
  writeFileSync(join(work, 'package.json'), '{"private":true}')
  console.log(npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', '--no-save', archive], work))
  const root = join(work, 'node_modules', manifest.name)
  assert(!lstatSync(root).isSymbolicLink())
  const pkg = json(join(root, 'package.json'))
  assert.equal(pkg.name, manifest.name)
  assert.equal(pkg.version, manifest.version)
  assert.deepEqual(pkg.files, manifest.files)
  assert.deepEqual(pkg.exports, manifest.exports)
  const targets = (x) => (typeof x === 'string' ? [x] : Object.values(x ?? {}).flatMap(targets))
  /* 1.2.2 防回归（1.0.8/1.0.9/1.2.1 三次漏文件的通用化）：所有「清单类文件
   * 引用的包内资产」必须在 files 白名单且与源码字节一致——包括
   * screenshots.json 与 README 里的相对资源引用。漏配当场失败，不再依赖人眼。 */
  const screenshots = json(join(root, 'screenshots.json'))
  assert(Array.isArray(screenshots) && screenshots.length > 0, 'screenshots.json')
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const referenced = new Set([
    ...screenshots.filter((s) => typeof s === 'string' && !s.includes('..')),
    ...[...readme.matchAll(/\]\((assets\/[^)\s]+)\)/g)].map((m) => m[1]),
  ])
  for (const asset of referenced) {
    assert(pkg.files?.includes(asset), 'asset referenced but not in files allowlist: ' + asset)
    assert(
      readFileSync(join(root, asset)).equals(readFileSync(asset)),
      'asset different from checkout: ' + asset,
    )
  }
  assert(
    screenshots.every((s) => referenced.has(s)),
    'screenshots.json entry missing from referenced set',
  )
  for (const path of [
    ...(pkg.files || []),
    ...targets(pkg.exports),
    ...targets(pkg.bin),
    pkg.main,
    pkg.icon,
    pkg.dsh?.bundle?.patch,
  ].filter(Boolean)) {
    const file = resolve(root, path)
    assert(realpathSync(file).startsWith(realpathSync(root) + sep), path)
    if (statSync(file).isFile())
      assert(readFileSync(file).equals(readFileSync(path)), 'Different from checkout: ' + path)
    assert(statSync(file).isFile() || (pkg.files?.includes(path) && statSync(file).isDirectory()), path)
  }
  console.log(pkg.name, pkg.version, realpathSync(root))
  copyFileSync('scripts/smoke-installed.mjs', join(work, 'smoke.mjs'))
  execFileSync(process.execPath, ['smoke.mjs'], {
    cwd: work,
    stdio: 'inherit',
    timeout: 30000,
    env: { ...process.env, HOME: work, USERPROFILE: work, NODE_PATH: '', NODE_OPTIONS: '' },
  })
  copyFileSync('test/client.test.mjs', join(work, 'client.test.mjs'))
  execFileSync(process.execPath, ['--test', 'client.test.mjs'], {
    cwd: work,
    stdio: 'inherit',
    timeout: 30000,
    env: { ...process.env, HOME: work, USERPROFILE: work, NODE_PATH: '', NODE_OPTIONS: '', DQR_INSTALLED: '1' },
  })
  assert.equal(digest(archive), integrity)
  if (!process.argv[2]) {
    const output = join(dir, pkg.name.split('/')[1] + '-' + pkg.version + '.tgz')
    copyFileSync(archive, output)
    assert.equal(digest(output), integrity)
    console.log('Verified archive:', output)
  }
  console.log('PASS', pkg.name, pkg.version, integrity)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
