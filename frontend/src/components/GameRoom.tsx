import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { buildWsUrl, getHostToken, getUserByLink } from '../api'
import type {
  PredictEventPayload,
  RoomPlayerState,
  RoomStatus,
  UserPublic,
  WSIncomingMessage,
} from '../types'
import { Avatar } from './Avatar'
import { DrawingBoard } from './DrawingBoard'

interface GameRoomProps {
  roomId: string
  currentUser: UserPublic
  onLeave: () => void
}

interface RoundBanner {
  kind: 'won' | 'ended'
  roundNumber: number
  secretWord: string
  winnerId?: string
}

const PING_INTERVAL_MS = 4000

export function GameRoom({ roomId, currentUser, onLeave }: GameRoomProps) {
  const [connectionState, setConnectionState] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [roomTitle, setRoomTitle] = useState<string | null>(null)
  const [status, setStatus] = useState<RoomStatus>('waiting')
  const [hostId, setHostId] = useState<string>('')
  const [isHost, setIsHost] = useState(false)
  const [currentRound, setCurrentRound] = useState(0)
  const [wordLength, setWordLength] = useState<number | null>(null)
  const [hostSecretWord, setHostSecretWord] = useState<string | null>(null)
  const [secretWordInput, setSecretWordInput] = useState('')

  const [players, setPlayers] = useState<RoomPlayerState[]>([])
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([])
  const [onlineCount, setOnlineCount] = useState<number>(0)
  const [userCache, setUserCache] = useState<Record<string, UserPublic>>({
    [currentUser.user_id]: currentUser,
  })

  const [remoteSvg, setRemoteSvg] = useState<string | null>(null)
  const [canvasResetKey, setCanvasResetKey] = useState(0)
  const [guesses, setGuesses] = useState<PredictEventPayload[]>([])
  const [predictionInput, setPredictionInput] = useState('')
  const [banner, setBanner] = useState<RoundBanner | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const wsRef = useRef<WebSocket | null>(null)
  const fetchedUsersRef = useRef<Set<string>>(new Set([currentUser.user_id]))
  const feedEndRef = useRef<HTMLDivElement | null>(null)

  const ensureUsersLoaded = useCallback((links: string[]) => {
    for (const link of links) {
      const uid = link.split('/').filter(Boolean).pop()
      if (!uid || fetchedUsersRef.current.has(uid)) continue
      fetchedUsersRef.current.add(uid)
      getUserByLink(link)
        .then((profile) => {
          setUserCache((prev) => ({ ...prev, [profile.user_id]: profile }))
        })
        .catch(() => {
          fetchedUsersRef.current.delete(uid)
        })
    }
  }, [])

  const sendEvent = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, payload }))
    }
  }, [])

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [guesses.length])

  useEffect(() => {
    const hostToken = getHostToken(roomId)
    let cancelled = false
    let reconnectTimer: number | undefined
    let pingTimer: number | undefined

    const connect = () => {
      if (cancelled) return
      setConnectionState('connecting')
      const ws = new WebSocket(buildWsUrl(roomId, currentUser.user_id, hostToken))
      wsRef.current = ws

      ws.onopen = () => {
        if (cancelled) return
        setConnectionState('open')
        setErrorMsg(null)
        ws.send(JSON.stringify({ type: 'ping', payload: {} }))
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', payload: {} }))
          }
        }, PING_INTERVAL_MS)
      }

      ws.onmessage = (event: MessageEvent<string>) => {
        let msg: WSIncomingMessage
        try {
          msg = JSON.parse(event.data) as WSIncomingMessage
        } catch {
          return
        }

        switch (msg.type) {
          case 'room_state': {
            const p = msg.payload
            setRoomTitle(p.title)
            setStatus(p.status)
            setHostId(p.host_id)
            setIsHost(p.is_host)
            setCurrentRound(p.current_round)
            setWordLength(p.word_length)
            setHostSecretWord(p.secret_word)
            setPlayers(p.players)
            setOnlineUserIds(p.online_user_ids)
            setOnlineCount(p.online_user_ids.length)
            setRemoteSvg(p.current_svg)
            ensureUsersLoaded(p.players.map((pl) => pl.user_link))
            break
          }
          case 'pong': {
            const p = msg.payload
            setOnlineCount(p.players_count)
            setOnlineUserIds(p.player_ids)
            ensureUsersLoaded(p.player_links)
            setPlayers((prev) => {
              const map = new Map(prev.map((item) => [item.user_id, item]))
              for (let i = 0; i < p.player_ids.length; i += 1) {
                const uid = p.player_ids[i]
                const link = p.player_links[i] ?? `/api/users/${uid}`
                if (!map.has(uid)) {
                  map.set(uid, { user_id: uid, score: 0, online: true, user_link: link })
                }
              }
              return Array.from(map.values()).map((item) => ({
                ...item,
                online: p.player_ids.includes(item.user_id),
              }))
            })
            break
          }
          case 'player_joined': {
            const p = msg.payload
            setOnlineCount(p.players_count)
            setOnlineUserIds((prev) => (prev.includes(p.user_id) ? prev : [...prev, p.user_id]))
            ensureUsersLoaded([p.user_link])
            setPlayers((prev) => {
              const exists = prev.some((pl) => pl.user_id === p.user_id)
              if (exists) {
                return prev.map((pl) => (pl.user_id === p.user_id ? { ...pl, online: true } : pl))
              }
              return [...prev, { user_id: p.user_id, score: 0, online: true, user_link: p.user_link }]
            })
            break
          }
          case 'player_left': {
            const p = msg.payload
            setOnlineCount(p.players_count)
            setOnlineUserIds((prev) => prev.filter((id) => id !== p.user_id))
            setPlayers((prev) =>
              prev.map((pl) => (pl.user_id === p.user_id ? { ...pl, online: false } : pl)),
            )
            break
          }
          case 'draw': {
            setRemoteSvg(msg.payload.svg)
            break
          }
          case 'clear_canvas': {
            setRemoteSvg(null)
            setCanvasResetKey((k) => k + 1)
            break
          }
          case 'round_started': {
            setStatus('playing')
            setCurrentRound(msg.payload.round_number)
            setWordLength(msg.payload.word_length)
            setRemoteSvg(null)
            setCanvasResetKey((k) => k + 1)
            setBanner(null)
            break
          }
          case 'round_won': {
            const p = msg.payload
            setStatus('waiting')
            setWordLength(null)
            setHostSecretWord(null)
            setBanner({
              kind: 'won',
              roundNumber: p.round_number,
              secretWord: p.secret_word,
              winnerId: p.winner_id,
            })
            setPlayers((prev) =>
              prev.map((pl) => ({
                ...pl,
                score: p.scores[pl.user_id] ?? pl.score,
              })),
            )
            break
          }
          case 'round_ended': {
            const p = msg.payload
            setStatus('waiting')
            setWordLength(null)
            setHostSecretWord(null)
            setBanner({
              kind: 'ended',
              roundNumber: p.round_number,
              secretWord: p.secret_word,
            })
            setPlayers((prev) =>
              prev.map((pl) => ({
                ...pl,
                score: p.scores[pl.user_id] ?? pl.score,
              })),
            )
            break
          }
          case 'predict': {
            const pred = msg.payload
            ensureUsersLoaded([`/api/users/${pred.user_id}`])
            setGuesses((prev) => [...prev.slice(-199), pred])
            break
          }
          case 'error': {
            setErrorMsg(msg.payload.message)
            break
          }
        }
      }

      ws.onclose = (ev) => {
        if (pingTimer !== undefined) {
          window.clearInterval(pingTimer)
          pingTimer = undefined
        }
        if (cancelled) return
        setConnectionState('closed')
        // Do not auto-reconnect if room or user is missing
        if (ev.code === 4404 || ev.code === 4401) {
          return
        }
        reconnectTimer = window.setTimeout(connect, 2000)
      }
    }

    connect()

    return () => {
      cancelled = true
      if (pingTimer !== undefined) window.clearInterval(pingTimer)
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      wsRef.current?.close()
      wsRef.current = null
    }
  }, [roomId, currentUser.user_id, ensureUsersLoaded])

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setErrorMsg(`Скопируйте вручную: ${inviteUrl}`)
    }
  }

  const handleStartRound = (e: FormEvent) => {
    e.preventDefault()
    const word = secretWordInput.trim()
    if (!word) return
    setHostSecretWord(word)
    sendEvent('start_round', { secret_word: word })
    setSecretWordInput('')
  }

  const handleEndRound = () => {
    sendEvent('end_round', {})
  }

  const handleDraw = useCallback(
    (svg: string) => {
      sendEvent('draw', { svg })
    },
    [sendEvent],
  )

  const handleClearCanvas = useCallback(() => {
    sendEvent('clear_canvas', {})
  }, [sendEvent])

  const handlePredictSubmit = (e: FormEvent) => {
    e.preventDefault()
    const text = predictionInput.trim()
    if (!text) return
    sendEvent('predict', { prediction: text })
    setPredictionInput('')
  }

  const sortedPlayers = [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.online !== b.online) return a.online ? -1 : 1
    return 0
  })

  const getDisplayName = (uid: string): string => userCache[uid]?.nickname ?? `Игрок ${uid.slice(0, 6)}`
  const getAvatarUrl = (uid: string): string | null => userCache[uid]?.avatar_url ?? null

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connectionState === 'open'
                  ? 'bg-emerald-400'
                  : connectionState === 'connecting'
                    ? 'animate-pulse bg-amber-400'
                    : 'bg-rose-500'
              }`}
              title={`WebSocket: ${connectionState}`}
            />
            <div>
              <h1 className="text-lg font-bold text-white">{roomTitle || 'Игровая комната'}</h1>
              <p className="font-mono text-xs text-slate-400">UUID: {roomId}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200">
              Онлайн: {onlineCount}
            </span>
            <span className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-indigo-300">
              Раунд #{currentRound}
            </span>
            <button
              type="button"
              onClick={handleCopyInvite}
              className="cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
            >
              {copied ? 'Ссылка скопирована!' : 'Скопировать приглашение'}
            </button>
            <button
              type="button"
              onClick={onLeave}
              className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-700"
            >
              Выйти
            </button>
          </div>
        </div>
      </header>

      {errorMsg && (
        <div className="mx-auto mt-3 flex w-full max-w-7xl items-center justify-between rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="ml-4 cursor-pointer text-xs font-semibold text-rose-300 hover:text-white"
          >
            Закрыть
          </button>
        </div>
      )}

      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* Left: Players */}
        <aside className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wide text-slate-300 uppercase">Игроки</h2>
            <span className="text-xs text-slate-400">
              {onlineUserIds.length} в сети
            </span>
          </div>

          <ul className="space-y-2 overflow-y-auto">
            {sortedPlayers.map((pl) => {
              const name = getDisplayName(pl.user_id)
              const isRoomHost = pl.user_id === hostId
              const isMe = pl.user_id === currentUser.user_id
              return (
                <li
                  key={pl.user_id}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                    isMe
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative">
                      <Avatar nickname={name} avatarUrl={getAvatarUrl(pl.user_id)} size="sm" />
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900 ${
                          pl.online ? 'bg-emerald-400' : 'bg-slate-600'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">
                        {name} {isMe ? '(вы)' : ''}
                      </p>
                      {isRoomHost && (
                        <span className="inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                          Хост
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-emerald-300">
                    {pl.score}
                  </span>
                </li>
              )
            })}
          </ul>
        </aside>

        {/* Center: Status + Drawing Board */}
        <section className="flex flex-col gap-3 lg:col-span-6">
          {banner && (
            <div
              className={`rounded-xl border px-4 py-3 text-sm ${
                banner.kind === 'won'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
              }`}
            >
              {banner.kind === 'won' && banner.winnerId ? (
                <>
                  <strong>{getDisplayName(banner.winnerId)}</strong> угадал(а) слово{' '}
                  <strong className="underline">«{banner.secretWord}»</strong> и получил(а) +10 очков!
                </>
              ) : (
                <>
                  Раунд #{banner.roundNumber} завершён хостом. Загаданное слово:{' '}
                  <strong className="underline">«{banner.secretWord}»</strong>.
                </>
              )}
            </div>
          )}

          {isHost ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
              {status === 'playing' ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-xs text-slate-400">Загаданное слово:</span>
                    <p className="text-lg font-extrabold text-emerald-400">
                      {hostSecretWord ?? '•••'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleEndRound}
                    className="cursor-pointer rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-500"
                  >
                    Завершить раунд
                  </button>
                </div>
              ) : (
                <form onSubmit={handleStartRound} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    maxLength={100}
                    value={secretWordInput}
                    onChange={(e) => setSecretWordInput(e.target.value)}
                    placeholder="Введите слово, которое будете рисовать..."
                    className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={connectionState !== 'open' || !secretWordInput.trim()}
                    className="cursor-pointer rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Начать раунд
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-3 text-sm">
              {status === 'playing' ? (
                <>
                  <span className="font-semibold text-emerald-300">Идёт раунд #{currentRound}</span>
                  <span className="text-slate-300">
                    Длина слова: <strong>{wordLength ?? '?'}</strong> букв
                  </span>
                </>
              ) : (
                <span className="text-slate-400">Ожидание, пока хост загадает слово и начнёт раунд...</span>
              )}
            </div>
          )}

          <DrawingBoard
            key={canvasResetKey}
            isHost={isHost}
            remoteSvg={remoteSvg}
            disabled={connectionState !== 'open'}
            onDraw={handleDraw}
            onClear={handleClearCanvas}
          />
        </section>

        {/* Right: Predictions Feed */}
        <section className="flex h-[540px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-3 lg:h-auto lg:max-h-[calc(100vh-110px)]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wide text-slate-300 uppercase">Догадки</h2>
            <span className="text-xs text-slate-500">Без лимита</span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-1">
            {guesses.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Здесь будут появляться предположения всех игроков.
              </p>
            ) : (
              guesses.map((g, idx) => {
                const author = getDisplayName(g.user_id)
                return (
                  <div
                    key={`${g.timestamp}-${idx}`}
                    className={`flex items-start gap-2.5 rounded-xl border p-2.5 ${
                      g.is_correct
                        ? 'border-emerald-500/60 bg-emerald-500/15'
                        : 'border-slate-800 bg-slate-950/70'
                    }`}
                  >
                    <Avatar nickname={author} avatarUrl={getAvatarUrl(g.user_id)} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-slate-400">{author}</p>
                      <p
                        className={`break-words text-sm ${
                          g.is_correct ? 'font-bold text-emerald-300' : 'text-slate-100'
                        }`}
                      >
                        {g.prediction} {g.is_correct ? '✓' : ''}
                      </p>
                    </div>
                  </div>
                )
              })
            )}
            <div ref={feedEndRef} />
          </div>

          <form onSubmit={handlePredictSubmit} className="mt-3 flex gap-2">
            <input
              type="text"
              maxLength={200}
              value={predictionInput}
              onChange={(e) => setPredictionInput(e.target.value)}
              disabled={isHost || connectionState !== 'open'}
              placeholder={isHost ? 'Хост рисует...' : 'Ваша догадка...'}
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isHost || connectionState !== 'open' || !predictionInput.trim()}
              className="cursor-pointer rounded-xl bg-indigo-600 px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              OK
            </button>
          </form>
        </section>
      </main>
    </div>
  )
}
