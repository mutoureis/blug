import {createCookieSessionStorage, redirect} from '@remix-run/node'
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto'
import {AtpAgent, RichText} from '@atproto/api'
import {getRedis} from '../../redis/redis.js'
import type {
  Blob as AtpBlob,
  LeafletBlock,
  LeafletFacet,
  LeafletFacetFeature,
} from '../../types.js'

/* ── 1. Autentikasi Sesi Studio ── */

function getSessionSecret(): string {
  return process.env.STUDIO_SECRET || process.env.COMMENTS_SECRET || 'fallback-dev-secret-change-me-32chars'
}

const sessionStorage = createCookieSessionStorage({
  cookie: {
    name: '__mutho_studio',
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 30, // 30 hari
    path: '/studio',
    sameSite: 'lax',
    secrets: [getSessionSecret()],
    secure: process.env.NODE_ENV === 'production',
  },
})

export async function isStudioAuthenticated(request: Request): Promise<boolean> {
  const session = await sessionStorage.getSession(request.headers.get('Cookie'))
  return session.get('authed') === true
}

export async function requireStudioAuth(request: Request): Promise<void> {
  if (!(await isStudioAuthenticated(request))) {
    throw redirect('/studio')
  }
}

export async function loginStudio(request: Request, passwordInput: string) {
  const expected = process.env.STUDIO_PASSWORD
  if (!expected) {
    return {ok: false as const, error: 'STUDIO_PASSWORD belum diatur di Environment Variables Vercel.'}
  }

  const a = Buffer.from(passwordInput.trim())
  const b = Buffer.from(expected.trim())
  const valid = a.length === b.length && timingSafeEqual(a, b)

  if (!valid) {
    return {ok: false as const, error: 'Password studio salah.'}
  }

  const session = await sessionStorage.getSession(request.headers.get('Cookie'))
  session.set('authed', true)
  const reqUrl = new URL(request.url)
  const destination = `/studio${reqUrl.search}`
  return redirect(destination, {
    headers: {
      'Set-Cookie': await sessionStorage.commitSession(session),
    },
  })
}

export async function logoutStudio(request: Request) {
  const session = await sessionStorage.getSession(request.headers.get('Cookie'))
  return redirect('/studio', {
    headers: {
      'Set-Cookie': await sessionStorage.destroySession(session),
    },
  })
}

/* ── 2. Status Konfigurasi Platform ── */

export function getPlatformStatus() {
  return {
    atproto: Boolean(process.env.ATP_IDENTIFIER && process.env.ATP_APP_PASSWORD),
    threads: Boolean(process.env.THREADS_USER_ID && process.env.THREADS_ACCESS_TOKEN),
    x: Boolean(
      process.env.X_API_KEY &&
        process.env.X_API_SECRET &&
        process.env.X_ACCESS_TOKEN &&
        process.env.X_ACCESS_SECRET,
    ),
    discordPush: Boolean(process.env.DISCORD_NOTIFY_WEBHOOK),
  }
}

/* ── 3. Koneksi ATProto PDS & Upload Blob ── */

async function getAuthedAgent() {
  const service = (process.env.ATP_SERVICE || 'https://bsky.social').replace(/\/+$/, '')
  const identifier = process.env.ATP_IDENTIFIER
  const password = process.env.ATP_APP_PASSWORD

  if (!identifier || !password) {
    throw new Error('ATP_IDENTIFIER atau ATP_APP_PASSWORD belum diisi di Vercel.')
  }

  const agent = new AtpAgent({service})
  await agent.login({identifier, password})

  const did = agent.session?.did || process.env.ATP_DID
  if (!did) {
    throw new Error('Gagal mendapatkan DID akun dari PDS.')
  }

  return {agent, did, identifier, service}
}

async function uploadImageBlob(agent: AtpAgent, file: File): Promise<AtpBlob> {
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const res = await agent.uploadBlob(bytes, {
    encoding: file.type || 'image/jpeg',
  })
  if (!res.success) {
    throw new Error(`Gagal mengunggah gambar (${file.name}) ke PDS.`)
  }
  return res.data.blob as unknown as AtpBlob
}

