import {json} from '@remix-run/node'
import {getCachedLastListened, setCachedLastListened} from '../../redis/redis.js'
import type {NowPlayingTrack} from '../../spotify/spotify.server.js'

const DISCORD_USER_ID = '1134329616501309540'
const LANYARD_URL = `https://api.lanyard.rest/v1/users/${DISCORD_USER_ID}`

type LanyardActivity = {
  id: string
  name: string
  type: number
  details?: string
  state?: string
  application_id?: string
  timestamps?: {start?: number; end?: number}
  assets?: {
    large_image?: string
    large_text?: string
    small_image?: string
    small_text?: string
  }
}

function isYouTubeMusicActivity(activity: LanyardActivity): boolean {
  const name = activity.name.toLowerCase()
  if (name.includes('youtube music') || name.includes('yt music')) return true
  if (activity.type === 2 && name !== 'spotify') return true
  return false
}

function isPausedActivity(activity: LanyardActivity): boolean {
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

function activityToTrack(activity: LanyardActivity): NowPlayingTrack | null {
  const song = activity.details?.trim() || activity.state?.trim()
  if (!song) return null

  const artist =
    activity.details && activity.state
      ? activity.state.replace(/^by\s+/i, '').trim()
      : 'YouTube Music'
  const album = activity.assets?.large_text?.trim() || 'YouTube Music'
  const start = activity.timestamps?.start ?? 0
  const end = activity.timestamps?.end ?? 0
  const paused = isPausedActivity(activity)

  return {
    song,
    artist,
    album,
    album_art_url: resolveActivityImage(activity),
    track_id: encodeURIComponent(`${song} ${artist}`),
    is_playing: !paused,
    timestamps: paused ? {start: 0, end: 0} : {start, end},
    ...(paused ? {progress_ms: 0, duration_ms: 0} : {}),
  }
}

// Cache singkat di memori agar permintaan bersamaan tidak membanjiri Lanyard/Redis.
let lastFetch: {at: number; track: NowPlayingTrack | null} | null = null
let lastSaved: {id: string; at: number} | null = null

async function rememberLastListened(track: NowPlayingTrack): Promise<void> {
  const now = Date.now()
  if (lastSaved && lastSaved.id === track.track_id && now - lastSaved.at < 2 * 60_000) {
    return
  }
  lastSaved = {id: track.track_id, at: now}
  await setCachedLastListened({
    song: track.song,
    artist: track.artist,
    album: track.album,
    album_art_url: track.album_art_url,
    track_id: track.track_id,
    is_playing: false,
    timestamps: {start: 0, end: 0},
    last_played_at: now,
  } satisfies NowPlayingTrack)
}

async function fetchLanyardTrack(): Promise<NowPlayingTrack | null> {
  const res = await fetch(LANYARD_URL, {signal: AbortSignal.timeout(2500)})
  if (!res.ok) return null
  const body = (await res.json()) as {
    success?: boolean
    data?: {activities?: LanyardActivity[]}
  }
  if (!body?.success) return null
  const activity = body.data?.activities?.find(isYouTubeMusicActivity)
  return activity ? activityToTrack(activity) : null
}

/**
 * Mengambil lagu YouTube Music yang sedang diputar/di-pause lewat Lanyard REST API,
 * menyimpannya ke Redis sebagai riwayat "Last listened" (30 hari), dan mengembalikan
 * lagu terakhir dari Redis saat tidak ada lagu yang sedang diputar.
 */
export const loader = async () => {
  try {
    if (lastFetch && Date.now() - lastFetch.at < 4000) {
      return json({track: lastFetch.track}, {headers: {'Cache-Control': 'no-store'}})
    }

    const live = await fetchLanyardTrack()
    if (live) {
      await rememberLastListened(live)
      lastFetch = {at: Date.now(), track: live}
      return json({track: live}, {headers: {'Cache-Control': 'no-store'}})
    }

    const cached = await getCachedLastListened<NowPlayingTrack>()
    const lastListened: NowPlayingTrack | null = cached
      ? {
          ...cached,
          is_playing: false,
          progress_ms: undefined,
          duration_ms: undefined,
          timestamps: {start: 0, end: 0},
        }
      : null

    lastFetch = {at: Date.now(), track: lastListened}
    return json({track: lastListened}, {headers: {'Cache-Control': 'no-store'}})
  } catch (error) {
    console.error('[api.now-playing]', error)
    const cached = await getCachedLastListened<NowPlayingTrack>().catch(() => null)
    return json({track: cached}, {headers: {'Cache-Control': 'no-store'}})
  }
}
