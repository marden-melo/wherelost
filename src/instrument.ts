/**
 * Adds to the code of a file what is needed to know, when a function starts, if the context is
 * still the one that was there around the place where the function was written.
 *
 *   function handle(query, done) {        function handle(query, done) {const c=W.now();
 *     query.on('end', () => {               query.on('end', () => {const t=W.enter(c,7);try{
 *       done()                                done()
 *     })                                    }finally{W.leave(t)}})
 *   }                                     }
 *
 * It only inserts, and never a new line, so that the lines of errors stay the same.
 */
import { parse, type Node } from 'acorn'

/** Around all that is inserted, to be able to take it away. */
const [OPEN, CLOSE] = ['/*~wl*/', '/*wl~*/']
const INSERTED = /\/\*~wl\*\/[^]*?\/\*wl~\*\//g
/** The global with the functions that the inserted code calls. */
export const GLOBAL = '__wherelost'

export interface Instrumented {
  code: string
  /** What was inserted in each line, by column, to find the original column again. */
  inserted: Map<number, [column: number, length: number][]>
}

type Any = Node & Record<string, unknown>
interface Fn extends Any {
  body: Any & { body: Any[] }
  async: boolean
  generator: boolean
}
interface Insertion {
  at: number
  text: string
  isClosing: boolean
}

export const isInstrumented = (code: string) => code.includes(OPEN)
/** The code as the person wrote it. */
export const withoutInstruments = (code: string) => code.replace(INSERTED, '')

/** `register` gets the place of each function and gives it a number. Throws a SyntaxError. */
export function instrument(
  code: string,
  sourceType: 'module' | 'script',
  register: (line: number, column: number) => number,
): Instrumented {
  const arrows: number[] = []
  const tree = parse(code, {
    ecmaVersion: 'latest',
    sourceType,
    locations: true,
    allowReturnOutsideFunction: true,
    onToken: ({ type, end }) => {
      if (type.label === '=>') arrows.push(end)
    },
  }) as unknown as Any

  const insertions: Insertion[] = []
  const open = (at: number, text: string) => insertions.push({ at, text, isClosing: false })
  const close = (at: number, text: string) => insertions.push({ at, text, isClosing: true })
  const parents = findParents(tree)
  let names = 0

  /** `around` is the variable with the context around the function, if there is one. */
  const enterFunction = (fn: Fn, around: string | undefined): string | undefined => {
    const isBlock = fn.body.type === 'BlockStatement'
    // Nothing runs in it.
    if (isBlock && !fn.body.body.length) return around
    const own = parents.has(fn) ? `${GLOBAL}c${names++}` : undefined
    const token = around && canBeFollowed(fn) ? `${GLOBAL}t${names++}` : undefined
    if (!own && !token) return around
    const { line, column } = fn.loc!.start
    const start =
      (token ? `const ${token}=${GLOBAL}.enter(${around},${register(line, column)});try{` : '') +
      (own ? `const ${own}=${GLOBAL}.now();` : '')
    const end = token ? `}finally{${GLOBAL}.leave(${token})}` : ''
    if (isBlock) {
      const directive = fn.body.body.findLast(({ directive }) => directive !== undefined)
      open(directive?.end ?? fn.body.start + 1, (directive ? ';' : '') + start)
      if (end) close(fn.body.end - 1, end)
    } else {
      open(lastBefore(arrows, fn.body.start), `{${start}return (`)
      close(fn.end, `)${end}}`)
    }
    if (token && fn.async) tokens.set(fn, token)
    return own ?? around
  }

  const tokens = new Map<Fn, string>()
  const visit = (node: Any, around: string | undefined, fn: Fn | undefined): void => {
    if (isFunction(node)) {
      const inside = enterFunction(node, around)
      for (const [key, child] of childrenOf(node)) {
        // What is in the parameters runs before the body, and can't use its variables.
        if (key === 'body') visit(child, inside, node)
        else visit(child, around, key === 'params' ? undefined : fn)
      }
      return
    }
    const token = fn && node.type === 'AwaitExpression' ? tokens.get(fn) : undefined
    if (token) {
      // While it waits, others run. Afterwards, the function goes on where it was.
      const { start, end } = node.argument as Any
      open(node.start, `${GLOBAL}.resume(${token},`)
      open(start, `${GLOBAL}.pause(${token},(`)
      close(end, '))')
      close(node.end, ')')
    }
    // An await that fails skips what comes after it.
    const catcher =
      node.type === 'CatchClause' ? node.body : node.type === 'TryStatement' && node.finalizer
    const outer = fn && tokens.get(fn)
    if (catcher && outer) open((catcher as Any).start + 1, `${GLOBAL}.again(${outer});`)
    for (const [key, child] of childrenOf(node)) {
      // The methods and fields of a class are functions of their own.
      visit(child, around, node.type === 'PropertyDefinition' && key === 'value' ? undefined : fn)
    }
  }
  visit(tree, undefined, undefined)
  return insert(code, insertions)
}

