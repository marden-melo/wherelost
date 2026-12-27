// The same as server.js, with the callback tied to its context.
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { findCustomer } from './batch.js'

const context = new AsyncLocalStorage()
const log = (message) => console.log(`[${context.getStore()?.requestId}] ${message}`)

for (const id of ['ana', 'bia', 'caio']) {
  context.run({ requestId: `req-${id}` }, () => {
    findCustomer(
      id,
      AsyncResource.bind((customer) => log(`found ${customer.name}`)),
    )
  })
}
