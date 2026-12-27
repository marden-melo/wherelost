/** Instruments each file when Node.js loads it, and remembers where everything was. */
import Module, { stripTypeScriptTypes, syncBuiltinESMExports, type LoadHookSync } from 'node:module'
import { isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import type { Frame } from './evidence.ts'
import {
  GLOBAL,
  instrument,
  isInstrumented,
  originalColumn,
  withoutInstruments,
  type Instrumented,
} from './instrument.ts'
import { sourceReader } from './source-maps.ts'

/** Such as the compiler of TypeScript, which has no context to lose, and takes long to read. */
const LARGEST = 8_000_000

const places: Frame[] = []
const files = new Map<string, Pick<Instrumented, 'inserted'> & { columnOffset: number }>()
const maps = sourceReader()
export const unread = new Set<string>()

/** Where a function is, by the number that it got. */
export const placeOfSite = (site: number): Frame => maps.read(places[site]!)

/** Where a call is, given where Node.js says that it is. */
export function placeOfCall({ file, line, column }: Frame): Frame {
  const path = toPath(file)
  const known = files.get(path)
  const offset = line === 1 ? (known?.columnOffset ?? 0) : 0
  const before = known ? originalColumn(known, line, column - 1 - offset) + 1 + offset : column
  return maps.read({ file: path, line, column: before })
}

export function watchFiles(own: string[]): void {
  const isOwn = (file: string) => own.some((folder) => file.startsWith(folder + sep))

  // Also gets what tools such as tsx have compiled.
  const prototype = Module.prototype as unknown as { _compile: Compile }
  const { _compile: compile } = prototype
  prototype._compile = function (content, file, format, ...rest) {
    const isModule = format?.startsWith('module') ?? false
    const code = isOwn(file) ? content : prepare(content, file, isModule)
    return Reflect.apply(compile, this, [code, file, format, ...rest]) as unknown
  }

  const load: LoadHookSync = (url, context, next) => {
    const loaded = next(url, context)
    const { format, source } = loaded
    if (!url.startsWith('file:') || !source || !/^(?:module|commonjs)/.test(format ?? '')) {
      return loaded
    }
    const file = fileURLToPath(url)
    const isModule = format!.startsWith('module')
    // The others are seen when they are compiled.
    if (isOwn(file) || !isModule) return loaded
    const text = typeof source === 'string' ? source : Buffer.from(source as Uint8Array).toString()
    const code = prepare(text, file, true)
    return code === text ? loaded : { ...loaded, format: 'module', source: code }
  }
  // The last one to come gets what the others have done, such as the JavaScript of tsx.
  const { registerHooks } = Module
  let ours = registerHooks({ load })
  Module.registerHooks = (hooks) => {
    ours.deregister()
    const theirs = registerHooks(hooks)
    ours = registerHooks({ load })
    return theirs
  }

  watchScripts()

  // Some tools send the text of a function to another place, such as a browser.
  const { toString } = Function.prototype
  Object.defineProperty(Function.prototype, 'toString', {
    configurable: true,
    writable: true,
    value: new Proxy(toString, {
      apply(target, self, args) {
        const text = Reflect.apply(target, self, args) as string
        return isInstrumented(text) ? withoutInstruments(text) : text
      },
    }),
  })
}

/** Test runners such as Vitest and Jest load the code of the app through these. */
function watchScripts(): void {
  const change = (code: unknown, options: unknown): unknown => {
    const { filename, columnOffset, lineOffset } =
      typeof options === 'string' ? { filename: options } : ((options ?? {}) as vm.ScriptOptions)
    if (typeof code !== 'string' || !filename || lineOffset) return code
    return prepare(code, toPath(filename), false, columnOffset)
  }
  const { compileFunction, runInThisContext, Script } = vm
  vm.runInThisContext = new Proxy(runInThisContext, {
    apply: (target, self, [code, options]) =>
      Reflect.apply(target, self, [change(code, options), options]) as unknown,
  })
  vm.Script = new Proxy(Script, {
    construct: (target, [code, options], newTarget) =>
      Reflect.construct(target, [change(code, options), options], newTarget) as vm.Script,
  })
  const { runInContext } = Script.prototype
  Script.prototype.runInContext = function (context, options) {
    shareWith(context)
    return Reflect.apply(runInContext, this, [context, options]) as unknown
  }
  vm.compileFunction = new Proxy(compileFunction, {
    apply(target, self, [code, params, options]) {
      const { parsingContext } = (options ?? {}) as vm.CompileFunctionOptions
      if (parsingContext) shareWith(parsingContext)
      return Reflect.apply(target, self, [change(code, options), params, options]) as unknown
    },
  })
  syncBuiltinESMExports()
}

/** Each context of `vm` has its own globals. */
function shareWith(context: vm.Context): void {
  if (Object.hasOwn(context, GLOBAL)) return
  const value = (globalThis as Record<string, unknown>)[GLOBAL]
  Object.defineProperty(context, GLOBAL, { value })
}

type Compile = (
  this: unknown,
  content: string,
  file: string,
  format?: string,
  ...rest: unknown[]
) => unknown

/** The code with the instruments, or the same code when that is not possible. */
function prepare(code: string, file: string, isModule: boolean, columnOffset = 0): string {
  if (typeof code !== 'string' || !isAbsolute(file) || isInstrumented(code)) return code
  if (/\.(?:json|node|wasm)$/.test(file) || code.length > LARGEST) return code
  const isTypeScript = /\.[cm]?ts$/.test(file)
  const kinds = isModule ? (['module'] as const) : (['script', 'module'] as const)
  for (const text of isTypeScript ? [code, () => stripTypes(code)] : [code]) {
    for (const kind of kinds) {
      const first = places.length
      try {
        const source = typeof text === 'string' ? text : text()
        const result = instrument(source, kind, (line, column) => {
          places.push({ file, line, column: column + 1 + (line === 1 ? columnOffset : 0) })
          return places.length - 1
        })
        files.set(file, { inserted: result.inserted, columnOffset })
        maps.remember(file, source)
        unread.delete(file)
        return result.code
      } catch {
        places.length = first
      }
    }
  }
  unread.add(file)
  return code
}

function stripTypes(code: string): string {
  const { emitWarning } = process
  try {
    // The app did not ask for this, so it should not see the warning.
    process.emitWarning = () => {}
    return stripTypeScriptTypes(code)
  } finally {
    process.emitWarning = emitWarning
  }
}

const toPath = (file: string) => (file.startsWith('file:') ? fileURLToPath(file) : file)
