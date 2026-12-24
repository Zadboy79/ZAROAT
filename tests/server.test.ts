import { describe, expect, test } from 'bun:test'
import { aiStatus, chat, fromGemini, fromOpenAi, sanitizeMessages, toGeminiContents, toOpenAiMessages } from '../src/server/ai'
import { parseChart, parsePools, toMarketPool } from '../src/server/llama'
import { parseHistoryPayload, parsePoolsPayload } from '../src/intelligence/market'
import type { ChatMessage } from '../src/intelligence/chatTypes'

const ETH_USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const row = (over: Record<string, unknown> = {}) => ({
  chain: 'Ethereum', project: 'aave-v3', symbol: 'USDC', tvlUsd: 5_000_000, apy: 3.5, apyBase: 3.5, apyReward: null, pool: '11111111-2222-3333-4444-555555555555',
  exposure: 'single', underlyingTokens: [ETH_USDC], outlier: false, ...over,
})

describe('DeFiLlama pool filter', () => {
  test('keeps single-asset native USDC pools of supported protocols', () => {
    expect(toMarketPool(row())?.family).toBe('aave-v3')
    expect(toMarketPool(row({ project: 'morpho-blue', symbol: 'STEAKUSDC' }))?.family).toBe('morpho')
  })
  test('drops LP pairs, multi-asset exposure, bridged tokens, small pools and unsupported chains or protocols', () => {
    expect(toMarketPool(row({ exposure: 'multi' }))).toBeUndefined()
    expect(toMarketPool(row({ underlyingTokens: [ETH_USDC, '0x0000000000000000000000000000000000000001'] }))).toBeUndefined()
    expect(toMarketPool(row({ underlyingTokens: ['0x2791bca1f2de4661ed88a30c99a7a9449aa84174'] }))).toBeUndefined()
    expect(toMarketPool(row({ tvlUsd: 999_999 }))).toBeUndefined()
    expect(toMarketPool(row({ chain: 'Solana' }))).toBeUndefined()
    expect(toMarketPool(row({ project: 'lido' }))).toBeUndefined()
    expect(toMarketPool(row({ apy: null }))).toBeUndefined()
  })
  test('rejects a response with the wrong shape', () => {
    expect(() => parsePools({ status: 'error' })).toThrow()
    expect(() => parsePools({ status: 'success', data: [row({ exposure: 'multi' })] })).toThrow()
    expect(parsePools({ status: 'success', data: [row(), row({ pool: 'a', chain: 'Base' })] }).pools.length).toBe(1)
  })
  test('client validation rejects bad payloads', () => {
    expect(() => parsePoolsPayload({ pools: [] , updatedAt: 1 })).toThrow()
    expect(() => parsePoolsPayload(null)).toThrow()
    expect(() => parseHistoryPayload({ id: 'x', points: 'no' })).toThrow()
  })
})

describe('chart parsing', () => {
  test('keeps one point per day, sorted, within a year and a bit', () => {
    const now = Date.UTC(2026, 11, 1)
    const points = parseChart({ status: 'success', data: [
      { timestamp: '2026-11-30T23:00:00.000Z', apy: 4, tvlUsd: 10 },
      { timestamp: '2026-11-30T01:00:00.000Z', apy: 3, tvlUsd: 9 },
      { timestamp: '2020-01-01T00:00:00.000Z', apy: 5, tvlUsd: 1 },
      { timestamp: '2026-11-29T00:00:00.000Z', apy: Number.NaN, tvlUsd: 1 },
    ] }, now)
    expect(points.length).toBe(1)
    expect(points[0].apy).toBe(4)
  })
})

