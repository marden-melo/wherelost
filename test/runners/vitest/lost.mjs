const queue = []

export async function runAll(als) {
  const seen = [1, 2].map((id) =>
    als.run(id, () => new Promise((resolve) => queue.push(() => resolve(als.getStore())))),
  )
  setImmediate(() => queue.forEach((job) => job()))
  return Promise.all(seen)
}
