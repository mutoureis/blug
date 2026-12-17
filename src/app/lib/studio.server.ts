import {createCookieSessionStorage, redirect} from '@remix-run/node'
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto'
import {AtpAgent, RichText} from '@atproto/api'
import {getRedis} from '../../redis/redis.js'
import {
  PLATFORM_LIMITS,
  parseTagList,
  sanitizeThreadsTag,
  splitTextIntoThread,
} from './text-splitter.js'
import type {
  AspectRatio,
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
    path: '/',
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
  return redirect('/studio', {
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

function parseAspectRatioJson(raw: string | undefined): AspectRatio | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    const width = Number(parsed?.width)
    const height = Number(parsed?.height)
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return {width: Math.round(width), height: Math.round(height)}
    }
  } catch {
    // abaikan JSON tidak valid
  }
  return undefined
}

function buildSelfLabels(contentLabel?: string) {
  const val = (contentLabel || '').trim().toLowerCase()
  if (!val || val === 'none') return undefined
  const allowed = new Set(['sexual', 'nudity', 'graphic-media', 'porn', 'spoiler'])
  const mapped = val === 'sensitive' ? 'graphic-media' : val
  if (!allowed.has(mapped)) return undefined
  return {
    $type: 'com.atproto.label.defs#selfLabels',
    values: [{val: mapped}],
  }
}

function extractBlobCid(blob: AtpBlob): string {
  return (blob as any)?.ref?.$link || (blob as any)?.ref?.toString?.() || ''
}

/* ── 4. Fitur 1: Postingan Bluesky + Auto-Thread + Cross-Post Threads & X ── */

export type PublishStatusResult = {
  bskyUrl: string
  bskyCount: number
  threadsStatus?: string
  threadsUrl?: string
  xStatus?: string
  xUrl?: string
}

async function createBskyThread(params: {
  agent: AtpAgent
  did: string
  identifier: string
  text: string
  images: {image: AtpBlob; alt: string; aspectRatio?: AspectRatio}[]
  video?: {blob: AtpBlob; alt: string; aspectRatio?: AspectRatio}
  addCounter: boolean
  firstRkey?: string
  langs?: string[]
  labels?: ReturnType<typeof buildSelfLabels>
  tags?: string[]
}) {
  const chunks = params.text
    ? splitTextIntoThread(params.text, PLATFORM_LIMITS.bluesky, {
        mode: 'grapheme',
        addCounter: params.addCounter,
      })
    : ['']

  let rootRef: {uri: string; cid: string} | undefined
  let parentRef: {uri: string; cid: string} | undefined
  let firstUrl = ''

  for (let i = 0; i < chunks.length; i++) {
    const rt = new RichText({text: chunks[i]})
    await rt.detectFacets(params.agent)

    const record: Record<string, unknown> = {
      $type: 'app.bsky.feed.post',
      text: rt.text,
      createdAt: new Date(Date.now() + i * 1000).toISOString(),
    }
    if (rt.facets && rt.facets.length > 0) record.facets = rt.facets
    if (params.langs && params.langs.length > 0) record.langs = params.langs
    if (i === 0 && params.labels) record.labels = params.labels
    if (i === 0 && params.tags && params.tags.length > 0) record.tags = params.tags

    if (i === 0 && params.video) {
      record.embed = {
        $type: 'app.bsky.embed.video',
        video: params.video.blob,
        ...(params.video.alt ? {alt: params.video.alt} : {}),
        ...(params.video.aspectRatio ? {aspectRatio: params.video.aspectRatio} : {}),
      }
    } else if (i === 0 && params.images.length > 0) {
      record.embed = {
        $type: 'app.bsky.embed.images',
        images: params.images.map(item => ({
          image: item.image,
          alt: item.alt,
          ...(item.aspectRatio ? {aspectRatio: item.aspectRatio} : {}),
        })),
      }
    }

    if (rootRef && parentRef) {
      record.reply = {
        root: rootRef,
        parent: parentRef,
      }
    }

    let uri: string
    let cid: string
    if (i === 0 && params.firstRkey) {
      const res = await params.agent.com.atproto.repo.putRecord({
        repo: params.did,
        collection: 'app.bsky.feed.post',
        rkey: params.firstRkey,
        record,
      })
      uri = res.data.uri
      cid = res.data.cid
    } else {
      const res = await params.agent.com.atproto.repo.createRecord({
        repo: params.did,
        collection: 'app.bsky.feed.post',
        record,
      })
      uri = res.data.uri
      cid = res.data.cid
    }

    if (i === 0) {
      rootRef = {uri, cid}
      const rkey = uri.split('/').pop()!
      firstUrl = `https://bsky.app/profile/${params.identifier}/post/${rkey}`
    }
    parentRef = {uri, cid}
  }

  return {url: firstUrl, count: chunks.length}
}

