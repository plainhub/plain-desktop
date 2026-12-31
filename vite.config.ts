import { defineConfig, loadEnv } from 'vite'
import { fileIconAssets } from './build-support/file-icons'
import { readFileSync } from 'fs'
import vue from '@vitejs/plugin-vue'
import path from 'path'
import { isTauriBuildMode } from './build-support/app-mode'
import { crossOriginIsolationHeaders, isPotentiallyTrustworthyHost } from './build-support/cross-origin-isolation'
import { svgComponents } from './build-support/svg-components'
import { componentImports } from './build-support/component-imports'
import { isLoopbackHost, isSecurePort } from './src/lib/url'
import type { Plugin, ProxyOptions } from 'vite'

function crossOriginIsolation(): Plugin {
  return {
    name: 'cross-origin-isolation-headers',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (isPotentiallyTrustworthyHost(req.headers.host)) {
          for (const [name, value] of Object.entries(crossOriginIsolationHeaders)) {
            res.setHeader(name, value)
          }
        }
        next()
      })
    },
  }
}

function devApiProxy(apiHost: string): Record<string, ProxyOptions> {
  const target = new URL('http://' + apiHost).origin
  return {
    '^/(?:auth|fs|graphql|guest_graphql|hardware|image_editor|init|screen|upload(?:_chunk)?|zip/(?:dir|files))(?:\\?|$)|^/proxy/': {
      target,
      changeOrigin: true,
      ws: true,
      bypass(request) {
        const { host = '', origin, 'sec-fetch-site': site } = request.headers
        const address = request.socket.remoteAddress
        if (!isLoopbackHost(host) || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address ?? '')) return false
        if ((origin !== undefined && origin !== 'http://' + host) || site === 'cross-site' || site === 'same-site') return false
        // Core checks the origin against the upstream request authority.
        request.headers.origin = target
      },
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode, command, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiHost = env.VITE_APP_API_HOST || ''
  const isTauriMode = isTauriBuildMode(mode, process.env.VITE_APP_MODE)
  const proxy = command === 'serve' && !isPreview && apiHost && !isTauriMode && !isSecurePort(apiHost)
    ? devApiProxy(apiHost)
    : undefined
  const isTauri = JSON.stringify(isTauriMode)
  const appVersion = (JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf-8')) as { version: string }).version

  const sharedDefine = {
    'process.env': {},
    __VUE_I18N_FULL_INSTALL__: true,
    __VUE_I18N_LEGACY_API__: false,
    __INTLIFY_PROD_DEVTOOLS__: false,
    __IS_TAURI__: isTauri,
    __APP_VERSION__: JSON.stringify(appVersion),
  }

  return {
  css: {
    preprocessorOptions: {
      scss: {
        charset: false,
        api: 'modern-compiler'
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: isTauriMode ? 4000 : 3000,
    strictPort: isTauriMode,
    proxy,
  },
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        // Android Java-resource packaging excludes underscore-prefixed names.
        // Name every chunk safely before imports and hashes are generated.
        chunkFileNames: 'assets/chunk-[name]-[hash].js',
        codeSplitting: {
          groups: [
            { name: 'bootstrap-shared', test: /src\/lib\/(?:api\/native-(?:invoke|client|error-code)|api\/peer-connection-error-code|platform|locale|record-id\.generated|strutil)\.ts$|vite\/preload-helper\.js$|plugin-vue:export-helper$|@tauri-apps\/api\/event\.js$|plain-icon:lucide\/(?:x|pencil)$/, priority: 10 },
            { name: 'vue-runtime', test: /node_modules\/@vue\//, priority: 5 },
            { name: 'framework', test: /node_modules\/(?:@vue|vue-router|vue-i18n|@intlify|pinia)\// },
            { name: 'full-app', test: /src\/bootstrap\/full-app\.ts$/ },
            { name: 'home', test: /src\/views\/home\/HomeView\.vue$/ },
            { name: 'shared', test: /src\/(?:components|hooks)\/|plain-icon:/, minShareCount: 6 },
            { name: 'files', test: /src\/views\/files\//, minShareCount: 2 },
            { name: 'media', test: /src\/(?:components\/(?:media\/|MediaSidebar\.vue$)|hooks\/media-)/ },
          ],
        },
      },
      checks: {
        pluginTimings: false,
      },
    },
  },
  oxc: { legalComments: 'none' },
  plugins: [
    fileIconAssets(),
    crossOriginIsolation(),
    vue({
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag.startsWith('md-'),
        },
      },
    }),
    svgComponents(),
    componentImports(),
  ],
  define: sharedDefine,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
}
})
