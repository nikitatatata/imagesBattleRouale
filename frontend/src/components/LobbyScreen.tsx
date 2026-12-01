import { useState } from 'react'
import type { FormEvent } from 'react'
import { createRoom, getRoomInfo, saveHostToken } from '../api'
import type { UserPublic } from '../types'
import { Avatar } from './Avatar'

interface LobbyScreenProps {
  user: UserPublic
  onEnterRoom: (roomId: string) => void
  onSwitchProfile: () => void
}

function extractRoomId(raw: string): string {
  const trimmed = raw.trim()
  try {
    const url = new URL(trimmed)
    const fromParam = url.searchParams.get('room')
    if (fromParam) return fromParam.trim()
  } catch {
    // not a URL, treat as raw room UUID
  }
  return trimmed
}

export function LobbyScreen({ user, onEnterRoom, onSwitchProfile }: LobbyScreenProps) {
  const [roomTitle, setRoomTitle] = useState('')
  const [joinInput, setJoinInput] = useState('')
  const [creating, setCreating] = useState(false)
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleCreateRoom = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setCreating(true)
    try {
      const created = await createRoom(user.user_id, roomTitle)
      saveHostToken(created.room_id, created.host_token)
      onEnterRoom(created.room_id)
    } catch (err) {
      console.error(err)
      setError('Не удалось создать комнату. Возможно, сервер перезапущен или профиль устарел.')
    } finally {
      setCreating(false)
    }
  }

  const handleJoinRoom = async (e: FormEvent) => {
    e.preventDefault()
    const roomId = extractRoomId(joinInput)
    if (!roomId) {
      setError('Введите UUID комнаты или ссылку-приглашение')
      return
    }
    setError(null)
    setJoining(true)
    try {
      await getRoomInfo(roomId)
      onEnterRoom(roomId)
    } catch (err) {
      console.error(err)
      setError('Комната не найдена. Проверьте правильность UUID.')
    } finally {
      setJoining(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 px-4 py-10">
      <div className="mx-auto max-w-4xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
          <div className="flex items-center gap-4">
            <Avatar nickname={user.nickname} avatarUrl={user.avatar_url} size="lg" />
            <div>
              <p className="text-xs font-medium tracking-wider text-indigo-400 uppercase">Ваш профиль</p>
              <h2 className="text-xl font-bold text-white">{user.nickname}</h2>
              <p className="font-mono text-xs text-slate-500">ID: {user.user_id}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSwitchProfile}
            className="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700"
          >
            Создать новый профиль
          </button>
        </header>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <form
            onSubmit={handleCreateRoom}
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl"
          >
            <div>
              <span className="inline-block rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                Режим Хоста
              </span>
              <h3 className="mt-3 text-2xl font-bold text-white">Создать комнату</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Вы станете хостом: сможете загадывать слова и рисовать их в реальном времени в SVG.
              </p>

              <div className="mt-5">
                <label htmlFor="room-title" className="mb-1.5 block text-sm font-medium text-slate-300">
                  Название комнаты (опционально)
                </label>
                <input
                  id="room-title"
                  type="text"
                  maxLength={100}
                  value={roomTitle}
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="Вечерняя битва рисунков"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white placeholder-slate-500 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="mt-6 w-full cursor-pointer rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? 'Создаём комнату...' : 'Создать и войти'}
            </button>
          </form>

          <form
            onSubmit={handleJoinRoom}
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl"
          >
            <div>
              <span className="inline-block rounded-lg bg-indigo-500/15 px-2.5 py-1 text-xs font-semibold text-indigo-300">
                Режим Игрока
              </span>
              <h3 className="mt-3 text-2xl font-bold text-white">Войти в комнату</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Вставьте UUID комнаты от хоста или полную ссылку-приглашение, чтобы начать угадывать.
              </p>

              <div className="mt-5">
                <label htmlFor="room-id" className="mb-1.5 block text-sm font-medium text-slate-300">
                  UUID комнаты или ссылка
                </label>
                <input
                  id="room-id"
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-sm text-white placeholder-slate-500 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={joining}
              className="mt-6 w-full cursor-pointer rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {joining ? 'Проверяем комнату...' : 'Присоединиться'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
