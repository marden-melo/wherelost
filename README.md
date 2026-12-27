# wherelost

Run your Node.js app and see where `AsyncLocalStorage` loses its context, and who lost it.

[![CI](https://github.com/marden-melo/wherelost/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/wherelost/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/wherelost)](https://www.npmjs.com/package/wherelost)

[Português](https://github.com/marden-melo/wherelost/blob/main/README.pt-BR.md)

The id of the request, the user, the tenant and the trace live in an `AsyncLocalStorage`, and each log and query reads them from there. Then some library keeps a callback and calls it later, from another place. Now `getStore()` is `undefined`, or, worse, it has the user of **another request**. There is no error, and it only happens with more than one request at a time.

[The Node.js manual](https://nodejs.org/api/async_context.html#troubleshooting-context-loss) says to find it by logging `getStore()` after each call that you suspect. wherelost does it for you, in all the code at once, libraries included:

```sh
npx wherelost -- node examples/server.js
```

This is [a small server](https://github.com/marden-melo/wherelost/blob/main/examples/server.js) that gets three requests:

```
[req-ana] asked for ana
[req-bia] asked for bia
[req-caio] asked for caio
[req-ana] found Customer ana
[req-ana] found Customer bia
[req-ana] found Customer caio

wherelost  Node.js 22.24.0

Got the context of somebody else
  lost by examples/batch.js:12, when it called examples/server.js:12
    read at examples/server.js:7, called from examples/server.js:13  2 times
```

The output is real. Bia and Caio were logged as Ana, because `batch.js` calls the three callbacks together, in the context of the first one. If a query used that context to choose the tenant, it would be the wrong one.

Nothing changes in your code. Use the app while it runs, with a few requests at the same time, or run your tests with it:

```sh
npx wherelost -- npm test
```

## It happens in libraries that you use

- `multer` 1.4.4 [loses it](https://github.com/expressjs/multer/issues/1111) after an upload that doesn't come in one piece. A small file in a test works, and a real one doesn't. This is what wherelost says about it, without the long paths:

  ```
  Lost the context
    lost by multer/lib/make-middleware.js:53, when it called router/lib/route.js:125
      read at test/apps/upload.cjs:12  3 times
  ```

- In `pg`, the callback of `pool.query(text, callback)` [can run in the context of another request](https://github.com/brianc/node-postgres/issues/2533). With `await` it is right.
- It also happens [with the body of a request](https://github.com/nodejs/node/issues/41285) in Node.js itself.

## Fix it

Tie the callback to the context where it was written:

```js
import { AsyncResource } from 'node:async_hooks'

findCustomer(
  id,
  AsyncResource.bind((customer) => {
    log(`found ${customer.name}`)
  }),
)
```

Or turn it into a promise, with `util.promisify`: what comes after an `await` keeps its context. If the callback is of a library, as in an Express middleware, bind `next`:

```js
app.post('/', (request, response, next) => {
  upload.single('file')(request, response, AsyncResource.bind(next))
})
```

## Keep it fixed

wherelost exits with 1 when a context is lost, so it can run your tests in CI in place of the usual command.

| Option            |                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `--allow <place>` | A file, or a folder such as `node_modules/multer`, that may lose the context. Can be repeated |
| `--strict`        | Also fail for what was seen in only one context                                               |
| `--json`          | Print the report as JSON. What your command prints then goes to stderr                        |

| Exit code | Meaning                                                      |
| --------- | ------------------------------------------------------------ |
| `0`       | No context was lost                                          |
| `1`       | A context was lost                                           |
| `2`       | The app used no context, or wherelost could not watch it all |

If your command fails, its own exit code is kept.

## How it knows

When Node.js loads a file, wherelost adds a little code to its functions, in memory. A function that is written inside of another remembers the context that was there. When it runs, it compares that with the context of now. If it is not the same, or one that started inside of it, the context was lost right there.

That alone is common and harmless, as libraries do it all the time and nobody notices. So it only counts when some code then reads the storage and gets something else.

A function that is made in the first request and kept for all of them, such as a logger, also runs in many contexts, and that is right. wherelost sees that it is the same function and leaves it out. When it saw a function in only one context it can't know, so it says so and doesn't fail.

## Tested with

Correct apps in Express 5, Fastify 5, Koa, Hono, NestJS with `nestjs-cls`, OpenTelemetry, `pg`, DataLoader and `generic-pool`, with 30 or more requests at once, where it has to be silent. And the same callbacks lost on purpose, where it has to count each one.

Also with Next.js 16.5 (`next dev` and `next start`), Vitest 5.1, Jest 30.5, tsx and TypeScript, on Linux with Node.js 22, 24 and 26.

## Limits

- **It only sees the code that runs**, and a mix between requests needs requests at the same time.
- **Only functions written inside of others.** If a library is given a function from the top level of a file, it doesn't know in which context it should run.
- **What is lost in a generator or in a `for await`** is not seen.
- **A callback that runs many times, in several wrong contexts,** looks like a function that is kept on purpose, and is left out.
- **It says who called the callback.** The cause is almost always there, and sometimes a little before, in who kept it.
- **Code made with `eval` or `new Function`** is not seen. A file that it can't read as JavaScript is in the report.
- **A process is not watched** if a script replaces `NODE_OPTIONS` or if it starts with an environment without it. The report lists them under `Not watched`.
- **It makes the app slower**, so use it in development and in tests. A small Express server took about 10% more for each request, and the start is slower, as each file is changed.

The report has places in your code and counts. What is in a context is never written, and nothing is sent anywhere.

It needs Node.js 22.22.3, 24.12 or newer. Older ones have a bug that breaks apps with tsx. The only dependency is [acorn](https://github.com/acornjs/acorn), which reads JavaScript.

## Contributing

[CONTRIBUTING.md](https://github.com/marden-melo/wherelost/blob/main/CONTRIBUTING.md) shows where things are. If wherelost accuses a line that keeps the context, please open an issue: that is the bug that matters most here.

## Support

wherelost is free and will stay free. If it helped you, you can [support it on GitHub Sponsors](https://github.com/sponsors/marden-melo), from any country, or [through Mercado Pago](https://link.mercadopago.com.br/hangup) if you are in Brazil.

## License

[MIT](https://github.com/marden-melo/wherelost/blob/main/LICENSE)
