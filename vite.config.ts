import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { version } from './package.json'
import vue from '@vitejs/plugin-vue'
import nightwatchPlugin from 'vite-plugin-nightwatch'
import vueDevTools from 'vite-plugin-vue-devtools'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { viteCommonjs } from '@originjs/vite-plugin-commonjs'
import wasm from 'vite-plugin-wasm'
import tailwindcss from '@tailwindcss/vite'
import { headersFile } from './csp/headers'
import { productionEnvError } from './build_checks/productionEnv'

process.env.VITE_APP_VERSION = version

/**
 * GEO / AI-crawler assets.
 *
 * AI search engines (ChatGPT, Perplexity, Google AI) weight freshness, so
 * index.html declares `dateModified` and the sitemap declares `lastmod`. Both
 * are stamped at build time here instead of being hardcoded, so they can never
 * silently go stale.
 *
 * Only routes registered with `meta.noAuth` in src/router/routesDefault.ts are
 * listed in the sitemap — every other path redirects to `/` for a visitor
 * without a wallet, so it is not a valid crawl target.
 */
const SITE_ORIGIN = 'https://app.myetherwallet.com'
const PUBLIC_ROUTES = [
  { path: '/', priority: '1.0' },
  { path: '/crypto', priority: '0.8' },
  { path: '/stocks', priority: '0.8' },
  { path: '/perps', priority: '0.8' },
  { path: '/earn', priority: '0.8' },
  { path: '/sign', priority: '0.5' },
  { path: '/verify', priority: '0.5' },
]

function geoAssetsPlugin(): Plugin {
  const isoDate = new Date().toISOString()
  const dayDate = isoDate.slice(0, 10)

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PUBLIC_ROUTES.map(
  ({ path, priority }) => `  <url>
    <loc>${SITE_ORIGIN}${path}</loc>
    <lastmod>${dayDate}</lastmod>
    <changefreq>daily</changefreq>
    <priority>${priority}</priority>
  </url>`,
).join('\n')}
</urlset>
`

  return {
    name: 'mew-geo-assets',
    transformIndexHtml(html) {
      return html
        .replaceAll('__BUILD_DATE__', isoDate)
        .replaceAll('__BUILD_DAY__', dayDate)
    },
    // Serve the generated sitemap in dev so it can be verified without a build.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/sitemap.xml') return next()
        res.setHeader('Content-Type', 'application/xml')
        res.end(sitemap)
      })
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: sitemap,
      })
    },
  }
}

/**
 * Content Security Policy.
 *
 * Writes `_headers` into the build, the file Cloudflare Pages reads response
 * headers from. It is written here and not kept in /public because the policy
 * allows the pages' inline scripts by hash, and a hash is only right for the
 * HTML as it is built: editing an inline script changes it. The policy itself
 * is in csp/headers.ts: a small part is enforced, the whole is report-only.
 */
function cspHeadersPlugin(): Plugin {
  // Reports are tagged the way src/configs.ts reads the build mode: anything
  // but `production` is `dev`.
  let environment = 'dev'
  return {
    name: 'mew-csp-headers',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      if (config.env.VITE_BUILD_MODE === 'production') environment = 'production'
    },
    generateBundle(_options, bundle) {
      const pages = Object.values(bundle).flatMap(file =>
        file.type === 'asset' && file.fileName.endsWith('.html')
          ? [String(file.source)]
          : [],
      )
      // No pages means this ran before the HTML was built: say so, and do not
      // ship a policy that allows none of the inline scripts.
      if (!pages.length) this.error('No built HTML to write the CSP for')
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: headersFile(pages, {
          environment,
          // The release name src/main.ts gives Sentry.
          release: `myetherwallet@${version}`,
        }),
      })
    },
  }
}

/**
 * Stops a production build that was not given what production needs, before
 * anything is built. Each of those values has a fallback that is right for a
 * test build and silently wrong in production (build_checks/productionEnv.ts).
 */
function productionEnvPlugin(): Plugin {
  return {
    name: 'mew-production-env',
    apply: 'build',
    configResolved(config) {
      const error = productionEnvError(config.env)
      if (error) throw new Error(error)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  server: {
    port: 8080,
  },
  plugins: [
    productionEnvPlugin(),
    geoAssetsPlugin(),
    cspHeadersPlugin(),
    tailwindcss(),
    vue(),
    viteCommonjs({ skipPreBuild: true }),
    nightwatchPlugin(),
    basicSsl(),
    vueDevTools(),
    nodePolyfills({
      include: [
        'crypto',
        'buffer',
        'util',
        'stream',
        'url',
        'http',
        'https',
        'path',
      ],
      protocolImports: true,
    }),
    wasm(),
  ],
  build: {
    rollupOptions: {
      // Two pages: the app, and the wallet export page (Privy's React SDK),
      // which the app opens in its own tab from Settings.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        walletExport: fileURLToPath(
          new URL('./wallet-export.html', import.meta.url),
        ),
      },
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') {
          return
        }
        warn(warning)
      },
    },
    commonjsOptions: {
      transformMixedEsModules: true,
    },
    target: 'esnext',
  },
  optimizeDeps: {
    include: ['vue', '@vueuse/core', 'crypto', '@enkryptcom/hw-wallets'],
  },
  resolve: {
    alias: [
      {
        find: /^@ledgerhq\/hw-app-eth\/lib\/services\/ledger$/,
        replacement: fileURLToPath(
          new URL(
            './node_modules/@ledgerhq/hw-app-eth/lib/services/ledger/index.js',
            import.meta.url,
          ),
        ),
      },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      {
        find: '@view-default',
        replacement: fileURLToPath(new URL('./src/views/default', import.meta.url)),
      },
      {
        find: '@view-wallet',
        replacement: fileURLToPath(new URL('./src/views/wallet', import.meta.url)),
      },
      {
        find: '@components',
        replacement: fileURLToPath(new URL('./src/components', import.meta.url)),
      },
      {
        find: '@assets',
        replacement: fileURLToPath(new URL('./src/assets', import.meta.url)),
      },
      {
        find: '@modules',
        replacement: fileURLToPath(new URL('./src/modules', import.meta.url)),
      },
    ],
  },
})
