// src/intelligence/toolSpecs.ts
var PROTOCOLS = ["aave-v3", "morpho", "compound-v3", "yearn", "fluid"];
var CHAINS = ["Ethereum", "Base", "Arbitrum", "Optimism", "Polygon"];
var PROFILES = ["conservative", "balanced", "aggressive"];
var TOOL_SPECS = [
  {
    name: "getMarketPools",
    description: "List real single-asset USDC lending pools on Ethereum mainnet and L2 mainnets from DeFiLlama (TVL of at least $1M). Returns current APY, base and reward APY, TVL and averages. This is mainnet market data, not Arc Testnet.",
    parameters: {
      type: "object",
      properties: {
        protocol: { type: "string", enum: PROTOCOLS, description: "Only pools of this protocol family." },
        chain: { type: "string", enum: CHAINS, description: "Only pools on this chain." },
        sortBy: { type: "string", enum: ["apy", "tvl", "sustainableApy"], description: "Sort order, default sustainableApy." },
        limit: { type: "integer", description: "Number of pools to return, 1 to 15, default 8." }
      }
    }
  },
  {
    name: "getPoolHistory",
    description: "Historical APY and TVL statistics for one mainnet pool (averages, volatility, TVL change, reward dependency).",
    parameters: {
      type: "object",
      properties: {
        poolId: { type: "string", description: "Pool id from getMarketPools." }
      },
      required: ["poolId"]
    }
  },
  {
    name: "getArcPoolStats",
    description: "Live statistics of the ZAROAT DEFI staking pool on Arc Testnet: total staked, rUSDC exchange rate, reward rate, idle and lent USDC, reward vesting. This is testnet data.",
    parameters: { type: "object", properties: {} }
  },
  {
    name: "getUserPortfolio",
    description: "Staking position of a wallet in the Arc Testnet pool: rUSDC balance, staked value in USDC and estimated rewards earned. Uses the connected wallet when no address is given.",
    parameters: {
      type: "object",
      properties: { address: { type: "string", description: "Optional 0x wallet address." } }
    }
  },
  {
    name: "generateStrategy",
    description: "Run the quantitative optimizer to produce a simulated USDC allocation across mainnet protocols. Returns allocations, estimated APY, estimated earnings and any constraint problems. Results are estimates; no funds are moved.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Investment amount in USDC." },
        durationDays: { type: "integer", description: "Investment duration in days, default 90." },
        riskProfile: { type: "string", enum: PROFILES, description: "Default balanced." },
        reservePercent: { type: "number", description: "Minimum USDC liquidity reserve in percent, default 10." },
        maxPerProtocolPercent: { type: "number", description: "Maximum allocation per protocol in percent, default 50." }
      },
      required: ["amount"]
    }
  },
  {
    name: "runBacktest",
    description: "Run a hypothetical historical backtest of the optimizer against Aave only, Compound only, Morpho only, equal weight and holding USDC, over the last N days of real DeFiLlama history.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Initial capital in USDC." },
        days: { type: "integer", description: "Days of history to simulate, default 90." },
        riskProfile: { type: "string", enum: PROFILES },
        rebalance: { type: "string", enum: ["daily", "weekly", "monthly"], description: "Default weekly." },
        costBps: { type: "number", description: "Transaction cost in basis points of traded value, default 5." }
      },
      required: ["amount"]
    }
  },
  {
    name: "runStressTest",
    description: "Stress test a pool against a scenario. Uses the live Arc Testnet pool when it has deposits, otherwise hypothetical values. Results are simulations, not on-chain conditions.",
    parameters: {
      type: "object",
      properties: {
        scenario: {
          type: "string",
          enum: ["withdraw30", "withdraw50", "usdcDepeg", "apyDrop70", "vaultFreeze", "liquidityDrop80"]
        },
        poolTvl: { type: "number", description: "Hypothetical pool TVL in USDC. Ignored when the live pool has deposits." },
        idlePercent: { type: "number", description: "Hypothetical idle liquidity in percent of TVL." }
      },
      required: ["scenario"]
    }
  },
  {
    name: "estimateStakingEarnings",
    description: "Estimate earnings from staking USDC in the Arc Testnet pool at its current reward rate. Returns the assumptions and a clear note when the rate is zero.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "USDC amount to stake." },
        days: { type: "integer", description: "Holding period in days." }
      },
      required: ["amount", "days"]
    }
  }
];
var SYSTEM_PROMPT = `You are ZAROAT AI, the assistant inside the ZAROAT DEFI app.
The app has two kinds of data and you must never mix them up:
- Arc Testnet: the staking pool, rUSDC and the user's wallet. These are test funds.
- Mainnet market intelligence: real USDC yield data from DeFiLlama. The app does not deposit anything into those protocols.
Rules:
- For any number about markets, the pool, a wallet, a strategy, a backtest or a stress test, call a tool and use its result. Never invent APYs, TVLs, balances or returns.
- If a tool returns an error or no data, say so plainly. Do not fill the gap with guesses.
- Label projections as estimates and backtests as hypothetical historical simulations. Say when data is testnet versus mainnet.
- Never call a protocol safe. Risk indicators come only from yield, TVL and liquidity statistics.
- Keep answers short, in Markdown, and in the user's language.
- To help the user stake or withdraw, tell them what to do; the interface offers buttons for that.`;

