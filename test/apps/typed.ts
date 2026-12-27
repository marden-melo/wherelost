import { AsyncLocalStorage } from 'node:async_hooks'

interface Store {
  id: number
}

const als = new AsyncLocalStorage<Store>()
const queue: (() => void)[] = []
for (const id of [1, 2]) {
  als.run({ id }, () => {
    queue.push((): void => {
      console.log((als.getStore() as Store | undefined)?.id)
    })
  })
}
setImmediate(() => queue.forEach((job) => job()))
