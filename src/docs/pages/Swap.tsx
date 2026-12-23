import { Callout, H2, H3, Lead, Table } from '../components'

export function Swap() {
  return (
    <>
      <Lead>
        The Swap page is a Circle App Kit swap. It trades USDC, EURC and cirBTC on Arc Testnet through the liquidity
        App Kit finds, with a live quote, a minimum received and slippage control. Your own wallet signs the swap.
      </Lead>

      <Callout title="Looking for rUSDC?">
        rUSDC is not an App Kit token, so it is not on this page. Get it by staking USDC on the Stake page and turn it
        back into USDC on the Withdrawals page, both at the pool price.
      </Callout>

      <H2>Supported tokens</H2>
      <Table
        head={['Token', 'Notes']}
        rows={[
          ['USDC', 'Also the gas token on Arc, so a wallet always keeps a little back for fees.'],
          ['EURC', 'Euro stablecoin from Circle.'],
          ['cirBTC', 'Circle bitcoin token. Testnet liquidity is thin; see the warning below.'],
        ]}
      />

      <H2>How a swap works</H2>
      <H3>Quotes</H3>
      <p>
        Connect your wallet, pick the two tokens and type an amount. About half a second after you stop typing the page
        asks for a quote. It shows the amount you will get, the rate, the minimum you will receive after slippage, the
        provider fee, the gas estimate and the route, naming Circle App Kit as the router and each pool used.
      </p>
      <p>
        Nothing is sent until you press Swap. The quote is only an estimate, so the rate can move before your
        transaction confirms.
      </p>
      <H3>Slippage</H3>
      <p>
        The settings button on the card sets the slippage you accept: 0.5%, 1% (default) or 3%. If the price moves
        beyond it, the swap fails instead of filling at a worse rate.
      </p>
      <H3>Who executes the swap</H3>
      <p>
        Your own wallet signs and sends it. ZAROAT DEFI never holds your tokens. Circle App Kit picks the route for each
        swap, and the pools behind it can come from a third-party provider that changes from route to route. You
        cannot choose the provider; the note at the bottom of the card names the one currently in use, and its terms
        apply.
      </p>

      <H3>Routing when one pool is not enough</H3>
      <p>
        If no single pool can fill an order, the page looks for a longer route before giving up. It does this only
        after the direct quote has failed.
      </p>
      <Table
        head={['Situation', 'What the router does']}
        rows={[
          ['No direct pool for the pair, for example EURC to cirBTC', 'Goes through USDC: EURC to USDC, then USDC to cirBTC. Two swaps.'],
          ['The order is too big for one pool, for example 30 USDC to cirBTC', 'Cuts the amount into 2 to 6 equal swaps, using the fewest that a pool will fill.'],
        ]}
      />
      <p>
        Every swap is a separate transaction that you confirm in your wallet. They run one after another, and the review
        panel shows the number of confirmations, the estimated total and the minimum total. If a later swap fails, the
        earlier ones stay completed. For the two-step route the second swap uses what the first one actually paid out.
      </p>

      <H2>Price check</H2>
      <p>
        Every quote is compared with the reference price Circle App Kit publishes for the token pair (USD prices for
        USDC and EURC). The page shows how far the quote is from it.
      </p>
      <Table
        head={['Quote versus reference', 'What the page shows']}
        rows={[
          ['Within 2%', 'A green check: price check passed.'],
          ['More than 2% better', 'A notice that the pool is priced away from the reference rate, so the rate is not a market price and can move.'],
          ['More than 2% worse', 'A warning that you would receive less than the reference price.'],
          ['More than 5% worse', 'The Swap button stays disabled until you tick a box saying you accept receiving that much less than the reference price. Changing the amount or the pair asks again.'],
        ]}
      />
      <p>
        cirBTC has no reference price in App Kit. For pairs with cirBTC the page falls back to a round trip: it quotes
        the opposite swap for the amount you would receive and flags a gap of more than 2% from what you paid.
      </p>
      <Callout tone="warn" title="Testnet pools are shallow and can be mispriced">
        When this feature was added, the USDC to EURC quote was about 50% above the App Kit reference rate (1 USDC ≈ 0.91 EURC)
        and swapping straight back returned about 68% more than was put in, and the cirBTC pool only filled buying orders of roughly 0.5 to 10 USDC per swap. Treat testnet rates as test
        data, never as a market price. When no route exists the page says so instead of guessing.
      </Callout>

    </>
  )
}
