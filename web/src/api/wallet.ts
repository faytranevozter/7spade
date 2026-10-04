import { apiRequest } from './client'

export type WalletTransaction = {
  id: string
  amount: string
  balance_after: string
  reason: string
  source: string
  created_at: string
}

export const getWallet = (token: string | null) =>
  apiRequest<{ currency: 'spades'; balance: string }>('/me/wallet', { token })

export const getWalletTransactions = (token: string | null, page = 1) =>
  apiRequest<{ transactions: WalletTransaction[]; total: number; page: number }>(`/me/wallet/transactions?page=${page}`, { token })