export async function publishSocialStatus(params: {
  text: string
  files: File[]
  alts: string[]
  aspectRatios: (AspectRatio | undefined)[]
  videoFile?: File | null
  videoAlt?: string
  videoAspectRatio?: AspectRatio
  addCounter: boolean
  crossThreads: boolean
  threadsTag?: string
  crossX: boolean
}): Promise<PublishStatusResult> {
  const text = params.text.trim()
  const validVideo =
    params.videoFile instanceof File && params.videoFile.size > 0 ? params.videoFile : null
  const validFiles = validVideo
    ? []
    : params.files.filter(f => f instanceof File && f.size > 0).slice(0, 4)

  if (!text && validFiles.length === 0 && !validVideo) {
    throw new Error('Tulis teks atau pilih minimal 1 gambar/video terlebih dahulu.')
  }

  const {agent, did, identifier, service} = await getAuthedAgent()

  const uploadedImages: {image: AtpBlob; alt: string; cid: string; aspectRatio?: AspectRatio}[] = []
  for (let i = 0; i < validFiles.length; i++) {
    const blob = await uploadImageBlob(agent, validFiles[i])
    uploadedImages.push({
      image: blob,
      alt: (params.alts[i] || '').trim(),
      cid: extractBlobCid(blob),
      aspectRatio: params.aspectRatios[i],
    })
  }

  let uploadedVideo:
    | {blob: AtpBlob; cid: string; alt: string; aspectRatio?: AspectRatio; publicUrl: string}
    | undefined
  if (validVideo) {
    const bytes = new Uint8Array(await validVideo.arrayBuffer())
    const vidRes = await agent.uploadBlob(bytes, {
      encoding: validVideo.type || 'video/mp4',
    })
    if (!vidRes.success) {
      throw new Error(`Gagal mengunggah video (${validVideo.name}) ke PDS.`)
    }
    const vBlob = vidRes.data.blob as unknown as AtpBlob
    const vCid = extractBlobCid(vBlob)
    uploadedVideo = {
      blob: vBlob,
      cid: vCid,
      alt: (params.videoAlt || '').trim(),
      aspectRatio: params.videoAspectRatio,
      publicUrl: `${service}/xrpc/com.atproto.sync.getBlob?did=${did}&cid=${vCid}`,
    }
  }

  const bskyOut = await createBskyThread({
    agent,
    did,
    identifier,
    text,
    images: uploadedImages,
    video: uploadedVideo
      ? {
          blob: uploadedVideo.blob,
          alt: uploadedVideo.alt,
          aspectRatio: uploadedVideo.aspectRatio,
        }
      : undefined,
    addCounter: params.addCounter,
  })

  const result: PublishStatusResult = {
    bskyUrl: bskyOut.url,
    bskyCount: bskyOut.count,
  }

  const imageUrls = uploadedImages
    .map(img =>
      img.cid ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${img.cid}@jpeg` : '',
    )
    .filter(Boolean)

  if (params.crossThreads) {
    try {
      const cleanTag = sanitizeThreadsTag(params.threadsTag)
      const thOut = await postToThreads({
        text,
        imageUrls,
        videoUrl: uploadedVideo?.publicUrl,
        topicTag: cleanTag,
        addCounter: params.addCounter,
      })
      const parts: string[] = [`${thOut.count} bagian`]
      if (uploadedVideo) parts.push('video')
      else if (imageUrls.length > 1) parts.push(`carousel ${imageUrls.length} foto`)
      if (cleanTag) parts.push(`tag: ${cleanTag}`)
      result.threadsStatus = `Terkirim ke Threads (${parts.join(', ')})`
      if (thOut.url) result.threadsUrl = thOut.url
    } catch (err: any) {
      console.error('[studio] Threads cross-post error:', err)
      result.threadsStatus = `Gagal ke Threads: ${err?.message || 'Error API'}`
    }
  }

  if (params.crossX) {
    try {
      const xOut = await postToX({
        text: text || bskyOut.url,
        files: validFiles,
        alts: params.alts,
        addCounter: params.addCounter,
      })
      const note = xOut.mediaWarning ? ` (${xOut.mediaWarning})` : ''
      result.xStatus = `Terkirim ke X (${xOut.count} bagian)${note}`
      if (xOut.url) result.xUrl = xOut.url
    } catch (err: any) {
      console.error('[studio] X cross-post error:', err)
      result.xStatus = `Gagal ke X: ${err?.message || 'Error API'}`
    }
  }

  return result
}

async function waitForThreadsContainer(
  creationId: string,
  accessToken: string,
  maxAttempts = 10,
  delayMs = 1500,
) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise(resolve => setTimeout(resolve, delayMs))
    const statusUrl = `https://graph.threads.net/v1.0/${creationId}?fields=status,error_message&access_token=${encodeURIComponent(accessToken)}`
    const res = await fetch(statusUrl)
    if (!res.ok) continue
    const data = await res.json()
    if (data.status === 'FINISHED') return
    if (data.status === 'ERROR' || data.status === 'EXPIRED') {
      throw new Error(data.error_message || `Container Threads status: ${data.status}`)
    }
  }
}

