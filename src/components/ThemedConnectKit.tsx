import type { ReactNode } from 'react'
import { ConnectKitProvider } from 'connectkit'
import { useTheme } from '@/lib/theme'

/** ConnectKit provider whose wallet modal follows the app's light/dark theme. */
export function ThemedConnectKit({ children }: { children: ReactNode }) {
  const { theme } = useTheme()
  return (
    <ConnectKitProvider
      mode={theme}
      customTheme={{
        '--ck-font-family': "'Sora', sans-serif",
        '--ck-primary-button-background': '#c96ce8',
        '--ck-primary-button-color': '#1a0d22',
        '--ck-accent-color': '#c96ce8',
      }}
    >
      {children}
    </ConnectKitProvider>
  )
}
