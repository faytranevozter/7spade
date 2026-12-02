import { apiRequest } from './client'

export type WalletTransaction = {
  id: string
  amount: number
  balance_after: number
  reason: string
  source: string
  created_at: string
}

export const getWallet = (token: string | null) =>
  apiRequest<{ currency: 'spades'; balance: number }>('/me/wallet', { token })

export const getWalletTransactions = (token: string | null, page = 1) =>
  apiRequest<{ transactions: WalletTransaction[]; total: number; page: number }>(`/me/wallet/transactions?page=${page}`, { token })

// The header balance chip and the profile Spades tab each fetch independently.
// notifyWalletChanged lets a flow that credits Spades (e.g. claiming the daily
// login) nudge the header to re-read the balance immediately instead of waiting
// for the next window focus.
export const WALLET_CHANGED_EVENT = 'seven-spade:wallet-changed'

export function notifyWalletChanged(): void {
  window.dispatchEvent(new Event(WALLET_CHANGED_EVENT))
}

// Spades amounts are whole-number JSON integers from the server. Formatting is
// centralized here so call sites get consistent thousands separators and signs.
export function formatSpades(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : value.toLocaleString()
}

export function formatSignedSpades(value: number): string {
  return value > 0 ? `+${value.toLocaleString()}` : value.toLocaleString()
}