async function publishThreadsContainer(
  userId: string,
  creationId: string,
  accessToken: string,
): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const publishParams = new URLSearchParams({
      creation_id: creationId,
      access_token: accessToken,
    })
    const publishRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads_publish`, {
      method: 'POST',
      body: publishParams,
    })
    const publishJson = await publishRes.json()
    if (publishRes.ok && publishJson.id) {
      return String(publishJson.id)
    }
    const errMsg = publishJson?.error?.message || `HTTP ${publishRes.status}`
    if (
      attempt < 2 &&
      (errMsg.toLowerCase().includes('does not exist') ||
        errMsg.toLowerCase().includes('not ready'))
    ) {
      await new Promise(resolve => setTimeout(resolve, 2000))
      continue
    }
    throw new Error(errMsg)
  }
  throw new Error('Gagal menerbitkan container Threads.')
}

async function fetchThreadsPermalink(postId: string, accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch(
      `https://graph.threads.net/v1.0/${postId}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`,
    )
    if (!res.ok) return undefined
    const data = await res.json()
    return typeof data?.permalink === 'string' ? data.permalink : undefined
  } catch {
    return undefined
  }
}

const THREADS_TOKEN_REDIS_KEY = 'threads:auth-token'
const THREADS_REFRESH_INTERVAL_MS = 20 * 24 * 60 * 60 * 1000 // refresh otomatis tiap 20 hari

type StoredThreadsToken = {
  token: string
  refreshedAt: number
  sourceHash: string
}

function hashTokenShort(token: string): string {
  return createHmac('sha256', 'mutho-threads-token-v1').update(token).digest('hex').slice(0, 16)
}

/**
 * Mengambil token Threads aktif dari Redis (fallback ke env Vercel).
 * Jika umur token > 20 hari, otomatis memperpanjangnya via /refresh_access_token
 * lalu menyimpan token terbaru ke Redis sehingga masa aktif 60 hari terus di-reset.
 */
async function getActiveThreadsToken(): Promise<string> {
  const envToken = (process.env.THREADS_ACCESS_TOKEN || '').trim()
  if (!envToken) {
    throw new Error('THREADS_ACCESS_TOKEN belum diatur.')
  }

  const envHash = hashTokenShort(envToken)
  let stored: StoredThreadsToken | null = null
  let redis: ReturnType<typeof getRedis> | null = null

  try {
    redis = getRedis()
    const raw = await redis.get(THREADS_TOKEN_REDIS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as StoredThreadsToken
      // Jika env Vercel diganti token baru, prioritaskan token env yang baru.
      if (parsed?.token && parsed.sourceHash === envHash) {
        stored = parsed
      }
    }
  } catch (err) {
    console.warn('[studio] Gagal membaca token Threads dari Redis:', err)
  }

  let currentToken = stored?.token || envToken
  const refreshedAt = stored?.refreshedAt || 0
  const shouldRefresh = !stored || Date.now() - refreshedAt > THREADS_REFRESH_INTERVAL_MS

  if (shouldRefresh) {
    try {
      const refreshUrl = `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(currentToken)}`
      const res = await fetch(refreshUrl, {signal: AbortSignal.timeout(5000)})
      const data = await res.json().catch(() => ({}))
      if (res.ok && typeof data?.access_token === 'string' && data.access_token.trim()) {
        currentToken = data.access_token.trim()
        const payload: StoredThreadsToken = {
          token: currentToken,
          refreshedAt: Date.now(),
          sourceHash: envHash,
        }
        await redis?.set(THREADS_TOKEN_REDIS_KEY, JSON.stringify(payload))
      } else if (!stored && redis) {
        // Simpan token awal agar tidak memanggil endpoint refresh terus-menerus jika token baru saja dibuat.
        const payload: StoredThreadsToken = {
          token: currentToken,
          refreshedAt: Date.now(),
          sourceHash: envHash,
        }
        await redis.set(THREADS_TOKEN_REDIS_KEY, JSON.stringify(payload))
      }
    } catch (err) {
      console.warn('[studio] Auto-refresh token Threads dilewati:', err)
    }
  }

  return currentToken
}

