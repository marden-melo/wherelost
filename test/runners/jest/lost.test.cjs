const { AsyncLocalStorage } = require('node:async_hooks')

const queue = []
test('loses the context', async () => {
  const als = new AsyncLocalStorage()
  const seen = [1, 2].map((id) =>
    als.run(id, () => new Promise((resolve) => queue.push(() => resolve(als.getStore())))),
  )
  setImmediate(() => queue.forEach((job) => job()))
  expect(await Promise.all(seen)).toEqual([undefined, undefined])
})
