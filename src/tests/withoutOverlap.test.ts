import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutOverlap } from '@/utils/withoutOverlap.util'

test('skips concurrent ticks and releases the guard after success and failure', async () => {
  const pending = Promise.withResolvers<void>()
  let calls = 0
  const run = withoutOverlap(async () => {
    calls++
    if (calls === 1) await pending.promise
    if (calls === 2) throw new Error('failed')
  })

  const first = run()
  await run()
  assert.equal(calls, 1)
  pending.resolve()
  await first
  await assert.rejects(run(), /failed/)
  await run()
  assert.equal(calls, 3)
})