async function purgeRedisKeys(keys: string[]) {
  try {
    const redis = getRedis()
    await redis.del(...keys)
  } catch (err) {
    console.error('[studio] Gagal membersihkan cache Redis:', err)
  }
}

/* ── 4. Fitur 1: Postingan Bluesky + Cross-Post Threads & X ── */

export type PublishStatusResult = {
  bskyUrl: string
  threadsStatus?: string
  xStatus?: string
}

export async function publishSocialStatus(params: {
  text: string
  files: File[]
  alts: string[]
  crossThreads: boolean
  crossX: boolean
}): Promise<PublishStatusResult> {
  const text = params.text.trim()
  const validFiles = params.files.filter(f => f instanceof File && f.size > 0).slice(0, 4)

  if (!text && validFiles.length === 0) {
    throw new Error('Tulis teks atau pilih minimal 1 gambar terlebih dahulu.')
  }

  const {agent, did, identifier} = await getAuthedAgent()

  const uploadedImages: {image: AtpBlob; alt: string; cid: string}[] = []
  for (let i = 0; i < validFiles.length; i++) {
    const blob = await uploadImageBlob(agent, validFiles[i])
    const cid = (blob as any)?.ref?.$link || (blob as any)?.ref?.toString?.() || ''
    uploadedImages.push({
      image: blob,
      alt: (params.alts[i] || '').trim(),
      cid,
    })
  }

  const rt = new RichText({text})
  await rt.detectFacets(agent)

  const record: Record<string, unknown> = {
    $type: 'app.bsky.feed.post',
    text: rt.text,
    facets: rt.facets,
    createdAt: new Date().toISOString(),
  }

  if (uploadedImages.length > 0) {
    record.embed = {
      $type: 'app.bsky.embed.images',
      images: uploadedImages.map(item => ({
        image: item.image,
        alt: item.alt,
      })),
    }
  }

  const bskyRes = await agent.post(record as any)
  const rkey = bskyRes.uri.split('/').pop()!
  const bskyUrl = `https://bsky.app/profile/${identifier}/post/${rkey}`

  const result: PublishStatusResult = {bskyUrl}

  if (params.crossThreads) {
    try {
      const firstCid = uploadedImages[0]?.cid
      const imageUrl = firstCid
        ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${firstCid}@jpeg`
        : undefined
      await postToThreads(text, imageUrl)
      result.threadsStatus = 'Terkirim ke Threads'
    } catch (err: any) {
      console.error('[studio] Threads cross-post error:', err)
      result.threadsStatus = `Gagal ke Threads: ${err?.message || 'Error API'}`
    }
  }

  if (params.crossX) {
    try {
      const xText = text || bskyUrl
      await postToX(xText)
      result.xStatus = 'Terkirim ke X'
    } catch (err: any) {
      console.error('[studio] X cross-post error:', err)
      result.xStatus = `Gagal ke X: ${err?.message || 'Error API'}`
    }
  }

  return result
}

async function postToThreads(text: string, imageUrl?: string, replyToId?: string) {
  const userId = process.env.THREADS_USER_ID
  const accessToken = process.env.THREADS_ACCESS_TOKEN
  if (!userId || !accessToken) {
    throw new Error('THREADS_USER_ID / THREADS_ACCESS_TOKEN belum diatur.')
  }

  const createParams = new URLSearchParams({access_token: accessToken})
  if (replyToId) {
    createParams.set('reply_to_id', replyToId)
  }

  if (imageUrl) {
    createParams.set('media_type', 'IMAGE')
    createParams.set('image_url', imageUrl)
    if (text) createParams.set('text', text.slice(0, 500))
  } else {
    createParams.set('media_type', 'TEXT')
    createParams.set('text', text.slice(0, 500))
  }

  const createRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
    method: 'POST',
    body: createParams,
  })
  const createJson = await createRes.json()
  if (!createRes.ok || !createJson.id) {
    throw new Error(createJson?.error?.message || `HTTP ${createRes.status}`)
  }

  if (imageUrl) {
    await new Promise(resolve => setTimeout(resolve, 1500))
  }

  const publishParams = new URLSearchParams({
    creation_id: createJson.id,
    access_token: accessToken,
  })
  const publishRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads_publish`, {
    method: 'POST',
    body: publishParams,
  })
  const publishJson = await publishRes.json()
  if (!publishRes.ok || !publishJson.id) {
    throw new Error(publishJson?.error?.message || `HTTP ${publishRes.status}`)
  }
}

async function postToX(rawText: string) {
  const apiKey = process.env.X_API_KEY
  const apiSecret = process.env.X_API_SECRET
  const accessToken = process.env.X_ACCESS_TOKEN
  const accessSecret = process.env.X_ACCESS_SECRET

  if (!apiKey || !apiSecret || !accessToken || !accessSecret) {
    throw new Error('Kredensial X API belum lengkap di Vercel.')
  }

  const text = rawText.length > 280 ? `${rawText.slice(0, 277)}...` : rawText
  const url = 'https://api.twitter.com/2/tweets'
  const method = 'POST'

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: apiKey,
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: accessToken,
    oauth_version: '1.0',
  }

  const encode = (str: string) =>
    encodeURIComponent(str).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

  const paramString = Object.keys(oauthParams)
    .sort()
    .map(k => `${encode(k)}=${encode(oauthParams[k])}`)
    .join('&')

  const signatureBase = `${method}&${encode(url)}&${encode(paramString)}`
  const signingKey = `${encode(apiSecret)}&${encode(accessSecret)}`
  const signature = createHmac('sha1', signingKey).update(signatureBase).digest('base64')

  const authHeader =
    'OAuth ' +
    Object.entries({...oauthParams, oauth_signature: signature})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encode(k)}="${encode(v)}"`)
      .join(', ')

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({text}),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 140)}`)
  }
}