async function postToThreads(params: {
  text: string
  imageUrls?: string[]
  videoUrl?: string
  topicTag?: string
  addCounter?: boolean
}): Promise<{count: number; url?: string}> {
  const userId = process.env.THREADS_USER_ID
  if (!userId || !process.env.THREADS_ACCESS_TOKEN) {
    throw new Error('THREADS_USER_ID / THREADS_ACCESS_TOKEN belum diatur.')
  }
  const accessToken = await getActiveThreadsToken()

  const imageUrls = (params.imageUrls ?? []).filter(Boolean).slice(0, 20)
  const videoUrl = params.videoUrl?.trim() || ''
  const chunks = params.text.trim()
    ? splitTextIntoThread(params.text, PLATFORM_LIMITS.threads, {
        mode: 'utf8',
        addCounter: params.addCounter,
      })
    : imageUrls.length > 0 || videoUrl
      ? ['']
      : []

  if (chunks.length === 0) {
    throw new Error('Konten Threads kosong.')
  }

  const topicTag = sanitizeThreadsTag(params.topicTag)
  let prevPostId: string | undefined
  let firstPostId = ''

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i]
    let parentContainerId: string

    if (i === 0 && videoUrl) {
      const createParams = new URLSearchParams({
        media_type: 'VIDEO',
        video_url: videoUrl,
        access_token: accessToken,
      })
      if (chunkText) createParams.set('text', chunkText)
      if (topicTag) createParams.set('topic_tag', topicTag)

      const createRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
        method: 'POST',
        body: createParams,
      })
      const createJson = await createRes.json()
      if (!createRes.ok || !createJson.id) {
        throw new Error(createJson?.error?.message || `Gagal membuat container video Threads (HTTP ${createRes.status})`)
      }
      parentContainerId = String(createJson.id)
      // Proses transcode video Meta biasanya butuh waktu lebih lama daripada gambar.
      await waitForThreadsContainer(parentContainerId, accessToken, 20, 2000)
    } else if (i === 0 && imageUrls.length > 1) {
      // Carousel 2-4 gambar (atau sampai 20)
      const childIds: string[] = []
      for (const imgUrl of imageUrls) {
        const childParams = new URLSearchParams({
          media_type: 'IMAGE',
          image_url: imgUrl,
          is_carousel_item: 'true',
          access_token: accessToken,
        })
        const childRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
          method: 'POST',
          body: childParams,
        })
        const childJson = await childRes.json()
        if (!childRes.ok || !childJson.id) {
          throw new Error(childJson?.error?.message || `Gagal membuat item carousel Threads (HTTP ${childRes.status})`)
        }
        await waitForThreadsContainer(childJson.id, accessToken)
        childIds.push(String(childJson.id))
      }

      const carouselParams = new URLSearchParams({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        access_token: accessToken,
      })
      if (chunkText) carouselParams.set('text', chunkText)
      if (topicTag) carouselParams.set('topic_tag', topicTag)

      const cRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
        method: 'POST',
        body: carouselParams,
      })
      const cJson = await cRes.json()
      if (!cRes.ok || !cJson.id) {
        throw new Error(cJson?.error?.message || `Gagal membuat container carousel Threads (HTTP ${cRes.status})`)
      }
      parentContainerId = String(cJson.id)
      await waitForThreadsContainer(parentContainerId, accessToken)
    } else if (i === 0 && imageUrls.length === 1) {
      const createParams = new URLSearchParams({
        media_type: 'IMAGE',
        image_url: imageUrls[0],
        access_token: accessToken,
      })
      if (chunkText) createParams.set('text', chunkText)
      if (topicTag) createParams.set('topic_tag', topicTag)

      const createRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
        method: 'POST',
        body: createParams,
      })
      const createJson = await createRes.json()
      if (!createRes.ok || !createJson.id) {
        throw new Error(createJson?.error?.message || `HTTP ${createRes.status}`)
      }
      parentContainerId = String(createJson.id)
      await waitForThreadsContainer(parentContainerId, accessToken)
    } else {
      const createParams = new URLSearchParams({
        media_type: 'TEXT',
        text: chunkText,
        access_token: accessToken,
      })
      if (i === 0 && topicTag) createParams.set('topic_tag', topicTag)
      if (prevPostId) createParams.set('reply_to_id', prevPostId)

      const createRes = await fetch(`https://graph.threads.net/v1.0/${userId}/threads`, {
        method: 'POST',
        body: createParams,
      })
      const createJson = await createRes.json()
      if (!createRes.ok || !createJson.id) {
        throw new Error(createJson?.error?.message || `HTTP ${createRes.status}`)
      }
      parentContainerId = String(createJson.id)
      await waitForThreadsContainer(parentContainerId, accessToken)
    }

    const publishedId = await publishThreadsContainer(userId, parentContainerId, accessToken)
    if (i === 0) firstPostId = publishedId
    prevPostId = publishedId

    if (i < chunks.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }

  const permalink = firstPostId ? await fetchThreadsPermalink(firstPostId, accessToken) : undefined
  return {count: chunks.length, url: permalink}
}