// src/server/ai.ts
var MAX_MESSAGES = 60;
var MAX_CHARS = 9e4;
var MAX_TOOL_RESULT_CHARS = 12e3;
function serverEnv() {
  const proc = globalThis.process;
  return proc?.env ?? {};
}
function aiStatus(env = serverEnv()) {
  if (env.OPENAI_API_KEY) return { mode: "llm", provider: "openai", model: env.OPENAI_MODEL || "gpt-4o-mini" };
  if (env.DEEPSEEK_API_KEY) return { mode: "llm", provider: "deepseek", model: env.DEEPSEEK_MODEL || "deepseek-chat" };
  if (env.GEMINI_API_KEY) return { mode: "llm", provider: "gemini", model: env.GEMINI_MODEL || "gemini-2.0-flash" };
  return { mode: "rules" };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function sanitizeMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) throw new Error("Invalid conversation");
  let total = 0;
  const messages = [];
  for (const item of input) {
    if (!isRecord(item)) throw new Error("Invalid message");
    const role = item.role;
    if (role !== "user" && role !== "assistant" && role !== "tool") throw new Error("Invalid role");
    const content = typeof item.content === "string" ? item.content : "";
    const limited2 = role === "tool" ? content.slice(0, MAX_TOOL_RESULT_CHARS) : content;
    total += limited2.length;
    const message = { role, content: limited2 };
    if (Array.isArray(item.toolCalls)) {
      message.toolCalls = item.toolCalls.flatMap(
        (call) => isRecord(call) && typeof call.id === "string" && typeof call.name === "string" && typeof call.arguments === "string" ? [{ id: call.id.slice(0, 80), name: call.name.slice(0, 60), arguments: call.arguments.slice(0, 4e3) }] : []
      );
    }
    if (typeof item.toolCallId === "string") message.toolCallId = item.toolCallId.slice(0, 80);
    if (typeof item.name === "string") message.name = item.name.slice(0, 60);
    messages.push(message);
  }
  if (total > MAX_CHARS) throw new Error("Conversation is too long");
  return messages;
}
function toOpenAiMessages(messages) {
  const out = [{ role: "system", content: SYSTEM_PROMPT }];
  for (const m of messages) {
    if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: m.toolCallId ?? "", content: m.content });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      out.push({
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } }))
      });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}
