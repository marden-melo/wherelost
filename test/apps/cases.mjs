// Each case runs in many contexts at once. `lost` in a comment marks the line to be accused.
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { EventEmitter, once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const als = new AsyncLocalStorage()
const other = new AsyncLocalStorage()
let wrong = 0
const check = (id) => {
  if (als.getStore()?.id !== id) wrong++
}

const queue = []
const ticking = setInterval(() => {
  for (const job of queue.splice(0)) job() // flush
}, 2)
const bus = new EventEmitter()

// Runs what is waiting in the context of who comes later.
let waiting = []
const later = (job) => {
  waiting.push(job)
  if (waiting.length < 2) return
  const jobs = waiting
  waiting = []
  for (const one of jobs) one() // mixed
}

let logger
const lazyLogger = () => (logger ??= createLogger())
const createLogger = () => {
  const write = () => als.getStore()
  return { info: () => write() }
}
let stop
const noop = () => {}

const cases = {
  queue: (id) => new Promise((resolve) => queue.push(() => (check(id), resolve()))),
  'after an await': (id) =>
    new Promise((resolve) => {
      queue.push(async () => {
        await sleep(1)
        check(id)
        resolve()
      })
    }),
  'in a catch': (id) =>
    new Promise((resolve) => {
      queue.push(async () => {
        try {
          await Promise.reject(new Error('no'))
        } catch {
          check(id)
        }
        resolve()
      })
    }),
  'in a timer': (id) =>
    new Promise((resolve) => queue.push(() => setTimeout(() => (check(id), resolve()), 1))),
  event: (id) =>
    new Promise((resolve) => {
      bus.once(id, () => (check(id), resolve()))
      queue.push(() => bus.emit(id))
    }),
  mixed: (id) => new Promise((resolve) => later(() => (check(id), resolve()))),
  once: async (id) => {
    if (id !== '0') return
    await new Promise((resolve) => queue.push(() => (check(id), resolve())))
  },

  'fine: awaits a queue': async (id) => {
    await new Promise((resolve) => queue.push(resolve))
    check(id)
  },
  'fine: bound': (id) =>
    new Promise((resolve) => queue.push(AsyncResource.bind(() => (check(id), resolve())))),
  'fine: snapshot': (id) =>
    new Promise((resolve) => {
      const inside = AsyncLocalStorage.snapshot()
      queue.push(() => inside(() => (check(id), resolve())))
    }),
  'fine: lost and nobody reads': (id) => new Promise((resolve) => queue.push(() => resolve(id))),
  'fine: lost and run again': (id) =>
    new Promise((resolve) => queue.push(() => als.run({ id }, () => (check(id), resolve())))),
  'fine: lost and entered again': (id) =>
    new Promise((resolve) => {
      queue.push(() => {
        als.enterWith({ id })
        check(id)
        resolve()
        als.enterWith(undefined)
      })
    }),
  'fine: a logger made in the first request': async (id) => {
    lazyLogger().info()
    await sleep(1)
    lazyLogger().info()
    check(id)
  },
  'fine: exit': async (id) => {
    als.exit(() => als.getStore())
    await sleep(1)
    check(id)
  },
  'fine: nested': async (id) => {
    await als.run({ id: `${id}+` }, async () => {
      await sleep(1)
      check(`${id}+`)
    })
    check(id)
  },
  'fine: called after the inner context': async (id) => {
    const inner = als.run({ id: `${id}+` }, () => () => als.getStore())
    inner()
    check(id)
  },
  'fine: another storage': async (id) => {
    other.run(1, noop)
    other.enterWith(2)
    await sleep(1)
    check(id)
  },
  'fine: events of streams and promises': async (id) => {
    const emitter = new EventEmitter()
    const seen = once(emitter, 'x')
    queue.push(() => emitter.emit('x'))
    await seen
    for await (const step of steps()) check(step && id)
    check(id)
  },
  'fine: a cleanup': async (id) => {
    stop = () => check(id)
    stop()
  },
}
async function* steps() {
  yield 1
  await sleep(1)
  yield 2
}

const name = process.argv[2]
const all = Array.from({ length: 40 }, (_, index) => String(index))
await Promise.all(all.map((id) => als.run({ id }, () => cases[name](id))))
clearInterval(ticking)
console.log(JSON.stringify({ wrong }))
