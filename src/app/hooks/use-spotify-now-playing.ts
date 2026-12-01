import {useEffect, useMemo, useRef, useState} from 'react'
import type {NowPlayingTrack} from '../../spotify/spotify.server.js'
import {useLanyard} from './use-lanyard.js'
import type {LanyardActivity} from './use-lanyard.js'

export type SpotifyStatus = 'loading' | 'ready' | 'error'

function isYouTubeMusicActivity(activity: LanyardActivity): boolean {
  const name = activity.name.toLowerCase()
  if (name.includes('youtube music') || name.includes('yt music')) return true
  // Fallback: aktivitas "Listening to" (type 2) selain Spotify
  if (activity.type === 2 && name !== 'spotify') return true
  return false
}

function isExplicitlyPaused(activity: LanyardActivity): boolean {
  const smallText = activity.assets?.small_text?.toLowerCase() ?? ''
  const smallImage = activity.assets?.small_image?.toLowerCase() ?? ''
  const state = activity.state?.toLowerCase() ?? ''
  const details = activity.details?.toLowerCase() ?? ''
  return (
    smallText.includes('pause') ||
    smallText.includes('jeda') ||
    smallImage.includes('pause') ||
    /\bpaused\b/.test(state) ||
    /\bpaused\b/.test(details)
  )
}

function resolveActivityImage(activity: LanyardActivity): string {
  const raw = activity.assets?.large_image
  if (!raw) return ''
  if (raw.startsWith('mp:external/')) {
    return `https://media.discordapp.net/external/${raw.slice('mp:external/'.length)}`
  }
  if (raw.startsWith('https://') || raw.startsWith('http://')) {
    return raw
  }
  if (activity.application_id) {
    return `https://cdn.discordapp.com/app-assets/${activity.application_id}/${raw}.png`
  }
  return ''
}

function toLastListened(track: NowPlayingTrack, playedAt = Date.now()): NowPlayingTrack {
  return {
    song: track.song,
    artist: track.artist,
    album: track.album,
    album_art_url: track.album_art_url,
    track_id: track.track_id,
    is_playing: false,
    timestamps: {start: 0, end: 0},
    last_played_at: track.last_played_at ?? playedAt,
  }
}

/**
 * Membaca lagu YouTube Music real-time dari Discord Rich Presence via Lanyard:
 * - Playing: lagu sedang diputar (progress bar berjalan).
 * - Paused: aktivitas RPC masih ada dengan penanda pause atau timestamp `end` hilang saat dijeda.
 * - Last listened: saat tidak ada lagu diputar, menampilkan lagu terakhir yang tersimpan di Redis (`/api/now-playing`).
 */
