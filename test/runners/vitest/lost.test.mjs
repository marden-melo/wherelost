import { AsyncLocalStorage } from 'node:async_hooks'
import { expect, test } from 'vitest'
import { runAll } from './lost.mjs'

test('loses the context', async () => {
  expect(await runAll(new AsyncLocalStorage())).toEqual([undefined, undefined])
})