/* ── 5. Fitur 2: Upload Foto ke Zeens & Gallery ── */

export async function publishGalleryPhoto(params: {
  files: File[]
  caption: string
  alt: string
  alsoPostToBluesky: boolean
}) {
  const validFiles = params.files.filter(f => f instanceof File && f.size > 0).slice(0, 4)
  if (validFiles.length === 0) {
    throw new Error('Pilih minimal 1 foto untuk diunggah ke galeri.')
  }

  const {agent, did} = await getAuthedAgent()
  const caption = params.caption.trim()
  const alt = params.alt.trim()
  const createdAt = new Date().toISOString()

  const uploadedImages: {image: AtpBlob; alt: string}[] = []
  for (const file of validFiles) {
    const blob = await uploadImageBlob(agent, file)
    uploadedImages.push({image: blob, alt})
  }

  const zeensRes = await agent.com.atproto.repo.createRecord({
    repo: did,
    collection: 'app.photosky.feed.post',
    record: {
      $type: 'app.photosky.feed.post',
      text: caption,
      images: uploadedImages,
      createdAt,
    },
  })

  const rkey = zeensRes.data.uri.split('/').pop()!

  await agent.com.atproto.repo.putRecord({
    repo: did,
    collection: 'app.photosky.postMeta',
    rkey,
    record: {
      $type: 'app.photosky.postMeta',
      createdAt,
    },
  })

  if (params.alsoPostToBluesky) {
    const rt = new RichText({text: caption})
    await rt.detectFacets(agent)
    await agent.com.atproto.repo.putRecord({
      repo: did,
      collection: 'app.bsky.feed.post',
      rkey,
      record: {
        $type: 'app.bsky.feed.post',
        text: rt.text,
        facets: rt.facets,
        embed: {
          $type: 'app.bsky.embed.images',
          images: uploadedImages,
        },
        createdAt,
      },
    })
  }

  await purgeRedisKeys(['gallery', 'latest-photo', 'last-good:home:latest-photo'])

  return {rkey, count: uploadedImages.length}
}

/* ── 6. Fitur 3: Publish Writing ke Leaflet (site.standard.document) ── */

