import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { execute, reportOf, root, wherelost } from './helpers.ts'

const cases = 'test/apps/cases.mjs'
const lineOf = (file: string, mark: string) =>
  `${file}:${
    readFileSync(`${root}/${file}`, 'utf8')
      .split('\n')
      .findIndex((line) => line.includes(mark)) + 1
  }`
const flush = lineOf(cases, '// flush')
const wrongOf = (output: string) =>
  (JSON.parse(/\{"wrong".*\}/.exec(output)![0]) as { wrong: number }).wrong

describe('wherelost', { concurrency: 4 }, () => {
  for (const name of ['queue', 'after an await', 'in a catch', 'in a timer', 'event']) {
    it(`finds who lost the context: ${name}`, async () => {
      const { report, stderr, code } = await reportOf([cases, name])
      assert.equal(wrongOf(stderr), 40)
      assert.equal(report.findings.length, 1)
      const [finding] = report.findings
      assert.equal(finding!.got, 'none')
      assert.equal(finding!.lostBy, flush)
      assert.equal(finding!.readAt, lineOf(cases, 'als.getStore()?.id !== id'))
      assert.equal(finding!.times, 40)
      assert.equal(finding!.contexts, 40)
      assert.equal(code, 1)
    })
  }

  it('finds who ran it in the context of somebody else', async () => {
    const { report, stderr, code } = await reportOf([cases, 'mixed'])
    assert.equal(wrongOf(stderr), 20)
    assert.deepEqual(
      report.findings.map(({ got, lostBy, times }) => ({ got, lostBy, times })),
      [{ got: 'other', lostBy: lineOf(cases, '// mixed'), times: 20 }],
    )
    assert.equal(code, 1)
  })

  it('is not sure of what it saw in only one context', async () => {
    const { report, code } = await reportOf([cases, 'once'])
    assert.deepEqual(
      report.findings.map(({ lostBy, isSure }) => ({ lostBy, isSure })),
      [{ lostBy: flush, isSure: false }],
    )
    assert.equal(code, 0)
    assert.equal((await reportOf([cases, 'once'], ['--strict'])).code, 1)
  })

  const fine = [...readFileSync(`${root}/${cases}`, 'utf8').matchAll(/'(fine: [^']+)'/g)]
  for (const [, name] of fine) {
    it(`accuses nobody when it is ${name}`, async () => {
      const { report, stderr, code } = await reportOf([cases, name!])
      assert.equal(wrongOf(stderr), 0)
      assert.deepEqual(report.findings, [])
      assert.equal(code, 0)
    })
  }

  it('finds the line of multer 1.4.4, and nothing in multer 2', async () => {
    const [old, current] = await Promise.all(
      ['multer1', 'multer'].map((name) => reportOf(['test/apps/upload.cjs', name])),
    )
    assert.equal(wrongOf(old!.stderr), 3)
    assert.equal(old!.report.findings.length, 1)
    assert.match(
      old!.report.findings[0]!.lostBy!,
      /node_modules\/multer\/lib\/make-middleware\.js:\d+$/,
    )
    assert.match(old!.report.findings[0]!.readAt, /^test\/apps\/upload\.cjs:12$/)
    assert.equal(wrongOf(current!.stderr), 0)
    assert.deepEqual(current!.report.findings, [])
    assert.deepEqual([old!.code, current!.code], [1, 0])
  })

  it('accuses nobody in Fastify', async () => {
    const { report, stderr, code } = await reportOf(['test/apps/fastify.mjs'])
    assert.equal(wrongOf(stderr), 0)
    assert.deepEqual(report.findings, [])
    assert.equal(code, 0)
  })

  it('shows the lines of TypeScript, with Node.js and with tsx', async () => {
    for (const command of [['test/apps/typed.ts'], ['--import', 'tsx', 'test/apps/typed.ts']]) {
      const { report } = await reportOf(command)
      assert.deepEqual(
        report.findings.map(({ lostBy, callback, readAt }) => [lostBy, callback, readAt]),
        [['test/apps/typed.ts:16', 'test/apps/typed.ts:11', 'test/apps/typed.ts:12']],
      )
    }
  })

  it('finds it in the tests of Vitest and Jest', async () => {
    const runners = [
      ['vitest/vitest.mjs', 'run', '--root', 'test/runners/vitest'],
      ['jest/bin/jest.js', '--rootDir', 'test/runners/jest'],
    ]
    const reports = await Promise.all(
      runners.map(([file, ...args]) => reportOf([`node_modules/${file}`, ...args])),
    )
    const [vitest, jest] = reports.map(({ report }) =>
      report.findings.map(({ got, lostBy, callback, readAt, times }) => [
        got,
        lostBy,
        callback,
        readAt,
        times,
      ]),
    )
    const [app, test] = ['test/runners/vitest/lost.mjs', 'test/runners/jest/lost.test.cjs']
    assert.deepEqual(vitest, [['none', `${app}:8`, `${app}:6`, `${app}:6`, 2]])
    assert.deepEqual(jest, [['none', `${test}:9`, `${test}:7`, `${test}:7`, 2]])
  })

  it('prints the example', async () => {
    const { stdout, stderr, code } = await wherelost([], ['examples/server.js'])
    assert.match(stdout, /\[undefined\] found Customer|\[req-\w+\] found Customer/)
    assert.match(stderr, /lost by examples\/batch\.js:12, when it called examples\/server\.js:12\n/)
    assert.match(stderr, / {4}read at examples\/server\.js:7, called from examples\/server\.js:13/)
    assert.equal(code, 1)
    const fixed = await wherelost([], ['examples/fixed.js'])
    assert.match(fixed.stderr, /No context was lost\./)
    assert.equal(fixed.code, 0)
  })

  it('accepts a file', async () => {
    for (const name of ['examples/batch.js', './examples', 'examples\\batch.js']) {
      assert.equal((await reportOf(['examples/server.js'], ['--allow', name])).code, 0)
    }
    assert.equal((await reportOf(['examples/server.js'], ['--allow', 'batch'])).code, 1)
  })

  it('keeps the exit code of the command', async () => {
    assert.equal((await wherelost([], ['-e', 'process.exit(7)'])).code, 7)
  })

  it('says when there was no context, and when a process was not watched', async () => {
    const none = await wherelost([], ['-e', '0'])
    assert.equal(none.code, 2)
    assert.match(none.stderr, /nothing was put in an AsyncLocalStorage/)
    const start = `new (require('async_hooks').AsyncLocalStorage)().run(1, () => {
      require('child_process').spawnSync(process.execPath, ['-e', '0'], { env: {} }) })`
    const missed = await wherelost([], ['-e', start])
    assert.equal(missed.code, 2)
    assert.match(missed.stderr, /Not watched/)
  })

  it('does not write what is in the contexts', async () => {
    const { stdout } = await wherelost(['--json'], ['examples/server.js'])
    assert.doesNotMatch(stdout, /req-|Customer/)
  })

  it('shows the lines of errors and the text of functions as they were', async () => {
    const code = `new (require('async_hooks').AsyncLocalStorage)().run(1, () => 0)
      const f = () => () => { return 1 }; console.log(String(f))`
    const { stdout } = await wherelost([], ['-e', code])
    assert.equal(stdout, '() => () => { return 1 }\n')
  })

  it('explains the wrong use', async () => {
    const { stderr, code } = await execute(['src/cli.ts'])
    assert.match(stderr, /Say what to run/)
    assert.equal(code, 2)
  })
})
