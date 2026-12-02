import ProductStockHistoryModel, {
  IProductStockHistory
} from '@/models/productStockHistory.model'
import { AmulProduct } from '@/types/amul.types'
import { isAvailableToPurchase } from '@/utils/amul.util'
import { AnyBulkWriteOperation } from 'mongoose'

export type StockHistory = Pick<
  IProductStockHistory,
  | 'isInStock'
  | 'lastObservedAt'
  | 'firstSeenInStockAt'
  | 'lastSeenInStockAt'
  | 'lastSeenOutOfStockAt'
>

export const advanceStockHistory = (
  previous: StockHistory | undefined,
  isInStock: boolean,
  observedAt: Date
): StockHistory => {
  if (!Number.isFinite(observedAt.getTime())) {
    throw new Error('Invalid stock observation time')
  }
  if (previous?.lastObservedAt && previous.lastObservedAt >= observedAt) {
    return previous
  }

  const validPreviousDate = (date: Date | null | undefined) =>
    date && Number.isFinite(date.getTime()) && date <= observedAt
      ? date
      : undefined
  const hasState = typeof previous?.isInStock === 'boolean'
  const next: StockHistory = {
    isInStock,
    lastObservedAt: observedAt,
    lastSeenInStockAt: validPreviousDate(previous?.lastSeenInStockAt),
    // Legacy start/end pairs can span multiple restocks and cannot be repaired.
    firstSeenInStockAt: hasState
      ? validPreviousDate(previous?.firstSeenInStockAt)
      : undefined,
    lastSeenOutOfStockAt: hasState
      ? validPreviousDate(previous?.lastSeenOutOfStockAt)
      : undefined
  }

  if (isInStock) {
    if (previous?.isInStock !== true || !next.firstSeenInStockAt) {
      next.firstSeenInStockAt = observedAt
    }
    next.lastSeenInStockAt = observedAt
    next.lastSeenOutOfStockAt = undefined
  } else if (previous?.isInStock === true) {
    next.lastSeenOutOfStockAt = observedAt
  }

  return next
}

export const recordStockObservations = async (
  substore: string,
  products: readonly AmulProduct[],
  observedAt = new Date()
): Promise<void> => {
  if (!products.length) return

  const productsBySku = new Map(
    products.map((product) => [product.sku, product])
  )
  const histories = await ProductStockHistoryModel.find({
    substore,
    sku: { $in: [...productsBySku.keys()] }
  }).lean()
  const historiesBySku = new Map(
    histories.map((history) => [history.sku, history])
  )
  const operations: AnyBulkWriteOperation<IProductStockHistory>[] = []

  for (const [sku, product] of productsBySku) {
    const previous = historiesBySku.get(sku)
    const next = advanceStockHistory(
      previous,
      isAvailableToPurchase(product),
      observedAt
    )
    if (next === previous) continue

    const $set: StockHistory = {
      isInStock: next.isInStock,
      lastObservedAt: next.lastObservedAt
    }
    const $unset: Partial<Record<keyof StockHistory, 1>> = {}
    for (const key of [
      'firstSeenInStockAt',
      'lastSeenInStockAt',
      'lastSeenOutOfStockAt'
    ] as const) {
      if (next[key]) $set[key] = next[key]
      else $unset[key] = 1
    }

    operations.push({
      updateOne: {
        filter: { sku, substore },
        update: { $set, $unset },
        upsert: true
      }
    })
  }

  if (operations.length) {
    await ProductStockHistoryModel.bulkWrite(operations)
  }
}
