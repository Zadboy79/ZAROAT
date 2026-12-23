import { BRIDGE_CHAINS } from '@/lib/bridgeChains'
import { Callout, H2, H3, Lead, Steps, Table } from '../components'

export function Bridge() {
  return (
    <>
      <Lead>
        The Bridge page moves test USDC between Arc Testnet and six other testnets. It uses Circle App Kit and CCTP:
        USDC is burned on the source chain and the same amount is minted on the destination chain. Your own wallet signs
        the transfer.
      </Lead>

      <Callout title="Testnet only">
        The Bridge page only lists testnets and moves test USDC, which has no value. Get test USDC at the Circle faucet
        (faucet.circle.com).
      </Callout>

      <H2>Supported chains</H2>
      <Table
        head={['Chain', 'Gas token you need on it']}
        rows={BRIDGE_CHAINS.map((chain) => [chain.label, chain.key === 'Arc_Testnet' ? 'USDC (it is also the gas token on Arc)' : chain.gasSymbol])}
      />
      <p>
        You can send in either direction between Arc Testnet and any other chain in the list, and between two of the
        other chains.
      </p>

      <H2>Make a transfer</H2>
      <Steps>
        <li>Open the Bridge page and connect your wallet.</li>
        <li>Choose the source chain, the destination chain and the amount. MAX fills your whole USDC balance; from Arc it keeps 0.1 USDC back for the network fee.</li>
        <li>Review the quote: the fees and the amount you will receive. USDC arrives in your own wallet on the destination chain.</li>
        <li>Press Bridge. Your wallet asks to switch to the source chain if needed, then to approve USDC and to send it.</li>
        <li>Follow the four steps on the page. A fast transfer usually completes in under a minute.</li>
      </Steps>

      <H2>What you pay</H2>
      <Table
        head={['Cost', 'Paid in', 'Notes']}
        rows={[
          ['Circle transfer fee', 'USDC, taken from the amount', 'Shown in the quote when it applies.'],
          ['Forwarding fee', 'USDC, taken from the amount', 'Pays Circle to mint on the destination for you, so you need no gas there. It varies by route.'],
          ['Network fee on the source chain', 'The source chain gas token', 'For the approval and the transfer. The quote shows an estimate.'],
        ]}
      />
      <p>
        The &quot;You receive&quot; line is the amount minus the USDC fees. If the amount does not cover the fees, the
        Bridge button is disabled.
      </p>

      <H2>The four steps</H2>
      <Table
        head={['Step', 'What happens']}
        rows={[
          ['Approve', 'You allow the bridge contract to take the USDC you are sending.'],
          ['Send', 'The USDC is burned on the source chain.'],
          ['Confirm', 'Circle signs a proof that the burn happened.'],
          ['Receive', 'Circle mints the same amount to your wallet on the destination chain.'],
        ]}
      />

      <H2>If a transfer stops part way</H2>
      <p>
        Your funds are not lost. If a step fails after the burn, the page shows which step failed and a
        <strong> Retry</strong> button. Retry continues from the failed step and does not start a second transfer, so
        nothing is spent twice. Do not press Bridge again for the same amount while a transfer is unfinished.
      </p>
      <H3>Wallet and network</H3>
      <p>
        If your wallet does not know the source or destination chain yet, the page asks it to add the chain. Rate
        limits on a chain&apos;s public RPC can slow balance reads; refresh and try again if a balance does not appear.
      </p>
    </>
  )
}
