import type { AccountWallet, AccountWalletCurrency } from '@dsh-vscode/domain'

export function isPositiveWallet(wallet: AccountWallet): boolean {
  const value = parseDecimal(wallet.balance)
  return value !== undefined && !value.negative && value.coefficient > 0n
}

export function formatWallet(value: string, currency: AccountWalletCurrency, locale: string): string {
  const symbol = currency === 'CNY' ? '¥' : '$'
  const amount = parseDecimal(value)
  if (amount === undefined) return `${symbol}${value}`
  if (amount.coefficient === 0n) return `${symbol}0.00`
  if (isLessThanOneCent(amount)) return amount.negative ? `-${symbol}0.01` : `<${symbol}0.01`
  const cents = centsValue(amount, amount.negative)
  const integer = cents / 100n
  const fraction = (cents % 100n).toString().padStart(2, '0')
  try {
    const grouped = new Intl.NumberFormat(locale, { useGrouping: true, maximumFractionDigits: 0 }).format(
      integer,
    )
    return `${amount.negative ? '-' : ''}${symbol}${grouped}.${fraction}`
  } catch {
    const grouped = integer.toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
    return `${amount.negative ? '-' : ''}${symbol}${grouped}.${fraction}`
  }
}

interface ParsedDecimal {
  readonly negative: boolean
  readonly coefficient: bigint
  readonly scale: number
}

function parseDecimal(value: string): ParsedDecimal | undefined {
  const match = /^(-?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/iu.exec(value)
  if (match === null) return undefined
  const exponent = Number(match[4] ?? '0')
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 256) return undefined
  const integer = match[2] || '0'
  const fraction = match[3] ?? ''
  let digits = `${integer}${fraction}`.replace(/^0+(?=\d)/u, '')
  if (/^0+$/u.test(digits)) return { negative: false, coefficient: 0n, scale: 0 }
  let scale = fraction.length - exponent
  if (scale < 0) {
    digits += '0'.repeat(-scale)
    scale = 0
  }
  while (scale > 0 && digits.endsWith('0')) {
    digits = digits.slice(0, -1)
    scale -= 1
  }
  return { negative: match[1] === '-', coefficient: BigInt(digits), scale }
}

function isLessThanOneCent(value: ParsedDecimal): boolean {
  if (value.scale <= 2) return false
  return value.coefficient < 10n ** BigInt(value.scale - 2)
}

function centsValue(value: ParsedDecimal, roundHalfUp: boolean): bigint {
  if (value.scale <= 2) return value.coefficient * 10n ** BigInt(2 - value.scale)
  const divisor = 10n ** BigInt(value.scale - 2)
  const quotient = value.coefficient / divisor
  const remainder = value.coefficient % divisor
  return roundHalfUp && remainder * 2n >= divisor ? quotient + 1n : quotient
}