export async function publishLeafletWriting(params: {
  title: string
  description: string
  markdown: string
  tagsRaw: string
  coverFile: File | null
}) {
  const title = params.title.trim()
  const markdown = params.markdown.trim()
  if (!title || !markdown) {
    throw new Error('Judul dan isi tulisan wajib diisi.')
  }

  const {agent, did} = await getAuthedAgent()
  const publishedAt = new Date().toISOString()

  let coverImage: AtpBlob | undefined
  if (params.coverFile && params.coverFile.size > 0) {
    coverImage = await uploadImageBlob(agent, params.coverFile)
  }

  const tags = params.tagsRaw
    .split(',')
    .map(t => t.trim())
    .filter(Boolean)

  let publication: string | undefined
  try {
    const existing = await agent.com.atproto.repo.listRecords({
      repo: did,
      collection: 'site.standard.document',
      limit: 5,
    })
    for (const rec of existing.data.records) {
      const pub = (rec.value as any)?.publication
      if (typeof pub === 'string' && pub.startsWith('at://')) {
        publication = pub
        break
      }
    }
  } catch {
    // Abaikan jika belum ada dokumen sebelumnya
  }

  const blocks = markdownToLeafletBlocks(markdown)

  const record: Record<string, unknown> = {
    $type: 'site.standard.document',
    author: did,
    title,
    description: params.description.trim(),
    publishedAt,
    content: {
      pages: [
        {
          $type: 'pub.leaflet.pages.linearDocument',
          blocks,
        },
      ],
    },
  }

  if (tags.length > 0) record.tags = tags
  if (coverImage) record.coverImage = coverImage
  if (publication) record.publication = publication

  const res = await agent.com.atproto.repo.createRecord({
    repo: did,
    collection: 'site.standard.document',
    record,
  })

  const rkey = res.data.uri.split('/').pop()!

  await purgeRedisKeys(['posts', 'last-good:home:latest-post'])

  return {rkey, title}
}

/* ── 7. Fitur 4: Inbox Notifikasi Terpadu (Bluesky & Threads) ── */

export type StudioNotificationItem = {
  id: string
  platform: 'bluesky' | 'threads'
  kind: 'reply' | 'mention' | 'quote'
  authorName: string
  authorHandle: string
  authorAvatar?: string
  text: string
  createdAt: string
  webUrl: string
  isRead: boolean
  // Metadata untuk balas cepat langsung dari /studio
  replyTargetId: string
  replyTargetCid?: string
  replyRootUri?: string
  replyRootCid?: string
}

const SEEN_AT_KEY = 'studio:inbox:seen_at'
const CRON_NOTIFIED_KEY = 'studio:cron:notified_ids'

async function getInboxSeenAt(): Promise<number> {
  try {
    const val = await getRedis().get(SEEN_AT_KEY)
    return val ? Number(val) || 0 : 0
  } catch {
    return 0
  }
}

export async function markInboxAllRead(): Promise<void> {
  try {
    await getRedis().set(SEEN_AT_KEY, String(Date.now()))
  } catch (err) {
    console.error('[studio] Gagal simpan seen_at:', err)
  }

  try {
    const {agent} = await getAuthedAgent()
    await agent.updateSeenNotifications(new Date().toISOString())
  } catch (err) {
    console.error('[studio] Gagal updateSeenNotifications Bluesky:', err)
  }
}

async function fetchBlueskyNotifications(): Promise<StudioNotificationItem[]> {
  if (!process.env.ATP_IDENTIFIER || !process.env.ATP_APP_PASSWORD) return []

  const {agent} = await getAuthedAgent()
  const res = await agent.listNotifications({limit: 25})
  if (!res.success) return []

  const items: StudioNotificationItem[] = []
  for (const n of res.data.notifications) {
    if (n.reason !== 'reply' && n.reason !== 'mention' && n.reason !== 'quote') continue

    const rec = (n.record || {}) as any
    const rkey = n.uri.split('/').pop() || ''
    const webUrl = `https://bsky.app/profile/${n.author.handle}/post/${rkey}`
    const rootRef = rec?.reply?.root

    items.push({
      id: `bsky:${n.uri}`,
      platform: 'bluesky',
      kind: n.reason,
      authorName: n.author.displayName || n.author.handle,
      authorHandle: `@${n.author.handle}`,
      authorAvatar: n.author.avatar,
      text: typeof rec.text === 'string' && rec.text.trim() ? rec.text : `(Interaksi ${n.reason})`,
      createdAt: rec.createdAt || n.indexedAt,
      webUrl,
      isRead: Boolean(n.isRead),
      replyTargetId: n.uri,
      replyTargetCid: n.cid,
      replyRootUri: rootRef?.uri || n.uri,
      replyRootCid: rootRef?.cid || n.cid,
    })
  }

  return items
}

