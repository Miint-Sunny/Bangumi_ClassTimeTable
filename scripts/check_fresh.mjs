// 本地部署前的检查:落后远端 main 时拦下来。每天的数据只提交在远端,直接部署会把它们退回旧版。
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

try {
  git('fetch', '--quiet', 'origin', 'main')
} catch {
  console.warn('无法读取 origin/main,跳过版本新旧检查')
  process.exit(0)
}
const behind = Number(git('rev-list', '--count', 'HEAD..FETCH_HEAD'))
if (behind) {
  console.error(`当前分支落后 origin/main ${behind} 个提交,已停止部署。请先运行 git pull --rebase origin main。`)
  process.exit(1)
}
