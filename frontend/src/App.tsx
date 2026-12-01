import { useEffect, useState } from 'react'
import { clearStoredUser, getUser, loadStoredUser, saveStoredUser } from './api'
import { AuthScreen } from './components/AuthScreen'
import { GameRoom } from './components/GameRoom'
import { LobbyScreen } from './components/LobbyScreen'
import type { UserPublic } from './types'

function readRoomFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search)
  const room = params.get('room')
  return room && room.trim() ? room.trim() : null
}

function setRoomInUrl(roomId: string | null): void {
  const url = new URL(window.location.href)
  if (roomId) {
    url.searchParams.set('room', roomId)
  } else {
    url.searchParams.delete('room')
  }
  window.history.replaceState({}, '', url.toString())
}

export function App() {
  const [user, setUser] = useState<UserPublic | null>(() => loadStoredUser())
  const [activeRoomId, setActiveRoomId] = useState<string | null>(() => readRoomFromUrl())

  // Validate stored user still exists on backend
  useEffect(() => {
    if (!user) return
    let cancelled = false
    getUser(user.user_id)
      .then((fresh) => {
        if (!cancelled) {
          saveStoredUser(fresh)
          setUser(fresh)
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearStoredUser()
          setUser(null)
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleAuthenticated = (newUser: UserPublic) => {
    saveStoredUser(newUser)
    setUser(newUser)
  }

  const handleSwitchProfile = () => {
    clearStoredUser()
    setUser(null)
    setActiveRoomId(null)
    setRoomInUrl(null)
  }

  const handleEnterRoom = (roomId: string) => {
    setActiveRoomId(roomId)
    setRoomInUrl(roomId)
  }

  const handleLeaveRoom = () => {
    setActiveRoomId(null)
    setRoomInUrl(null)
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} pendingRoomId={activeRoomId} />
  }

  if (activeRoomId) {
    return <GameRoom roomId={activeRoomId} currentUser={user} onLeave={handleLeaveRoom} />
  }

  return (
    <LobbyScreen
      user={user}
      onEnterRoom={handleEnterRoom}
      onSwitchProfile={handleSwitchProfile}
    />
  )
}
export default App
