import {json} from '@remix-run/node'
import {getCachedLastListened, getRedis, setCachedLastListened} from '../../redis/redis.js'
import type {NowPlayingTrack} from '../../spotify/spotify.server.js'

const LISTENBRAINZ_USERNAME = (process.env.LISTENBRAINZ_USERNAME || 'mutho').trim()
const LB_BASE = `https://api.listenbrainz.org/1/user/${encodeURIComponent(LISTENBRAINZ_USERNAME)}`
const LIVE_TIMER_KEY = 'now-playing:live-timer'

type ListenBrainzMetadata = {
  artist_name?: string
  track_name?: string
  release_name?: string
  additional_info?: {
    duration_ms?: number
    duration?: number
    release_mbid?: string
    origin_url?: string
    music_service_name?: string
    submission_client?: string
  }
  mbid_mapping?: {
    release_mbid?: string
    caa_id?: number
    caa_release_mbid?: string
  }
}

type ListenBrainzListen = {
  listened_at?: number
  playing_now?: boolean
  track_metadata?: ListenBrainzMetadata
}

type ListenBrainzResponse = {
  payload?: {
    listens?: ListenBrainzListen[]
    playing_now?: boolean
  }
}

type LiveTimer = {
  track_id: string
  start: number
  end: number
}

// Cache singkat di memori agar permintaan bersamaan tidak membanjiri ListenBrainz/Redis.
let lastFetch: {at: number; track: NowPlayingTrack | null} | null = null
let lastSaved: {id: string; at: number} | null = null
const coverCache = new Map<string, {url: string; at: number}>()
const COVER_CACHE_TTL = 24 * 60 * 60_000

async function resolveLiveTimestamps(trackId: string, durationMs: number): Promise<{start: number; end: number}> {
  if (durationMs <= 0) return {start: 0, end: 0}
  const now = Date.now()

  try {
    const redis = getRedis()
    const raw = await redis.get(LIVE_TIMER_KEY)
    if (raw) {
      const saved = JSON.parse(raw) as LiveTimer
      // Jika lagu masih sama & durasinya belum lewat, pakai waktu mulai yang sudah tersimpan
      // agar refresh halaman tidak mengulang timer dari 0:00.
      if (saved.track_id === trackId && saved.end > saved.start && now < saved.end) {
        return {start: saved.start, end: saved.end}
      }
    }

    const fresh: LiveTimer = {track_id: trackId, start: now, end: now + durationMs}
    const ttlSeconds = Math.max(Math.ceil(durationMs / 1000) + 60, 120)
    await redis.set(LIVE_TIMER_KEY, JSON.stringify(fresh), 'EX', ttlSeconds)
    return {start: fresh.start, end: fresh.end}
  } catch {
    return {start: now, end: now + durationMs}
  }
}

async function resolveAlbumArt(song: string, artist: string, meta?: ListenBrainzMetadata): Promise<string> {
  const key = `${artist}::${song}`.toLowerCase()
  const hit = coverCache.get(key)
  if (hit && Date.now() - hit.at < COVER_CACHE_TTL) return hit.url

  // 1. Jika ListenBrainz sudah punya caa_release_mbid + caa_id (Cover Art Archive langsung)
  const caaRelease = meta?.mbid_mapping?.caa_release_mbid
  const caaId = meta?.mbid_mapping?.caa_id
  if (caaRelease && caaId) {
    const url = `https://archive.org/download/mbid-${caaRelease}/mbid-${caaRelease}-${caaId}_thumb250.jpg`
    coverCache.set(key, {url, at: Date.now()})
    return url
  }

  // 2. Fallback: iTunes Search API (gratis, tanpa API key, cakupan lagu Indonesia & global sangat baik)
  try {
    const term = `${artist} ${song}`.trim()
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=1`,
      {signal: AbortSignal.timeout(2500)},
    )
    if (res.ok) {
      const data = (await res.json()) as {results?: Array<{artworkUrl100?: string}>}
      const raw = data.results?.[0]?.artworkUrl100
      if (raw) {
        const url = raw.replace(/100x100bb/i, '300x300bb')
        coverCache.set(key, {url, at: Date.now()})
        return url
      }
    }
  } catch {
    // Abaikan error pencarian cover; tampilkan ikon musik bawaan.
  }

  // 3. Fallback terakhir: Cover Art Archive lewat release_mbid
  const releaseMbid = meta?.mbid_mapping?.release_mbid || meta?.additional_info?.release_mbid
  if (releaseMbid) {
    const url = `https://coverartarchive.org/release/${encodeURIComponent(releaseMbid)}/front-250`
    coverCache.set(key, {url, at: Date.now()})
    return url
  }

  coverCache.set(key, {url: '', at: Date.now()})
  return ''
}

