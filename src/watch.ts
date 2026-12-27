/** Watches the contexts of this thread, and writes down which ones are lost. */
import { renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
// The app can put a fake one in the place of the global.
import { setTimeout } from 'node:timers'
import { threadId } from 'node:worker_threads'
import { instruments, watchContexts, type Lost } from './contexts.ts'
import { DIR_VARIABLE, type Frame, type Loss, type Notes } from './evidence.ts'
import { NEEDED, isSupported } from './supported.ts'
import { placeOfCall, placeOfSite, unread, watchFiles } from './files.ts'
import { GLOBAL } from './instrument.ts'

/** The least time between two saves. */
const SAVE_MS = 100
// The app can change these. Next.js reads a context of its own in this one.
const now = performance.now.bind(performance)
/** In the whole life of the process, before what is new also has to wait. */
const MOST_SAVING_MS = 100
/** Enough to cross a logger and get to the code of the app. */
const DEPTH = 40
const MOST_READERS = 20

/** To look for who called takes time, and by then nothing new is learned. */
const MOST_CALLERS = 1000
const MOST_CLOSURES = 50_000

/** Something that was read by a function that had lost its context. */
interface Reading {
  got: Loss['got']
  path: { site: number; closure: string }[]
  caller: Frame | null
  readers: Frame[]
  times: number
}
const readings = new Map<string, Reading>()
/** Each function that was lost, with the context where it ran, or SHARED. */
const closures = new Map<string, number | typeof SHARED>()
/**
 * A function made for one request ends up in one wrong context. One that is made in the first
 * request and kept for all of them, such as a logger, runs in many, and that is right.
 */
const SHARED = 'shared'
const captures = new Map<number, number>()
let file: string
let hasContexts = false
let savedAt = -Infinity
let savingMs = 0
let isWaitingToSave = false
let isBusy = false

export function watch(): void {
  const { node } = process.versions
  if (!isSupported(node))
    throw new Error(`it ran in Node.js ${node}, and wherelost needs ${NEEDED}`)
  file = join(process.env[DIR_VARIABLE]!, `${process.pid}-${threadId}.json`)
  Object.defineProperty(globalThis, GLOBAL, { value: Object.freeze(instruments) })
  watchContexts({
    started: () =>
      quietly(() => {
        hasContexts = true
        saveSoon()
      }),
    lost: (lost) => quietly(() => remember(lost)),
    read: (lost, got) => quietly(() => write(lost, got)),
  })
  const parser = createRequire(import.meta.url).resolve('acorn')
  watchFiles([import.meta.dirname, dirname(parser)])
  save()
  process.on('exit', () => quietly(save))
}

const closureOf = ({ site, expected }: Lost) => `${site}:${expected.id}`

function remember(lost: Lost): void {
  const closure = closureOf(lost)
  const where = lost.actual?.id ?? 0
  const before = closures.get(closure)
  if (before === undefined) {
    if (closures.size >= MOST_CLOSURES) closures.delete(closures.keys().next().value!)
    closures.set(closure, where)
  } else if (before !== where && before !== SHARED) {
    closures.set(closure, SHARED)
    saveSoon()
  }
  const times = captures.get(lost.site) ?? 0
  if (before === SHARED || times >= MOST_CALLERS) return
  captures.set(lost.site, times + 1)
  const caller = capture(remember)
    .slice(1)
    .find(({ file }) => !file.startsWith('node:'))
  lost.caller = caller ?? null
}

function write(lost: Lost, got: Loss['got']): void {
  const calls = capture(write)
  // Node.js reads it by itself inside of `run`, and nobody misses it there.
  if (!calls[0] || calls[0].file.startsWith('node:')) return
  const path: Lost[] = []
  for (let one: Lost | undefined = lost; one; one = one.outer) path.unshift(one)
  const first = path.find((one) => closures.get(closureOf(one)) !== SHARED)
  if (!first || first.caller === undefined) return
  const readers = calls.filter(({ file }) => !file.startsWith('node:')).slice(0, MOST_READERS)
  const key = JSON.stringify([got, path.map(closureOf), first.caller, readers.slice(0, 6)])
  const known = readings.get(key)
  if (known) known.times++
  else if (readings.size < MOST_CLOSURES) {
    const sites = path.slice(path.indexOf(first))
    readings.set(key, {
      got,
      path: sites.map((one) => ({ site: one.site, closure: closureOf(one) })),
      caller: first.caller,
      readers,
      times: 1,
    })
    return saveNow()
  }
  saveSoon()
}

/** What was read, without the functions that turned out to be shared. */
function findLosses(): Loss[] {
  const losses = new Map<string, { loss: Loss; contexts: Set<string> }>()
  for (const { got, path, caller, readers, times } of readings.values()) {
    // The caller is the one of the first. If that is shared, what is known is not enough.
    const { closure } = path[0]!
    if (closures.get(closure) === SHARED) continue
    const own = path.filter((one) => closures.get(one.closure) !== SHARED)
    const sites = own.map(({ site }) => site)
    const key = JSON.stringify([got, sites, caller, readers.slice(0, 6)])
    const known = losses.get(key)
    if (known) {
      known.loss.times += times
      known.contexts.add(closure)
      known.loss.contexts = known.contexts.size
    } else {
      const loss: Loss = {
        got,
        path: sites.map(placeOfSite),
        caller: caller && placeOfCall(caller),
        readers: readers.map(placeOfCall),
        times,
        contexts: 1,
      }
      losses.set(key, { loss, contexts: new Set([closure]) })
    }
  }
  return [...losses.values()].map(({ loss }) => loss)
}

/** The calls that led here, without ours. */
function capture(from: (...args: never[]) => unknown): Frame[] {
  const { stackTraceLimit } = Error
  const prepare = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')
  try {
    Error.stackTraceLimit = DEPTH
    Error.prepareStackTrace = (_, sites) => sites
    const holder: { stack?: unknown } = {}
    Error.captureStackTrace(holder, from)
    const sites = holder.stack as NodeJS.CallSite[]
    return sites.flatMap((site) => {
      const file = site.getFileName()
      const line = site.getLineNumber()
      if (!file || !line || isOwn(file)) return []
      return [{ file, line, column: site.getColumnNumber() ?? 1 }]
    })
  } finally {
    Error.stackTraceLimit = stackTraceLimit
    if (prepare) Object.defineProperty(Error, 'prepareStackTrace', prepare)
    else Reflect.deleteProperty(Error, 'prepareStackTrace')
  }
}

const ownFolders = [import.meta.dirname, new URL('.', import.meta.url).href]
const isOwn = (file: string) => ownFolders.some((folder) => file.startsWith(folder))

function save(): void {
  const startedAt = now()
  const notes: Notes = {
    pid: process.pid,
    node: process.versions.node,
    hasContexts,
    unread: [...unread],
    losses: findLosses(),
  }
  writeFileSync(`${file}.tmp`, JSON.stringify(notes), { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
  savedAt = now()
  savingMs += savedAt - startedAt
}

/** Some test runners kill the process right after the last test, so what is new does not wait. */
function saveNow(): void {
  if (savingMs < MOST_SAVING_MS) save()
  else saveSoon()
}

/** A server is often killed, so it does not wait for the end. */
function saveSoon(): void {
  if (isWaitingToSave) return
  if (now() - savedAt > SAVE_MS) return save()
  isWaitingToSave = true
  setTimeout(() => {
    isWaitingToSave = false
    quietly(save)
  }, SAVE_MS).unref()
}

/** The app matters more than the report. */
function quietly<Result>(action: () => Result): Result | undefined {
  // What we use can read a context too, and that is not of the app.
  if (isBusy) return undefined
  isBusy = true
  try {
    return action()
  } catch {
    // What could not be understood is left out.
    return undefined
  } finally {
    isBusy = false
  }
}
