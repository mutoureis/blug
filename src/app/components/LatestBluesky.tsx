import {useEffect, useState, useCallback} from 'react'

export interface BlueskyImage {
  thumb: string
  fullsize: string
  alt: string
}

export interface BlueskyExternal {
  uri: string
  title: string
  description: string
  thumb?: string
}

export interface BlueskyPost {
  uri: string
  cid: string
  author: {
    did: string
    handle: string
    displayName?: string
    avatar?: string
  }
  record: {
    text: string
    createdAt: string
  }
  embed?: {
    $type: string
    images?: BlueskyImage[]
    external?: BlueskyExternal
    thumbnail?: string
    alt?: string
    media?: {
      images?: BlueskyImage[]
      external?: BlueskyExternal
    }
  }
  replyCount?: number
  repostCount?: number
  likeCount?: number
}

interface FeedItem {
  post: BlueskyPost
  reason?: {
    $type: string
  }
}

interface FeedResponse {
  feed?: FeedItem[]
}

interface ResolveHandleResponse {
  did?: string
}

interface JetstreamEvent {
  kind?: string
  commit?: {
    operation?: 'create' | 'update' | 'delete'
    collection?: string
    record?: {
      reply?: unknown
    }
  }
}

interface LatestBlueskyProps {
  limit?: number
  initialPosts?: BlueskyPost[]
  handle?: string
}

const DEFAULT_HANDLE = 'mutho.my.id'
const FALLBACK_POLL_MS = 60_000

function formatRelativeTime(dateString: string): string {
  const diffSec = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000)
  if (diffSec < 60) return 'baru saja'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}h ago`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay}d ago`
  return new Date(dateString).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
  })
}

