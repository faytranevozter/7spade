import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { RoomCard } from '../components/RoomCard'
import { SceneShell } from '../components/SceneShell'
import { ToastStack } from '../components/ToastStack'
import { ApiError } from '../api/client'
import {
  getRooms,
  postJoinRoom,
  postQuickPlay,
  postRoom,
  type BotDifficulty,
  type GameMode,
  type ScoringMode,
  type TeamMode,
  type RoomDto,
  type RoomVisibility,
} from '../api/lobby'
import { getMyStats } from '../api/stats'
import { useAuth } from '../hooks/useAuth'
import { useActiveRoom } from '../hooks/useActiveRoom'
import { getLiveGames, type LiveGameDto } from '../api/liveGames'
import { FriendsPanel } from '../components/FriendsPanel'
import { decodeJwtClaims } from '../auth/claims'
import type { Room, Toast } from '../types'
import { skinUnlockSourceLabel } from '../api/skins'
import type { SkinGrantDto } from '../api/auth'
import { claimLoginStreak, getLoginStreak, type LoginStreakResponse } from '../api/loginProgress'
import { DailyLoginCard } from '../components/DailyLoginCard'
import { DailyLoginXPModal } from '../components/DailyLoginXPModal'
import { useApplicationControls } from '../hooks/useApplicationControls'
import { usePublicSettings } from '../hooks/usePublicSettings'
import { getWallet, getWalletTransactions, type WalletTransaction } from '../api/wallet'

const TIMER_OPTIONS: ReadonlyArray<30 | 60 | 90 | 120> = [30, 60, 90, 120]
const BOT_DIFFICULTY_OPTIONS: ReadonlyArray<BotDifficulty> = ['easy', 'medium', 'hard']
const TOAST_TTL_MS = 4000

function botDifficultyLabel(value: BotDifficulty): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function roomDtoToRoom(dto: RoomDto): Room {
  const max = dto.max_players || 4
  const fillStatus = dto.player_count >= max ? 'Full' : `${dto.player_count} / ${max} players`
  const eloRange = dto.min_elo !== null && dto.max_elo !== null ? `ELO ${dto.min_elo}-${dto.max_elo}` : undefined
  return {
    name: dto.name || (dto.visibility === 'private' ? 'Private room' : 'Public room'),
    code: dto.invite_code,
    players: `${dto.player_count} / ${max}`,
    status: dto.status === 'waiting' ? fillStatus : `Status: ${dto.status}`,
    timer: `${dto.turn_timer_seconds}s`,
    botDifficulty: botDifficultyLabel(dto.bot_difficulty),
    eloRange,
    open: dto.status === 'waiting' && dto.player_count < max,
    filledSeats: Math.min(dto.player_count, max),
    maxSeats: max,
    visibility: dto.visibility,
    gameMode: dto.game_mode,
  }
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.statusCode === 429 && err.retryAfterSeconds) {
      return `${err.message} (retry in ${err.retryAfterSeconds}s)`
    }
    return err.message
  }
  if (err instanceof Error) return err.message
  return fallback
}

