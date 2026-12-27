#!/usr/bin/env node
import { constants } from 'node:os'
import { parseArgs } from 'node:util'
import { DIR_VARIABLE } from './evidence.ts'
import { formatReport, formatUnwatched } from './format.ts'
import { findScriptThatReplacesOptions, withPreload } from './node-options.ts'
import { Notebook } from './notes.ts'
import { createReport, type Report } from './report.ts'
import { CommandNotFound, run, type Ending } from './run.ts'
import { NEEDED, isSupported } from './supported.ts'
import { version } from './version.ts'

const HELP = `
  Runs a Node.js app and shows where it loses the context of AsyncLocalStorage.

  Usage
    wherelost [options] -- <command>

  Options
    --allow <place>   a file or a package that may lose the context, such as src/jobs.ts or
                      node_modules/some-library. Can be repeated
    --strict          also fail for what was seen in only one context
    --json            print the report as JSON. What the command prints then goes to stderr
    -h, --help        show this
    -v, --version     show the version

  Exit code: the one of your command. If it is 0, then 1 when there is a problem and 2 when
  wherelost saw no context or could not watch a process.
`

const OPTIONS = {
  allow: { type: 'string', multiple: true },
  strict: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const

class UsageError extends Error {}

const say = (message: string) => process.stderr.write(`wherelost: ${message}\n`)

async function main(args: string[]): Promise<number> {
  const [own, [program, ...rest]] = split(args)
  const options = readOptions(own)
  if (options.help) return (console.log(HELP), 0)
  if (options.version) return (console.log(version), 0)
  const { node } = process.versions
  if (!isSupported(node)) throw new UsageError(`This is Node.js ${node}. It needs ${NEEDED}.`)
  if (!program) throw new UsageError('Say what to run, as in: wherelost -- npm test')

  const command: [string, ...string[]] = [program, ...rest]
  const script = findScriptThatReplacesOptions(command, process.cwd())
  if (script !== undefined) {
    say(
      `the "${script}" script in package.json replaces NODE_OPTIONS, so what it runs is not ` +
        'watched. Start the value with $NODE_OPTIONS to fix it.',
    )
  }

  const { ending, report, failure } = await watch(command, options.allow ?? [], options.json)
  const code = codeOf(ending)
  if (failure) say(`a process of the app could not be watched: ${failure}`)
  if (options.json) console.log(JSON.stringify(report, null, 2))
  if (!report.hasContexts) {
    say(
      'nothing was put in an AsyncLocalStorage, so there is nothing to say about the app. ' +
        'Use the app while it runs.',
    )
    if (report.unwatched.length) console.error(`\n${formatUnwatched(report.unwatched)}`)
    return code || 2
  }
  const color = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR
  if (!options.json) console.error(`\n${formatReport(report, { color })}`)
  const isBad = report.findings.some(({ isSure }) => options.strict || isSure)
  // What is missing in the report can't pass for a good result.
  return code || (isBad ? 1 : failure || report.unwatched.length ? 2 : 0)
}

interface Watched {
  ending: Ending
  report: Report
  failure: string | undefined
}

async function watch(
  command: readonly [string, ...string[]],
  allowed: string[],
  quietStdout = false,
): Promise<Watched> {
  const notebook = new Notebook()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: withPreload(process.env.NODE_OPTIONS),
    [DIR_VARIABLE]: notebook.folder,
  }
  try {
    const ending = await run(command, env, { quietStdout })
    const notes = await notebook.readLast()
    const unwatched = notebook.escapes()
    const options = { folder: process.cwd(), allowed, unwatched }
    return { ending, report: createReport(notes, options), failure: notebook.failure() }
  } finally {
    notebook.remove()
  }
}

const codeOf = ({ code, signal }: Ending) => code ?? 128 + (signal ? constants.signals[signal] : 0)

/** Everything after `--`, or after the first word that is not an option, is the command. */
function split(args: string[]): [own: string[], command: string[]] {
  let index = 0
  while (index < args.length) {
    const word = args[index]!
    if (word === '--') return [args.slice(0, index), args.slice(index + 1)]
    if (!word.startsWith('-')) break
    const option = OPTIONS[word.slice(2) as keyof typeof OPTIONS]
    index += option?.type === 'string' ? 2 : 1
  }
  return [args.slice(0, index), args.slice(index)]
}

function readOptions(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS }).values
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  // The system refused something, such as the temporary folder.
  const isOfSystem = error instanceof Error && 'syscall' in error
  if (!(error instanceof UsageError || error instanceof CommandNotFound || isOfSystem)) throw error
  say(error.message)
  if (error instanceof UsageError) console.error('See the options with: wherelost --help')
  process.exitCode = error instanceof CommandNotFound ? 127 : 2
}
