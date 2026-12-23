import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  NetworkArbitrumOne,
  NetworkArc,
  NetworkAvalanche,
  NetworkBase,
  NetworkEthereum,
  NetworkOptimism,
  NetworkPolygon,
} from '@web3icons/react'
import { BRIDGE_CHAINS, type BridgeChain, type BridgeChainName } from '@/lib/bridgeChains'

/** Official network logos, one per bridge chain. Testnets use the logo of their mainnet. */
export function ChainBadge({ chain, size = 28 }: { chain: BridgeChain; size?: number }) {
  const props = { variant: 'branded', size } as const
  switch (chain.key) {
    case 'Arc_Testnet':
      return <NetworkArc {...props} />
    case 'Ethereum_Sepolia':
      return <NetworkEthereum {...props} />
    case 'Base_Sepolia':
      return <NetworkBase {...props} />
    case 'Arbitrum_Sepolia':
      return <NetworkArbitrumOne {...props} />
    case 'Optimism_Sepolia':
      return <NetworkOptimism {...props} />
    case 'Avalanche_Fuji':
      return <NetworkAvalanche {...props} />
    case 'Polygon_Amoy_Testnet':
      return <NetworkPolygon {...props} />
  }
}

interface ChainSelectProps {
  value: BridgeChainName
  onChange: (key: BridgeChainName) => void
  label: string
}

export function ChainSelect({ value, onChange, label }: ChainSelectProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const selected = BRIDGE_CHAINS.find((chain) => chain.key === value) ?? BRIDGE_CHAINS[0]

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${selected.label}`}
        className="flex min-h-11 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm font-bold transition-colors hover:brightness-125"
        style={{ background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--border)' }}
      >
        <ChainBadge chain={selected} />
        <span className="max-w-[9rem] truncate">{selected.label}</span>
        <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: 'var(--muted)' }} />
      </button>

      {open ? (
        <ul role="listbox" aria-label={label} className="card absolute right-0 top-full z-30 mt-2 w-64 rounded-2xl p-2">
          {BRIDGE_CHAINS.map((chain) => (
            <li key={chain.key} role="option" aria-selected={chain.key === value}>
              <button
                type="button"
                onClick={() => {
                  onChange(chain.key)
                  setOpen(false)
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left transition-colors hover:bg-[var(--card-2)]"
              >
                <ChainBadge chain={chain} />
                <span className="min-w-0 flex-1 text-sm font-bold" style={{ color: 'var(--text)' }}>
                  {chain.label}
                </span>
                {chain.key === value ? <Check className="size-4" style={{ color: 'var(--primary)' }} /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