export function LobbyPage() {
  const navigate = useNavigate()
  const { token, isAuthenticated } = useAuth()
  const { refresh: refreshActiveRoom } = useActiveRoom()
  const isGuest = decodeJwtClaims(token).isGuest

  const [loginRewards, setLoginRewards] = useState<SkinGrantDto[]>([])
  const [loginXPReward, setLoginXPReward] = useState<LoginStreakResponse | null>(null)
  const [loginStreak, setLoginStreak] = useState<LoginStreakResponse | null>(null)
  const [isLoadingLoginStreak, setIsLoadingLoginStreak] = useState(!isGuest)
  const [isClaimingLoginStreak, setIsClaimingLoginStreak] = useState(false)
  const [loginStreakError, setLoginStreakError] = useState<string | null>(null)
  const [walletBalance, setWalletBalance] = useState<string | null>(null)
  const [walletHistory, setWalletHistory] = useState<WalletTransaction[]>([])
  const [walletPage, setWalletPage] = useState(1)
  const [walletTotal, setWalletTotal] = useState(0)
  const [walletError, setWalletError] = useState('')

  const [rooms, setRooms] = useState<RoomDto[]>([])
  const [isLoadingRooms, setIsLoadingRooms] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [liveGames, setLiveGames] = useState<LiveGameDto[]>([])

  const [visibility, setVisibility] = useState<RoomVisibility>('public')
  const [roomName, setRoomName] = useState('')
  const [timer, setTimer] = useState<30 | 60 | 90 | 120>(60)
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('medium')
  const [limitByRating, setLimitByRating] = useState(false)
  const [minElo, setMinElo] = useState(1000)
  const [maxElo, setMaxElo] = useState(1400)
  const [gameMode, setGameMode] = useState<GameMode>('classic')
  const [maxPlayers, setMaxPlayers] = useState(4)
  const [deckCount, setDeckCount] = useState(1)
  const [scoringMode, setScoringMode] = useState<ScoringMode>('rank_value')
  const [customScores, setCustomScores] = useState<Record<number, number>>({
    2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 10, 12: 10, 13: 10, 14: 20,
  })
  const [teamMode, setTeamMode] = useState<TeamMode>('ffa')
  const [isCreating, setIsCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)

  const [inviteCode, setInviteCode] = useState('')
  const [isJoining, setIsJoining] = useState(false)
  // joinError is reserved for inline form validation in the join modal (e.g. an
  // empty code); server/action failures surface as toasts instead.
  const [joinError, setJoinError] = useState<string | null>(null)
  const [showJoin, setShowJoin] = useState(false)

  const [showPractice, setShowPractice] = useState(false)
  const [practiceTimer, setPracticeTimer] = useState<30 | 60 | 90 | 120>(60)
  const [practiceBotDifficulty, setPracticeBotDifficulty] = useState<BotDifficulty>('medium')
  const [isStartingPractice, setIsStartingPractice] = useState(false)

  const [isQuickPlaying, setIsQuickPlaying] = useState(false)
  const [isRankedQuickPlaying, setIsRankedQuickPlaying] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [myRating, setMyRating] = useState<number | null>(null)
  const applicationControls = useApplicationControls()
  const publicSettings = usePublicSettings()
  useEffect(() => {
    const selected = publicSettings?.default_turn_timer_seconds
    if (selected && TIMER_OPTIONS.includes(selected)) {
      const id = window.setTimeout(() => {
        setTimer(selected)
        setPracticeTimer(selected)
      }, 0)
      return () => window.clearTimeout(id)
    }
  }, [publicSettings?.default_turn_timer_seconds])
  const toastIdRef = useRef(0)
  const loginStreakRequestRef = useRef(0)

  const [refreshNonce, setRefreshNonce] = useState(0)
  const [searchParams, setSearchParams] = useSearchParams()

  // pushToast surfaces a transient notification for any lobby action failure
  // (join, create, practice, quick play). Capped and auto-dismissed.
  const pushToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = ++toastIdRef.current
    setToasts((current) => [{ ...toast, id }, ...current].slice(0, 3))
    window.setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id))
    }, TOAST_TTL_MS)
  }, [])

  useEffect(() => {
    const amount = sessionStorage.getItem('seven_spade_welcome_credited')
    if (!amount) return
    sessionStorage.removeItem('seven_spade_welcome_credited')
    if (BigInt(amount) > 0n) pushToast({ tone: 'success', title: 'Welcome to Seven Spade', body: `You earned ${amount} Spades.` })
  }, [pushToast])

  useEffect(() => {
    if (isGuest || !token) return
    let cancelled = false
    const refresh = () => {
      void getWallet(token)
        .then(async (wallet) => ({ wallet, history: await getWalletTransactions(token, walletPage) }))
        .then(({ wallet, history }) => {
          if (cancelled) return
          setWalletBalance(wallet.balance)
          setWalletHistory(history.transactions)
          setWalletTotal(history.total)
          setWalletError('')
        })
        .catch(() => { if (!cancelled) setWalletError('Wallet temporarily unavailable') })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { cancelled = true; window.removeEventListener('focus', refresh) }
  }, [isGuest, token, walletPage, pushToast])

  const loadLoginStreak = useCallback(async () => {
    if (isGuest) return
    const requestID = ++loginStreakRequestRef.current
    try {
      const progress = await getLoginStreak(token)
      if (requestID !== loginStreakRequestRef.current) return
      setLoginStreak(progress)
      if (progress.spades_balance !== undefined) setWalletBalance(progress.spades_balance)
	  if (!progress.enabled) {
		setLoginRewards([])
		setLoginXPReward(null)
	  }
      setLoginStreakError(null)
    } catch (err) {
      if (requestID !== loginStreakRequestRef.current) return
      setLoginStreakError(getErrorMessage(err, 'Could not load your daily login.'))
    } finally {
      if (requestID === loginStreakRequestRef.current) setIsLoadingLoginStreak(false)
    }
  }, [isGuest, token])

  useEffect(() => {
    if (isGuest) return
	const initialLoad = window.setTimeout(() => void loadLoginStreak(), 0)
    const handleFocus = () => void loadLoginStreak()
    window.addEventListener('focus', handleFocus)
    return () => {
	  window.clearTimeout(initialLoad)
      window.removeEventListener('focus', handleFocus)
    }
  }, [isGuest, loadLoginStreak])

  const handleClaimLoginStreak = async () => {
    setIsClaimingLoginStreak(true)
    try {
      const progress = await claimLoginStreak(token)
      setLoginStreak(progress)
      setLoginStreakError(null)
      if (progress.new_skin_grants.length > 0) {
        setLoginRewards((current) => [...current, ...progress.new_skin_grants])
      }
      if (progress.newly_claimed && (progress.xp_delta > 0 || BigInt(progress.spades_credited ?? '0') > 0n)) {
        setLoginXPReward(progress)
      }
      pushToast({ tone: 'success', title: 'Daily login claimed', body: `Your streak is now ${progress.current_streak} days.` })
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 409 && err.message === 'Daily login is disabled') {
		setLoginStreak((current) => current ? { ...current, enabled: false } : current)
		setLoginRewards([])
		setLoginXPReward(null)
		return
	  }
      pushToast({ tone: 'error', title: 'Could not claim daily login', body: getErrorMessage(err, 'Try again in a moment.') })
    } finally {
      setIsClaimingLoginStreak(false)
    }
  }

  // When a join/create/quick-play is rejected because the player is already in
  // another active game, take them straight to that game instead of showing a
  // dead-end error. Returns true when it handled the error.
  const redirectToActiveRoomOnConflict = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.activeRoom) {
      const room = err.activeRoom
      refreshActiveRoom()
      navigate(room.status === 'in_progress' ? `/game/${room.id}` : `/room/${room.id}`)
      return true
    }
    return false
  }, [navigate, refreshActiveRoom])

  useEffect(() => {
    if (!isAuthenticated) {
      // Preserve an invite across the sign-in redirect so a friend opening
      // /lobby?invite=CODE while logged out still lands on the join dialog.
      const invite = searchParams.get('invite')
      if (invite) {
        try {
          sessionStorage.setItem('seven_spade_pending_invite', invite)
        } catch {
          // Best-effort.
        }
      }
      navigate('/auth', { replace: true })
    }
  }, [isAuthenticated, navigate, searchParams])

  // Tutorial "Start practice" lands here with ?practice=1 and opens the practice modal.
  useEffect(() => {
    if (!isAuthenticated) return
    if (searchParams.get('practice') !== '1') return
    const id = window.setTimeout(() => {
      setShowPractice(true)
      const next = new URLSearchParams(searchParams)
      next.delete('practice')
      setSearchParams(next, { replace: true })
    }, 0)
    return () => window.clearTimeout(id)
  }, [isAuthenticated, searchParams, setSearchParams])

  // An invite link (/lobby?invite=CODE) — or one stashed across the sign-in
  // redirect — prefills the join dialog so a friend can jump straight in.
  // Consumed once so a refresh doesn't reopen it.
  useEffect(() => {
    if (!isAuthenticated) return
    let invite = searchParams.get('invite')
    let fromStash = false
    if (!invite) {
      try {
        invite = sessionStorage.getItem('seven_spade_pending_invite')
        fromStash = invite !== null
      } catch {
        invite = null
      }
    }
    if (!invite) return
    const code = invite
    // Defer the state writes out of the effect body (avoids set-state-in-effect).
    const id = window.setTimeout(() => {
      setInviteCode(code.toUpperCase())
      setShowJoin(true)
      if (fromStash) {
        try {
          sessionStorage.removeItem('seven_spade_pending_invite')
        } catch {
          // Best-effort.
        }
      } else {
        const next = new URLSearchParams(searchParams)
        next.delete('invite')
        setSearchParams(next, { replace: true })
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [isAuthenticated, searchParams, setSearchParams])

  const loadRooms = useCallback(
    (background: boolean) => {
      if (!isAuthenticated) return () => { }
      let cancelled = false
      Promise.resolve()
        .then(() => {
          if (cancelled) return null
          // Background polls refresh silently so the list doesn't flash a
          // "Refreshing…" state or clear a visible error every few seconds.
          if (!background) {
            setIsLoadingRooms(true)
            setListError(null)
          }
          return getRooms(token)
        })
        .then((data) => {
          if (cancelled || data === null) return
          setRooms(data)
          if (background) setListError(null)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          setListError(getErrorMessage(err, 'Failed to load rooms'))
        })
        .finally(() => {
          if (cancelled || background) return
          setIsLoadingRooms(false)
        })
      return () => {
        cancelled = true
      }
    },
    [isAuthenticated, token],
  )

  // Initial load + explicit refreshes (mount, refresh button, after join/create
  // errors) run with the loading indicator shown.
  useEffect(() => loadRooms(false), [loadRooms, refreshNonce])

  useEffect(() => {
    if (!isAuthenticated || isGuest) return
    let cancelled = false
    getMyStats(token)
      .then((stats) => {
        if (!cancelled) setMyRating(stats.rating)
      })
      .catch(() => {
        if (!cancelled) setMyRating(null)
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, isGuest, token])

  // Load in-progress public games to watch, on the same cadence as the room
  // list. Failures are non-fatal: the watch section just stays empty.
  const loadLiveGames = useCallback(() => {
    if (!isAuthenticated) return () => { }
    let cancelled = false
    getLiveGames(token)
      .then((data) => {
        if (!cancelled) setLiveGames(data.games)
      })
      .catch(() => {
        // Non-fatal; leave the watch section empty.
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, token])

  useEffect(() => loadLiveGames(), [loadLiveGames, refreshNonce])

  // Auto-refresh the list so rooms that fill up, start, or get deleted (e.g.
  // when their last player leaves) drop off without a manual refresh.
  useEffect(() => {
    if (!isAuthenticated) return
    let cleanupRooms: (() => void) | undefined
    let cleanupLiveGames: (() => void) | undefined
    const interval = window.setInterval(() => {
      cleanupRooms?.()
      cleanupLiveGames?.()
      cleanupRooms = loadRooms(true)
      cleanupLiveGames = loadLiveGames()
    }, 5000)
    return () => {
      window.clearInterval(interval)
      cleanupRooms?.()
      cleanupLiveGames?.()
    }
  }, [isAuthenticated, loadRooms, loadLiveGames])

  const refreshRooms = useCallback(() => {
    setRefreshNonce((n) => n + 1)
  }, [])

  const handleCreateRoom = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isCreating || applicationControls?.room_creation === false) return
    setIsCreating(true)
    try {
      const created = await postRoom(token, {
        ...(roomName.trim() ? { name: roomName.trim() } : {}),
        visibility,
        turn_timer_seconds: timer,
        bot_difficulty: botDifficulty,
        ...(limitByRating && visibility === 'public' ? { min_elo: minElo, max_elo: maxElo } : {}),
        ...(gameMode === 'custom' ? {
          game_mode: gameMode,
          max_players: maxPlayers,
          deck_count: deckCount,
          scoring_mode: scoringMode,
          team_mode: teamMode,
          ...(scoringMode === 'custom' ? { custom_scores: customScores } : {}),
        } : {}),
      })
      navigate(`/room/${created.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Could not create room', body: getErrorMessage(err, 'Failed to create room') })
    } finally {
      setIsCreating(false)
    }
  }

  const handleJoinByCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const code = inviteCode.trim().toUpperCase()
    if (!code) {
      setJoinError('Enter an invite code')
      return
    }
    setJoinError(null)
    setIsJoining(true)
    try {
      const joined = await postJoinRoom(token, code)
      navigate(`/room/${joined.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Could not join room', body: getErrorMessage(err, 'Failed to join room') })
    } finally {
      setIsJoining(false)
    }
  }

  const handleJoinPublic = async (room: RoomDto) => {
    try {
      const joined = await postJoinRoom(token, room.invite_code)
      navigate(`/room/${joined.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Could not join room', body: getErrorMessage(err, 'Failed to join room') })
    }
  }

  const handleQuickPlay = async () => {
    if (isQuickPlaying || applicationControls?.quick_play === false || applicationControls?.quick_play_casual === false) return
    setIsQuickPlaying(true)
    try {
      const joined = await postQuickPlay(token)
      navigate(`/room/${joined.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Quick Play failed', body: getErrorMessage(err, 'Failed to find a game') })
    } finally {
      setIsQuickPlaying(false)
    }
  }

  const handleRankedQuickPlay = async () => {
    if (isRankedQuickPlaying || applicationControls?.quick_play === false || applicationControls?.quick_play_ranked === false) return
    if (isGuest) {
      pushToast({ tone: 'error', title: 'Ranked Quick Play unavailable', body: 'Sign in to use rating-based matchmaking.' })
      return
    }
    setIsRankedQuickPlaying(true)
    try {
      const joined = await postQuickPlay(token, { ranked: true })
      navigate(`/room/${joined.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Ranked Quick Play failed', body: getErrorMessage(err, 'Failed to find a ranked game') })
    } finally {
      setIsRankedQuickPlaying(false)
    }
  }

  const openCreate = () => {
    setRoomName('')
    setGameMode('classic')
    if (myRating !== null) {
      setMinElo(Math.max(0, myRating - 200))
      setMaxElo(myRating + 200)
    }
    setShowCreate(true)
  }

  const handleStartPractice = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isStartingPractice || applicationControls?.room_creation === false) return
    setIsStartingPractice(true)
    try {
      const created = await postRoom(token, {
        visibility: 'private',
        turn_timer_seconds: practiceTimer,
        bot_difficulty: practiceBotDifficulty,
        practice_mode: true,
      })
      navigate(`/room/${created.id}`)
    } catch (err) {
      if (redirectToActiveRoomOnConflict(err)) return
      pushToast({ tone: 'error', title: 'Could not start practice', body: getErrorMessage(err, 'Failed to start practice') })
    } finally {
      setIsStartingPractice(false)
    }
  }

  const openPractice = () => {
    setShowPractice(true)
  }

  const openJoin = () => {
    setJoinError(null)
    setShowJoin(true)
  }

  const openRoomCount = rooms.filter((room) => room.status === 'waiting' && room.player_count < (room.max_players || 4)).length
  const isConstrainedRoom = (room: RoomDto) => room.min_elo !== null && room.max_elo !== null
  const matchesMyRating = (room: RoomDto) => myRating !== null && room.min_elo !== null && room.max_elo !== null && myRating >= room.min_elo && myRating <= room.max_elo
  const ratingMatchedRooms = rooms.filter((room) => isConstrainedRoom(room) && matchesMyRating(room))
  const openRooms = rooms.filter((room) => !isConstrainedRoom(room))

  return (
    <SceneShell
      title="Game lobby"
      eyebrow="Lobby"
      action={<Badge tone="waiting">{`${openRoomCount} waiting`}</Badge>}
    >
      <div className="grid content-start gap-4">
        {!isGuest && <section className="rounded-spade-lg border border-spade-gold/25 bg-spade-bg/55 p-4" aria-label="Spades wallet">
          <h2 className="text-lg text-spade-gold-light">Spades · {walletBalance === null ? 'Loading…' : BigInt(walletBalance).toLocaleString()}</h2>
          {walletError && <p className="text-sm text-spade-red">{walletError}</p>}
          <details className="mt-2"><summary className="cursor-pointer text-sm text-spade-gray-2">Transaction history</summary>
            {walletHistory.length === 0 ? <p className="mt-2 text-sm text-spade-gray-3">No transactions yet.</p> : <ul className="mt-2 space-y-2">{walletHistory.map((item) => <li key={item.id} className="flex justify-between gap-3 text-sm text-spade-gray-2"><span>{item.reason.replaceAll('_', ' ')} · {item.source} · {new Date(item.created_at).toLocaleDateString()}</span><span>+{BigInt(item.amount).toLocaleString()}</span></li>)}</ul>}
            {walletTotal > walletHistory.length && <div className="mt-3 flex gap-3 text-sm"><button disabled={walletPage === 1} onClick={() => setWalletPage((page) => page - 1)}>Previous</button><span>Page {walletPage}</span><button disabled={walletPage * 20 >= walletTotal} onClick={() => setWalletPage((page) => page + 1)}>Next</button></div>}
          </details>
        </section>}
        {!isGuest ? (
          <DailyLoginCard
            progress={loginStreak}
            loading={isLoadingLoginStreak}
            claiming={isClaimingLoginStreak}
            error={loginStreakError}
            onClaim={() => void handleClaimLoginStreak()}
            onRetry={() => void loadLoginStreak()}
          />
        ) : null}
        {loginStreak?.enabled && loginRewards.length > 0 ? (
          <div className="rounded-spade-lg border border-spade-gold/35 bg-spade-gold/10 p-4" role="status">
            <div className="flex items-start justify-between gap-4">
              <div>
                 <p className="font-mono text-xs uppercase text-spade-gold">New cosmetic unlocked</p>
                 {loginRewards.map((grant) => (
                   <div key={grant.id} className="mt-2">
                     <p className="font-medium text-spade-gold-light">{grant.name}</p>
                      <p className="text-sm text-spade-gray-2">
                        {skinUnlockSourceLabel(grant.source)}.{' '}
                        <Link className="font-medium text-spade-gold-light underline decoration-spade-gold/45 underline-offset-2 hover:text-spade-cream" to="/me?tab=cosmetics">
                          Equip it in Cosmetics
                        </Link>
                        .
                      </p>
                  </div>
                ))}
              </div>
              <button type="button" className="text-sm text-spade-gray-2 hover:text-spade-cream" onClick={() => setLoginRewards([])}>Dismiss</button>
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => void handleQuickPlay()}
            disabled={isQuickPlaying || applicationControls?.quick_play === false || applicationControls?.quick_play_casual === false}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-spade-cream/10 disabled:hover:bg-spade-bg/55"
          >
            <span className="text-lg">⚡</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light group-disabled:text-spade-gray-3">{isQuickPlaying ? 'Finding…' : 'Quick Play'}</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">{applicationControls?.quick_play === false || applicationControls?.quick_play_casual === false ? 'Temporarily unavailable' : 'Find a match instantly'}</p>
          </button>
          <button
            type="button"
            onClick={() => void handleRankedQuickPlay()}
            disabled={isRankedQuickPlaying || isGuest || applicationControls?.quick_play === false || applicationControls?.quick_play_ranked === false}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-spade-cream/10 disabled:hover:bg-spade-bg/55"
          >
            <span className="text-lg">🏆</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light group-disabled:text-spade-gray-3">{isRankedQuickPlaying ? 'Finding…' : 'Ranked'}</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">{applicationControls?.quick_play === false || applicationControls?.quick_play_ranked === false ? 'Ranked matchmaking is temporarily unavailable' : isGuest ? 'Sign in to play ranked' : 'Competitive matchmaking'}</p>
          </button>
          <button
            type="button"
            onClick={openCreate}
            disabled={applicationControls?.room_creation === false}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="text-lg">🃏</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light">Create Room</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">{applicationControls?.room_creation === false ? 'Room creation is temporarily unavailable' : 'Standard rules'}</p>
          </button>
          <button
            type="button"
            onClick={() => { setGameMode('custom'); setShowCreate(true) }}
            disabled={applicationControls?.room_creation === false}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="text-lg">🎲</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light">Custom Game</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">{applicationControls?.room_creation === false ? 'Custom games are unavailable while room creation is disabled' : 'Your own rules'}</p>
          </button>
          <button
            type="button"
            onClick={openPractice}
            disabled={applicationControls?.room_creation === false}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="text-lg">🤖</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light">Practice</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">{applicationControls?.room_creation === false ? 'Practice is unavailable while room creation is disabled' : 'Solo vs bots'}</p>
          </button>
          <button
            type="button"
            onClick={openJoin}
            className="group cursor-pointer rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 p-4 text-left transition hover:border-spade-gold/30 hover:bg-spade-gold/5"
          >
            <span className="text-lg">🔑</span>
            <h4 className="mt-1 text-sm font-medium text-spade-cream group-hover:text-spade-gold-light">Join by Code</h4>
            <p className="mt-0.5 text-[11px] text-spade-gray-3">Enter invite code</p>
          </button>
        </div>

        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-spade-gray-2">Public rooms</h3>
          <button
            type="button"
            onClick={() => refreshRooms()}
            className="font-mono text-xs uppercase tracking-[0.12em] text-spade-gold hover:text-spade-gold-light"
          >
            {isLoadingRooms ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {listError ? (
          <p role="alert" className="text-xs text-spade-red">
            {listError}
          </p>
        ) : null}
        {!isLoadingRooms && rooms.length === 0 && !listError ? (
          <div className="rounded-spade-lg border border-dashed border-spade-cream/15 bg-spade-bg/40 p-10 text-center">
            <p className="text-sm text-spade-gray-2">No public rooms waiting.</p>
            <p className="mt-1 text-xs text-spade-gray-3">{applicationControls?.room_creation === false ? 'Room creation is temporarily unavailable. You can still join existing rooms by code.' : 'Create one to get the table started.'}</p>
            <Button className="mt-4" onClick={openCreate} disabled={applicationControls?.room_creation === false}>Create room</Button>
          </div>
        ) : null}
        {ratingMatchedRooms.length > 0 ? (
          <section className="grid gap-3">
            <h3 className="text-sm font-medium text-spade-gray-2">Rating-matched rooms</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ratingMatchedRooms.map((room) => (
                <RoomCard key={room.id} room={roomDtoToRoom(room)} onJoin={() => void handleJoinPublic(room)} />
              ))}
            </div>
          </section>
        ) : null}
        {openRooms.length > 0 ? (
          <section className="grid gap-3">
            <h3 className="text-sm font-medium text-spade-gray-2">Open rooms</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {openRooms.map((room) => (
                <RoomCard key={room.id} room={roomDtoToRoom(room)} onJoin={() => void handleJoinPublic(room)} />
              ))}
            </div>
          </section>
        ) : null}

        {liveGames.length > 0 ? (
          <div className="mt-4 grid gap-3">
            <h3 className="text-sm font-medium text-spade-gray-2">Watch live</h3>
            {applicationControls?.spectator_access === false ? (
              <p role="status" className="text-sm text-spade-gray-3">Watching live games is temporarily unavailable.</p>
            ) : null}
            <div className="grid gap-2">
              {liveGames.map((live) => (
                <div
                  key={live.room_id}
                  className="flex items-center justify-between gap-3 rounded-spade-lg border border-spade-cream/10 bg-spade-bg/55 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-spade-cream">
                      {live.players.map((p) => p.display_name).join(', ') || 'In progress'}
                    </p>
                    <p className="font-mono text-[11px] text-spade-gray-3">
                      {live.player_count} {live.player_count === 1 ? 'player' : 'players'} · in progress
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    disabled={applicationControls?.spectator_access === false}
                    onClick={() => navigate(`/watch/${live.room_id}`)}
                  >
                    Watch
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {!isGuest ? <FriendsPanel token={token} refreshNonce={refreshNonce} /> : null}
      </div>

      {showCreate ? (
        <Modal
          title={gameMode === 'custom' ? "Create custom game" : "Create room"}
          eyebrow={gameMode === 'custom' ? "Custom game" : "New table"}
          description={gameMode === 'custom' ? "Configure your custom game rules." : "Pick how players join and how long each turn lasts."}
          size="wide"
          onClose={() => setShowCreate(false)}
        >
          <form onSubmit={handleCreateRoom} className={`grid gap-5 ${gameMode === 'custom' ? 'md:grid-cols-2' : ''}`}>
            {applicationControls?.room_creation === false ? <p role="status" className={`text-sm text-spade-gray-2 ${gameMode === 'custom' ? 'md:col-span-2' : ''}`}>Room creation, including custom games, is temporarily unavailable. Your choices are preserved.</p> : null}
            <label className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Room name</span>
              <input
                type="text"
                value={roomName}
                onChange={(event) => setRoomName(event.target.value)}
                maxLength={60}
                placeholder="Leave blank for a default name (Room #…)"
                className="rounded-spade-md border border-spade-cream/15 bg-spade-bg px-3 py-2 text-sm text-spade-cream placeholder:text-spade-gray-3 focus:border-spade-gold focus:outline-none"
              />
            </label>

            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Visibility</span>
              <div role="group" aria-label="Visibility" className="grid grid-cols-2 gap-2">
                {(['public', 'private'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={visibility === value}
                    onClick={() => setVisibility(value)}
                    className={`rounded-spade-md border px-3 py-2 text-sm font-medium capitalize transition ${visibility === value
                        ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                        : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                      }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Turn timer</span>
              <div role="group" aria-label="Turn timer" className="grid grid-cols-4 gap-2">
                {TIMER_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={timer === value}
                    onClick={() => setTimer(value)}
                    className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${timer === value
                        ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                        : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                      }`}
                  >
                    {value}s
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Bot difficulty</span>
              <div role="group" aria-label="Bot difficulty" className="grid grid-cols-3 gap-2">
                {BOT_DIFFICULTY_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={botDifficulty === value}
                    onClick={() => setBotDifficulty(value)}
                    className={`rounded-spade-md border px-2 py-2 text-sm font-medium capitalize transition ${botDifficulty === value
                        ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                        : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                      }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>

            {visibility === 'public' ? (
              <div className={`grid gap-3 rounded-spade-md border border-spade-cream/10 bg-spade-bg/45 p-3 ${gameMode === 'custom' ? 'md:col-span-2' : ''}`}>
                <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-spade-md border px-3 py-2 text-sm font-medium transition ${limitByRating
                    ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                    : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                  }`}>
                  <span>Limit room by rating</span>
                  <input
                    type="checkbox"
                    checked={limitByRating}
                    onChange={(event) => setLimitByRating(event.target.checked)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`grid size-5 shrink-0 place-items-center rounded-spade-sm border transition ${limitByRating
                        ? 'border-spade-gold bg-spade-gold text-spade-bg'
                        : 'border-spade-cream/20 bg-spade-gray-4 text-transparent'
                      }`}
                  >
                    ✓
                  </span>
                </label>
                {limitByRating ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1.5 text-xs font-medium uppercase text-spade-gray-2">
                      Min rating
                      <input
                        type="number"
                        min={0}
                        value={minElo}
                        onChange={(event) => setMinElo(Number(event.target.value))}
                        className="rounded-spade-md border border-spade-gray-4/60 bg-spade-bg px-3 py-2 text-sm text-spade-cream outline-none focus:border-spade-gold focus:ring-2 focus:ring-spade-gold/20"
                      />
                    </label>
                    <label className="grid gap-1.5 text-xs font-medium uppercase text-spade-gray-2">
                      Max rating
                      <input
                        type="number"
                        min={0}
                        value={maxElo}
                        onChange={(event) => setMaxElo(Number(event.target.value))}
                        className="rounded-spade-md border border-spade-gray-4/60 bg-spade-bg px-3 py-2 text-sm text-spade-cream outline-none focus:border-spade-gold focus:ring-2 focus:ring-spade-gold/20"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}

            {gameMode === 'custom' ? (
              <div className="grid gap-3 rounded-spade-md border border-spade-cream/10 bg-spade-bg/45 p-3 md:col-span-2">
                <div className="grid gap-4 md:grid-cols-2">
                  <span className="text-xs font-semibold uppercase text-spade-gold md:col-span-2">Custom game settings</span>
                  <div className="grid gap-2">
                    <span className="text-xs font-medium uppercase text-spade-gray-2">Max players</span>
                    <div role="group" aria-label="Max players" className="grid grid-cols-4 gap-2">
                      {([2, 3, 4, 6] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={maxPlayers === value}
                          onClick={() => { setMaxPlayers(value); if (value !== 4 && value !== 6) setTeamMode('ffa') }}
                          className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${maxPlayers === value
                              ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                              : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                            }`}
                        >
                          {value}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-2">
                    <span className="text-xs font-medium uppercase text-spade-gray-2">Deck</span>
                    <div role="group" aria-label="Deck count" className="grid grid-cols-2 gap-2">
                      {([1, 2] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={deckCount === value}
                          onClick={() => setDeckCount(value)}
                          className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${deckCount === value
                              ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                              : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                            }`}
                        >
                          {value === 1 ? 'Single (52)' : 'Double (104)'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-2 md:col-span-2">
                    <span className="text-xs font-medium uppercase text-spade-gray-2">Scoring</span>
                    <div role="group" aria-label="Scoring mode" className="grid grid-cols-3 gap-2">
                      {(['rank_value', 'flat', 'custom'] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={scoringMode === value}
                          onClick={() => setScoringMode(value)}
                          className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${scoringMode === value
                              ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                              : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                            }`}
                        >
                          {value === 'rank_value' ? 'Classic' : value === 'flat' ? 'Flat (1pt)' : 'Custom'}
                        </button>
                      ))}
                    </div>
                    {scoringMode === 'custom' ? (
                      <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                        {([
                          [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'],
                          [8, '8'], [9, '9'], [10, '10'], [11, 'J'], [12, 'Q'], [13, 'K'], [14, 'A'],
                        ] as [number, string][]).map(([rank, label]) => (
                          <label key={rank} className="grid gap-0.5 text-[10px] font-medium text-spade-gray-2">
                            {label}
                            <input
                              type="number"
                              min={0}
                              max={99}
                              value={customScores[rank] ?? rank}
                              onChange={(e) => setCustomScores((prev) => ({ ...prev, [rank]: Number(e.target.value) }))}
                              className="w-full rounded-spade-md border border-spade-gray-4/60 bg-spade-bg px-2 py-1 text-xs text-spade-cream outline-none focus:border-spade-gold"
                            />
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="grid gap-2">
                    <span className="text-xs font-medium uppercase text-spade-gray-2">Team mode</span>
                    <div role="group" aria-label="Team mode" className="grid grid-cols-2 gap-2">
                      {(['ffa', '2v2'] as const).map((value) => {
                        const disabled = value === '2v2' && maxPlayers !== 4 && maxPlayers !== 6
                        return (
                          <button
                            key={value}
                            type="button"
                            disabled={disabled}
                            aria-pressed={teamMode === value}
                            onClick={() => { if (!disabled) setTeamMode(value) }}
                            className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${disabled
                                ? 'border-spade-cream/10 bg-spade-bg text-spade-gray-3/50 cursor-not-allowed'
                                : teamMode === value
                                  ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                                  : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                              }`}
                          >
                            {value === 'ffa' ? 'Free for All' : '2v2 Teams'}
                            {disabled ? <span className="block text-[9px] text-spade-gray-3/60">(4 players only)</span> : null}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <div className={`flex flex-col-reverse gap-2 sm:flex-row sm:justify-end ${gameMode === 'custom' ? 'md:col-span-2' : ''}`}>
              <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isCreating || applicationControls?.room_creation === false}>
                {isCreating ? 'Creating…' : 'Create'}
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {showJoin ? (
        <Modal
          title="Join by code"
          eyebrow="Private room"
          description="Enter the invite code shared by the host."
          onClose={() => setShowJoin(false)}
        >
          <form onSubmit={handleJoinByCode} className="grid gap-4">
            <label className="grid gap-1.5 text-xs font-medium uppercase text-spade-gray-2">
              Invite code
              <input
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                className="rounded-spade-md border border-spade-gray-4/60 bg-spade-bg px-3 py-3 font-mono text-sm tracking-[0.12em] text-spade-cream outline-none placeholder:text-spade-gray-3/60 focus:border-spade-gold focus:ring-2 focus:ring-spade-gold/20"
                placeholder="XKQP7A"
                maxLength={8}
                autoFocus
              />
            </label>
            {joinError ? (
              <p role="alert" className="text-xs text-spade-red">
                {joinError}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setShowJoin(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isJoining}>
                {isJoining ? 'Joining…' : 'Join with code'}
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {showPractice ? (
        <Modal
          title="Practice mode"
          eyebrow="Solo vs bots"
          description="Play a private game against three bots. Practice games are not saved to history or stats."
          onClose={() => setShowPractice(false)}
        >
          <form onSubmit={handleStartPractice} className="grid gap-5">
            {applicationControls?.room_creation === false ? <p role="status" className="text-sm text-spade-gray-2">Practice is temporarily unavailable because room creation is disabled. Your choices are preserved.</p> : null}
            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Bot difficulty</span>
              <div role="group" aria-label="Practice bot difficulty" className="grid grid-cols-3 gap-2">
                {BOT_DIFFICULTY_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={practiceBotDifficulty === value}
                    onClick={() => setPracticeBotDifficulty(value)}
                    className={`rounded-spade-md border px-2 py-2 text-sm font-medium capitalize transition ${practiceBotDifficulty === value
                        ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                        : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                      }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase text-spade-gray-2">Turn timer</span>
              <div role="group" aria-label="Practice turn timer" className="grid grid-cols-4 gap-2">
                {TIMER_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={practiceTimer === value}
                    onClick={() => setPracticeTimer(value)}
                    className={`rounded-spade-md border px-2 py-2 text-sm font-medium transition ${practiceTimer === value
                        ? 'border-spade-gold bg-spade-gold/15 text-spade-gold-light'
                        : 'border-spade-cream/15 bg-spade-bg text-spade-gray-2 hover:border-spade-cream/30'
                      }`}
                  >
                    {value}s
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setShowPractice(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isStartingPractice || applicationControls?.room_creation === false}>
                {isStartingPractice ? 'Starting…' : 'Start practice'}
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {loginStreak?.enabled && loginXPReward ? <DailyLoginXPModal reward={loginXPReward} onClose={() => setLoginXPReward(null)} /> : null}

      {/* Toasts render in a fixed overlay above modals (z > the modal's z-50)
          so a failure inside an open dialog (e.g. join-by-code) stays visible. */}
      {toasts.length > 0 ? (
        <div role="alert" className="pointer-events-none fixed bottom-4 right-4 z-[60] w-full max-w-sm">
          <ToastStack toasts={toasts} />
        </div>
      ) : null}
    </SceneShell>
  )
}
