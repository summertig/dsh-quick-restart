/* Windows 真机冒烟（CI windows-latest 跑；也可本机 node scripts/smoke-win.mjs 手跑）：
 * 真实调用 tasklist / taskkill（对不存在的进程）/ cmd start，验证三平台命令在真
 * Windows 环境可执行、参数被系统接受（进程不存在返回非零是预期，只验证 spawn 无 error）。 */
import { spawnSync } from 'node:child_process'

const { aliveCommand, quitCommand, openBrowserCommand, system32 } = await import('../restart.js')

const cmds = [
  ['alive', aliveCommand('win32')],
  ['quit', quitCommand('win32')],
  ['openBrowser', openBrowserCommand('win32', 'http://127.0.0.1:1')],
]
for (const [tag, cmd] of cmds) {
  const r = spawnSync(cmd.file, cmd.args, { encoding: 'utf8' })
  if (r.error) {
    console.error(`SMOKE FAIL [${tag}] spawn:`, cmd.file, r.error.message)
    process.exit(1)
  }
  console.log(`smoke [${tag}] ${cmd.file} exit=${r.status} out=${(r.stdout || r.stderr || '').toString().slice(0, 80).trim()}`)
}
const t = spawnSync(system32('tasklist.exe'), ['/FI', 'IMAGENAME eq no-such-app.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
console.log('tasklist negative check exit=', t.status)
console.log('WINDOWS SMOKE OK')
