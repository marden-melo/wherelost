/** The folder where the processes of the app write what they see. */
export const DIR_VARIABLE = 'WHERELOST_DIR'

export interface Frame {
  file: string
  line: number
  column: number
}

/** Somebody read a context, and it was not the one of the code that asked for it. */
export interface Loss {
  /** `none` when there was no context there, and `other` when it was one of somebody else. */
  got: 'none' | 'other'
  /**
   * The functions that ran without their context, from the first to the one that led to the
   * reading. Each one was written inside of code that had it.
   */
  path: Frame[]
  /** Who called the first of them, when it was not Node.js itself. */
  caller: Frame | null
  /** The code that read the context, from the innermost call outwards. */
  readers: Frame[]
  times: number
  /** How many different contexts were lost here. */
  contexts: number
}

/** What a process or a worker thread writes. */
export interface Notes {
  pid: number
  node: string
  /** Whether the app gave a context to something. */
  hasContexts: boolean
  /** Files that could not be read as JavaScript. */
  unread: string[]
  losses: Loss[]
}
