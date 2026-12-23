import { SYSTEM_PROMPT, TOOL_SPECS } from '../intelligence/toolSpecs'
import type { AiStatus, ChatMessage, ChatResult, ToolCall } from '../intelligence/chatTypes'

/**
 * Server-side LLM proxy. API keys are read from the server environment only and never reach the browser.
 * OpenAI is used when OPENAI_API_KEY is set, then DeepSeek (OPENAI-compatible API) when DEEPSEEK_API_KEY is set,
 * then Gemini when GEMINI_API_KEY is set.
 */

type Env = Record<string, string | undefined>
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const MAX_MESSAGES = 60
const MAX_CHARS = 90_000
const MAX_TOOL_RESULT_CHARS = 12_000

function serverEnv(): Env {
  const proc = (globalThis as { process?: { env?: Env } }).process
  return proc?.env ?? {}
}

export function aiStatus(env: Env = serverEnv()): AiStatus {
  if (env.OPENAI_API_KEY) return { mode: 'llm', provider: 'openai', model: env.OPENAI_MODEL || 'gpt-4o-mini' }
  if (env.DEEPSEEK_API_KEY) return { mode: 'llm', provider: 'deepseek', model: env.DEEPSEEK_MODEL || 'deepseek-chat' }
  if (env.GEMINI_API_KEY) return { mode: 'llm', provider: 'gemini', model: env.GEMINI_MODEL || 'gemini-2.0-flash' }
  return { mode: 'rules' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validates and trims the conversation sent by the browser. */
export function sanitizeMessages(input: unknown): ChatMessage[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) throw new Error('Invalid conversation')
  let total = 0
  const messages: ChatMessage[] = []
  for (const item of input as unknown[]) {
    if (!isRecord(item)) throw new Error('Invalid message')
    const role = item.role
    if (role !== 'user' && role !== 'assistant' && role !== 'tool') throw new Error('Invalid role')
    const content = typeof item.content === 'string' ? item.content : ''
    const limited = role === 'tool' ? content.slice(0, MAX_TOOL_RESULT_CHARS) : content
    total += limited.length
    const message: ChatMessage = { role, content: limited }
    if (Array.isArray(item.toolCalls)) {
      message.toolCalls = (item.toolCalls as unknown[]).flatMap((call): ToolCall[] =>
        isRecord(call) && typeof call.id === 'string' && typeof call.name === 'string' && typeof call.arguments === 'string'
          ? [{ id: call.id.slice(0, 80), name: call.name.slice(0, 60), arguments: call.arguments.slice(0, 4_000) }]
          : [],
      )
    }
    if (typeof item.toolCallId === 'string') message.toolCallId = item.toolCallId.slice(0, 80)
    if (typeof item.name === 'string') message.name = item.name.slice(0, 60)
    messages.push(message)
  }
  if (total > MAX_CHARS) throw new Error('Conversation is too long')
  return messages
}

// ---- OpenAI ---------------------------------------------------------------------------------

export function toOpenAiMessages(messages: ChatMessage[]): unknown[] {
  const out: unknown[] = [{ role: 'system', content: SYSTEM_PROMPT }]
  for (const m of messages) {
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content })
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
      })
    } else {
      out.push({ role: m.role, content: m.content })
    }
  }
  return out
}

export function fromOpenAi(body: unknown): ChatResult {
  const choices = isRecord(body) && Array.isArray(body.choices) ? (body.choices as unknown[]) : []
  const first = choices[0]
  const message = isRecord(first) && isRecord(first.message) ? first.message : undefined
  if (!message) throw new Error('The model returned no message')
  const content = typeof message.content === 'string' ? message.content : ''
  const calls: ToolCall[] = []
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls as unknown[]) {
      if (isRecord(call) && isRecord(call.function) && typeof call.id === 'string' && typeof call.function.name === 'string') {
        calls.push({ id: call.id, name: call.function.name, arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}' })
      }
    }
  }
  return calls.length > 0 ? { type: 'tool_calls', content, calls } : { type: 'message', content }
}