function fromOpenAi(body) {
  const choices = isRecord(body) && Array.isArray(body.choices) ? body.choices : [];
  const first = choices[0];
  const message = isRecord(first) && isRecord(first.message) ? first.message : void 0;
  if (!message) throw new Error("The model returned no message");
  const content = typeof message.content === "string" ? message.content : "";
  const calls = [];
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls) {
      if (isRecord(call) && isRecord(call.function) && typeof call.id === "string" && typeof call.function.name === "string") {
        calls.push({ id: call.id, name: call.function.name, arguments: typeof call.function.arguments === "string" ? call.function.arguments : "{}" });
      }
    }
  }
  return calls.length > 0 ? { type: "tool_calls", content, calls } : { type: "message", content };
}
async function callOpenAiCompatible(provider, messages, env, fetchImpl) {
  const deepseek = provider === "deepseek";
  const response = await fetchImpl(deepseek ? "https://api.deepseek.com/chat/completions" : "https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${(deepseek ? env.DEEPSEEK_API_KEY : env.OPENAI_API_KEY) ?? ""}` },
    body: JSON.stringify({
      model: deepseek ? env.DEEPSEEK_MODEL || "deepseek-chat" : env.OPENAI_MODEL || "gpt-4o-mini",
      messages: toOpenAiMessages(messages),
      tools: TOOL_SPECS.map((spec) => ({ type: "function", function: { name: spec.name, description: spec.description, parameters: spec.parameters } })),
      temperature: 0.2
    }),
    signal: AbortSignal.timeout(6e4)
  });
  if (!response.ok) throw new Error(`The AI provider answered ${response.status}`);
  return fromOpenAi(await response.json());
}
function toGeminiContents(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === "tool") {
      let response = { result: m.content };
      try {
        response = { result: JSON.parse(m.content) };
      } catch {
      }
      const part = { functionResponse: { name: m.name ?? "tool", response } };
      const last = out[out.length - 1];
      if (last && last.role === "user" && last.parts.every((p) => isRecord(p) && "functionResponse" in p)) last.parts.push(part);
      else out.push({ role: "user", parts: [part] });
    } else if (m.role === "assistant") {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      for (const call of m.toolCalls ?? []) {
        let args = {};
        try {
          args = JSON.parse(call.arguments);
        } catch {
        }
        parts.push({ functionCall: { name: call.name, args } });
      }
      out.push({ role: "model", parts: parts.length ? parts : [{ text: "" }] });
    } else {
      out.push({ role: "user", parts: [{ text: m.content }] });
    }
  }
  return out;
}
function fromGemini(body) {
  const candidates = isRecord(body) && Array.isArray(body.candidates) ? body.candidates : [];
  const first = candidates[0];
  const content = isRecord(first) && isRecord(first.content) ? first.content : void 0;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  if (parts.length === 0) throw new Error("The model returned no message");
  let text = "";
  const calls = [];
  parts.forEach((part, index) => {
    if (!isRecord(part)) return;
    if (typeof part.text === "string") text += part.text;
    if (isRecord(part.functionCall) && typeof part.functionCall.name === "string") {
      calls.push({ id: `call_${index}_${part.functionCall.name}`, name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args ?? {}) });
    }
  });
  return calls.length > 0 ? { type: "tool_calls", content: text, calls } : { type: "message", content: text };
}
async function callGemini(messages, env, fetchImpl) {
  const model = env.GEMINI_MODEL || "gemini-2.0-flash";
  const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY ?? "" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: toGeminiContents(messages),
      tools: [{ functionDeclarations: TOOL_SPECS.map((spec) => ({ name: spec.name, description: spec.description, parameters: spec.parameters })) }],
      generationConfig: { temperature: 0.2 }
    }),
    signal: AbortSignal.timeout(6e4)
  });
  if (!response.ok) throw new Error(`The AI provider answered ${response.status}`);
  return fromGemini(await response.json());
}
async function chat(messages, env = serverEnv(), fetchImpl = fetch) {
  const status = aiStatus(env);
  if (status.provider === "openai" || status.provider === "deepseek") return callOpenAiCompatible(status.provider, messages, env, fetchImpl);
  if (status.provider === "gemini") return callGemini(messages, env, fetchImpl);
  throw new Error("No AI provider is configured");
}

