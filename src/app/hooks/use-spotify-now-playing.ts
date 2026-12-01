import {useEffect, useMemo, useState} from 'react'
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

function activityToTrack(activity: LanyardActivity): NowPlayingTrack | null {
  const song = activity.details?.trim() || activity.state?.trim()
  if (!song) return null

  const artist = activity.details && activity.state ? activity.state.replace(/^by\s+/i, '').trim() : 'YouTube Music'
  const album = activity.assets?.large_text?.trim() || 'YouTube Music'
  const start = activity.timestamps?.start ?? 0
  const end = activity.timestamps?.end ?? 0

  return {
    song,
    artist,
    album,
    album_art_url: resolveActivityImage(activity),
    track_id: encodeURIComponent(`${song} ${artist}`),
    is_playing: true,
    timestamps: {start, end},
  }
}

/**
 * Membaca lagu YouTube Music yang sedang diputar langsung dari Discord Rich Presence via Lanyard.
 * Tidak lagi memanggil `/api/now-playing` (Spotify Web API).
 */
export function useSpotifyNowPlaying() {
  const {data, status} = useLanyard()
  const [stickyTrack, setStickyTrack] = useState<NowPlayingTrack | null>(null)

  const liveTrack = useMemo(() => {
    const activity = data?.activities?.find(isYouTubeMusicActivity)
    return activity ? activityToTrack(activity) : null
  }, [data?.activities])

  // Tahan track selama 6 detik saat ganti lagu supaya widget tidak berkedip.
  useEffect(() => {
    if (liveTrack) {
      setStickyTrack(liveTrack)
      return
    }
    const timer = setTimeout(() => setStickyTrack(null), 6000)
    return () => clearTimeout(timer)
  }, [liveTrack])

  return {
    track: liveTrack ?? stickyTrack,
    status: status as SpotifyStatus,
  }
}