/** OpenAI and DeepSeek share the same chat-completions format, so one function serves both. */
async function callOpenAiCompatible(provider: 'openai' | 'deepseek', messages: ChatMessage[], env: Env, fetchImpl: FetchLike): Promise<ChatResult> {
  const deepseek = provider === 'deepseek'
  const response = await fetchImpl(deepseek ? 'https://api.deepseek.com/chat/completions' : 'https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${(deepseek ? env.DEEPSEEK_API_KEY : env.OPENAI_API_KEY) ?? ''}` },
    body: JSON.stringify({
      model: deepseek ? env.DEEPSEEK_MODEL || 'deepseek-chat' : env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: toOpenAiMessages(messages),
      tools: TOOL_SPECS.map((spec) => ({ type: 'function', function: { name: spec.name, description: spec.description, parameters: spec.parameters } })),
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw new Error(`The AI provider answered ${response.status}`)
  return fromOpenAi((await response.json()) as unknown)
}

// ---- Gemini ---------------------------------------------------------------------------------

export function toGeminiContents(messages: ChatMessage[]): unknown[] {
  const out: { role: string; parts: unknown[] }[] = []
  for (const m of messages) {
    if (m.role === 'tool') {
      let response: unknown = { result: m.content }
      try {
        response = { result: JSON.parse(m.content) as unknown }
      } catch {
        // Not JSON: send the text as it is.
      }
      const part = { functionResponse: { name: m.name ?? 'tool', response } }
      const last = out[out.length - 1]
      // Gemini wants the answers to one turn of tool calls in a single user content.
      if (last && last.role === 'user' && last.parts.every((p) => isRecord(p) && 'functionResponse' in p)) last.parts.push(part)
      else out.push({ role: 'user', parts: [part] })
    } else if (m.role === 'assistant') {
      const parts: unknown[] = []
      if (m.content) parts.push({ text: m.content })
      for (const call of m.toolCalls ?? []) {
        let args: unknown = {}
        try {
          args = JSON.parse(call.arguments) as unknown
        } catch {
          // Keep empty arguments when the model produced invalid JSON.
        }
        parts.push({ functionCall: { name: call.name, args } })
      }
      out.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] })
    } else {
      out.push({ role: 'user', parts: [{ text: m.content }] })
    }
  }
  return out
}

export function fromGemini(body: unknown): ChatResult {
  const candidates = isRecord(body) && Array.isArray(body.candidates) ? (body.candidates as unknown[]) : []
  const first = candidates[0]
  const content = isRecord(first) && isRecord(first.content) ? first.content : undefined
  const parts = content && Array.isArray(content.parts) ? (content.parts as unknown[]) : []
  if (parts.length === 0) throw new Error('The model returned no message')
  let text = ''
  const calls: ToolCall[] = []
  parts.forEach((part, index) => {
    if (!isRecord(part)) return
    if (typeof part.text === 'string') text += part.text
    if (isRecord(part.functionCall) && typeof part.functionCall.name === 'string') {
      calls.push({ id: `call_${index}_${part.functionCall.name}`, name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args ?? {}) })
    }
  })
  return calls.length > 0 ? { type: 'tool_calls', content: text, calls } : { type: 'message', content: text }
}

async function callGemini(messages: ChatMessage[], env: Env, fetchImpl: FetchLike): Promise<ChatResult> {
  const model = env.GEMINI_MODEL || 'gemini-2.0-flash'
  const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY ?? '' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: toGeminiContents(messages),
      tools: [{ functionDeclarations: TOOL_SPECS.map((spec) => ({ name: spec.name, description: spec.description, parameters: spec.parameters })) }],
      generationConfig: { temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw new Error(`The AI provider answered ${response.status}`)
  return fromGemini((await response.json()) as unknown)
}

export async function chat(messages: ChatMessage[], env: Env = serverEnv(), fetchImpl: FetchLike = fetch): Promise<ChatResult> {
  const status = aiStatus(env)
  if (status.provider === 'openai' || status.provider === 'deepseek') return callOpenAiCompatible(status.provider, messages, env, fetchImpl)
  if (status.provider === 'gemini') return callGemini(messages, env, fetchImpl)
  throw new Error('No AI provider is configured')
}