function getDurationMs(meta?: ListenBrainzMetadata): number {
  const info = meta?.additional_info
  if (!info) return 0
  if (typeof info.duration_ms === 'number' && info.duration_ms > 0) return info.duration_ms
  if (typeof info.duration === 'number' && info.duration > 0) return info.duration * 1000
  return 0
}

async function listenToTrack(listen: ListenBrainzListen, isPlayingNow: boolean): Promise<NowPlayingTrack | null> {
  const meta = listen.track_metadata
  const song = meta?.track_name?.trim()
  if (!song) return null

  const artist = meta?.artist_name?.trim() || 'Unknown Artist'
  const album =
    meta?.release_name?.trim() ||
    meta?.additional_info?.music_service_name?.trim() ||
    'YouTube Music'
  const trackId = encodeURIComponent(`${song} ${artist}`)
  const cached = await getCachedLastListened<NowPlayingTrack>().catch(() => null)
  const reuseArt = cached && cached.track_id === trackId && cached.album_art_url ? cached.album_art_url : ''
  const albumArtUrl = reuseArt || (await resolveAlbumArt(song, artist, meta))

  if (isPlayingNow) {
    const durationMs = getDurationMs(meta)
    const timestamps = await resolveLiveTimestamps(trackId, durationMs)
    return {
      song,
      artist,
      album,
      album_art_url: albumArtUrl,
      track_id: trackId,
      is_playing: true,
      timestamps,
    }
  }

  const lastPlayedAt =
    typeof listen.listened_at === 'number' && listen.listened_at > 0
      ? listen.listened_at * 1000
      : Date.now()

  return {
    song,
    artist,
    album,
    album_art_url: albumArtUrl,
    track_id: trackId,
    is_playing: false,
    timestamps: {start: 0, end: 0},
    last_played_at: lastPlayedAt,
  }
}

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
    last_played_at: track.last_played_at ?? now,
  } satisfies NowPlayingTrack)
}

async function fetchListenBrainz(path: string): Promise<ListenBrainzResponse | null> {
  const res = await fetch(`${LB_BASE}${path}`, {
    headers: {Accept: 'application/json', 'User-Agent': 'mutho.my.id/1.0'},
    signal: AbortSignal.timeout(3500),
  })
  if (!res.ok) return null
  return (await res.json()) as ListenBrainzResponse
}

/**
 * Mengambil lagu yang sedang diputar / terakhir didengar dari ListenBrainz (public API tanpa token),
 * mengunci waktu mulai lagu di Redis agar refresh halaman tidak mereset progress bar ke 0:00,
 * melengkapi cover album lewat Cover Art Archive / iTunes Search API, lalu menyimpannya ke Redis
 * sebagai riwayat "Last listened" (30 hari).
 */
export const loader = async () => {
  try {
    if (lastFetch && Date.now() - lastFetch.at < 5_000) {
      return json({track: lastFetch.track}, {headers: {'Cache-Control': 'no-store'}})
    }

    // 1. Cek lagu yang sedang diputar (playing-now)
    const nowBody = await fetchListenBrainz('/playing-now').catch(() => null)
    const liveListen = nowBody?.payload?.playing_now ? nowBody.payload.listens?.[0] : null
    if (liveListen) {
      const liveTrack = await listenToTrack(liveListen, true)
      if (liveTrack) {
        await rememberLastListened(liveTrack)
        lastFetch = {at: Date.now(), track: liveTrack}
        return json({track: liveTrack}, {headers: {'Cache-Control': 'no-store'}})
      }
    }

    // 2. Fallback ke scrobble terakhir dari ListenBrainz
    const recentBody = await fetchListenBrainz('/listens?count=1').catch(() => null)
    const recentListen = recentBody?.payload?.listens?.[0]
    if (recentListen) {
      const recentTrack = await listenToTrack(recentListen, false)
      if (recentTrack) {
        await rememberLastListened(recentTrack)
        lastFetch = {at: Date.now(), track: recentTrack}
        return json({track: recentTrack}, {headers: {'Cache-Control': 'no-store'}})
      }
    }

    // 3. Fallback terakhir ke cache Redis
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
