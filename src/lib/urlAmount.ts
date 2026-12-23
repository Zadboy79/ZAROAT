/** A numeric amount passed in the page URL (`?amount=100`), used when the assistant sends someone to a form. */
export function amountFromUrl(): string {
  const raw = new URLSearchParams(window.location.search).get('amount') ?? ''
  return /^\d{1,12}(\.\d{1,8})?$/.test(raw) ? raw : ''
}
