import ky from 'ky'
import type { CreateRoomResponse, RoomInfoResponse, UserPublic } from './types'

const api = ky.create({
  timeout: 15_000,
  retry: 0,
})

const USER_STORAGE_KEY = 'ibr_user_profile'
const HOST_TOKENS_STORAGE_KEY = 'ibr_host_tokens'

export async function createUser(nickname: string, avatarFile: File | null): Promise<UserPublic> {
  const formData = new FormData()
  formData.append('nickname', nickname.trim())
  if (avatarFile) {
    formData.append('avatar', avatarFile)
  }
  return api.post('/api/users', { body: formData }).json<UserPublic>()
}

export async function getUser(userId: string): Promise<UserPublic> {
  return api.get(`/api/users/${encodeURIComponent(userId)}`).json<UserPublic>()
}

export async function getUserByLink(userLink: string): Promise<UserPublic> {
  const normalized = userLink.startsWith('/') ? userLink : `/${userLink}`
  return api.get(normalized).json<UserPublic>()
}

export async function createRoom(hostId: string, title?: string): Promise<CreateRoomResponse> {
  return api
    .post('/api/rooms', {
      json: {
        host_id: hostId,
        title: title?.trim() || null,
      },
    })
    .json<CreateRoomResponse>()
}

export async function getRoomInfo(roomId: string): Promise<RoomInfoResponse> {
  return api.get(`/api/rooms/${encodeURIComponent(roomId)}`).json<RoomInfoResponse>()
}

export function buildWsUrl(roomId: string, userId: string, hostToken?: string | null): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const params = new URLSearchParams({ user_id: userId })
  if (hostToken) {
    params.set('host_token', hostToken)
  }
  return `${protocol}//${window.location.host}/ws/${encodeURIComponent(roomId)}?${params.toString()}`
}

export function loadStoredUser(): UserPublic | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as UserPublic
    if (parsed && typeof parsed.user_id === 'string' && typeof parsed.nickname === 'string') {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

export function saveStoredUser(user: UserPublic): void {
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user))
}

export function clearStoredUser(): void {
  localStorage.removeItem(USER_STORAGE_KEY)
  localStorage.removeItem(HOST_TOKENS_STORAGE_KEY)
}

export function saveHostToken(roomId: string, token: string): void {
  try {
    const raw = localStorage.getItem(HOST_TOKENS_STORAGE_KEY)
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    map[roomId] = token
    localStorage.setItem(HOST_TOKENS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage errors
  }
}

export function getHostToken(roomId: string): string | null {
  try {
    const raw = localStorage.getItem(HOST_TOKENS_STORAGE_KEY)
    if (!raw) return null
    const map = JSON.parse(raw) as Record<string, string>
    return map[roomId] ?? null
  } catch {
    return null
  }
}