// src/onchain-facts.ts
var FACTS = {
  "chains": [
    {
      "chainId": 5042002,
      "name": "Arc Testnet",
      "isTestnet": true,
      "family": "arc",
      "explorerBase": "https://explorer.testnet.arc.io",
      "rpcUrls": [
        "https://rpc.testnet.arc.io"
      ],
      "nativeCurrency": {
        "symbol": "USDC",
        "decimals": 18,
        "isUsdc": true
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x3600000000000000000000000000000000000000",
        "decimals": 6
      },
      "cctpDomain": 26,
      "scpBlockchain": "ARC-TESTNET"
    },
    {
      "chainId": 5042,
      "name": "Arc",
      "isTestnet": false,
      "family": "arc",
      "explorerBase": "https://explorer.arc.io",
      "rpcUrls": [
        "https://rpc.mainnet.arc.io"
      ],
      "nativeCurrency": {
        "symbol": "USDC",
        "decimals": 18,
        "isUsdc": true
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x3600000000000000000000000000000000000000",
        "decimals": 6
      },
      "cctpDomain": 26
    },
    {
      "chainId": 11155111,
      "name": "Ethereum Sepolia",
      "isTestnet": true,
      "explorerBase": "https://sepolia.etherscan.io",
      "rpcUrls": [
        "https://11155111.rpc.thirdweb.com"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
        "decimals": 6
      },
      "cctpDomain": 0,
      "scpBlockchain": "ETH-SEPOLIA"
    },
    {
      "chainId": 84532,
      "name": "Base Sepolia",
      "isTestnet": true,
      "family": "op-stack",
      "explorerBase": "https://sepolia.basescan.org",
      "rpcUrls": [
        "https://sepolia.base.org"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        "decimals": 6
      },
      "cctpDomain": 6,
      "scpBlockchain": "BASE-SEPOLIA"
    },
    {
      "chainId": 421614,
      "name": "Arbitrum Sepolia",
      "isTestnet": true,
      "family": "arbitrum",
      "explorerBase": "https://sepolia.arbiscan.io",
      "rpcUrls": [
        "https://sepolia-rollup.arbitrum.io/rpc"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
        "decimals": 6
      },
      "cctpDomain": 3,
      "scpBlockchain": "ARB-SEPOLIA"
    },
    {
      "chainId": 43113,
      "name": "Avalanche Fuji",
      "isTestnet": true,
      "explorerBase": "https://testnet.snowtrace.io",
      "rpcUrls": [
        "https://api.avax-test.network/ext/bc/C/rpc"
      ],
      "nativeCurrency": {
        "symbol": "AVAX",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x5425890298aed601595a70AB815c96711a31Bc65",
        "decimals": 6
      },
      "cctpDomain": 1,
      "scpBlockchain": "AVAX-FUJI"
    },
    {
      "chainId": 80002,
      "name": "Polygon Amoy",
      "isTestnet": true,
      "family": "polygon",
      "explorerBase": "https://amoy.polygonscan.com",
      "rpcUrls": [
        "https://polygon-amoy.drpc.org"
      ],
      "nativeCurrency": {
        "symbol": "POL",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582",
        "decimals": 6
      },
      "cctpDomain": 7,
      "scpBlockchain": "MATIC-AMOY"
    },
    {
      "chainId": 11155420,
      "name": "OP Sepolia",
      "isTestnet": true,
      "family": "op-stack",
      "explorerBase": "https://sepolia-optimistic.etherscan.io",
      "rpcUrls": [
        "https://sepolia.optimism.io"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x5fd84259d66Cd46123540766Be93DFE6D43130D7",
        "decimals": 6
      },
      "cctpDomain": 2,
      "scpBlockchain": "OP-SEPOLIA"
    },
    {
      "chainId": 1301,
      "name": "Unichain Sepolia",
      "isTestnet": true,
      "family": "op-stack",
      "explorerBase": "https://sepolia.uniscan.xyz",
      "rpcUrls": [
        "https://sepolia.unichain.org"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x31d0220469e10c4E71834a79b1f276d740d3768F",
        "decimals": 6
      },
      "cctpDomain": 10,
      "scpBlockchain": "UNI-SEPOLIA"
    },
    {
      "chainId": 10143,
      "name": "Monad Testnet",
      "isTestnet": true,
      "explorerBase": "https://testnet.monadexplorer.com",
      "rpcUrls": [
        "https://testnet-rpc.monad.xyz"
      ],
      "nativeCurrency": {
        "symbol": "MON",
        "decimals": 18,
        "isUsdc": false
      },
      "scpBlockchain": "MONAD-TESTNET"
    },
    {
      "chainId": 1328,
      "name": "Sei Testnet",
      "isTestnet": true,
      "explorerBase": "https://testnet.seiscan.io",
      "rpcUrls": [
        "https://evm-rpc-testnet.sei-apis.com"
      ],
      "nativeCurrency": {
        "symbol": "SEI",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
        "decimals": 6
      },
      "cctpDomain": 16
    },
    {
      "chainId": 1,
      "name": "Ethereum",
      "isTestnet": false,
      "explorerBase": "https://etherscan.io",
      "rpcUrls": [
        "https://ethereum.reth.rs/rpc"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        "decimals": 6
      }
    },
    {
      "chainId": 8453,
      "name": "Base",
      "isTestnet": false,
      "family": "op-stack",
      "explorerBase": "https://basescan.org",
      "rpcUrls": [
        "https://mainnet.base.org"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        "decimals": 6
      }
    },
    {
      "chainId": 42161,
      "name": "Arbitrum One",
      "isTestnet": false,
      "family": "arbitrum",
      "explorerBase": "https://arbiscan.io",
      "rpcUrls": [
        "https://arb1.arbitrum.io/rpc"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        "decimals": 6
      }
    },
    {
      "chainId": 137,
      "name": "Polygon PoS",
      "isTestnet": false,
      "family": "polygon",
      "explorerBase": "https://polygonscan.com",
      "rpcUrls": [
        "https://polygon.drpc.org"
      ],
      "nativeCurrency": {
        "symbol": "POL",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
        "decimals": 6
      }
    },
    {
      "chainId": 43114,
      "name": "Avalanche",
      "isTestnet": false,
      "explorerBase": "https://snowtrace.io",
      "rpcUrls": [
        "https://api.avax.network/ext/bc/C/rpc"
      ],
      "nativeCurrency": {
        "symbol": "AVAX",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
        "decimals": 6
      }
    },
    {
      "chainId": 10,
      "name": "OP Mainnet",
      "isTestnet": false,
      "family": "op-stack",
      "explorerBase": "https://optimistic.etherscan.io",
      "rpcUrls": [
        "https://mainnet.optimism.io"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
        "decimals": 6
      }
    },
    {
      "chainId": 56,
      "name": "BSC",
      "isTestnet": false,
      "family": "bsc",
      "explorerBase": "https://bscscan.com",
      "rpcUrls": [
        "https://56.rpc.thirdweb.com"
      ],
      "nativeCurrency": {
        "symbol": "BNB",
        "decimals": 18,
        "isUsdc": false
      }
    },
    {
      "chainId": 81457,
      "name": "Blast",
      "isTestnet": false,
      "family": "blast",
      "explorerBase": "https://blastscan.io",
      "rpcUrls": [
        "https://rpc.blast.io"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      }
    },
    {
      "chainId": 100,
      "name": "Gnosis",
      "isTestnet": false,
      "family": "gnosis",
      "explorerBase": "https://gnosisscan.io",
      "rpcUrls": [
        "https://rpc.gnosischain.com"
      ],
      "nativeCurrency": {
        "symbol": "XDAI",
        "decimals": 18,
        "isUsdc": false
      }
    },
    {
      "chainId": 324,
      "name": "zkSync",
      "isTestnet": false,
      "family": "zksync",
      "explorerBase": "https://explorer.zksync.io",
      "rpcUrls": [
        "https://mainnet.era.zksync.io"
      ],
      "nativeCurrency": {
        "symbol": "ETH",
        "decimals": 18,
        "isUsdc": false
      },
      "usdc": {
        "symbol": "USDC",
        "address": "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4",
        "decimals": 6
      }
    }
  ],
  "protocolContracts": [
    {
      "name": "TokenMessengerV2",
      "address": "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
      "protocol": "CCTP",
      "networkKind": "testnet"
    },
    {
      "name": "MessageTransmitterV2",
      "address": "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
      "protocol": "CCTP",
      "networkKind": "testnet"
    },
    {
      "name": "TokenMinterV2",
      "address": "0xb43db544E2c27092c107639Ad201b3dEfAbcF192",
      "protocol": "CCTP",
      "networkKind": "testnet"
    },
    {
      "name": "MessageV2",
      "address": "0xbaC0179bB358A8936169a63408C8481D582390C4",
      "protocol": "CCTP",
      "networkKind": "testnet"
    },
    {
      "name": "BridgingKitContract",
      "address": "0xC5567a5E3370d4DBfB0540025078e283e36A363d",
      "protocol": "CCTP",
      "networkKind": "testnet"
    },
    {
      "name": "TokenMessengerV2",
      "address": "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
      "protocol": "CCTP",
      "networkKind": "mainnet"
    },
    {
      "name": "MessageTransmitterV2",
      "address": "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
      "protocol": "CCTP",
      "networkKind": "mainnet"
    },
    {
      "name": "TokenMinterV2",
      "address": "0xfd78EE919681417d192449715b2594ab58f5D002",
      "protocol": "CCTP",
      "networkKind": "mainnet"
    },
    {
      "name": "MessageV2",
      "address": "0xec546b6B005471ECf012e5aF77FBeC07e0FD8f78",
      "protocol": "CCTP",
      "networkKind": "mainnet"
    },
    {
      "name": "GatewayWallet",
      "address": "0x0077777d7EBA4688BDeF3E311b846F25870A19B9",
      "protocol": "Gateway",
      "networkKind": "testnet"
    },
    {
      "name": "GatewayMinter",
      "address": "0x0022222ABE238Cc2C7Bb1f21003F0a260052475B",
      "protocol": "Gateway",
      "networkKind": "testnet"
    },
    {
      "name": "GatewayWallet",
      "address": "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE",
      "protocol": "Gateway",
      "networkKind": "mainnet"
    },
    {
      "name": "GatewayMinter",
      "address": "0x2222222d7164433c4C09B0b0D809a9b52C04C205",
      "protocol": "Gateway",
      "networkKind": "mainnet"
    }
  ]
};
var ONCHAIN_CHAINS = FACTS.chains;
var TESTNET_ONCHAIN_CHAINS = FACTS.chains.filter((chain) => chain.isTestnet);
var EVM_PROTOCOL_CONTRACTS = FACTS.protocolContracts;
var BY_CHAIN_ID = new Map(ONCHAIN_CHAINS.map((chain) => [chain.chainId, chain]));
var BY_SCP_BLOCKCHAIN = new Map(
  ONCHAIN_CHAINS.flatMap((chain) => chain.scpBlockchain ? [[chain.scpBlockchain, chain]] : [])
);
function getChain(chainId) {
  return BY_CHAIN_ID.get(chainId);
}
function getUsdc(chainId) {
  return getChain(chainId)?.usdc;
}