let _cachedThreadsUsername: string | null = null

async function fetchThreadsNotifications(seenAtMs: number): Promise<StudioNotificationItem[]> {
  const userId = process.env.THREADS_USER_ID
  const accessToken = process.env.THREADS_ACCESS_TOKEN
  if (!userId || !accessToken) return []

  // Ambil username sendiri agar balasan milik sendiri tidak ikut masuk sebagai notif
  if (!_cachedThreadsUsername) {
    try {
      const meRes = await fetch(
        `https://graph.threads.net/v1.0/${userId}?fields=id,username&access_token=${encodeURIComponent(accessToken)}`,
        {signal: AbortSignal.timeout(6000)},
      )
      if (meRes.ok) {
        const meData = await meRes.json()
        if (meData?.username) _cachedThreadsUsername = String(meData.username).toLowerCase()
      }
    } catch {
      // Abaikan jika gagal mengambil profil sendiri
    }
  }

  const mapById = new Map<string, StudioNotificationItem>()

  // 1. Ambil balasan pada 6 postingan Threads terakhir
  try {
    const threadsRes = await fetch(
      `https://graph.threads.net/v1.0/${userId}/threads?fields=id,permalink,timestamp&limit=6&access_token=${encodeURIComponent(accessToken)}`,
      {signal: AbortSignal.timeout(7000)},
    )
    if (threadsRes.ok) {
      const threadsJson = await threadsRes.json()
      const recentThreads: {id: string; permalink?: string}[] = threadsJson?.data ?? []

      await Promise.all(
        recentThreads.map(async thread => {
          try {
            const repRes = await fetch(
              `https://graph.threads.net/v1.0/${thread.id}/replies?fields=id,text,username,timestamp,permalink&limit=15&access_token=${encodeURIComponent(accessToken)}`,
              {signal: AbortSignal.timeout(6000)},
            )
            if (!repRes.ok) return
            const repJson = await repRes.json()
            for (const r of repJson?.data ?? []) {
              const uname = String(r.username || 'threads_user')
              if (_cachedThreadsUsername && uname.toLowerCase() === _cachedThreadsUsername) continue

              const ts = r.timestamp || new Date().toISOString()
              const webUrl = r.permalink || thread.permalink || `https://www.threads.com/@${uname}`
              mapById.set(`threads:${r.id}`, {
                id: `threads:${r.id}`,
                platform: 'threads',
                kind: 'reply',
                authorName: uname,
                authorHandle: `@${uname}`,
                text: r.text || '(Membalas utas Threads kamu)',
                createdAt: ts,
                webUrl,
                isRead: new Date(ts).getTime() <= seenAtMs,
                replyTargetId: String(r.id),
              })
            }
          } catch {
            // Abaikan error per-thread agar tidak memblokir yang lain
          }
        }),
      )
    }
  } catch (err) {
    console.error('[studio] Gagal mengambil replies Threads:', err)
  }

  // 2. Ambil mention dari akun lain (memerlukan izin threads_manage_mentions)
  try {
    const menRes = await fetch(
      `https://graph.threads.net/v1.0/${userId}/mentions?fields=id,text,username,timestamp,permalink&limit=15&access_token=${encodeURIComponent(accessToken)}`,
      {signal: AbortSignal.timeout(7000)},
    )
    if (menRes.ok) {
      const menJson = await menRes.json()
      for (const m of menJson?.data ?? []) {
        const key = `threads:${m.id}`
        if (mapById.has(key)) continue
        const uname = String(m.username || 'threads_user')
        if (_cachedThreadsUsername && uname.toLowerCase() === _cachedThreadsUsername) continue

        const ts = m.timestamp || new Date().toISOString()
        const webUrl = m.permalink || `https://www.threads.com/@${uname}`
        mapById.set(key, {
          id: key,
          platform: 'threads',
          kind: 'mention',
          authorName: uname,
          authorHandle: `@${uname}`,
          text: m.text || '(Menyebutmu di Threads)',
          createdAt: ts,
          webUrl,
          isRead: new Date(ts).getTime() <= seenAtMs,
          replyTargetId: String(m.id),
        })
      }
    }
  } catch {
    // Jika scope threads_manage_mentions belum diaktifkan, replies tetap jalan normal
  }

  return [...mapById.values()]
}

