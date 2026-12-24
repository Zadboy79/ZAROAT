import { aiStatus, chat, sanitizeMessages } from './ai'
import { keeperStatus, runKeeper } from './keeper'
import { chartResponse, poolsResponse } from './llama'

const hits = new Map<string, number[]>()
let lastPoke = 0
const POKE_COOLDOWN_MS = 120_000
const CHAT_LIMIT = 20
const CHAT_WINDOW_MS = 60_000

/** A small per-client limit on the AI endpoint, so a leaked URL cannot run up the provider bill. */
function allowChat(request: Request): boolean {
  const client = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
  const now = Date.now()
  const recent = (hits.get(client) ?? []).filter((t) => now - t < CHAT_WINDOW_MS)
  if (recent.length >= CHAT_LIMIT) return false
  recent.push(now)
  hits.set(client, recent)
  if (hits.size > 2_000) hits.clear()
  return true
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** Routes every /api request. Returns undefined for paths this server does not own. */
export async function handleApi(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url)
  if (url.pathname === '/api/llama/pools' && request.method === 'GET') return poolsResponse()
  if (url.pathname === '/api/llama/chart' && request.method === 'GET') return chartResponse(url.searchParams.get('id'))
  if (url.pathname === '/api/keeper/status' && request.method === 'GET') return jsonResponse(await keeperStatus())
  if (url.pathname === '/api/keeper/poke' && request.method === 'POST') {
    // Open to anyone because sync() is public anyway. A cooldown keeps it from being a load vector, and the keeper
    // only sends a transaction when enough is actually waiting, so repeated calls cost nothing but a read.
    const now = Date.now()
    if (now - lastPoke < POKE_COOLDOWN_MS) return jsonResponse({ status: 'cooldown' })
    lastPoke = now
    return jsonResponse(await runKeeper())
  }
  if (url.pathname === '/api/keeper/run' && (request.method === 'GET' || request.method === 'POST')) {
    // Only a caller holding CRON_SECRET may trigger a pass. Without a secret configured, nobody can.
    const secret = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CRON_SECRET
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return jsonResponse({ error: 'Unauthorized' }, 401)
    const result = await runKeeper()
    return jsonResponse(result, result.status === 'error' || result.status === 'unfunded' ? 502 : 200)
  }
  if (url.pathname === '/api/ai/status' && request.method === 'GET') return jsonResponse(aiStatus())
  if (url.pathname === '/api/ai/chat' && request.method === 'POST') {
    if (aiStatus().mode !== 'llm') return jsonResponse({ error: 'No AI provider is configured' }, 503)
    if (!allowChat(request)) return jsonResponse({ error: 'Too many requests. Wait a moment.' }, 429)
    try {
      const body = (await request.json()) as { messages?: unknown }
      return jsonResponse(await chat(sanitizeMessages(body.messages)))
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : 'The assistant failed' }, 502)
    }
  }
  return undefined
}
