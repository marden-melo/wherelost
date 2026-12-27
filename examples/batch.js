// Asks for many customers in one go, as many libraries do.
let waiting = []

export function findCustomer(id, callback) {
  waiting.push({ id, callback })
  if (waiting.length === 1) setTimeout(flush, 100)
}

function flush() {
  const batch = waiting
  waiting = []
  for (const { id, callback } of batch) callback({ id, name: `Customer ${id}` })
}