export async function fetchUnifiedNotifications(): Promise<{
  items: StudioNotificationItem[]
  unreadCount: number
}> {
  const seenAtMs = await getInboxSeenAt()
  const [bskyItems, threadsItems] = await Promise.all([
    fetchBlueskyNotifications().catch(() => [] as StudioNotificationItem[]),
    fetchThreadsNotifications(seenAtMs).catch(() => [] as StudioNotificationItem[]),
  ])

  const items = [...bskyItems, ...threadsItems].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
  const unreadCount = items.filter(i => !i.isRead).length

  return {items, unreadCount}
}

export async function replyToNotification(params: {
  platform: 'bluesky' | 'threads'
  text: string
  targetId: string
  targetCid?: string
  rootUri?: string
  rootCid?: string
}) {
  const text = params.text.trim()
  if (!text) throw new Error('Tulis balasan terlebih dahulu.')

  if (params.platform === 'threads') {
    await postToThreads(text, undefined, params.targetId)
    return 'Balasan terkirim ke Threads.'
  }

  const {agent} = await getAuthedAgent()
  if (!params.targetCid || !params.rootUri || !params.rootCid) {
    throw new Error('Referensi postingan Bluesky tidak lengkap.')
  }

  const rt = new RichText({text})
  await rt.detectFacets(agent)

  await agent.post({
    $type: 'app.bsky.feed.post',
    text: rt.text,
    facets: rt.facets,
    reply: {
      root: {uri: params.rootUri, cid: params.rootCid},
      parent: {uri: params.targetId, cid: params.targetCid},
    },
    createdAt: new Date().toISOString(),
  })

  return 'Balasan terkirim ke Bluesky.'
}

/* ── 8. Relay Notifikasi Baru ke Discord Webhook (Untuk Push ke HP) ── */

export async function dispatchNewNotificationsToDiscord(): Promise<{
  checked: number
  sent: number
}> {
  const webhookUrl = process.env.DISCORD_NOTIFY_WEBHOOK
  if (!webhookUrl) {
    throw new Error('DISCORD_NOTIFY_WEBHOOK belum diatur di Vercel.')
  }

  const {items} = await fetchUnifiedNotifications()
  if (items.length === 0) return {checked: 0, sent: 0}

  const redis = getRedis()
  const rawKnown = await redis.get(CRON_NOTIFIED_KEY)
  const knownIds: string[] = rawKnown ? JSON.parse(rawKnown) : []
  const knownSet = new Set(knownIds)

  // Jika baru pertama kali jalan, simpan snapshot agar tidak membanjiri notif lama
  if (!rawKnown) {
    await redis.set(
      CRON_NOTIFIED_KEY,
      JSON.stringify(items.slice(0, 100).map(i => i.id)),
      'EX',
      60 * 60 * 24 * 30,
    )
    return {checked: items.length, sent: 0}
  }

  const freshItems = items.filter(i => !knownSet.has(i.id)).reverse()
  let sentCount = 0

  for (const item of freshItems.slice(0, 10)) {
    const badge = item.platform === 'threads' ? 'Threads' : 'Bluesky'
    const color = item.platform === 'threads' ? 0xf0f0f0 : 0x4a9eff
    const payload = {
      username: 'Mutho Studio',
      embeds: [
        {
          title: `[${badge}] ${item.kind === 'mention' ? 'Mention' : 'Balasan'} dari ${item.authorHandle}`,
          description: item.text.slice(0, 400),
          url: item.webUrl,
          color,
          footer: {text: `Klik judul untuk membuka langsung di web ${badge}`},
          timestamp: new Date(item.createdAt).toISOString(),
        },
      ],
    }

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      knownSet.add(item.id)
      sentCount++
    }
  }

  if (sentCount > 0) {
    await redis.set(
      CRON_NOTIFIED_KEY,
      JSON.stringify([...knownSet].slice(-200)),
      'EX',
      60 * 60 * 24 * 30,
    )
  }

  return {checked: items.length, sent: sentCount}
}

/* ── Compiler Markdown -> Leaflet Blocks (dengan UTF-8 byte offset akurat) ── */

