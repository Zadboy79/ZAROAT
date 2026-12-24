import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

/**
 * Bundles src/server into api/_routes.mjs for the Vercel functions. The pool address is public and lives in
 * .env.production; it is baked in as a default because Vercel functions do not see that file at run time.
 */
function envValue(file: string, name: string): string | undefined {
  try {
    const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`${name}=`))
    return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') || undefined
  } catch {
    return undefined
  }
}

const pool = envValue('.env.production', 'VITE_ARC_POOL_ADDRESS') ?? envValue('.env', 'VITE_ARC_POOL_ADDRESS')
await build({
  entryPoints: ['src/server/routes.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'api/_routes.mjs',
  define: { __DEFAULT_POOL_ADDRESS__: pool ? JSON.stringify(pool) : 'undefined' },
  logLevel: 'info',
})
