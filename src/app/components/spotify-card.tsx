import {useEffect, useState} from 'react'
import type {NowPlayingTrack} from '../../spotify/spotify.server.js'

/** Nama yang tampil di label "… is listening". */
export const LISTENER_NAME = 'Mutho'

/** Equalizer 4 batang. Bergerak kalau `live`, diam kalau tidak. Warnanya mengikuti warna teks induk. */
export function EqBars({live}: {live: boolean}) {
  return (
    <span className="eq-bars" data-live={live ? 'true' : 'false'} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

/** playing = sedang diputar · paused = di-pause (progress berhenti) · last = tidak ada sesi, ini lagu terakhir didengar */
type Mode = 'playing' | 'paused' | 'last'

const modeOf = (t: NowPlayingTrack): Mode => (t.is_playing ? 'playing' : t.progress_ms != null ? 'paused' : 'last')

function ytMusicSearchUrl(track: NowPlayingTrack): string {
  const q =
    track.artist && track.artist.toLowerCase() !== 'youtube music'
      ? `${track.song} ${track.artist}`
      : track.song
  return `https://music.youtube.com/search?q=${encodeURIComponent(q)}`
}

function timeAgo(ts: number, now: number): string {
  const m = Math.max(0, Math.round((now - ts) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

/** Full card with album art, progress bar, and elapsed/total time — used in sidebars. */
export function SpotifyCard({spotify, className = ''}: {spotify: NowPlayingTrack; className?: string}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])

  const mode = modeOf(spotify)
  const {start, end} = spotify.timestamps
  const hasBar =
    mode === 'playing' ? start > 0 && end > start : mode === 'paused' && (spotify.duration_ms ?? 0) > 0

  // Saat di-pause, pakai posisi yang dibekukan (bukan jam lokal) supaya bar tidak terus berjalan.
  const total = mode === 'paused' ? Math.max(spotify.duration_ms ?? 1, 1) : Math.max(end - start, 1)
  const elapsed =
    mode === 'paused' ? Math.min(spotify.progress_ms ?? 0, total) : Math.min(Math.max(now - start, 0), total)
  const progress = (elapsed / total) * 100
  const format = (ms: number) => {
    const s = Math.floor(ms / 1000)
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }

  const live = mode === 'playing'
  const label =
    mode === 'playing'
      ? `${LISTENER_NAME} is listening`
      : mode === 'paused'
        ? 'Paused'
        : `Last listened${spotify.last_played_at ? ` · ${timeAgo(spotify.last_played_at, now)}` : ''}`

  return (
    <a
      href={ytMusicSearchUrl(spotify)}
      target="_blank"
      rel="noopener noreferrer"
      className={`flex items-center gap-3 rounded-xl border bg-[var(--n-111111)] p-3 transition-colors hover:bg-[var(--n-161616)] ${
        live ? 'border-[#4a9eff]/35' : 'border-[var(--n-1c1c1c)]'
      } ${className}`}>
      {spotify.album_art_url ? (
        <img
          src={spotify.album_art_url}
          alt=""
          className={`w-14 h-14 rounded-lg shrink-0 object-cover ${live ? 'art-glow' : 'opacity-80'}`}
        />
      ) : (
        <div
          className="w-14 h-14 rounded-lg shrink-0 flex items-center justify-center text-lg bg-[var(--n-1a1a1a)] border border-[var(--n-262626)]"
          aria-hidden="true">
          🎵
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div
          className={`flex items-center gap-2 font-mono text-[10px] tracking-[0.14em] uppercase mb-0.5 ${
            live ? 'text-[#4a9eff]' : 'text-[var(--n-8b8b93)]'
          }`}>
          {live && <EqBars live />}
          {mode === 'paused' && <span aria-hidden="true">❚❚</span>}
          <span className="truncate">{label}</span>
        </div>
        <div className={`font-mono text-sm truncate ${live ? 'text-[var(--n-f0f0f0)]' : 'text-[var(--n-d4d4da)]'}`}>
          {spotify.song}
        </div>
        <div className="font-mono text-xs text-[var(--n-999999)] truncate">by {spotify.artist}</div>
        <div className={`font-mono text-xs text-[var(--n-666666)] truncate ${hasBar ? 'mb-1.5' : ''}`}>on {spotify.album}</div>
        {hasBar && (
          <>
            <div className="h-1 rounded-full bg-[var(--n-242424)] overflow-hidden">
              <div
                className={`h-full transition-[width] ${mode === 'playing' ? 'bg-[#4a9eff]' : 'bg-[var(--n-6b6b73)]'}`}
                style={{width: `${progress}%`}}
              />
            </div>
            <div className="flex justify-between font-mono text-[10px] text-[var(--n-666666)] mt-1">
              <span>{format(elapsed)}</span>
              <span>{format(total)}</span>
            </div>
          </>
        )}
      </div>
    </a>
  )
}

/** Compact single-row variant with an equalizer animation — fits a mobile bar or a tight sidebar slot. */
export function SpotifyCompactCard({spotify, className = ''}: {spotify: NowPlayingTrack; className?: string}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(interval)
  }, [])

  const mode = modeOf(spotify)
  // Keterangan waktu/status pindah ke baris sendiri (bukan di kanan), supaya judul & artis tidak terpotong "Morn…".
  const meta =
    mode === 'paused' ? 'Paused' : mode === 'last' && spotify.last_played_at ? timeAgo(spotify.last_played_at, now) : null
  return (
    <a
      href={ytMusicSearchUrl(spotify)}
      target="_blank"
      rel="noopener noreferrer"
      className={`flex items-center gap-3 rounded-xl border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] p-3 transition-colors hover:bg-[var(--n-161616)] ${className}`}>
      {spotify.album_art_url ? (
        <img
          src={spotify.album_art_url}
          alt=""
          className={`w-12 h-12 rounded-lg shrink-0 object-cover ${mode === 'playing' ? '' : 'opacity-80'}`}
        />
      ) : (
        <div
          className="w-12 h-12 rounded-lg shrink-0 flex items-center justify-center text-base bg-[var(--n-1a1a1a)] border border-[var(--n-262626)]"
          aria-hidden="true">
          🎵
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className={`font-mono text-[13px] leading-snug line-clamp-2 break-words ${mode === 'playing' ? 'text-[#4a9eff]' : 'text-[var(--n-e4e4e7)]'}`}>
          {spotify.song}
        </div>
        <div className="font-mono text-[12px] text-[var(--n-8b8b93)] mt-0.5 truncate">{spotify.artist}</div>
        {meta && <div className="font-mono text-[10.5px] text-[var(--n-5a5a62)] mt-0.5">{meta}</div>}
      </div>
      {mode === 'playing' && (
        <span className="text-[#4a9eff] shrink-0">
          <EqBars live />
        </span>
      )}
    </a>
  )
}

/** Static "nothing playing" placeholder, so the sidebar slot doesn't just vanish. */
export function SpotifyIdleCard({className = ''}: {className?: string}) {
  return (
    <div className={`flex items-center gap-3 rounded-xl border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] p-3 ${className}`}>
      <div
        className="w-11 h-11 rounded-lg flex items-center justify-center text-base shrink-0 opacity-50"
        style={{background: 'linear-gradient(135deg, #7c6ff7, #4a9eff)'}}>
        🎵
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-mono text-sm text-[var(--n-666666)]">Not listening right now</div>
      </div>
    </div>
  )
}
