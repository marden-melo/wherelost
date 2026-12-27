import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import vm from 'node:vm'
import { GLOBAL, instrument, originalColumn, withoutInstruments } from '../src/instrument.ts'

/** Runs the code with and without the instruments. */
async function sameResult(code: string) {
  const { code: changed } = instrument(code, 'script', () => 0)
  assert.equal(withoutInstruments(changed), code)
  assert.equal(changed.split('\n').length, code.split('\n').length)
  const calls: string[] = []
  const pass = (name: string) => (first: unknown, second: unknown) => (calls.push(name), second)
  const instruments = {
    now: () => (calls.push('now'), {}),
    enter: () => (calls.push('enter'), {}),
    leave: pass('leave'),
    pause: pass('pause'),
    resume: pass('resume'),
    again: pass('again'),
  }
  const run = async (text: string) =>
    JSON.stringify(await vm.runInNewContext(text, { [GLOBAL]: instruments }))
  assert.equal(await run(changed), await run(code))
  return calls
}

describe('instrument', () => {
  const codes = {
    arrows: '(() => [1, 2].map((x) => ({ x })).map(({ x }) => x + 1))()',
    'arrows inside of arrows': '((a) => (b) => (c) => a + b + c)(1)(2)(3)',
    'the comma after a parenthesis': '(() => { const f = () => (1, 2); return f() })()',
    'use strict':
      '(function () { "use strict"; return (function () { return this === undefined })() })()',
    'this and arguments':
      '(function () { return [(function () { return arguments.length })(1, 2), typeof this] })()',
    'names of functions':
      '(() => { const f = () => 1; const g = function () { return 1 }; return [f.name, g.name, f.length] })()',
    'parameters that use functions':
      '(() => { const f = (a, g = () => a, { b = () => 3 } = {}) => (() => g() + b())(); return f(1) })()',
    'functions used before they are declared':
      '(() => { const f = () => { return g(); function g() { return 5 } }; return f() })()',
    'a function declared twice':
      '(() => { const f = () => { return g(); function g() { return 5 } function g() { return 6 } }; return f() })()',
    'a function with the name of a var':
      '(() => { const f = () => { var g; function g() { return 5 } return g() }; return f() })()',
    'a class':
      '(() => { class A { constructor() { this.a = 1 } } class B extends A { b = () => this.a; #c() { return 2 } constructor() { super() } get c() { return this.#c() } static d = 4 } const b = new B(); return [b.b(), b.c, B.d] })()',
    generators:
      '(() => { const g = function* () { const a = yield 1; yield a }; const i = g(); i.next(); return i.next(7) })()',
    await:
      '(async () => { const f = async (x) => { const y = await (x); return y + await Promise.resolve(2) }; return f(1) })()',
    'await without semicolons':
      '(async () => { const r = []\nconst f = async () => { r.push(1)\nawait null\nr.push(2)\n;[3].forEach((x) => r.push(x)) }\nawait f()\nreturn r })()',
    'await that fails':
      '(async () => { const f = async () => { try { await Promise.reject(1) } catch { return 2 } finally { await 0 } }; return f() })()',
    'for await':
      '(async () => { const f = async () => { let s = 0; for await (const x of [1, 2]) s += x; return s }; return f() })()',
    'comments at the end': '(() => { const f = () => 1 // one\n; return f() /* two */ })()',
  }
  for (const [name, code] of Object.entries(codes)) {
    it(`does not change what the code does: ${name}`, async () => {
      await sameResult(code)
    })
  }

  it('pauses around await, and goes on in a catch', async () => {
    const code =
      '(async () => { const f = async () => { try { await Promise.reject(1) } catch {} }; await f() })()'
    assert.deepEqual(await sameResult(code), ['now', 'enter', 'pause', 'again', 'leave'])
  })

  it('does not follow what stops where we can not see', async () => {
    const code =
      '(async () => { const f = async () => { for await (const x of [1]) void x }; await f() })()'
    assert.deepEqual(await sameResult(code), ['now'])
  })

  it('does not break who declares a function twice in a strict file', async () => {
    const code =
      '"use strict"; (() => { const f = () => { function g() { return 5 } function g() { return 6 } return g() }; return f() })()'
    await sameResult(code)
  })

  it('knows the column before the changes', () => {
    const code = 'const f = () => { const g = () => mark(1); g(() => mark(2)) }\nf(() => mark(3))'
    const result = instrument(code, 'script', () => 0)
    const original = code.split('\n')
    result.code.split('\n').forEach((line, index) => {
      const found = [...line.matchAll(/mark/g)].map((match) =>
        originalColumn(result, index + 1, match.index),
      )
      assert.deepEqual(
        found,
        [...original[index]!.matchAll(/mark/g)].map((match) => match.index),
      )
    })
  })
})
