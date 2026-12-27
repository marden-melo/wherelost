# Changelog

## 0.1.0

First version.

- Run any Node.js command and see where a callback runs without the `AsyncLocalStorage` context that it was written in, or with the one of somebody else: `wherelost -- node server.js`.
- See the line that lost it, the callback, and the line that read the context.
- Accept a file or a package with `--allow`, and fail also for what was seen only once with `--strict`.