/* ── Helper OAuth 1.0a untuk X (Twitter) API v2 ── */

type XCreds = {
  apiKey: string
  apiSecret: string
  accessToken: string
  accessSecret: string
}

function getXCreds(): XCreds {
  const apiKey = process.env.X_API_KEY
  const apiSecret = process.env.X_API_SECRET
  const accessToken = process.env.X_ACCESS_TOKEN
  const accessSecret = process.env.X_ACCESS_SECRET
  if (!apiKey || !apiSecret || !accessToken || !accessSecret) {
    throw new Error('Kredensial X API belum lengkap di Vercel.')
  }
  return {apiKey, apiSecret, accessToken, accessSecret}
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function buildOAuth1Header(
  method: string,
  baseUrl: string,
  creds: XCreds,
  queryParams: Record<string, string> = {},
): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.apiKey,
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: creds.accessToken,
    oauth_version: '1.0',
  }

  const allParams: Record<string, string> = {...oauthParams, ...queryParams}
  const paramString = Object.keys(allParams)
    .sort()
    .map(k => `${rfc3986Encode(k)}=${rfc3986Encode(allParams[k])}`)
    .join('&')

  const signatureBase = `${method.toUpperCase()}&${rfc3986Encode(baseUrl)}&${rfc3986Encode(paramString)}`
  const signingKey = `${rfc3986Encode(creds.apiSecret)}&${rfc3986Encode(creds.accessSecret)}`
  const signature = createHmac('sha1', signingKey).update(signatureBase).digest('base64')

  return (
    'OAuth ' +
    Object.entries({...oauthParams, oauth_signature: signature})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${rfc3986Encode(k)}="${rfc3986Encode(v)}"`)
      .join(', ')
  )
}

async function uploadMediaToX(file: File, creds: XCreds): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mediaType = file.type || 'image/jpeg'

  // Step 1: Initialize
  const initUrl = 'https://api.x.com/2/media/upload/initialize'
  const initRes = await fetch(initUrl, {
    method: 'POST',
    headers: {
      Authorization: buildOAuth1Header('POST', initUrl, creds),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      media_type: mediaType,
      total_bytes: bytes.byteLength,
      media_category: 'tweet_image',
    }),
  })
  const initJson = await initRes.json().catch(() => ({}))
  if (!initRes.ok || !initJson?.data?.id) {
    throw new Error(`X media init HTTP ${initRes.status}: ${JSON.stringify(initJson).slice(0, 120)}`)
  }
  const mediaId = String(initJson.data.id)

  // Step 2: Append (chunk 4MB max, gambar kita < 1MB jadi cukup 1 chunk)
  const appendUrl = `https://api.x.com/2/media/upload/${mediaId}/append`
  const form = new FormData()
  form.append('segment_index', '0')
  form.append('media', new Blob([bytes], {type: mediaType}), file.name || 'image.jpg')

  const appendRes = await fetch(appendUrl, {
    method: 'POST',
    headers: {
      Authorization: buildOAuth1Header('POST', appendUrl, creds),
    },
    body: form,
  })
  if (!appendRes.ok) {
    const errText = await appendRes.text().catch(() => '')
    throw new Error(`X media append HTTP ${appendRes.status}: ${errText.slice(0, 120)}`)
  }

  // Step 3: Finalize
  const finalizeUrl = `https://api.x.com/2/media/upload/${mediaId}/finalize`
  const finRes = await fetch(finalizeUrl, {
    method: 'POST',
    headers: {
      Authorization: buildOAuth1Header('POST', finalizeUrl, creds),
    },
  })
  if (!finRes.ok) {
    const errText = await finRes.text().catch(() => '')
    throw new Error(`X media finalize HTTP ${finRes.status}: ${errText.slice(0, 120)}`)
  }

  return mediaId
}

