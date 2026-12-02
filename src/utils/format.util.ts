import { AmulProduct } from '@/types/amul.types'
import { emojis } from './emoji.util'
import { getInventoryQuantity, getProductUrl } from './amul.util'
import dayjs from '@/libs/dayjs.lib'
import { TIMEZONE } from '@/config'

type Nullish<T> = T | undefined | null

interface ProductDetailsFormatOptions {
  firstSeenInStockAt?: Date | NativeDate | Nullish<string>
  lastSeenInStockAt?: Date | NativeDate | Nullish<string>
  lastSeenOutOfStockAt?: Date | NativeDate | Nullish<string>
  isInStock?: boolean | null
  lastObservedAt?: Date | NativeDate | Nullish<string>
  remainingNotifyCount?: number
  pincode?: Nullish<string>
  substore?: Nullish<string>
  showProtein?: boolean
}

export const emptySpace = (count: number): string => {
  return ' '.repeat(count)
}

const formatStockDuration = (milliseconds: number): string => {
  const minutes = Math.floor(milliseconds / 60000)
  if (minutes < 1) return 'less than a minute'

  const units: [number, string][] = [
    [Math.floor(minutes / 1440), 'day'],
    [Math.floor((minutes % 1440) / 60), 'hour'],
    [minutes % 60, 'minute']
  ]
  return units
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? '' : 's'}`)
    .join(' ')
}

const formatStockHistory = (
  available: boolean,
  options: ProductDetailsFormatOptions
): string[] => {
  const parseDate = (value: Date | Nullish<string>) => {
    if (value === undefined || value === null) return null
    const date = dayjs(value)
    return date.isValid() && date.valueOf() <= Date.now() ? date : null
  }
  const start = parseDate(options.firstSeenInStockAt)
  const lastInStock = parseDate(options.lastSeenInStockAt)
  const end = parseDate(options.lastSeenOutOfStockAt)
  const observed = parseDate(options.lastObservedAt)
  const matchesState = options.isInStock === available && observed !== null
  const formatDate = (date: NonNullable<typeof start>) =>
    `${date.fromNow()} | ${date.tz(TIMEZONE).format('DD-MM-YYYY, hh:mm A')}`
  const line = (label: string, value: string) =>
    `${emptySpace(5)}${label}: <b>${value}</b>`
  const lines: string[] = []

  if (lastInStock) {
    lines.push(line('Last seen in stock', formatDate(lastInStock)))
  }
  if (!matchesState || !observed) return lines

  const validStart =
    start && lastInStock && start <= lastInStock && lastInStock <= observed
  if (available) {
    if (validStart && !end) {
      lines.unshift(line('In stock since', formatDate(start)))
      lines.push(
        line(
          'Observed in stock for',
          formatStockDuration(lastInStock.diff(start))
        )
      )
    }
  } else if (end && end <= observed && (!lastInStock || lastInStock <= end)) {
    lines.push(line('Out of stock observed at', formatDate(end)))
    if (validStart) {
      lines.push(
        line(
          'Stayed in stock for approximately',
          formatStockDuration(end.diff(start))
        )
      )
    }
  }

  return lines
}

export const formatProductDetails = (
  product: AmulProduct,
  isAvlblToPurchase: boolean,
  index: number,
  options: ProductDetailsFormatOptions = {}
) => {
  const {
    remainingNotifyCount,
    pincode,
    substore,
    showProtein = true
  } = options
  const proteinRegex =
    /<li>[^<]*?(\d+(?:\.\d+)?)(?:\s*(g|kg|mg|%))?[^<]*?\b[Pp]rotein\b.*?<\/li>/g

  let protein =
    product.metafields?.benefits
      ?.match(proteinRegex)?.[0]
      ?.replace('<li>', '')
      ?.replace('</li>', '')
      ?.replace('&nbsp;', '') || 'N/A'

  if (protein === 'N/A') {
    const fallbackSku = ['BTMCP11_30']
    if (fallbackSku.includes(product.sku)) {
      protein = '15g protein'
    }
  }

  return [
    `${+index + 1}. <b><a href="${getProductUrl(product)}">${
      product.name
    }</a></b>`,
    showProtein ? `${emptySpace(5)}Protein: <b>${protein}</b>` : null,
    `${emptySpace(5)}Price: <b>${product.price}₹</b>`,
    `${emptySpace(5)}In Stock: <b>${
      isAvlblToPurchase ? `Yes ${emojis.greenDot}` : `No ${emojis.redDot}`
    }</b>`,
    ...formatStockHistory(isAvlblToPurchase, options),
    remainingNotifyCount || remainingNotifyCount === 0
      ? `${emptySpace(
          5
        )}Remaining Notifications: <b>${remainingNotifyCount}</b>`
      : null,
    `${emptySpace(5)}Available Quantity: <b>${getInventoryQuantity(
      product
    )}</b>`,
    pincode ? `${emptySpace(5)}Pincode: <b>${pincode}</b>` : null,
    substore ? `${emptySpace(5)}Substore: <b>${substore}</b>` : null
  ]
    .filter(Boolean)
    .join('\n')
}
