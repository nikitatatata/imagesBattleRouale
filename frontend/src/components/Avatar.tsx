import { useState } from 'react'

interface AvatarProps {
  nickname: string
  avatarUrl: string | null
  size?: 'sm' | 'md' | 'lg'
}

const SIZE_CLASSES = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-16 w-16 text-xl',
} as const

const BG_PALETTE = [
  'bg-indigo-600',
  'bg-emerald-600',
  'bg-rose-600',
  'bg-amber-600',
  'bg-cyan-600',
  'bg-violet-600',
] as const

function colorForName(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0
  }
  return BG_PALETTE[Math.abs(hash) % BG_PALETTE.length]
}

export function Avatar({ nickname, avatarUrl, size = 'md' }: AvatarProps) {
  const [imgError, setImgError] = useState(false)
  const initials = (nickname.trim().slice(0, 2) || '?').toUpperCase()
  const sizeCls = SIZE_CLASSES[size]

  if (avatarUrl && !imgError) {
    return (
      <img
        src={avatarUrl}
        alt={nickname}
        onError={() => setImgError(true)}
        className={`${sizeCls} shrink-0 rounded-full object-cover ring-2 ring-slate-700`}
      />
    )
  }

  return (
    <div
      className={`${sizeCls} ${colorForName(nickname)} flex shrink-0 items-center justify-center rounded-full font-bold text-white ring-2 ring-slate-700 select-none`}
      title={nickname}
    >
      {initials}
    </div>
  )
}
