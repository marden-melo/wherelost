import type { Escape } from './escapes.ts'
import type { Frame, Loss, Notes } from './evidence.ts'
import { isLibrary, placeOf } from './places.ts'

export interface Finding {
  /** `none` when there was no context, and `other` when it was the one of somebody else. */
  got: Loss['got']
  /** The line that called back without the context. Null when it was Node.js itself. */
  lostBy: string | null
  /** The function that was called there, and that had the context where it was written. */
  callback: string
  /** Where the context was read, and the line of the app that led to it. */
  readAt: string
  readFrom: string | null
  times: number
  /** How many contexts were lost there. */
  contexts: number
  /** With only one, it may be a function that is kept on purpose for later. */
  isSure: boolean
}

export interface Report {
  node: string
  hasContexts: boolean
  findings: Finding[]
  /** Files that could not be read as JavaScript, so what they lose is not here. */
  unread: string[]
  unwatched: Escape[]
}

interface ReportOptions {
  folder: string
  allowed: string[]
  unwatched: Escape[]
}

export function createReport(notes: Notes[], options: ReportOptions): Report {
  const { folder, allowed, unwatched } = options
  const findings = new Map<string, Finding>()
  for (const loss of notes.flatMap(({ losses }) => losses)) {
    const finding = describe(loss, folder)
    const { got, lostBy, callback, readAt, readFrom } = finding
    if (allowed.some((name) => [lostBy, callback, readAt].some((place) => isIn(place, name))))
      continue
    const key = JSON.stringify([got, lostBy, callback, readAt, readFrom])
    const known = findings.get(key)
    if (known) {
      known.times += finding.times
      // The same contexts can be read by different ways to the same line.
      known.contexts = Math.max(known.contexts, finding.contexts)
      known.isSure ||= finding.isSure
    } else findings.set(key, finding)
  }
  return {
    node: notes[0]?.node ?? process.versions.node,
    hasContexts: notes.some(({ hasContexts }) => hasContexts),
    findings: [...findings.values()].sort((a, b) => b.times - a.times),
    unread: [...new Set(notes.flatMap(({ unread }) => unread))].map((file) =>
      placeOf({ file, line: 1, column: 1 }, folder).replace(/:1$/, ''),
    ),
    unwatched,
  }
}

function describe({ got, path, caller, readers, times, contexts }: Loss, folder: string): Finding {
  const place = (frame: Frame) => placeOf(frame, folder)
  const own = readers.filter(({ file }) => !isLibrary(file))
  const reader = own[0] ?? readers[0]!
  const readAt = place(reader)
  const from = own.map(place).find((line) => line !== readAt)
  return {
    got,
    lostBy: caller && place(caller),
    callback: place(path[0]!),
    readAt,
    readFrom: from ?? null,
    times,
    contexts,
    isSure: contexts > 1,
  }
}

const isIn = (place: string | null, name: string) => {
  const file = place?.replace(/:\d+$/, '')
  const clean = name.replaceAll('\\', '/').replace(/^\.\/|\/$/g, '')
  return (
    file !== undefined &&
    (file === clean || file.startsWith(`${clean}/`) || file.includes(`/${clean}/`))
  )
}
