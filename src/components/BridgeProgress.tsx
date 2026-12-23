import { CheckCircle2, Circle, ExternalLink, Loader2, XCircle } from 'lucide-react'
import type { BridgeChain } from '@/lib/bridgeChains'
import type { StepName, StepView } from '@/hooks/useBridge'

function labelFor(name: StepName, from: BridgeChain, to: BridgeChain): string {
  switch (name) {
    case 'approve':
      return `Approve USDC on ${from.label}`
    case 'burn':
      return `Send USDC from ${from.label}`
    case 'fetchAttestation':
      return 'Wait for Circle to confirm the transfer'
    case 'mint':
      return `Receive USDC on ${to.label}`
  }
}

function StepIcon({ state }: { state: StepView['state'] }) {
  if (state === 'success') return <CheckCircle2 className="size-5" style={{ color: 'var(--success)' }} />
  if (state === 'running') return <Loader2 className="size-5 animate-spin" style={{ color: 'var(--primary)' }} />
  if (state === 'error') return <XCircle className="size-5" style={{ color: 'var(--danger)' }} />
  return <Circle className="size-5" style={{ color: 'var(--muted)' }} />
}

interface BridgeProgressProps {
  steps: StepView[]
  from: BridgeChain
  to: BridgeChain
}

export function BridgeProgress({ steps, from, to }: BridgeProgressProps) {
  return (
    <ol className="well mt-3 space-y-1 p-4" aria-label="Transfer progress">
      {steps.map((step) => {
        const chain = step.name === 'mint' ? to : from
        const href = step.explorerUrl ?? (step.txHash ? `${chain.explorerBase}/tx/${step.txHash}` : undefined)
        return (
          <li key={step.name} className="flex items-center gap-3 py-1.5">
            <StepIcon state={step.state} />
            <span
              className="min-w-0 flex-1 text-sm font-semibold"
              style={{ color: step.state === 'waiting' ? 'var(--muted)' : 'var(--text)' }}
            >
              {labelFor(step.name, from, to)}
            </span>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="View transaction on the explorer"
                className="link shrink-0"
              >
                <ExternalLink className="size-4" />
              </a>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