const isFunction = (node: Any): node is Fn =>
  /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node.type)

/**
 * Whether we can know when the function stops and goes on. It is not so in a generator or in a
 * `for await`, and `try` can't be put around a function declared twice.
 */
function canBeFollowed(fn: Fn): boolean {
  if (fn.generator) return false
  const declared = new Set<string>()
  for (const { type, id } of fn.body.type === 'BlockStatement' ? fn.body.body : []) {
    if (type !== 'FunctionDeclaration') continue
    const { name } = id as unknown as { name: string }
    if (declared.has(name)) return false
    declared.add(name)
  }
  if (!fn.async && !declared.size) return true
  const isFine = (node: Any): boolean => {
    if (isFunction(node)) return true
    if (node.type === 'ForOfStatement' && node.await) return false
    if (node.type === 'VariableDeclaration') {
      if (node.kind === 'await using') return false
      const names = (node.declarations as { id: Any }[]).flatMap(({ id }) => [...namesIn(id)])
      if (node.kind === 'var' && names.some((name) => declared.has(name))) return false
    }
    return [...childrenOf(node)].every(([, child]) => isFine(child))
  }
  return isFine(fn.body)
}

/** The variables of a pattern, and maybe others that it uses. */
function* namesIn(node: Any): Generator<string> {
  if (node.type === 'Identifier') yield node.name as string
  for (const [, child] of childrenOf(node)) yield* namesIn(child)
}

const isNode = (value: unknown): value is Any =>
  typeof (value as Any | null)?.type === 'string' && typeof (value as Any).start === 'number'

function* childrenOf(node: Any): Generator<[key: string, child: Any]> {
  for (const key in node) {
    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) yield [key, item]
    } else if (isNode(value)) yield [key, value]
  }
}

/** The functions with others in their bodies. */
function findParents(tree: Any): Set<Fn> {
  const parents = new Set<Fn>()
  const visit = (node: Any, parent: Fn | undefined): void => {
    if (isFunction(node) && parent) parents.add(parent)
    for (const [key, child] of childrenOf(node)) {
      visit(child, isFunction(node) && key === 'body' ? node : parent)
    }
  }
  visit(tree, undefined)
  return parents
}

function lastBefore(sorted: number[], limit: number): number {
  let [low, high] = [0, sorted.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle]! <= limit) low = middle + 1
    else high = middle
  }
  return sorted[low - 1]!
}

function insert(code: string, insertions: Insertion[]): Instrumented {
  // In the same place, what ends goes before what starts, and the innermost ends first.
  const order = insertions.map((insertion, index) => ({ ...insertion, index }))
  order.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.isClosing) - Number(a.isClosing) ||
      (a.isClosing ? b.index - a.index : a.index - b.index),
  )
  const inserted: Instrumented['inserted'] = new Map()
  const parts: string[] = []
  let [last, line, lineStart] = [0, 1, 0]
  for (const { at, text } of order) {
    for (let next = code.indexOf('\n', lineStart); next >= 0 && next < at;) {
      line++
      lineStart = next + 1
      next = code.indexOf('\n', lineStart)
    }
    const part = OPEN + text + CLOSE
    parts.push(code.slice(last, at), part)
    last = at
    const places = inserted.get(line) ?? []
    places.push([at - lineStart, part.length])
    inserted.set(line, places)
  }
  parts.push(code.slice(last))
  return { code: parts.join(''), inserted }
}

/** The column, from 0, where something was before the insertions. */
export function originalColumn(
  { inserted }: Pick<Instrumented, 'inserted'>,
  line: number,
  column: number,
): number {
  let shift = 0
  for (const [at, length] of inserted.get(line) ?? []) {
    if (at + shift + length > column) break
    shift += length
  }
  return column - shift
}
