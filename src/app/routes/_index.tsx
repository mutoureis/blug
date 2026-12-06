import { json, type MetaFunction } from "@remix-run/node";
import { Link, useLoaderData } from "@remix-run/react";
import LatestBluesky, { type BlueskyPost } from "../components/LatestBluesky";

interface LeafletRecord {
  uri: string;
  cid: string;
  value: {
    title?: string;
    description?: string;
    publishedAt?: string;
  };
}

interface ZeensRecord {
  uri: string;
  cid: string;
  value: {
    alt?: string;
    createdAt?: string;
    photo?: {
      ref?: {
        $link?: string;
      };
    };
  };
}

interface LoaderData {
  initialBlueskyPosts: BlueskyPost[];
  writings: { rkey: string; title: string; description: string; date: string }[];
  photos: { rkey: string; alt: string; imageUrl: string }[];
  did: string;
}

const HANDLE = "mutho.my.id";

export const meta: MetaFunction = () => {
  return [
    { title: "Mutho — Digital Garden & AT Protocol Hub" },
    {
      name: "description",
      content:
        "Personal hub, writings, gallery, and realtime Bluesky stream by Ahmad Muthohhar (Mutho).",
    },
  ];
};

export async function loader() {
  let did = "";
  let initialBlueskyPosts: BlueskyPost[] = [];
  let writings: LoaderData["writings"] = [];
  let photos: LoaderData["photos"] = [];

  try {
    const resolveRes = await fetch(
      `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(
        HANDLE
      )}`
    );
    if (resolveRes.ok) {
      const resolved = (await resolveRes.json()) as { did?: string };
      did = resolved.did ?? "";
    }

    const [feedRes, leafletRes, zeensRes] = await Promise.all([
      fetch(
        `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(
          HANDLE
        )}&limit=8&filter=posts_no_replies`
      ),
      did
        ? fetch(
            `https://bsky.social/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(
              did
            )}&collection=pub.leaflet.document&limit=4`
          )
        : Promise.resolve(null),
      did
        ? fetch(
            `https://bsky.social/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(
              did
            )}&collection=social.grain.gallery.item&limit=4`
          )
        : Promise.resolve(null),
    ]);

    if (feedRes.ok) {
      const feedData = (await feedRes.json()) as {
        feed?: { post: BlueskyPost; reason?: unknown }[];
      };
      initialBlueskyPosts = (feedData.feed ?? [])
        .filter((item) => !item.reason)
        .slice(0, 3)
        .map((item) => item.post);
    }

    if (leafletRes && leafletRes.ok) {
      const leafletData = (await leafletRes.json()) as {
        records?: LeafletRecord[];
      };
      writings = (leafletData.records ?? []).map((rec) => ({
        rkey: rec.uri.split("/").pop() ?? "",
        title: rec.value.title ?? "Untitled Note",
        description: rec.value.description ?? "",
        date: rec.value.publishedAt ?? "",
      }));
    }

    if (zeensRes && zeensRes.ok) {
      const zeensData = (await zeensRes.json()) as { records?: ZeensRecord[] };
      photos = (zeensData.records ?? [])
        .filter((rec) => rec.value.photo?.ref?.$link)
        .map((rec) => ({
          rkey: rec.uri.split("/").pop() ?? "",
          alt: rec.value.alt ?? "Photo",
          imageUrl: `https://cdn.bsky.app/img/feed_thumbnail/plain/${did}/${rec.value.photo?.ref?.$link}@jpeg`,
        }));
    }
  } catch {
    // Tetap render halaman meski salah satu endpoint AT Protocol lambat
  }

  return json<LoaderData>({
    initialBlueskyPosts,
    writings,
    photos,
    did,
  });
}

export default function Index() {
  const { initialBlueskyPosts, writings, photos } = useLoaderData<typeof loader>();

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Sidebar Profil (Sticky di Desktop) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-8 space-y-4">
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white/70 dark:bg-neutral-900/50 p-6 backdrop-blur-sm">
              <div className="flex items-center justify-between mb-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  AT Protocol Native
                </span>
                <Link
                  to="/studio"
                  className="text-xs px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-sky-500/50 transition-colors"
                >
                  Studio ↗
                </Link>
              </div>

              <h1 className="text-xl font-bold tracking-tight">
                Ahmad Muthohhar
              </h1>
              <p className="text-xs text-neutral-500 mt-0.5">@{HANDLE}</p>

              <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-3 leading-relaxed">
                Educator, web builder, and independent courier in Depok.
                Publishing writings, snapshots, and micro-updates on the open
                web.
              </p>

              <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-neutral-200/70 dark:border-neutral-800/70 text-xs">
                <a
                  href={`https://bsky.app/profile/${HANDLE}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 transition-colors font-medium"
                >
                  Bluesky
                </a>
                <a
                  href="https://github.com/mutho23"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:opacity-80 transition-opacity"
                >
                  GitHub
                </a>
              </div>
            </div>
          </aside>

          {/* Main Bento Grid Content */}
          <main className="lg:col-span-8 space-y-6">
            {/* Realtime Bluesky Feed */}
            <LatestBluesky limit={3} initialPosts={initialBlueskyPosts} />

            {/* Bento Row: Writings (Leaflet) & Gallery (Zeens) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Leaflet Writings */}
              <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white/70 dark:bg-neutral-900/50 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold tracking-tight">
                    Writings
                  </h2>
                  <span className="text-[11px] text-neutral-400">Leaflet</span>
                </div>

                {writings.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Belum ada tulisan terbaru.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {writings.map((item) => (
                      <div
                        key={item.rkey}
                        className="p-3 rounded-xl border border-neutral-200/70 dark:border-neutral-800/70 bg-white/50 dark:bg-neutral-950/40"
                      >
                        <h3 className="text-sm font-medium line-clamp-1">
                          {item.title}
                        </h3>
                        {item.description && (
                          <p className="text-xs text-neutral-500 line-clamp-2 mt-1">
                            {item.description}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Zeens Gallery */}
              <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white/70 dark:bg-neutral-900/50 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold tracking-tight">
                    Gallery
                  </h2>
                  <span className="text-[11px] text-neutral-400">Zeens</span>
                </div>

                {photos.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Belum ada foto di galeri.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {photos.map((photo) => (
                      <img
                        key={photo.rkey}
                        src={photo.imageUrl}
                        alt={photo.alt}
                        loading="lazy"
                        className="w-full h-28 object-cover rounded-xl border border-neutral-200/60 dark:border-neutral-800/60"
                      />
                    ))}
                  </div>
                )}
              </section>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
