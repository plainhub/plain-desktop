import { expect, it, vi } from 'vitest'
import { applyMenuLabels } from '@/lib/app-menu'
import { invoke } from '@/lib/api/native-invoke'
import about from '@/locales/zh-CN/about'

vi.mock('@/lib/api/native-invoke', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/plugins/i18n', () => ({
  i18n: { global: { t: (key: string) => key === 'update_button' ? about.update_button : key } },
}))

it('supplies a separate localized update title to the macOS window', () => {
  vi.stubGlobal('__IS_TAURI__', true)
  try {
    applyMenuLabels()
    expect(invoke).toHaveBeenCalledWith('set_menu_locale', {
      labels: expect.objectContaining({ about: 'menu.about PlainApp', update: '更新 PlainApp' }),
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
