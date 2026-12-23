import { Callout, H2, Lead, Steps, Table } from '../components'

export function Intelligence() {
  return (
    <>
      <Lead>
        Intelligence is a research dashboard for USDC yield. It reads real mainnet lending data, simulates allocations and
        backtests them. Staking itself still happens only in the Arc Testnet pool.
      </Lead>

      <Callout title="Three kinds of numbers">
        Mainnet market data comes from DeFiLlama. Arc Testnet balances come from the ZAROAT DEFI pool. Strategies and
        backtests are simulations. Every panel is labelled, and ZAROAT DEFI does not deposit funds into any mainnet protocol.
      </Callout>

      <H2>The four tabs</H2>
      <Table
        head={['Tab', 'What it does']}
        rows={[
          ['Overview', 'Market APY, best eligible APY, tracked liquidity, a historical yield chart (7D to 1Y), data-driven insights and AI Guardian.'],
          ['Market Explorer', 'Every tracked USDC pool with base and reward APY, 7 and 30 day averages, TVL, volatility, a risk indicator and a sparkline. Search, filter, sort and open details.'],
          ['AI Strategy', 'Builds a simulated allocation from your amount, duration, risk profile, reserve and per-protocol limit. Save strategies in your browser.'],
          ['Backtesting', 'Replays the strategy on real history against Aave only, Compound only, Morpho only, equal weight and holding USDC.'],
        ]}
      />

      <H2>Where the data comes from</H2>
      <p>
        Pools are single-asset native USDC lending pools above $1M TVL on Ethereum, Base, Arbitrum, Optimism and Polygon,
        from Aave V3, Morpho, Compound V3, Yearn and Fluid. Pools with extreme APY are flagged and left out of strategies.
        Data refreshes every five minutes. If a request fails you see the error and a Retry button; nothing is replaced by
        made-up numbers.
      </p>

      <H2>How a strategy is chosen</H2>
      <Table
        head={['Profile', 'Yield', 'Stability', 'Liquidity']}
        rows={[
          ['Conservative', '25%', '40%', '35%'],
          ['Balanced', '45%', '30%', '25%'],
          ['Aggressive', '65%', '20%', '15%'],
        ]}
      />
      <p>
        Yield is the sustainable APY: base APY plus half of any reward APY. Stability combines APY volatility, TVL stability
        and reward dependency. By default at most 50% goes to one protocol, at least 10% stays in USDC, and at most eight
        pools are held. If your limits cannot be met the page says so instead of ignoring them. All results are estimates.
      </p>

      <H2>Backtests</H2>
      <p>
        At each rebalance the strategy sees only data up to that date, after a 30-day warm-up. Each day earns the effective
        daily return of that day&apos;s APY. Results are hypothetical, and missing data is never invented. Only pools listed
        today are tested, so survivorship bias flatters every strategy.
      </p>

      <H2>AI Guardian</H2>
      <p>
        Risk indicators (Low, Moderate, High, Critical, Insufficient Data) come from published rules that you can read next
        to each rating. They use yield, TVL and liquidity statistics only and never say a protocol is safe. The stress test
        runs six scenarios on the live pool, or on values you enter when the pool has no deposits.
      </p>

      <H2>ZAROAT AI assistant</H2>
      <Steps>
        <li>Open the sparkle button at the bottom right of any page.</li>
        <li>Ask about yields, strategies, backtests, your stake or what happens in a withdrawal run.</li>
        <li>Use the action cards to open the stake or withdrawal form with the amount filled in.</li>
      </Steps>
      <p>
        With an AI key set on the server (OpenAI, DeepSeek or Gemini) the assistant uses that model, and all figures still
        come from tools that read live data. Without a key it runs in rule-based mode and says so.
      </p>
    </>
  )
}
