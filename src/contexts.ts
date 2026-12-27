/**
 * Knows which context each function should have, and which one it has.
 *
 * Each `run` and `enterWith` of any AsyncLocalStorage adds a link to a chain, kept in a storage of
 * our own that goes wherever theirs go. A function has lost its context when the chain of now
 * doesn't pass through the one that was there around the place where the function was written.
 *
 * Alone, that is common and harmless: libraries do it all the time and come back. It only counts
 * when somebody then reads a storage and gets something else.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Frame } from './evidence.ts'

/** One `run` or `enterWith`. */
interface Link {
  id: number
  before: Link | undefined
  storage: object
  store: unknown
  depth: number
}

/** A function that is running without its context. */
export interface Lost {
  site: number
  expected: Link
  actual: Link | undefined
  /** The one that led to it, which had lost it before. */
  outer: Lost | undefined
  /** Who called it, when it is known. */
  caller?: Frame | null
}

/** What the inserted code keeps while a function runs. */
interface Token {
  lost: Lost | undefined
  before: Lost | undefined
  isInside: boolean
}

export interface Listener {
  /** The first context of the app. */
  started: () => void
  lost: (lost: Lost) => void
  read: (lost: Lost, got: 'none' | 'other') => void
}

/** An app that calls `enterWith` for ever would make a chain without end. */
const LONGEST = 1000

const prototype = AsyncLocalStorage.prototype
const { run, enterWith, getStore } = prototype
const links = new AsyncLocalStorage<Link | undefined>()
/** Follows what a lost function starts, such as a promise or a timer. */
const following = new AsyncLocalStorage<Lost | undefined>()

const read = <Store>(storage: AsyncLocalStorage<Store>) =>
  Reflect.apply(getStore, storage, []) as Store | undefined
const write = <Store>(storage: AsyncLocalStorage<Store>, store: Store) => {
  Reflect.apply(enterWith, storage, [store])
}

/** The lost functions that are running now, one inside of the other. */
const running: (Lost | undefined)[] = []
let hasLost = false
let listener: Listener
let hasStarted = false
let created = 0

export function watchContexts(to: Listener): void {
  listener = to
  Object.assign(prototype, {
    run(this: AsyncLocalStorage<unknown>, store: unknown, ...rest: [never, ...never[]]) {
      const action = () => Reflect.apply(run, this, [store, ...rest]) as unknown
      return isOurs(this)
        ? action()
        : (Reflect.apply(run, links, [link(this, store), action]) as unknown)
    },
    enterWith(this: AsyncLocalStorage<unknown>, store: unknown) {
      if (!isOurs(this)) write(links, link(this, store))
      write(this, store)
    },
    getStore(this: AsyncLocalStorage<unknown>) {
      const store = read(this)
      if (hasLost && !isOurs(this)) check(this, store)
      return store
    },
  })
  for (const name of ['run', 'enterWith', 'getStore'] as const) {
    Object.defineProperty(prototype, name, { enumerable: false })
  }
}

const isOurs = (storage: object) => storage === links || storage === following

function link(storage: object, store: unknown): Link {
  if (!hasStarted) {
    hasStarted = true
    listener.started()
  }
  const before = read(links)
  const depth = (before?.depth ?? 0) + 1
  return { id: ++created, before: depth % LONGEST ? before : undefined, storage, store, depth }
}

/** Whether `now` is `expected`, or something that was started inside of it. */
function isInside(now: Link | undefined, expected: Link): boolean {
  let last = now
  for (let link = now; link; link = link.before) {
    if (link === expected) return true
    last = link
  }
  // The rest of the chain was cut.
  return last !== undefined && last.depth > 1
}

function check(storage: object, store: unknown): void {
  const lost = running.length ? running.at(-1) : read(following)
  // With another context since then, somebody has chosen it.
  if (!lost || read(links) !== lost.actual) return
  let link: Link | undefined = lost.expected
  while (link && link.storage !== storage) link = link.before
  // Code that runs after an inner context, in the outer one, is what `run` is for.
  if (store !== undefined && lost.actual && isInside(lost.expected, lost.actual)) return
  if (link && link.store !== store) listener.read(lost, store === undefined ? 'none' : 'other')
}

/** What the inserted code calls. It must be fast, and never fail. */
export const instruments = {
  now: () => read(links),

  /** Something, if there is something to undo at the end of the function. */
  enter(expected: Link | undefined, site: number): Token | undefined {
    if (!expected) return undefined
    const actual = read(links)
    if (actual === expected || isInside(actual, expected)) {
      if (!hasLost) return undefined
      const before = read(following)
      // It is right again inside of one that is not.
      return running.length || before
        ? start({ lost: undefined, before, isInside: false })
        : undefined
    }
    hasLost = true
    const lost = { site, expected, actual, outer: running.at(-1) }
    listener.lost(lost)
    return start({ lost, before: read(following), isInside: false })
  },

  leave(token: Token | undefined): void {
    if (token?.isInside) stop(token)
  },

  /** Around what a function waits for. */
  pause<Value>(token: Token | undefined, value: Value): Value {
    if (token?.isInside) stop(token)
    return value
  },

  resume<Value>(token: Token | undefined, value: Value): Value {
    if (token) {
      token.before = read(following)
      start(token)
    }
    return value
  },

  /** At the start of a `catch` or a `finally`. */
  again(token: Token | undefined): void {
    if (token && !token.isInside) instruments.resume(token, undefined)
  },
}

function start(token: Token): Token {
  token.isInside = true
  running.push(token.lost)
  write(following, token.lost)
  return token
}

function stop(token: Token): void {
  token.isInside = false
  running.pop()
  write(following, token.before)
}
