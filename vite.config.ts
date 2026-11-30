/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { buildCsp } from './src/lib/csp'

// Adds the Content-Security-Policy meta tag to the production build only.
function csp(supabaseUrl: string | undefined): Plugin {
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: buildCsp(supabaseUrl) },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  return {
    base: '/gestao-bikes/',
    plugins: [react(), csp(env.VITE_SUPABASE_URL)],
    test: {
      environment: 'jsdom',
      globals: false,
      setupFiles: ['./src/test/setup.ts'],
      env: { VITE_SUPABASE_URL: 'https://test.supabase.co' },
    },
  }
})
