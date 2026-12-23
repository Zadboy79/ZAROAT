/** Provider-neutral chat messages exchanged between the browser and the AI proxy. */
export interface ToolCall {
  id: string
  name: string
  /** JSON text of the arguments. */
  arguments: string
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool'
  content: string
  /** Set on an assistant message that asks for tools to run. */
  toolCalls?: ToolCall[]
  /** Set on a tool message: the call it answers. */
  toolCallId?: string
  /** Set on a tool message: the tool that produced it. */
  name?: string
}

export type ChatResult =
  | { type: 'message'; content: string }
  | { type: 'tool_calls'; content: string; calls: ToolCall[] }

export interface AiStatus {
  /** `llm` when a server-side model key is configured, otherwise the rule-based assistant is used. */
  mode: 'llm' | 'rules'
  provider?: 'openai' | 'deepseek' | 'gemini'
  model?: string
}