export function useSpotifyNowPlaying() {
  const {data, status: lanyardStatus} = useLanyard()
  const [stickyTrack, setStickyTrack] = useState<NowPlayingTrack | null>(null)
  const [lastListened, setLastListened] = useState<NowPlayingTrack | null>(null)
  const [apiLoaded, setApiLoaded] = useState(false)

  // Simpan timestamp lagu terakhir yang sedang berjalan agar saat di-pause posisi bar bisa dibekukan.
  const timedRef = useRef<{trackId: string; start: number; end: number} | null>(null)
  const pausedSnapRef = useRef<{trackId: string; progress_ms: number; duration_ms: number} | null>(null)
  const lastLiveRef = useRef<NowPlayingTrack | null>(null)
  const syncedTrackIdRef = useRef<string | null>(null)

  const rawActivity = useMemo(
    () => data?.activities?.find(isYouTubeMusicActivity) ?? null,
    [data?.activities],
  )

  const liveTrack = useMemo<NowPlayingTrack | null>(() => {
    if (!rawActivity) return null
    const song = rawActivity.details?.trim() || rawActivity.state?.trim()
    if (!song) return null

    const artist =
      rawActivity.details && rawActivity.state
        ? rawActivity.state.replace(/^by\s+/i, '').trim()
        : 'YouTube Music'
    const album = rawActivity.assets?.large_text?.trim() || 'YouTube Music'
    const trackId = encodeURIComponent(`${song} ${artist}`)
    const start = rawActivity.timestamps?.start ?? 0
    const end = rawActivity.timestamps?.end ?? 0
    const hasTimer = start > 0 && end > start

    // Deteksi pause:
    // 1. RPC mengirim tanda pause eksplisit (small_text/small_image/state/details), ATAU
    // 2. Lagu yang sama sebelumnya punya timer (start & end), lalu timer hilang sementara aktivitas tetap tampil.
    const implicitPause = !hasTimer && timedRef.current?.trackId === trackId
    const paused = isExplicitlyPaused(rawActivity) || implicitPause

    if (paused) {
      let progress_ms = 0
      let duration_ms = 0
      if (pausedSnapRef.current?.trackId === trackId) {
        progress_ms = pausedSnapRef.current.progress_ms
        duration_ms = pausedSnapRef.current.duration_ms
      } else if (timedRef.current?.trackId === trackId) {
        duration_ms = Math.max(timedRef.current.end - timedRef.current.start, 0)
        progress_ms = Math.min(Math.max(Date.now() - timedRef.current.start, 0), duration_ms)
        pausedSnapRef.current = {trackId, progress_ms, duration_ms}
      }

      return {
        song,
        artist,
        album,
        album_art_url: resolveActivityImage(rawActivity),
        track_id: trackId,
        is_playing: false,
        timestamps: {start: 0, end: 0},
        progress_ms,
        duration_ms,
      }
    }

    if (hasTimer) {
      timedRef.current = {trackId, start, end}
    }
    if (pausedSnapRef.current?.trackId === trackId) {
      pausedSnapRef.current = null
    }

    return {
      song,
      artist,
      album,
      album_art_url: resolveActivityImage(rawActivity),
      track_id: trackId,
      is_playing: true,
      timestamps: {start, end},
    }
  }, [rawActivity])

  // Ambil lagu "Last listened" dari Redis saat halaman dibuka.
  useEffect(() => {
    let cancelled = false
    fetch('/api/now-playing')
      .then(res => (res.ok ? res.json() : null))
      .then((payload: {track?: NowPlayingTrack | null} | null) => {
        if (cancelled || !payload?.track) return
        setLastListened(
          payload.track.is_playing || payload.track.progress_ms != null
            ? toLastListened(payload.track)
            : payload.track,
        )
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setApiLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Saat lagu baru mulai diputar di Lanyard, panggil /api/now-playing sekali supaya server
  // menyimpan lagu tersebut ke Redis untuk pengunjung berikutnya.
  useEffect(() => {
    if (!liveTrack) return
    lastLiveRef.current = liveTrack
    setStickyTrack(liveTrack)

    if (syncedTrackIdRef.current !== liveTrack.track_id) {
      syncedTrackIdRef.current = liveTrack.track_id
      fetch('/api/now-playing').catch(() => {})
    }
  }, [liveTrack])

  // Saat aktivitas musik hilang dari Discord, tunggu 6 detik (mencegah kedip saat ganti lagu),
  // lalu alihkan tampilan ke mode "Last listened".
  useEffect(() => {
    if (liveTrack) return
    const timer = setTimeout(() => {
      setStickyTrack(null)
      if (lastLiveRef.current) {
        setLastListened(toLastListened(lastLiveRef.current, Date.now()))
        lastLiveRef.current = null
      }
    }, 6000)
    return () => clearTimeout(timer)
  }, [liveTrack])

  const track = liveTrack ?? stickyTrack ?? lastListened
  const status: SpotifyStatus =
    track || lanyardStatus === 'ready' || apiLoaded
      ? 'ready'
      : lanyardStatus === 'error'
        ? 'error'
        : 'loading'

  return {track, status}
}