function markdownToLeafletBlocks(md: string): LeafletBlock[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const blocks: LeafletBlock[] = []

  let inCode = false
  let codeBuffer: string[] = []
  let paraBuffer: string[] = []

  const flushParagraph = () => {
    if (paraBuffer.length === 0) return
    const raw = paraBuffer.join(' ').trim()
    paraBuffer = []
    if (!raw) return
    const {plaintext, facets} = parseInlineFacets(raw)
    blocks.push({
      $type: 'pub.leaflet.pages.linearDocument#block',
      block: {
        $type: 'pub.leaflet.blocks.text',
        plaintext,
        ...(facets.length > 0 ? {facets} : {}),
      },
    })
  }

  for (const line of lines) {
    const trimmed = line.trim()

    if (trimmed.startsWith('```')) {
      flushParagraph()
      if (!inCode) {
        inCode = true
        codeBuffer = []
      } else {
        blocks.push({
          $type: 'pub.leaflet.pages.linearDocument#block',
          block: {
            $type: 'pub.leaflet.blocks.code',
            plaintext: codeBuffer.join('\n'),
          },
        })
        inCode = false
        codeBuffer = []
      }
      continue
    }

    if (inCode) {
      codeBuffer.push(line)
      continue
    }

    if (!trimmed) {
      flushParagraph()
      continue
    }

    if (/^---+$/.test(trimmed)) {
      flushParagraph()
      blocks.push({
        $type: 'pub.leaflet.pages.linearDocument#block',
        block: {$type: 'pub.leaflet.blocks.horizontalRule'},
      })
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      flushParagraph()
      const level = headingMatch[1].length as 1 | 2 | 3
      const {plaintext, facets} = parseInlineFacets(headingMatch[2])
      blocks.push({
        $type: 'pub.leaflet.pages.linearDocument#block',
        block: {
          $type: 'pub.leaflet.blocks.header',
          level,
          plaintext,
          ...(facets.length > 0 ? {facets} : {}),
        },
      })
      continue
    }

    if (trimmed.startsWith('> ')) {
      flushParagraph()
      const {plaintext, facets} = parseInlineFacets(trimmed.slice(2))
      blocks.push({
        $type: 'pub.leaflet.pages.linearDocument#block',
        block: {
          $type: 'pub.leaflet.blocks.blockquote',
          plaintext,
          ...(facets.length > 0 ? {facets} : {}),
        },
      })
      continue
    }

    if (/^[-*]\s+/.test(trimmed)) {
      flushParagraph()
      const itemText = `• ${trimmed.replace(/^[-*]\s+/, '')}`
      const {plaintext, facets} = parseInlineFacets(itemText)
      blocks.push({
        $type: 'pub.leaflet.pages.linearDocument#block',
        block: {
          $type: 'pub.leaflet.blocks.text',
          plaintext,
          ...(facets.length > 0 ? {facets} : {}),
        },
      })
      continue
    }

    paraBuffer.push(trimmed)
  }

  flushParagraph()
  return blocks
}

function parseInlineFacets(input: string): {plaintext: string; facets: LeafletFacet[]} {
  const encoder = new TextEncoder()
  const facets: LeafletFacet[] = []
  let plaintext = ''

  const tokenRegex = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      plaintext += input.slice(lastIndex, match.index)
    }

    const byteStart = encoder.encode(plaintext).length
    let visibleText = ''
    let feature: LeafletFacetFeature | null = null

    if (match[2] && match[3]) {
      visibleText = match[2]
      feature = {$type: 'pub.leaflet.richtext.facet#link', uri: match[3]}
    } else if (match[4]) {
      visibleText = match[4]
      feature = {$type: 'pub.leaflet.richtext.facet#bold'}
    } else if (match[5]) {
      visibleText = match[5]
      feature = {$type: 'pub.leaflet.richtext.facet#italic'}
    } else if (match[6]) {
      visibleText = match[6]
      feature = {$type: 'pub.leaflet.richtext.facet#code'}
    }

    plaintext += visibleText
    const byteEnd = encoder.encode(plaintext).length

    if (feature && byteEnd > byteStart) {
      facets.push({
        index: {byteStart, byteEnd},
        features: [feature],
      })
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < input.length) {
    plaintext += input.slice(lastIndex)
  }

  return {plaintext, facets}
}
