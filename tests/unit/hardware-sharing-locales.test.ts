import { renderToString } from 'vue/server-renderer'
import { createSSRApp, h } from 'vue'
import { createI18n, Translation } from 'vue-i18n'
import { expect, it } from 'vitest'
import messages from '../../src/locales/zh-CN/hardware-sharing'

it.each([messages.hardware_camera, messages.hardware_microphone, messages.hardware_speaker])('shows the full permission path for %s', async (name) => {
  const app = createSSRApp(() => h(Translation, { keypath: 'hardware_enable', scope: 'global' }, {
    name: () => name,
    link: () => h('button', messages.hardware_request_access),
  }))
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': messages } }))
  const html = (await renderToString(app)).replace(/<!--.*?-->/g, '')
  expect(html).toBe(`请在对方设备的「访问设置」→「硬件共享」中开启${name}，或<button>申请访问权限</button>。`)
})
