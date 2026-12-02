import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatProductDetails } from '@/utils/format.util'
import { advanceStockHistory } from '@/services/stockHistory.service'
import { stockProduct } from './fixtures/stockProduct'

const at = (time: string) => new Date(`2026-01-01T${time}:00+05:30`)
const completed = {
  isInStock: false,
  firstSeenInStockAt: at('10:00'),
  lastSeenInStockAt: at('10:29'),
  lastSeenOutOfStockAt: at('10:30'),
  lastObservedAt: at('11:00')
}

test('sellout shows separate last availability, sellout time, and completed duration', () => {
  const message = formatProductDetails(stockProduct, false, 0, completed)
  assert.match(message, /Last seen in stock:.*01-01-2026, 10:29 AM/)
  assert.match(message, /Out of stock observed at:.*01-01-2026, 10:30 AM/)
  assert.match(message, /Stayed in stock for approximately: <b>30 minutes<\/b>/)
  assert.doesNotMatch(message, /In stock since|Observed in stock for/)
})

test('restock resets the display; ongoing durations stop at the last observation', () => {
  let history = advanceStockHistory(completed, true, at('12:00'))
  history = advanceStockHistory(history, true, at('12:05'))
  const message = formatProductDetails(stockProduct, true, 0, history)
  assert.match(message, /In stock since:.*01-01-2026, 12:00 PM/)
  assert.match(message, /Last seen in stock:.*01-01-2026, 12:05 PM/)
  assert.match(message, /Observed in stock for: <b>5 minutes<\/b>/)
  assert.doesNotMatch(message, /Out of stock observed at|Stayed in stock/)
})

test('duration supports days, hours, minutes, and observations within one minute', () => {
  for (const [milliseconds, expected] of [
    [0, 'less than a minute'],
    [59000, 'less than a minute'],
    [60000, '1 minute'],
    [3600000, '1 hour'],
    [(24 * 60 + 62) * 60000, '1 day 1 hour 2 minutes']
  ] as const) {
    const start = new Date(at('10:30').getTime() - milliseconds)
    const message = formatProductDetails(stockProduct, false, 0, {
      ...completed,
      firstSeenInStockAt: start,
      lastSeenInStockAt: start
    })
    assert.ok(message.includes(`approximately: <b>${expected}</b>`))
  }
})

test('legacy and mismatched states retain last seen but suppress period claims', () => {
  for (const options of [
    { ...completed, isInStock: undefined },
    { ...completed, lastObservedAt: undefined },
    { ...completed, isInStock: true }
  ]) {
    const message = formatProductDetails(stockProduct, false, 0, options)
    assert.match(message, /Last seen in stock:/)
    assert.doesNotMatch(
      message,
      /Stayed in stock|In stock since|Out of stock observed at/
    )
  }
  const message = formatProductDetails(stockProduct, true, 0, completed)
  assert.doesNotMatch(
    message,
    /Observed in stock for|In stock since|Out of stock observed at/
  )
})

test('unknown, invalid, reversed, and future dates never produce a duration', () => {
  const cases = [
    {},
    { ...completed, firstSeenInStockAt: undefined },
    { ...completed, firstSeenInStockAt: 'not-a-date' },
    { ...completed, firstSeenInStockAt: at('10:31') },
    { ...completed, lastSeenOutOfStockAt: at('10:28') },
    { ...completed, lastObservedAt: at('10:00') },
    { ...completed, lastSeenInStockAt: 'not-a-date' },
    { ...completed, lastSeenOutOfStockAt: new Date(Date.now() + 86400000) }
  ]
  for (const options of cases) {
    const message = formatProductDetails(stockProduct, false, 0, options)
    assert.doesNotMatch(
      message,
      /Stayed in stock|Observed in stock for|Invalid Date/
    )
  }
  const message = formatProductDetails(stockProduct, false, 0, {})
  assert.doesNotMatch(message, /Last seen in stock|Out of stock observed at/)
})