describe('AI proxy', () => {
  const messages: ChatMessage[] = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'getArcPoolStats', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c1', name: 'getArcPoolStats', content: '{"totalStakedUsdc":1}' },
  ]
  test('no key means rule-based mode; OpenAI wins over Gemini', () => {
    expect(aiStatus({}).mode).toBe('rules')
    expect(aiStatus({ GEMINI_API_KEY: 'g' }).provider).toBe('gemini')
    expect(aiStatus({ GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o' }).provider).toBe('openai')
    expect(aiStatus({ DEEPSEEK_API_KEY: 'd', GEMINI_API_KEY: 'g' }).provider).toBe('deepseek')
  })
  test('DeepSeek is called on its own endpoint with its own key and model', async () => {
    let url = ''
    let auth = ''
    let model = ''
    const reply = await chat([{ role: 'user', content: 'hi' }], { DEEPSEEK_API_KEY: 'ds-test' }, async (input, init) => {
      url = input
      auth = String((init?.headers as Record<string, string>).authorization)
      model = (JSON.parse(String(init?.body)) as { model: string }).model
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
    })
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(auth).toBe('Bearer ds-test')
    expect(model).toBe('deepseek-chat')
    expect(reply).toEqual({ type: 'message', content: 'ok' })
  })
  test('converts a tool exchange for OpenAI and Gemini', () => {
    const openai = toOpenAiMessages(messages) as { role: string; tool_calls?: unknown[]; tool_call_id?: string }[]
    expect(openai.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool'])
    expect(openai[3].tool_call_id).toBe('c1')
    const gemini = toGeminiContents(messages) as { role: string; parts: Record<string, unknown>[] }[]
    expect(gemini.map((m) => m.role)).toEqual(['user', 'model', 'user'])
    expect(gemini[1].parts[0]).toHaveProperty('functionCall')
    expect(gemini[2].parts[0]).toHaveProperty('functionResponse')
  })
  test('reads tool calls and text from both providers', () => {
    const o = fromOpenAi({ choices: [{ message: { content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'runStressTest', arguments: '{"scenario":"withdraw30"}' } }] } }] })
    expect(o.type).toBe('tool_calls')
    expect(fromOpenAi({ choices: [{ message: { content: 'done' } }] })).toEqual({ type: 'message', content: 'done' })
    const g = fromGemini({ candidates: [{ content: { parts: [{ functionCall: { name: 'getMarketPools', args: { limit: 3 } } }] } }] })
    expect(g.type === 'tool_calls' && g.calls[0].name).toBe('getMarketPools')
    expect(fromGemini({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })).toEqual({ type: 'message', content: 'ok' })
    expect(() => fromGemini({ candidates: [] })).toThrow()
  })
  test('sends the key only to the provider and surfaces provider failures', async () => {
    let seenAuth = ''
    const ok = await chat(messages, { OPENAI_API_KEY: 'sk-test' }, async (_url, init) => {
      seenAuth = String((init?.headers as Record<string, string>).authorization)
      return new Response(JSON.stringify({ choices: [{ message: { content: 'answer' } }] }))
    })
    expect(seenAuth).toBe('Bearer sk-test')
    expect(ok).toEqual({ type: 'message', content: 'answer' })
    await expect(chat(messages, { OPENAI_API_KEY: 'sk' }, async () => new Response('{}', { status: 500 }))).rejects.toThrow()
    await expect(chat(messages, {}, async () => new Response('{}'))).rejects.toThrow()
  })
  test('rejects malformed or oversized conversations', () => {
    expect(() => sanitizeMessages([])).toThrow()
    expect(() => sanitizeMessages([{ role: 'system', content: 'x' }])).toThrow()
    expect(() => sanitizeMessages(Array.from({ length: 70 }, () => ({ role: 'user', content: 'x' })))).toThrow()
    expect(sanitizeMessages([{ role: 'tool', content: 'x'.repeat(50_000) }])[0].content.length).toBeLessThanOrEqual(12_000)
  })
})

describe('pool keeper', () => {
  test('is disabled without a valid key and never reveals one', async () => {
    const { keeperIdentity, runKeeper } = await import('../src/server/keeper')
    expect(keeperIdentity({}).enabled).toBe(false)
    expect(keeperIdentity({ KEEPER_PRIVATE_KEY: 'nope', VITE_ARC_POOL_ADDRESS: '0x0000000000000000000000000000000000000001' }).enabled).toBe(false)
    const result = await runKeeper({})
    expect(result.status).toBe('disabled')
    const ok = keeperIdentity({ KEEPER_PRIVATE_KEY: `0x${'11'.repeat(32)}`, VITE_ARC_POOL_ADDRESS: '0x0000000000000000000000000000000000000001' })
    expect(ok.enabled).toBe(true)
    expect(JSON.stringify(ok)).not.toContain('1111111111')
  })
})
