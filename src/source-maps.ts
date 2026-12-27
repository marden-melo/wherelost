import { readFileSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { Frame } from './evidence.ts'
import { original } from './places.ts'

const MARK = '//# sourceMappingURL='

/** Finds the place in the file that the person wrote. Each source map is read once. */
export function sourceReader() {
  const addresses = new Map<string, string>()
  const maps = new Map<string, SourceMap | undefined>()
  return {
    /** Keeps where the source map of a file is. Some tools only have it in memory. */
    remember(file: string, code: string): void {
      const start = code.lastIndexOf(MARK)
      if (start < 0) return
      const [address = ''] = code.slice(start + MARK.length).split(/\s/)
      addresses.set(file, address)
      maps.delete(file)
    },

    read(frame: Frame): Frame {
      const { file } = frame
      if (!maps.has(file)) maps.set(file, readMap(file, addresses.get(file)))
      return original(frame, maps.get(file)) ?? frame
    },
  }
}

function readMap(file: string, address: string | undefined): SourceMap | undefined {
  if (!address) return undefined
  try {
    const inline = /^data:application\/json[^,]*?(;base64)?,/.exec(address)
    const json = inline
      ? Buffer.from(
          decodeURIComponent(address.slice(inline[0].length)),
          inline[1] ? 'base64' : 'utf8',
        ).toString()
      : readFileSync(resolve(dirname(file), decodeURIComponent(address)), 'utf8')
    return new SourceMap(JSON.parse(json) as ConstructorParameters<typeof SourceMap>[0])
  } catch {
    // The place in the compiled file is shown instead.
    return undefined
  }
}
