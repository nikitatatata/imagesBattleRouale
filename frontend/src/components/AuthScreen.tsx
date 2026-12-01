import { useEffect, useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { createUser } from '../api'
import type { UserPublic } from '../types'

interface AuthScreenProps {
  onAuthenticated: (user: UserPublic) => void
  pendingRoomId: string | null
}

const MAX_AVATAR_SIZE = 5 * 1024 * 1024

export function AuthScreen({ onAuthenticated, pendingRoomId }: AuthScreenProps) {
  const [nickname, setNickname] = useState('')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const previewUrl = useMemo(() => (avatarFile ? URL.createObjectURL(avatarFile) : null), [avatarFile])

  useEffect(() => {
    if (!previewUrl) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setError(null)
    const file = e.target.files?.[0] ?? null
    if (!file) {
      setAvatarFile(null)
      return
    }
    if (file.size > MAX_AVATAR_SIZE) {
      setError('Размер аватара не должен превышать 5 МБ')
      return
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Поддерживаются только PNG, JPEG и WebP')
      return
    }
    setAvatarFile(file)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = nickname.trim()
    if (!clean) {
      setError('Введите никнейм')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const user = await createUser(clean, avatarFile)
      onAuthenticated(user)
    } catch (err) {
      console.error(err)
      setError('Не удалось создать профиль. Проверьте формат картинки и соединение с сервером.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl backdrop-blur">
        <div className="mb-6 text-center">
          <span className="inline-block rounded-full bg-indigo-500/15 px-3 py-1 text-xs font-semibold tracking-wide text-indigo-300 uppercase">
            SVG Battle Royale
          </span>
          <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-white">
            Добро пожаловать
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Укажите никнейм и при желании добавьте аватар.
            {pendingRoomId ? ' После входа вы сразу попадёте в приглашённую комнату.' : ''}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="nickname" className="mb-1.5 block text-sm font-medium text-slate-300">
              Никнейм
            </label>
            <input
              id="nickname"
              type="text"
              maxLength={32}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Например, Художник42"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white placeholder-slate-500 transition outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30"
              autoFocus
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">
              Аватар профиля (опционально)
            </label>
            <div className="flex items-center gap-4">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Предпросмотр аватара"
                  className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-indigo-500"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-dashed border-slate-700 bg-slate-950 text-xs text-slate-500">
                  Нет фото
                </div>
              )}

              <div className="flex flex-1 flex-col gap-2">
                <label className="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-center text-sm font-medium text-slate-200 transition hover:bg-slate-700">
                  {avatarFile ? 'Выбрать другое фото' : 'Загрузить PNG / JPEG / WebP'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {avatarFile && (
                  <button
                    type="button"
                    onClick={() => setAvatarFile(null)}
                    className="text-left text-xs text-rose-400 hover:text-rose-300"
                  >
                    Убрать аватар
                  </button>
                )}
              </div>
            </div>
          </div>

          <p className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-400">
            Ник и аватар закрепляются за профилем и не меняются во время игры. Чтобы сменить их,
            позже можно создать новый профиль.
          </p>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full cursor-pointer rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Создаём профиль...' : 'Войти в игру'}
          </button>
        </form>
      </div>
    </div>
  )
}
