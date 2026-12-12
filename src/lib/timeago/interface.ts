export type TDate = Date | string | number

export type TimerPool = Record<number, number>

export type TimeagoStyle = 'short' | 'long'

export type Opts = {
  readonly relativeDate?: TDate
  readonly minInterval?: number
  readonly style?: TimeagoStyle
}

// Locale templates use {n} for the formatted number.
export interface TimeagoMessages {
  readonly now: string
  readonly short: TimeagoBucket
  readonly long: TimeagoBucket
}

export type TimeagoBucket = {
  readonly minutes: string
  readonly hours: string
  readonly days: string
  readonly weeks: string
  readonly months: string
  readonly years: string
}
