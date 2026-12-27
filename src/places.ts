import type { SourceMap } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Frame } from './evidence.ts'

export const isLibrary = (file: string) => /[\\/]node_modules[\\/]/.test(file)

/** The file and line of a frame, from the folder of the project. */
export const placeOf = ({ file, line }: Frame, folder: string) => `${shorten(file, folder)}:${line}`

/** The path from the folder of the project, with `/` in every system. */
function shorten(file: string, folder: string): string {
  // Bundlers write names such as webpack-internal:///(rsc)/./app/page.tsx
  const clean = file.replace(/^[a-z-]+:\/\/(?!\/?[A-Z]:)[^/]*\/(\([^)]*\)\/)?(\.\/)?/, (start) =>
    start.startsWith('file:') ? start : '',
  )
  const path = toPath(clean)
  const fromHere = isAbsolute(path) ? relative(folder, path) : path
  const isOutside = fromHere.startsWith('..') || isAbsolute(fromHere)
  return (isOutside ? path : fromHere).replaceAll('\\', '/').replace(/\?.*$/, '')
}

function toPath(file: string): string {
  if (!file.startsWith('file:')) return file
  try {
    return fileURLToPath(file)
  } catch {
    return file
  }
}

/** The same place in the file that the person wrote, or undefined without a source map. */
export function original(frame: Frame, map: SourceMap | undefined): Frame | undefined {
  const entry = map?.findEntry(frame.line - 1, frame.column - 1)
  if (!entry || !('originalSource' in entry) || !entry.originalSource) return undefined
  const { originalSource, originalLine, originalColumn } = entry
  const isAddress = /^[a-z-]+:\/\//.test(originalSource) || isAbsolute(originalSource)
  const file = isAddress ? originalSource : resolve(toPath(frame.file), '..', originalSource)
  return { file, line: originalLine + 1, column: originalColumn + 1 }
}
