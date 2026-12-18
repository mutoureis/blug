import {useEffect, useRef, useState} from 'react'
import type {NowPlayingTrack} from '../../spotify/spotify.server.js'

export type SpotifyStatus = 'loading' | 'ready' | 'error'

const POLL_INTERVAL_MS = 30_000

/**
 * Mengambil lagu yang sedang diputar / terakhir didengar dari `/api/now-playing`
 * (sumber: ListenBrainz + fallback cache Redis), tanpa bergantung pada Discord atau Lanyard.
 */
export function useSpotifyNowPlaying() {
  const [track, setTrack] = useState<NowPlayingTrack | null>(null)
  const [status, setStatus] = useState<SpotifyStatus>('loading')
  const startTimeRef = useRef<{trackId: string; start: number; end: number} | null>(null)

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const res = await fetch('/api/now-playing')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const payload = (await res.json()) as {track?: NowPlayingTrack | null}
        if (cancelled) return

        const incoming = payload?.track ?? null
        if (!incoming) {
          setTrack(null)
          setStatus('ready')
          return
        }

        // Jaga agar progress bar lagu live tidak lompat kembali ke 0 setiap kali polling.
        if (incoming.is_playing && incoming.timestamps.end > incoming.timestamps.start) {
          const prev = startTimeRef.current
          if (prev && prev.trackId === incoming.track_id) {
            incoming.timestamps = {start: prev.start, end: prev.end}
          } else {
            startTimeRef.current = {
              trackId: incoming.track_id,
              start: incoming.timestamps.start,
              end: incoming.timestamps.end,
            }
          }
        } else {
          startTimeRef.current = null
        }

        setTrack(incoming)
        setStatus('ready')
      } catch {
        if (!cancelled) {
          setStatus(prev => (prev === 'ready' ? 'ready' : 'error'))
        }
      }
    }

    load()

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        load()
      }
    }, POLL_INTERVAL_MS)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        load()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return {track, status}
}
