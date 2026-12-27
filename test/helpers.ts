import { spawn } from 'node:child_process'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import type { Report } from '../src/report.ts'

export const root = fileURLToPath(new URL('..', import.meta.url))
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))

export async function execute(args: string[], env: NodeJS.ProcessEnv = {}, cwd = root) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, NO_COLOR: '1', ...env },
  })
  child.stdin.end()
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise<number | null>((resolve) => child.once('close', resolve)),
  ])
  return { stdout, stderr, code }
}

export const wherelost = (options: string[], command: string[], env?: NodeJS.ProcessEnv) =>
  execute([cli, ...options, '--', process.execPath, ...command], env)

export async function reportOf(command: string[], options: string[] = []) {
  const { stdout, stderr, code } = await wherelost(['--json', ...options], command)
  if (!stdout) throw new Error(`There is no report. ${stderr}`)
  return { report: JSON.parse(stdout) as Report, stderr, code }
}
