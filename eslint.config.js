import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores(['dist']),
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.cts'],
    extends: [tseslint.configs.strict],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    // Small programs to be tested, which use the globals of Node.js.
    files: ['test/apps/*', 'test/runners/**', 'examples/*'],
    rules: { 'no-undef': 'off' },
  },
)
