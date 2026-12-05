import type { TimeagoMessages } from '@/lib/timeago'

export default {
  now: 'الآن',
  short: {
    minutes: '{n} د',
    hours: '{n} س',
    days: '{n} ي',
    weeks: '{n} أس',
    months: '{n} شه',
    years: '{n} سن',
  },
  long: {
    minutes: 'مضت دقائق: {n}',
    hours: 'مضت ساعات: {n}',
    days: 'مضت أيام: {n}',
    weeks: 'مضت أسابيع: {n}',
    months: 'مضت أشهر: {n}',
    years: 'مضت سنوات: {n}',
  },
} as const satisfies TimeagoMessages
