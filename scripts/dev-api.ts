import { createServer } from 'node:http'
import { handleApi } from '../src/server/routes'

/**
 * Local API server for the Intelligence features: the DeFiLlama proxy and the AI proxy.
 * Run it next to `bun run dev`; Vite forwards /api to it. On Vercel the same handlers run as functions in /api.
 */
const port = Number(process.env.API_PORT || 3001)

createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value)
    const body = chunks.length > 0 && req.method !== 'GET' ? Buffer.concat(chunks) : undefined
    const request = new Request(`http://localhost:${port}${req.url ?? '/'}`, { method: req.method, headers, body })
    void handleApi(request).then(async (response) => {
      const out = response ?? new Response('Not found', { status: 404 })
      res.writeHead(out.status, Object.fromEntries(out.headers.entries()))
      res.end(Buffer.from(await out.arrayBuffer()))
    })
  })
}).listen(port, () => console.log(`API server on http://localhost:${port}`))
