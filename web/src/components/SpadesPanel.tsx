import { useEffect, useState } from 'react'
import { formatSignedSpades, formatSpades, getWallet, getWalletTransactions, type WalletTransaction } from '../api/wallet'
import { Button } from './Button'

const PER_PAGE = 20

type SpadesPanelProps = {
  token: string | null
}

// SpadesPanel is the logged-in user's Spades wallet view on /me: current
// balance plus the paginated transaction history. It lives behind the "Spades"
// profile tab and only fetches once that tab is actually rendered, so opening
// the profile doesn't pay for a transaction list the user never sees.
export function SpadesPanel({ token }: SpadesPanelProps) {
  const [balance, setBalance] = useState<number | null>(null)
  const [transactions, setTransactions] = useState<WalletTransaction[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Foreground load (mount and page changes) shows a loading indicator.
  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setLoading(true)
        setError('')
        return Promise.all([getWallet(token), getWalletTransactions(token, page)])
      })
      .then((result) => {
        if (cancelled || result === null) return
        const [wallet, history] = result
        setBalance(wallet.balance)
        setTransactions(history.transactions)
        setTotal(history.total)
      })
      .catch(() => {
        if (!cancelled) setError('Wallet temporarily unavailable')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, page])

  // Background refresh on window focus is silent and preserves last-known
  // values on a temporary failure.
  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      Promise.all([getWallet(token), getWalletTransactions(token, page)])
        .then(([wallet, history]) => {
          if (cancelled) return
          setBalance(wallet.balance)
          setTransactions(history.transactions)
          setTotal(history.total)
          setError('')
        })
        .catch(() => {
          if (!cancelled) setError('Wallet temporarily unavailable')
        })
    }
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refresh)
    }
  }, [token, page])

  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE))

  return (
    <div className="grid gap-4">
      <div className="rounded-spade-lg border border-spade-gold/25 bg-spade-bg/55 p-4">
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-spade-gold">Spades</p>
        <p className="mt-1 text-2xl font-medium text-spade-gold-light">
          {balance === null ? (loading ? 'Loading…' : '—') : formatSpades(balance)}
        </p>
        {error ? <p className="mt-1 text-sm text-spade-red">{error}</p> : null}
      </div>

      <div className="overflow-hidden rounded-spade-lg border border-spade-cream/12 bg-[#2b302d]">
        <div className="border-b border-spade-cream/8 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.06em] text-spade-gray-3">
          Transaction history
        </div>
        {loading && transactions.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-spade-gray-3">Loading transactions…</p>
        ) : transactions.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-spade-gray-3">No transactions yet.</p>
        ) : (
          <ul className="divide-y divide-spade-cream/8">
            {transactions.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="text-spade-gray-2">
                  {item.reason.replaceAll('_', ' ')} · {item.source} · {new Date(item.created_at).toLocaleDateString()}
                </span>
                <span className={`font-mono ${item.amount < 0 ? 'text-spade-red' : 'text-spade-gold-light'}`}>
                  {formatSignedSpades(item.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-xs text-spade-gray-3">
          {total} transactions · page {page} of {totalPages}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="xs" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
            Previous
          </Button>
          <Button variant="secondary" size="xs" disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>
            Next
          </Button>
        </div>
      </div>
    </div>
  )
}