async function postToX(params: {
  text: string
  files?: File[]
  alts?: string[]
  addCounter?: boolean
}): Promise<{count: number; url?: string; mediaWarning?: string}> {
  const creds = getXCreds()
  const files = (params.files ?? []).filter(f => f instanceof File && f.size > 0).slice(0, 4)

  const mediaIds: string[] = []
  let mediaWarning: string | undefined

  if (files.length > 0) {
    try {
      for (const file of files) {
        const id = await uploadMediaToX(file, creds)
        mediaIds.push(id)
      }
    } catch (err: any) {
      console.warn('[studio] X media upload gagal, lanjut teks saja:', err?.message)
      mediaWarning = 'gambar tidak terunggah, teks tetap terkirim'
    }
  }

  const chunks = params.text.trim()
    ? splitTextIntoThread(params.text, PLATFORM_LIMITS.x, {
        mode: 'x',
        addCounter: params.addCounter,
      })
    : mediaIds.length > 0
      ? ['']
      : []

  if (chunks.length === 0) {
    throw new Error('Konten X kosong.')
  }

  const tweetUrl = 'https://api.x.com/2/tweets'
  let prevTweetId: string | undefined
  let firstTweetId = ''

  for (let i = 0; i < chunks.length; i++) {
    const payload: Record<string, unknown> = {text: chunks[i]}
    if (i === 0 && mediaIds.length > 0) {
      payload.media = {media_ids: mediaIds}
    }
    if (prevTweetId) {
      payload.reply = {in_reply_to_tweet_id: prevTweetId}
    }

    const res = await fetch(tweetUrl, {
      method: 'POST',
      headers: {
        Authorization: buildOAuth1Header('POST', tweetUrl, creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 140)}`)
    }

    const data = await res.json().catch(() => ({}))
    const tweetId = data?.data?.id ? String(data.data.id) : ''
    if (i === 0 && tweetId) firstTweetId = tweetId
    if (tweetId) prevTweetId = tweetId
  }

  return {
    count: chunks.length,
    url: firstTweetId ? `https://x.com/i/web/status/${firstTweetId}` : undefined,
    mediaWarning,
  }
}

/* ── 5. Fitur 2: Upload Foto ke Zeens & Gallery (Full Features) ── */

export async function publishGalleryPhoto(params: {
  files: File[]
  alts: string[]
  aspectRatios: (AspectRatio | undefined)[]
  caption: string
  tagsRaw: string
  appendTagsToBsky: boolean
  location: string
  lang: string
  contentLabel: string
  alsoPostToBluesky: boolean
  crossThreads: boolean
  threadsTag?: string
  crossX: boolean
}) {
  const validFiles = params.files.filter(f => f instanceof File && f.size > 0).slice(0, 4)
  if (validFiles.length === 0) {
    throw new Error('Pilih minimal 1 foto untuk diunggah ke galeri.')
  }

  const {agent, did, identifier} = await getAuthedAgent()
  const caption = params.caption.trim()
  const tags = parseTagList(params.tagsRaw)
  const location = params.location.trim()
  const langs = params.lang === 'both' ? ['id', 'en'] : params.lang ? [params.lang] : undefined
  const labels = buildSelfLabels(params.contentLabel)
  const createdAt = new Date().toISOString()

  const uploadedImages: {image: AtpBlob; alt: string; cid: string; aspectRatio?: AspectRatio}[] = []
  for (let i = 0; i < validFiles.length; i++) {
    const blob = await uploadImageBlob(agent, validFiles[i])
    uploadedImages.push({
      image: blob,
      alt: (params.alts[i] || '').trim(),
      cid: extractBlobCid(blob),
      aspectRatio: params.aspectRatios[i],
    })
  }

  const zeensRecord: Record<string, unknown> = {
    $type: 'app.photosky.feed.post',
    text: caption,
    images: uploadedImages.map(item => ({
      image: item.image,
      alt: item.alt,
      ...(item.aspectRatio ? {aspectRatio: item.aspectRatio} : {}),
    })),
    createdAt,
  }
  if (tags.length > 0) zeensRecord.tags = tags
  if (langs) zeensRecord.langs = langs
  if (labels) zeensRecord.labels = labels

  const zeensRes = await agent.com.atproto.repo.createRecord({
    repo: did,
    collection: 'app.photosky.feed.post',
    record: zeensRecord,
  })

  const rkey = zeensRes.data.uri.split('/').pop()!

  const metaRecord: Record<string, unknown> = {
    $type: 'app.photosky.postMeta',
    createdAt,
  }
  if (tags.length > 0) metaRecord.tags = tags
  if (location) metaRecord.location = location

  await agent.com.atproto.repo.putRecord({
    repo: did,
    collection: 'app.photosky.postMeta',
    rkey,
    record: metaRecord,
  })

  const extras: string[] = []
  let bskyUrl: string | undefined

  const hashtagSuffix =
    params.appendTagsToBsky && tags.length > 0
      ? tags.map(t => `#${t.replace(/\s+/g, '')}`).join(' ')
      : ''
  const socialText = [caption, hashtagSuffix].filter(Boolean).join('\n\n')

  if (params.alsoPostToBluesky) {
    const bskyOut = await createBskyThread({
      agent,
      did,
      identifier,
      text: socialText,
      images: uploadedImages,
      addCounter: false,
      firstRkey: rkey,
      langs,
      labels,
      tags: tags.length > 0 ? tags : undefined,
    })
    bskyUrl = bskyOut.url
    extras.push('Ikut diterbitkan ke Bluesky')
  }

  const imageUrls = uploadedImages
    .map(img =>
      img.cid ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${img.cid}@jpeg` : '',
    )
    .filter(Boolean)

  if (params.crossThreads) {
    try {
      const cleanTag = sanitizeThreadsTag(params.threadsTag || tags[0])
      const thOut = await postToThreads({
        text: caption,
        imageUrls,
        topicTag: cleanTag,
        addCounter: false,
      })
      const parts = [imageUrls.length > 1 ? `carousel ${imageUrls.length} foto` : '1 foto']
      if (cleanTag) parts.push(`tag: ${cleanTag}`)
      extras.push(`Terkirim ke Threads (${parts.join(', ')})`)
      void thOut
    } catch (err: any) {
      extras.push(`Gagal ke Threads: ${err?.message || 'Error API'}`)
    }
  }

  if (params.crossX) {
    try {
      const xOut = await postToX({
        text: socialText,
        files: validFiles,
        alts: params.alts,
        addCounter: false,
      })
      extras.push(`Terkirim ke X (${xOut.count} bagian)`)
    } catch (err: any) {
      extras.push(`Gagal ke X: ${err?.message || 'Error API'}`)
    }
  }

  await purgeRedisKeys(['gallery', 'latest-photo', 'last-good:home:latest-photo'])

  return {rkey, count: uploadedImages.length, bskyUrl, extras}
}

/* ── 6. Fitur 3: Publish Writing ke Leaflet (site.standard.document) ── */

export type SerializedEditorBlock = {
  id: string
  type:
    | 'text'
    | 'header'
    | 'blockquote'
    | 'list'
    | 'code'
    | 'horizontalRule'
    | 'image'
    | 'website'
    | 'bskyPost'
  level?: 1 | 2 | 3 | 4 | 5 | 6
  textSize?: 'default' | 'small' | 'large'
  plaintext?: string
  facets?: LeafletFacet[]
  items?: {plaintext: string; facets?: LeafletFacet[]}[]
  alt?: string
  aspectRatio?: AspectRatio
  imageField?: string
  src?: string
  title?: string
  description?: string
  postUrl?: string
}

async function resolveBskyPostRef(
  agent: AtpAgent,
  rawInput: string,
): Promise<{uri: string; cid: string} | null> {
  const input = rawInput.trim()
  if (!input) return null

  // Format AT URI: at://did:plc:.../app.bsky.feed.post/rkey
  if (input.startsWith('at://')) {
    const parts = input.replace(/^at:\/\//, '').split('/')
    if (parts.length >= 3) {
      const [repo, collection, rkey] = parts
      const rec = await agent.com.atproto.repo.getRecord({repo, collection, rkey})
      return {uri: rec.data.uri, cid: rec.data.cid ?? ''}
    }
  }

  // Format URL: https://bsky.app/profile/{handleOrDid}/post/{rkey}
  const match = input.match(/bsky\.app\/profile\/([^/]+)\/post\/([^/?#]+)/i)
  if (!match) return null
  const handleOrDid = match[1]
  const rkey = match[2]

  let repo = handleOrDid
  if (!repo.startsWith('did:')) {
    const resolved = await agent.resolveHandle({handle: handleOrDid})
    repo = resolved.data.did
  }
  const rec = await agent.com.atproto.repo.getRecord({
    repo,
    collection: 'app.bsky.feed.post',
    rkey,
  })
  return {uri: rec.data.uri, cid: rec.data.cid ?? ''}
}

export async function publishLeafletWriting(params: {
  title: string
  description: string
  markdown: string
  blocksJson?: string
  formData: FormData
  tagsRaw: string
  coverFile: File | null
}) {
  const title = params.title.trim()
  if (!title) {
    throw new Error('Judul tulisan wajib diisi.')
  }

  const {agent, did} = await getAuthedAgent()
  const publishedAt = new Date().toISOString()

  let coverImage: AtpBlob | undefined
  if (params.coverFile && params.coverFile.size > 0) {
    coverImage = await uploadImageBlob(agent, params.coverFile)
  }

  const tags = parseTagList(params.tagsRaw)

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

  let blocks: LeafletBlock[] = []

  if (params.blocksJson && params.blocksJson.trim()) {
    const rawBlocks = JSON.parse(params.blocksJson) as SerializedEditorBlock[]
    for (const item of rawBlocks) {
      switch (item.type) {
        case 'header': {
          const text = (item.plaintext ?? '').trim()
          if (!text) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.header',
              level: item.level ?? 2,
              plaintext: text,
              ...(item.facets && item.facets.length > 0 ? {facets: item.facets} : {}),
            },
          })
          break
        }
        case 'text': {
          const text = (item.plaintext ?? '').trim()
          if (!text) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.text',
              plaintext: text,
              ...(item.textSize && item.textSize !== 'default' ? {textSize: item.textSize} : {}),
              ...(item.facets && item.facets.length > 0 ? {facets: item.facets} : {}),
            },
          })
          break
        }
        case 'blockquote': {
          const text = (item.plaintext ?? '').trim()
          if (!text) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.blockquote',
              plaintext: text,
              ...(item.facets && item.facets.length > 0 ? {facets: item.facets} : {}),
            },
          })
          break
        }
        case 'list': {
          const listItems = (item.items ?? []).filter(li => (li.plaintext ?? '').trim().length > 0)
          if (listItems.length === 0) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.list',
              children: {
                content: listItems.map(li => ({
                  $type: 'pub.leaflet.blocks.text',
                  plaintext: li.plaintext.trim(),
                  ...(li.facets && li.facets.length > 0 ? {facets: li.facets} : {}),
                })),
              },
            },
          })
          break
        }
        case 'code': {
          const codeText = item.plaintext ?? ''
          if (!codeText.trim()) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.code',
              plaintext: codeText,
            },
          })
          break
        }
        case 'horizontalRule': {
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {$type: 'pub.leaflet.blocks.horizontalRule'},
          })
          break
        }
        case 'image': {
          if (!item.imageField) break
          const fileVal = params.formData.get(item.imageField)
          if (!(fileVal instanceof File) || fileVal.size === 0) break
          const blob = await uploadImageBlob(agent, fileVal)
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.image',
              image: blob,
              alt: (item.alt ?? '').trim(),
              aspectRatio: item.aspectRatio ?? {width: 1600, height: 1200},
            },
          })
          break
        }
        case 'website': {
          const src = (item.src ?? '').trim()
          if (!src) break
          blocks.push({
            $type: 'pub.leaflet.pages.linearDocument#block',
            block: {
              $type: 'pub.leaflet.blocks.website',
              src: /^https?:\/\//i.test(src) ? src : `https://${src}`,
              ...(item.title?.trim() ? {title: item.title.trim()} : {}),
              ...(item.description?.trim() ? {description: item.description.trim()} : {}),
            },
          })
          break
        }
        case 'bskyPost': {
          if (!item.postUrl?.trim()) break
          try {
            const ref = await resolveBskyPostRef(agent, item.postUrl)
            if (ref && ref.uri && ref.cid) {
              blocks.push({
                $type: 'pub.leaflet.pages.linearDocument#block',
                block: {
                  $type: 'pub.leaflet.blocks.bskyPost',
                  postRef: ref,
                },
              })
            }
          } catch (err) {
            console.warn('[studio] Gagal resolve embed Bluesky post:', err)
          }
          break
        }
      }
    }
  } else {
    blocks = markdownToLeafletBlocks(params.markdown.trim())
  }

  if (blocks.length === 0) {
    throw new Error('Isi tulisan masih kosong. Tambahkan minimal 1 blok konten.')
  }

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

/* ── Compiler Markdown -> Leaflet Blocks (cadangan) ── */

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