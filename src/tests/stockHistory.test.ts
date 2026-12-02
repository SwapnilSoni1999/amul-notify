import assert from 'node:assert/strict'
import { test } from 'node:test'
import ProductStockHistoryModel from '@/models/productStockHistory.model'
import {
  advanceStockHistory,
  recordStockObservations,
  StockHistory
} from '@/services/stockHistory.service'
import { stockProduct } from './fixtures/stockProduct'

const at = (time: string) => new Date(`2026-01-01T${time}:00Z`)

test('each restock starts a distinct period; sellout preserves the last availability', () => {
  let history = advanceStockHistory(undefined, false, at('09:00'))
  assert.equal(history.firstSeenInStockAt, undefined)
  assert.equal(history.lastSeenInStockAt, undefined)
  assert.equal(history.lastSeenOutOfStockAt, undefined)

  history = advanceStockHistory(history, true, at('10:00'))
  history = advanceStockHistory(history, true, at('10:29'))
  assert.deepEqual(history.firstSeenInStockAt, at('10:00'))
  assert.deepEqual(history.lastSeenInStockAt, at('10:29'))

  history = advanceStockHistory(history, false, at('10:30'))
  history = advanceStockHistory(history, false, at('11:00'))
  assert.deepEqual(history.firstSeenInStockAt, at('10:00'))
  assert.deepEqual(history.lastSeenInStockAt, at('10:29'))
  assert.deepEqual(history.lastSeenOutOfStockAt, at('10:30'))

  history = advanceStockHistory(history, true, at('12:00'))
  assert.deepEqual(history.firstSeenInStockAt, at('12:00'))
  assert.deepEqual(history.lastSeenInStockAt, at('12:00'))
  assert.equal(history.lastSeenOutOfStockAt, undefined)
  history = advanceStockHistory(history, false, at('12:05'))
  assert.deepEqual(history.lastSeenOutOfStockAt, at('12:05'))
})

test('legacy rows discard unreliable period boundaries and preserve valid last seen', () => {
  const legacy: StockHistory = {
    firstSeenInStockAt: at('08:00'),
    lastSeenInStockAt: at('09:00'),
    lastSeenOutOfStockAt: at('08:30')
  }
  const unavailable = advanceStockHistory(legacy, false, at('10:00'))
  assert.equal(unavailable.firstSeenInStockAt, undefined)
  assert.equal(unavailable.lastSeenOutOfStockAt, undefined)
  assert.deepEqual(unavailable.lastSeenInStockAt, at('09:00'))

  const available = advanceStockHistory(legacy, true, at('10:00'))
  assert.deepEqual(available.firstSeenInStockAt, at('10:00'))
  assert.deepEqual(available.lastSeenInStockAt, at('10:00'))
  assert.equal(available.lastSeenOutOfStockAt, undefined)
  assert.equal(
    advanceStockHistory(
      { lastSeenInStockAt: new Date('invalid') },
      false,
      at('10:00')
    ).lastSeenInStockAt,
    undefined
  )
})

test('duplicate and older observations cannot reopen or overwrite a period', () => {
  const history = advanceStockHistory(undefined, true, at('10:00'))
  assert.equal(advanceStockHistory(history, false, at('09:00')), history)
  assert.equal(advanceStockHistory(history, false, at('10:00')), history)
  assert.throws(() => advanceStockHistory(history, true, new Date('invalid')))
})

test('history accepts products never seen in stock and retains the unique index', async () => {
  await new ProductStockHistoryModel({
    sku: 'sku-1',
    substore: 'store-a',
    isInStock: false,
    lastObservedAt: at('10:00')
  }).validate()
  assert.ok(
    ProductStockHistoryModel.schema
      .indexes()
      .some(
        ([fields, options]) =>
          fields.sku === 1 && fields.substore === 1 && options.unique
      )
  )
})

test('records every observed SKU without Redis, awaits writes, and scopes by substore', async (t) => {
  const query = ProductStockHistoryModel.find()
  t.mock.method(query, 'lean', async () => [])
  const filters: unknown[] = []
  t.mock.method(ProductStockHistoryModel, 'find', (filter: unknown) => {
    filters.push(filter)
    return query
  })
  const pending = Promise.withResolvers<void>()
  const write = t.mock.method(
    ProductStockHistoryModel,
    'bulkWrite',
    (...args: Parameters<typeof ProductStockHistoryModel.bulkWrite>) => {
      void args
      return pending.promise
    }
  )

  let completed = false
  const recording = recordStockObservations(
    'store-a',
    [stockProduct, { ...stockProduct, sku: 'new-sku', available: 0 }],
    at('10:00')
  ).then(() => {
    completed = true
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(completed, false)
  assert.deepEqual(filters[0], {
    substore: 'store-a',
    sku: { $in: ['sku-1', 'new-sku'] }
  })
  const operations = write.mock.calls[0].arguments[0]
  assert.equal(operations.length, 2)
  assert.deepEqual(operations[0], {
    updateOne: {
      filter: { sku: 'sku-1', substore: 'store-a' },
      update: {
        $set: {
          isInStock: true,
          lastObservedAt: at('10:00'),
          firstSeenInStockAt: at('10:00'),
          lastSeenInStockAt: at('10:00')
        },
        $unset: { lastSeenOutOfStockAt: 1 }
      },
      upsert: true
    }
  })
  pending.resolve()
  await recording
  assert.equal(completed, true)

  await recordStockObservations('store-b', [stockProduct], at('10:01'))
  assert.deepEqual(filters[1], {
    substore: 'store-b',
    sku: { $in: ['sku-1'] }
  })
})

test('only returned products change; empty snapshots do nothing and failures propagate', async (t) => {
  const existing = {
    sku: 'sku-1',
    substore: 'store-a',
    ...advanceStockHistory(undefined, true, at('09:00'))
  }
  const query = ProductStockHistoryModel.find()
  t.mock.method(query, 'lean', async () => [existing])
  const find = t.mock.method(
    ProductStockHistoryModel,
    'find',
    (...args: Parameters<typeof ProductStockHistoryModel.find>) => {
      void args
      return query
    }
  )
  const write = t.mock.method(
    ProductStockHistoryModel,
    'bulkWrite',
    async (...args: Parameters<typeof ProductStockHistoryModel.bulkWrite>) => {
      void args
      throw new Error('write failed')
    }
  )

  await recordStockObservations('store-a', [], at('10:00'))
  assert.equal(find.mock.callCount(), 0)
  assert.equal(write.mock.callCount(), 0)

  await assert.rejects(
    recordStockObservations('store-a', [stockProduct], at('10:00')),
    /write failed/
  )
  const operations = write.mock.calls[0].arguments[0]
  assert.equal(operations.length, 1)
  assert.ok('updateOne' in operations[0])
  const update = operations[0].updateOne.update
  assert.ok(!Array.isArray(update))
  assert.deepEqual(update.$set?.firstSeenInStockAt, at('09:00'))
})
