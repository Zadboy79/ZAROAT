import type { ReactNode } from 'react'

/** Inline Markdown: **bold**, *italic*, _italic_, `code` and http(s) links. Everything becomes React nodes, never raw HTML. */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g
  let last = 0
  let match: RegExpExecArray | null
  let i = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) out.push(text.slice(last, match.index))
    const token = match[0]
    const key = `${keyBase}-${i++}`
    if (token.startsWith('**')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else if (token.startsWith('`')) out.push(<code key={key} className="mono rounded px-1 py-0.5 text-[0.85em]" style={{ background: 'var(--card-2)' }}>{token.slice(1, -1)}</code>)
    else if (token.startsWith('[')) {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token)
      out.push(link ? <a key={key} href={link[2]} target="_blank" rel="noopener noreferrer" className="link">{link[1]}</a> : token)
    } else out.push(<em key={key}>{token.slice(1, -1)}</em>)
    last = match.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

/** A small Markdown renderer for chat answers: headings, lists, quotes, tables and inline formatting. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      i += 1
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push(<p key={key++} className="mt-2 text-sm font-extrabold" style={{ color: 'var(--text)' }}>{inline(heading[2], `h${key}`)}</p>)
      i += 1
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''))
      blocks.push(<ul key={key++} className="list-disc space-y-1 pl-5">{items.map((t, n) => <li key={n}>{inline(t, `u${key}-${n}`)}</li>)}</ul>)
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''))
      blocks.push(<ol key={key++} className="list-decimal space-y-1 pl-5">{items.map((t, n) => <li key={n}>{inline(t, `o${key}-${n}`)}</li>)}</ol>)
    } else if (/^\s*>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(<blockquote key={key++} className="border-l-2 pl-3 text-xs" style={{ borderColor: 'var(--primary)', color: 'var(--text-2)' }}>{inline(quote.join(' '), `q${key}`)}</blockquote>)
    } else if (isTableRow(line) && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      const head = cells(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={key++} className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr>{head.map((h, n) => <th key={n} className="px-2 py-1 text-left font-bold">{inline(h, `th${n}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n} style={{ borderTop: '1px solid var(--border)' }}>{r.map((c, m) => <td key={m} className="px-2 py-1">{inline(c, `td${n}-${m}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
    } else {
      const para: string[] = [line]
      i += 1
      while (i < lines.length && lines[i].trim() !== '' && !/^(\s*[-*]\s+|\s*\d+[.)]\s+|\s*>|#{1,4}\s|\s*\|)/.test(lines[i])) para.push(lines[i++])
      blocks.push(<p key={key++}>{inline(para.join(' '), `p${key}`)}</p>)
    }
  }
  return <div className="space-y-2 text-sm leading-relaxed">{blocks}</div>
}
