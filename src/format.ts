import type { Escape } from './escapes.ts'
import type { Finding, Report } from './report.ts'

interface FormatOptions {
  color?: boolean
}

export function formatReport(report: Report, { color = false }: FormatOptions = {}): string {
  const paint = painter(color)
  const { node, findings, unread, unwatched } = report
  const lines = [`${paint.bold('wherelost')}  Node.js ${node}`]
  const groups: [string, (finding: Finding) => boolean][] = [
    [paint.red('Got the context of somebody else'), (one) => one.isSure && one.got === 'other'],
    [paint.red('Lost the context'), (one) => one.isSure && one.got === 'none'],
    [
      paint.yellow(
        'Seen in only one context, so it may be on purpose. Use the app more to be sure',
      ),
      (one) => !one.isSure,
    ],
  ]
  for (const [title, isHere] of groups) {
    const group = findings.filter(isHere)
    if (!group.length) continue
    lines.push('', title)
    const causes = Map.groupBy(group, ({ lostBy, callback }) => JSON.stringify([lostBy, callback]))
    for (const readings of causes.values()) {
      const { lostBy, callback } = readings[0]!
      lines.push(`  lost by ${lostBy ?? 'Node.js'}, when it called ${callback}`)
      for (const { readAt, readFrom, times } of readings) {
        const from = readFrom ? `, called from ${readFrom}` : ''
        lines.push(`    read at ${readAt}${from}${times > 1 ? `  ${times} times` : ''}`)
      }
    }
  }
  if (!findings.length) lines.push('', paint.green('No context was lost.'))
  if (unread.length) {
    lines.push('', paint.yellow('Not understood, so what they lose is not here'))
    lines.push(...unread.map((file) => `    ${file}`))
  }
  if (unwatched.length) lines.push('', formatUnwatched(unwatched, { color }))
  return lines.join('\n')
}

export const formatUnwatched = (unwatched: Escape[], { color = false }: FormatOptions = {}) => {
  const width = Math.max(...unwatched.map(({ name }) => name.length))
  return [
    painter(color).yellow('Not watched, so their contexts are not here'),
    ...unwatched.map(({ name, reason }) => `    ${name.padEnd(width)}  ${reason}`),
  ].join('\n')
}

function painter(color: boolean) {
  const paint = (code: number) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
  return { bold: paint(1), red: paint(31), green: paint(32), yellow: paint(33) }
}