// src/intelligence/types.ts
var DAY_MS = 864e5;

// src/server/llama.ts
var POOLS_URL = "https://yields.llama.fi/pools";
var CHART_URL = "https://yields.llama.fi/chart/";
var POOLS_TTL_MS = 5 * 6e4;
var CHART_TTL_MS = 30 * 6e4;
var MIN_TVL_USD = 1e6;
var HISTORY_DAYS = 430;
var MAX_UPSTREAM = 4;
var MAX_CACHED_CHARTS = 300;
var CHAIN_IDS = { Ethereum: 1, Base: 8453, Arbitrum: 42161, Optimism: 10, Polygon: 137 };
var FAMILIES = ["aave-v3", "morpho", "compound-v3", "yearn", "fluid"];
function familyOf(project) {
  if (project === "aave-v3") return "aave-v3";
  if (project.startsWith("morpho")) return "morpho";
  if (project === "compound-v3") return "compound-v3";
  if (project.startsWith("yearn")) return "yearn";
  if (project === "fluid-lending") return "fluid";
  return void 0;
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var num = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
var str = (value) => typeof value === "string" ? value : null;
var usdcByChain = /* @__PURE__ */ new Map();
for (const [name, id] of Object.entries(CHAIN_IDS)) {
  const usdc = getUsdc(id);
  if (usdc) usdcByChain.set(name, usdc.address.toLowerCase());
}
function toMarketPool(row) {
  if (!isRecord2(row)) return void 0;
  const project = str(row.project);
  const chain = str(row.chain);
  const id = str(row.pool);
  if (!project || !chain || !id) return void 0;
  const family = familyOf(project);
  if (!family || !(chain in CHAIN_IDS)) return void 0;
  const chainName = chain;
  if (row.exposure !== "single") return void 0;
  const underlying = Array.isArray(row.underlyingTokens) ? row.underlyingTokens.map((t) => String(t).toLowerCase()) : [];
  const usdc = usdcByChain.get(chainName);
  if (!usdc || underlying.length !== 1 || underlying[0] !== usdc) return void 0;
  const tvlUsd = num(row.tvlUsd);
  const apy = num(row.apy);
  if (tvlUsd === null || apy === null || tvlUsd < MIN_TVL_USD || apy < 0 || apy > 1e3) return void 0;
  const symbol = str(row.symbol);
  if (!symbol) return void 0;
  return {
    id,
    family,
    project,
    chain: chainName,
    symbol,
    poolMeta: str(row.poolMeta),
    tvlUsd,
    apy,
    apyBase: num(row.apyBase),
    apyReward: num(row.apyReward),
    apyMean30d: num(row.apyMean30d),
    sigma: num(row.sigma),
    count: num(row.count),
    outlier: row.outlier === true,
    ilRisk: str(row.ilRisk)
  };
}
function parsePools(body) {
  if (!isRecord2(body) || body.status !== "success" || !Array.isArray(body.data)) {
    throw new Error("Unexpected DeFiLlama pools response");
  }
  const pools = [];
  const projects = /* @__PURE__ */ new Set();
  for (const row of body.data) {
    if (isRecord2(row)) {
      const project = str(row.project);
      if (project && familyOf(project)) projects.add(project);
    }
    const pool = toMarketPool(row);
    if (pool) pools.push(pool);
  }
  if (pools.length === 0) throw new Error("DeFiLlama returned no eligible USDC pools");
  pools.sort((a, b) => b.tvlUsd - a.tvlUsd);
  return { pools, projects: [...projects].sort() };
}
function parseChart(body, now = Date.now()) {
  if (!isRecord2(body) || body.status !== "success" || !Array.isArray(body.data)) {
    throw new Error("Unexpected DeFiLlama chart response");
  }
  const since = now - HISTORY_DAYS * DAY_MS;
  const byDay = /* @__PURE__ */ new Map();
  for (const row of body.data) {
    if (!isRecord2(row)) continue;
    const stamp = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
    const apy = num(row.apy);
    const tvlUsd = num(row.tvlUsd);
    if (!Number.isFinite(stamp) || apy === null || tvlUsd === null || stamp < since || apy < 0) continue;
    const day = Math.floor(stamp / DAY_MS) * DAY_MS;
    const known = byDay.get(day);
    if (!known || stamp >= known.stamp) byDay.set(day, { stamp, point: { t: day, apy, apyBase: num(row.apyBase), apyReward: num(row.apyReward), tvlUsd } });
  }
  return [...byDay.values()].map((v) => v.point).sort((a, b) => a.t - b.t);
}
var poolsCache;
var poolsInFlight;
var chartCache = /* @__PURE__ */ new Map();
var chartInFlight = /* @__PURE__ */ new Map();
var running = 0;
var waiting = [];
async function limited(task) {
  if (running >= MAX_UPSTREAM) await new Promise((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}
async function fetchJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(45e3) });
  if (!response.ok) throw new Error(`DeFiLlama answered ${response.status}`);
  return await response.json();
}
var json = (body, status = 200, maxAge = 300) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json",
    // Lets a CDN keep the answer for the same time as the server cache.
    "cache-control": status === 200 ? `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}` : "no-store"
  }
});
async function poolsResponse() {
  const now = Date.now();
  try {
    if (!poolsCache || now - poolsCache.at > POOLS_TTL_MS) {
      poolsInFlight ??= limited(async () => ({ value: parsePools(await fetchJson(POOLS_URL)), at: Date.now() })).finally(() => {
        poolsInFlight = void 0;
      });
      poolsCache = await poolsInFlight;
    }
    return json(buildPoolsPayload(poolsCache, false));
  } catch (error) {
    if (poolsCache) return json(buildPoolsPayload(poolsCache, true), 200, 30);
    return json({ error: error instanceof Error ? error.message : "DeFiLlama is unavailable" }, 502);
  }
}
function buildPoolsPayload(cache, stale) {
  const present = new Set(cache.value.pools.map((p) => p.family));
  const discovered = new Set(cache.value.projects.map((p) => familyOf(p)));
  return {
    pools: cache.value.pools,
    updatedAt: cache.at,
    stale,
    projects: cache.value.projects,
    missingFamilies: FAMILIES.filter((f) => !present.has(f) && !discovered.has(f)),
    source: "DefiLlama"
  };
}
var POOL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function chartResponse(id) {
  if (!id || !POOL_ID.test(id)) return json({ error: "A valid pool id is required" }, 400);
  const now = Date.now();
  const cached = chartCache.get(id);
  try {
    if (!cached || now - cached.at > CHART_TTL_MS) {
      let pending = chartInFlight.get(id);
      if (!pending) {
        pending = limited(async () => ({ value: parseChart(await fetchJson(CHART_URL + id)), at: Date.now() })).finally(() => {
          chartInFlight.delete(id);
        });
        chartInFlight.set(id, pending);
      }
      const fresh = await pending;
      chartCache.set(id, fresh);
      if (chartCache.size > MAX_CACHED_CHARTS) chartCache.delete(chartCache.keys().next().value);
      return json(historyPayload(id, fresh, false), 200, 1800);
    }
    return json(historyPayload(id, cached, false), 200, 1800);
  } catch (error) {
    if (cached) return json(historyPayload(id, cached, true), 200, 30);
    return json({ error: error instanceof Error ? error.message : "DeFiLlama is unavailable" }, 502);
  }
}
function historyPayload(id, cache, stale) {
  return { id, points: cache.value, updatedAt: cache.at, stale };
}

