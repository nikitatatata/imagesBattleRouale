export type RoomStatus = 'waiting' | 'playing' | 'finished'

export interface UserPublic {
  user_id: string
  nickname: string
  avatar_url: string | null
}

export interface CreateRoomResponse {
  room_id: string
  host_id: string
  host_token: string
  title: string | null
}

export interface RoomInfoResponse {
  room_id: string
  title: string | null
  host_id: string
  status: RoomStatus
  current_round: number
  players_count: number
  online_count: number
}

export interface RoomPlayerState {
  user_id: string
  score: number
  online: boolean
  user_link: string
}

export interface RoomStatePayload {
  room_id: string
  title: string | null
  status: RoomStatus
  host_id: string
  is_host: boolean
  current_round: number
  word_length: number | null
  secret_word: string | null
  players: RoomPlayerState[]
  online_user_ids: string[]
  current_svg: string | null
}

export interface PongPayload {
  players_count: number
  player_ids: string[]
  player_links: string[]
}

export interface PlayerJoinedPayload {
  user_id: string
  user_link: string
  players_count: number
}

export interface PlayerLeftPayload {
  user_id: string
  players_count: number
}

export interface DrawEventPayload {
  svg: string
}

export interface PredictEventPayload {
  user_id: string
  prediction: string
  is_correct: boolean
  timestamp: string
}

export interface RoundStartedPayload {
  round_number: number
  word_length: number
}

export interface RoundWonPayload {
  round_number: number
  winner_id: string
  secret_word: string
  scores: Record<string, number>
}

export interface RoundEndedPayload {
  round_number: number
  secret_word: string
  scores: Record<string, number>
}

export interface ErrorPayload {
  code: string
  message: string
}

export type WSIncomingMessage =
  | { type: 'room_state'; payload: RoomStatePayload }
  | { type: 'pong'; payload: PongPayload }
  | { type: 'player_joined'; payload: PlayerJoinedPayload }
  | { type: 'player_left'; payload: PlayerLeftPayload }
  | { type: 'draw'; payload: DrawEventPayload }
  | { type: 'clear_canvas'; payload: Record<string, never> }
  | { type: 'predict'; payload: PredictEventPayload }
  | { type: 'round_started'; payload: RoundStartedPayload }
  | { type: 'round_won'; payload: RoundWonPayload }
  | { type: 'round_ended'; payload: RoundEndedPayload }
  | { type: 'error'; payload: ErrorPayload }
