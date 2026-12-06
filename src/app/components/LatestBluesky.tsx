import { useEffect, useState, useCallback } from "react";

export interface BlueskyImage {
  thumb: string;
  fullsize: string;
  alt: string;
}

export interface BlueskyExternal {
  uri: string;
  title: string;
  description: string;
  thumb?: string;
}

export interface BlueskyPost {
  uri: string;
  cid: string;
  author: {
    did: string;
    handle: string;
    displayName?: string;
    avatar?: string;
  };
  record: {
    text: string;
    createdAt: string;
  };
  embed?: {
    $type: string;
    images?: BlueskyImage[];
    external?: BlueskyExternal;
    media?: {
      images?: BlueskyImage[];
      external?: BlueskyExternal;
    };
  };
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
}

interface FeedItem {
  post: BlueskyPost;
  reason?: {
    $type: string;
  };
}

interface FeedResponse {
  feed?: FeedItem[];
}

interface ResolveHandleResponse {
  did?: string;
}

interface JetstreamEvent {
  kind?: string;
  commit?: {
    operation?: "create" | "update" | "delete";
    collection?: string;
    record?: {
      reply?: unknown;
    };
  };
}

interface LatestBlueskyProps {
  limit?: number;
  initialPosts?: BlueskyPost[];
  handle?: string;
}

const DEFAULT_HANDLE = "mutho.my.id";
const FALLBACK_POLL_MS = 60_000;