// src/server/routes.ts
var hits = /* @__PURE__ */ new Map();
var CHAT_LIMIT = 20;
var CHAT_WINDOW_MS = 6e4;
function allowChat(request) {
  const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const recent = (hits.get(client) ?? []).filter((t) => now - t < CHAT_WINDOW_MS);
  if (recent.length >= CHAT_LIMIT) return false;
  recent.push(now);
  hits.set(client, recent);
  if (hits.size > 2e3) hits.clear();
  return true;
}
var jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
async function handleApi(request) {
  const url = new URL(request.url);
  if (url.pathname === "/api/llama/pools" && request.method === "GET") return poolsResponse();
  if (url.pathname === "/api/llama/chart" && request.method === "GET") return chartResponse(url.searchParams.get("id"));
  if (url.pathname === "/api/ai/status" && request.method === "GET") return jsonResponse(aiStatus());
  if (url.pathname === "/api/ai/chat" && request.method === "POST") {
    if (aiStatus().mode !== "llm") return jsonResponse({ error: "No AI provider is configured" }, 503);
    if (!allowChat(request)) return jsonResponse({ error: "Too many requests. Wait a moment." }, 429);
    try {
      const body = await request.json();
      return jsonResponse(await chat(sanitizeMessages(body.messages)));
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "The assistant failed" }, 502);
    }
  }
  return void 0;
}
export {
  handleApi
};