export default function LatestBluesky({
  limit = 3,
  initialPosts = [],
  handle = DEFAULT_HANDLE,
}: LatestBlueskyProps) {
  const [posts, setPosts] = useState<BlueskyPost[]>(initialPosts)
  const [did, setDid] = useState<string | null>(initialPosts[0]?.author?.did ?? null)
  const [isLive, setIsLive] = useState(false)
  const [loading, setLoading] = useState(initialPosts.length === 0)
  const [error, setError] = useState(false)

  const fetchPosts = useCallback(async () => {
    try {
      const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(
        handle,
      )}&limit=${limit + 6}&filter=posts_no_replies`

      const res = await fetch(url, {cache: 'no-store'})
      if (!res.ok) throw new Error('Failed to fetch Bluesky feed')

      const data: FeedResponse = await res.json()
      const feedItems = data.feed ?? []

      const originalPosts = feedItems
        .filter(item => !item.reason)
        .slice(0, limit)
        .map(item => item.post)

      setPosts(originalPosts)
      setError(false)

      if (feedItems[0]?.post?.author?.did) {
        setDid(feedItems[0].post.author.did)
      } else {
        const resolveRes = await fetch(
          `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
        )
        if (resolveRes.ok) {
          const resolveData: ResolveHandleResponse = await resolveRes.json()
          if (resolveData.did) setDid(resolveData.did)
        }
      }
    } catch {
      if (posts.length === 0) {
        setError(true)
      }
    } finally {
      setLoading(false)
    }
  }, [handle, limit, posts.length])

  useEffect(() => {
    fetchPosts()
    const interval = setInterval(fetchPosts, FALLBACK_POLL_MS)
    return () => clearInterval(interval)
  }, [fetchPosts])

  useEffect(() => {
    if (!did || typeof window === 'undefined') return

    let ws: WebSocket | null = null
    let syncTimeout: ReturnType<typeof setTimeout> | null = null

    try {
      const wsUrl = `wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post&wantedDids=${encodeURIComponent(
        did,
      )}`
      ws = new WebSocket(wsUrl)

      ws.onopen = () => setIsLive(true)
      ws.onclose = () => setIsLive(false)
      ws.onerror = () => setIsLive(false)

      ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const data: JetstreamEvent = JSON.parse(event.data)
          if (data.kind === 'commit' && data.commit?.collection === 'app.bsky.feed.post') {
            const isNewRootPost = data.commit.operation === 'create' && !data.commit.record?.reply
            const isDeletedPost = data.commit.operation === 'delete'

            if (isNewRootPost || isDeletedPost) {
              if (syncTimeout) clearTimeout(syncTimeout)
              syncTimeout = setTimeout(() => {
                fetchPosts()
              }, 1000)
            }
          }
        } catch {
          // Ignore non-JSON frames
        }
      }
    } catch {
      setIsLive(false)
    }

    return () => {
      if (syncTimeout) clearTimeout(syncTimeout)
      if (ws) ws.close()
    }
  }, [did, fetchPosts])

  return (
    <section className="mb-8 lg:mb-14">
      {/* Header matching Section label style */}
      <div className="flex items-center justify-between gap-3 mb-3 lg:mb-5">
        <div className="flex items-center gap-2.5">
          <p className="font-mono text-[12px] tracking-[0.16em] uppercase text-[#8b8b93]">
            Latest on Bluesky
          </p>
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 font-mono text-[10px] tracking-[0.08em] uppercase rounded-full bg-[#4a9eff]/10 text-[#4a9eff] border border-[#4a9eff]/25">
            <span
              className={`w-1.5 h-1.5 rounded-full bg-[#4a9eff] ${
                isLive ? 'animate-ping' : 'animate-pulse'
              }`}
            />
            {isLive ? 'Realtime' : 'Live'}
          </span>
        </div>

        <a
          href={`https://bsky.app/profile/${handle}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[11.5px] text-[#8b8b93] hover:text-[#4a9eff] transition-colors">
          @{handle} ↗
        </a>
      </div>

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-2.5">
          {Array.from({length: limit}).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-[#1e1e1e] bg-[#111111] p-4 animate-pulse space-y-2.5">
              <div className="h-3 bg-[#1e1e1e] rounded w-1/4" />
              <div className="h-4 bg-[#1e1e1e] rounded w-5/6" />
              <div className="h-4 bg-[#1e1e1e] rounded w-2/3" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="rounded-2xl border border-[#1e1e1e] bg-[#111111] p-4 font-mono text-[12.5px] text-[#8b8b93]">
          Failed to load Bluesky updates.{' '}
          <button
            type="button"
            onClick={fetchPosts}
            className="text-[#4a9eff] hover:underline">
            Retry
          </button>
        </div>
      )}

      {/* Post List */}
      {!loading && !error && (
        <div className="space-y-2.5 lg:space-y-3">
          {posts.map(post => {
            const rkey = post.uri.split('/').pop()
            const postUrl = `https://bsky.app/profile/${post.author.handle}/post/${rkey}`
            const images = post.embed?.images ?? post.embed?.media?.images
            const external = post.embed?.external ?? post.embed?.media?.external
            const isVideo = post.embed?.$type?.includes('video')

            return (
              <a
                key={post.cid}
                href={postUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block rounded-2xl border border-[#1e1e1e] bg-[#111111] p-4 lg:p-5 transition-colors hover:border-[#2c2c32]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-mono text-[12px] text-[#cfcfd6] group-hover:text-[#4a9eff] transition-colors">
                    {post.author.displayName || handle}
                  </span>
                  <span className="font-mono text-[11px] text-[#666]">
                    {formatRelativeTime(post.record.createdAt)}
                  </span>
                </div>

                {post.record.text && (
                  <p className="font-sans text-[14px] sm:text-[14.5px] text-[#e4e4e7] whitespace-pre-line leading-[1.65]">
                    {post.record.text}
                  </p>
                )}

                {/* Image attachments */}
                {images && images.length > 0 && (
                  <div
                    className={`mt-3 grid gap-2 ${
                      images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                    }`}>
                    {images.map((img, idx) => (
                      <img
                        key={idx}
                        src={img.thumb}
                        alt={img.alt || 'Bluesky image'}
                        loading="lazy"
                        className="rounded-xl w-full max-h-52 object-cover border border-[#1e1e1e]"
                      />
                    ))}
                  </div>
                )}

                {/* Video attachment badge */}
                {isVideo && (
                  <div className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#1e1e1e] bg-[#0a0a0a] font-mono text-[11.5px] text-[#8b8b93]">
                    <span className="text-[#4a9eff]">▶</span>
                    <span>Video attachment on Bluesky</span>
                  </div>
                )}

                {/* Link preview card */}
                {external && (
                  <div className="mt-3 p-3 rounded-xl border border-[#1e1e1e] bg-[#0a0a0a]">
                    <p className="font-mono text-[12px] text-[#f0f0f0] line-clamp-1">
                      {external.title}
                    </p>
                    {external.description && (
                      <p className="font-sans text-[12px] text-[#8b8b93] line-clamp-1 mt-0.5">
                        {external.description}
                      </p>
                    )}
                  </div>
                )}

                {/* Minimal monochrome stats */}
                <div className="flex items-center gap-5 mt-3 pt-2.5 border-t border-[#1e1e1e]/70 font-mono text-[11px] text-[#666]">
                  <span className="inline-flex items-center gap-1.5">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-3.5 h-3.5">
                      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                    </svg>
                    {post.replyCount ?? 0}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-3.5 h-3.5">
                      <path d="M17 1l4 4-4 4" />
                      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                      <path d="M7 23l-4-4 4-4" />
                      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                    </svg>
                    {post.repostCount ?? 0}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-3.5 h-3.5">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                    </svg>
                    {post.likeCount ?? 0}
                  </span>
                </div>
              </a>
            )
          })}
        </div>
      )}
    </section>
  )
}
