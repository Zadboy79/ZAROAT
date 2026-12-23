import type { AiStatus, ChatMessage, ChatResult } from './chatTypes'
import { executeTool, type ActionCard, type ToolContext } from './tools'

const MAX_ROUNDS = 6
const MAX_TOOL_CHARS = 10_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export async function fetchAiStatus(): Promise<AiStatus> {
  try {
    const response = await fetch('/api/ai/status')
    if (!response.ok) return { mode: 'rules' }
    const body = (await response.json()) as unknown
    if (isRecord(body) && body.mode === 'llm') {
      return { mode: 'llm', provider: body.provider === 'gemini' || body.provider === 'deepseek' ? body.provider : 'openai', model: typeof body.model === 'string' ? body.model : undefined }
    }
  } catch {
    // The proxy is not reachable: fall back to the rule-based assistant.
  }
  return { mode: 'rules' }
}

async function callProxy(messages: ChatMessage[]): Promise<ChatResult> {
  const response = await fetch('/api/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages }) })
  const body = (await response.json().catch(() => undefined)) as unknown
  if (!response.ok) throw new Error(isRecord(body) && typeof body.error === 'string' ? body.error : `The assistant answered ${response.status}`)
  if (!isRecord(body) || (body.type !== 'message' && body.type !== 'tool_calls')) throw new Error('The assistant sent an unexpected reply')
  return body as unknown as ChatResult
}

export interface ModelAnswer {
  content: string
  cards: ActionCard[]
  /** The conversation including the tool exchanges, to send next time. */
  history: ChatMessage[]
}

/**
 * Runs the model with tools. The model asks for tools, they run here in the browser against live data, and their
 * results go back to it until it answers. Calculations come from tools, never from the model.
 */
export async function askModel(history: ChatMessage[], ctx: ToolContext): Promise<ModelAnswer> {
  const messages = [...history]
  const cards: ActionCard[] = []
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const reply = await callProxy(messages)
    if (reply.type === 'message') {
      const content = reply.content.trim() || 'I have no answer for that.'
      messages.push({ role: 'assistant', content })
      return { content, cards, history: messages }
    }
    messages.push({ role: 'assistant', content: reply.content, toolCalls: reply.calls })
    for (const call of reply.calls) {
      let args: unknown = {}
      try {
        args = JSON.parse(call.arguments || '{}') as unknown
      } catch {
        // Invalid arguments reach the tool as an empty object and produce its own error.
      }
      const result = await executeTool(call.name, args, ctx)
      if (result.cards) cards.push(...result.cards)
      const payload = JSON.stringify(result.ok ? result.data : { error: result.error })
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: payload.length > MAX_TOOL_CHARS ? `${payload.slice(0, MAX_TOOL_CHARS)}...` : payload })
    }
  }
  const content = 'I could not finish that in a few steps. Try a more specific question.'
  messages.push({ role: 'assistant', content })
  return { content, cards, history: messages }
}
