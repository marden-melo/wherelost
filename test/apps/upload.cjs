const { AsyncLocalStorage } = require('node:async_hooks')
const express = require('express')
const multer = require(process.argv[2])

const als = new AsyncLocalStorage()
const app = express()
let count = 0
let wrong = 0
app.use((request, response, next) => als.run({ id: ++count }, next))
app.use(express.json())
app.post('/', multer({ storage: multer.memoryStorage() }).single('file'), (request, response) => {
  if (!als.getStore()) wrong++
  response.end()
})
const server = app.listen(0, async () => {
  for (let index = 0; index < 3; index++) {
    const body = new FormData()
    body.append('file', new Blob(['x'.repeat(200_000)]), 'a.txt')
    await fetch(`http://localhost:${server.address().port}/`, { method: 'POST', body })
  }
  console.log(JSON.stringify({ wrong }))
  server.close()
  server.closeAllConnections()
})
