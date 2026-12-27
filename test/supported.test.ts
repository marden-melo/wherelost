import assert from 'node:assert/strict'
import { it } from 'node:test'
import { isSupported } from '../src/supported.ts'

it('knows the versions of Node.js where it works', () => {
  const versions = [
    '20.19.0',
    '22.22.2',
    '22.22.3',
    '22.23.0',
    '23.11.0',
    '24.11.1',
    '24.12.0',
    '25.0.0',
    '26.1.0',
  ]
  assert.deepEqual(versions.filter(isSupported), [
    '22.22.3',
    '22.23.0',
    '24.12.0',
    '25.0.0',
    '26.1.0',
  ])
})
