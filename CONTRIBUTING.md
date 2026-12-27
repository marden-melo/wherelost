# Contributing

Thanks for helping. Issues and pull requests are welcome in English or Portuguese.

- Did wherelost accuse a line that keeps the context, or miss one that loses it? Open an issue with the smallest code that shows it. That is the most useful report for this project.
- For a small fix, open the pull request directly. For a new option or a change in behavior, open an issue first.

## Set up

You need Node.js 22.22.3, 24.12 or newer and [pnpm](https://pnpm.io/installation).

```sh
git clone https://github.com/YOUR-NAME/wherelost
cd wherelost
pnpm install
pnpm run check
```

`pnpm run check` runs the types, the lint and the tests, the same as CI. To run one file: `node --test test/instrument.test.ts`.

## Where things are

| File                  | What it does                                                        |
| --------------------- | ------------------------------------------------------------------- |
| `src/preload.cts`     | What `NODE_OPTIONS` loads in each process. Starts the watching      |
| `src/instrument.ts`   | Adds to the code what is needed to know in which context it runs    |
| `src/files.ts`        | Does that to each file that is loaded, and remembers where it was   |
| `src/contexts.ts`     | Knows which context each function should have, and which one it has |
| `src/watch.ts`        | Decides what is a loss, finds who caused it and saves notes         |
| `src/evidence.ts`     | What the app writes and the command line reads                      |
| `src/cli.ts`          | The command line                                                    |
| `src/run.ts`          | Runs your command and passes signals and the exit code along        |
| `src/escapes.ts`      | Finds the processes that start without the preload                  |
| `src/node-options.ts` | Adds the preload to `NODE_OPTIONS`                                  |
| `src/notes.ts`        | The temporary folder with what each process wrote                   |
| `src/places.ts`       | Writes places from the folder of the project, with `source-maps.ts` |
| `src/supported.ts`    | The versions of Node.js where it works                              |
| `src/report.ts`       | Puts together what was found                                        |
| `src/format.ts`       | The text it prints                                                  |

## Rules that keep it trustworthy

- **The app must not notice.** An error of ours never reaches the app, and the code does the same with and without the changes. A new kind of syntax goes in `test/instrument.test.ts`.
- **No accusation without proof.** To run in another context is common and harmless. It only counts when somebody reads a storage there and gets something else.
- **What is right stays silent.** `test/apps/cases.mjs` has the correct uses, with names that start with `fine`. A false accusation goes there before it is fixed.
- **No secrets.** What is in a context is never written.
- acorn, which reads JavaScript, is the only dependency and should stay so.

## Pull requests

- One change per pull request.
- Fixing a bug? Add a test that fails without your fix.