function formatRelativeTime(dateString: string): string {
  const diffSec = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
  if (diffSec < 60) return "baru saja";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}j lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}h lalu`;
  return new Date(dateString).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  });
}

export default function LatestBluesky({
  limit = 3,
  initialPosts = [],
  handle = DEFAULT_HANDLE,
}: LatestBlueskyProps) {
  const [posts, setPosts] = useState<BlueskyPost[]>(initialPosts);
  const [did, setDid] = useState<string | null>(
    initialPosts[0]?.author?.did ?? null
  );
  const [isLive, setIsLive] = useState(false);
  const [loading, setLoading] = useState(initialPosts.length === 0);
  const [error, setError] = useState(false);

  const fetchPosts = useCallback(async () => {
    try {
      const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(
        handle
      )}&limit=${limit + 6}&filter=posts_no_replies`;

      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("Gagal mengambil feed Bluesky");

      const data: FeedResponse = await res.json();
      const feedItems = data.feed ?? [];

      const originalPosts = feedItems
        .filter((item) => !item.reason)
        .slice(0, limit)
        .map((item) => item.post);

      setPosts(originalPosts);
      setError(false);

      if (feedItems[0]?.post?.author?.did) {
        setDid(feedItems[0].post.author.did);
      } else {
        const resolveRes = await fetch(
          `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(
            handle
          )}`
        );
        if (resolveRes.ok) {
          const resolveData: ResolveHandleResponse = await resolveRes.json();
          if (resolveData.did) setDid(resolveData.did);
        }
      }
    } catch {
      if (posts.length === 0) {
        setError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [handle, limit, posts.length]);

  useEffect(() => {
    fetchPosts();
    const interval = setInterval(fetchPosts, FALLBACK_POLL_MS);
    return () => clearInterval(interval);
  }, [fetchPosts]);

  useEffect(() => {
    if (!did || typeof window === "undefined") return;

    let ws: WebSocket | null = null;
    let syncTimeout: ReturnType<typeof setTimeout> | null = null;

    try {
      const wsUrl = `wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post&wantedDids=${encodeURIComponent(
        did
      )}`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => setIsLive(true);
      ws.onclose = () => setIsLive(false);
      ws.onerror = () => setIsLive(false);

      ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const data: JetstreamEvent = JSON.parse(event.data);
          if (
            data.kind === "commit" &&
            data.commit?.collection === "app.bsky.feed.post"
          ) {
            const isNewRootPost =
              data.commit.operation === "create" && !data.commit.record?.reply;
            const isDeletedPost = data.commit.operation === "delete";

            if (isNewRootPost || isDeletedPost) {
              if (syncTimeout) clearTimeout(syncTimeout);
              syncTimeout = setTimeout(() => {
                fetchPosts();
              }, 1000);
            }
          }
        } catch {
          // Abaikan frame non-JSON
        }
      };
    } catch {
      setIsLive(false);
    }

    return () => {
      if (syncTimeout) clearTimeout(syncTimeout);
      if (ws) ws.close();
    };
  }, [did, fetchPosts]);

  return (
    <section className="w-full rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white/70 dark:bg-neutral-900/50 p-5 backdrop-blur-sm">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
            Latest on Bluesky
          </h2>
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
            <span
              className={`w-1.5 h-1.5 rounded-full bg-sky-500 ${
                isLive ? "animate-ping" : "animate-pulse"
              }`}
            />
            {isLive ? "Realtime" : "Live"}
          </span>
        </div>
        <a
          href={`https://bsky.app/profile/${handle}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-neutral-500 hover:text-sky-500 transition-colors"
        >
          @{handle} ↗
        </a>
      </div>

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-3">
          {Array.from({ length: limit }).map((_, i) => (
            <div
              key={i}
              className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 animate-pulse space-y-2.5"
            >
              <div className="h-3 bg-neutral-200 dark:bg-neutral-800 rounded w-1/4" />
              <div className="h-4 bg-neutral-200 dark:bg-neutral-800 rounded w-5/6" />
              <div className="h-4 bg-neutral-200 dark:bg-neutral-800 rounded w-2/3" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="p-4 text-sm text-neutral-500 rounded-xl border border-neutral-200 dark:border-neutral-800">
          Gagal memuat update terbaru.{" "}
          <button
            type="button"
            onClick={fetchPosts}
            className="text-sky-500 hover:underline font-medium"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* Daftar Post */}
      {!loading && !error && (
        <div className="space-y-3">
          {posts.map((post) => {
            const rkey = post.uri.split("/").pop();
            const postUrl = `https://bsky.app/profile/${post.author.handle}/post/${rkey}`;
            const images = post.embed?.images ?? post.embed?.media?.images;
            const external = post.embed?.external ?? post.embed?.media?.external;

            return (
              <a
                key={post.cid}
                href={postUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white/60 dark:bg-neutral-950/40 hover:border-sky-500/40 transition-all group"
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300 group-hover:text-sky-500 transition-colors">
                    {post.author.displayName || handle}
                  </span>
                  <span className="text-xs text-neutral-400">
                    {formatRelativeTime(post.record.createdAt)}
                  </span>
                </div>

                {post.record.text && (
                  <p className="text-sm text-neutral-800 dark:text-neutral-200 whitespace-pre-line leading-relaxed">
                    {post.record.text}
                  </p>
                )}

                {images && images.length > 0 && (
                  <div
                    className={`mt-3 grid gap-2 ${
                      images.length > 1 ? "grid-cols-2" : "grid-cols-1"
                    }`}
                  >
                    {images.map((img, idx) => (
                      <img
                        key={idx}
                        src={img.thumb}
                        alt={img.alt || "Lampiran Bluesky"}
                        loading="lazy"
                        className="rounded-lg w-full max-h-60 object-cover border border-neutral-200/50 dark:border-neutral-800/50"
                      />
                    ))}
                  </div>
                )}

                {external && (
                  <div className="mt-3 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/50">
                    <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200 line-clamp-1">
                      {external.title}
                    </p>
                    {external.description && (
                      <p className="text-xs text-neutral-500 line-clamp-1 mt-0.5">
                        {external.description}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-4 mt-3 text-xs text-neutral-400">
                  <span>💬 {post.replyCount ?? 0}</span>
                  <span>🔁 {post.repostCount ?? 0}</span>
                  <span>❤️ {post.likeCount ?? 0}</span>
                </div>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
