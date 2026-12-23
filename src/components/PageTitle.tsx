export function PageTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-8 text-center">
      <h1 className="font-display text-2xl font-bold text-balance sm:text-3xl" style={{ color: 'var(--text)', letterSpacing: '-0.02em' }}>
        {title}
      </h1>
      <p className="mx-auto mt-2 max-w-md text-sm text-pretty" style={{ color: 'var(--text-2)' }}>
        {subtitle}
      </p>
    </div>
  )
}
