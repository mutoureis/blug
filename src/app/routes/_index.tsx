import {useEffect} from 'react'
import {VisitBadge} from '../components/visit-badge'
import {json, MetaFunction} from '@remix-run/node'
import {Link, useLoaderData} from '@remix-run/react'
import {getPosts} from '../../atproto/index.js'
import {useLanyard, DISCORD_STATUS_META, DISCORD_USER_ID} from '../hooks/use-lanyard.js'
import type {LanyardData} from '../hooks/use-lanyard.js'
import type {LeafletDocument} from 'src/types'
import {getDid} from '../../atproto/getDid.js'
import {NowPlayingWidget, NowPlayingCard} from '../components/now-playing-widget.js'
import {formatDate} from '../lib/post-utils.js'
import {ResilientImage} from '../components/resilient-image.js'
import {
  getCachedGallery,
  getCachedLatestPhoto,
  setCachedLatestPhoto,
  getLastGood,
  setLastGood,
} from '../../redis/redis.js'

export const meta: MetaFunction = () => [
  {title: 'About | mutho.'},
  {name: 'description', content: 'About Mutho — hanya seorang guru dan murid abadi'},
]

// Sambungan ke server gambar dibuka lebih awal supaya gambar kartu tidak menunggu handshake.
export const headers = () => ({
  Link: '<https://wsrv.nl>; rel=preconnect, <https://cdn.bsky.app>; rel=preconnect',
})

type LatestPost = {rkey: string; title: string; publishedAt: string; image: string | null}
type LatestPhoto = {thumb: string; alt: string; createdAt: string}

// Gambar pertama di dalam sebuah tulisan: cover kalau ada, kalau tidak blok gambar pertama
// (termasuk yang ada di dalam daftar). Pakai CDN Bluesky versi thumbnail supaya ringan.
function findPostImage(post: LeafletDocument): string | null {
  const cdn = (cid: string) => `https://cdn.bsky.app/img/feed_thumbnail/plain/${getDid()}/${cid}@jpeg`
  const cover = post.coverImage?.ref?.$link
  if (cover) return cdn(cover)
  for (const page of post.content?.pages ?? []) {
    for (const {block} of page.blocks) {
      if (block.$type === 'pub.leaflet.blocks.image' && block.image?.ref?.$link) return cdn(block.image.ref.$link)
      if (block.$type === 'pub.leaflet.blocks.list') {
        for (const child of block.children.content) {
          if (child.$type === 'pub.leaflet.blocks.image' && child.image?.ref?.$link) return cdn(child.image.ref.$link)
        }
      }
    }
  }
  return null
}

// "Terakhir yang berhasil": kalau pengambilan data baru gagal atau terlalu lama, pakai data lama (memori -> Redis)
// supaya kartu beranda tidak tiba-tiba kehilangan gambarnya. Penyebab utama gambar "kadang muncul kadang hilang":
// cache 60 dtk / 10 menit habis + Bluesky lambat -> fungsi mengembalikan null -> kartu jatuh ke versi tanpa gambar.
const _lastGood = new Map<string, unknown>()

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>(resolve => setTimeout(() => resolve(null), ms))])
}

async function withLastGood<T extends object>(key: string, fetcher: () => Promise<T | null>): Promise<T | null> {
  const fresh = await withTimeout(fetcher(), 3500)
  if (fresh) {
    // Tulis ke Redis hanya kalau isinya berubah
    if (JSON.stringify(_lastGood.get(key)) !== JSON.stringify(fresh)) {
      _lastGood.set(key, fresh)
      await setLastGood(key, fresh)
    }
    return fresh
  }
  const stale = (_lastGood.get(key) as T | undefined) ?? (await getLastGood<T>(key))
  if (stale) _lastGood.set(key, stale)
  return stale
}

// Tulisan terbaru. getPosts sudah di-cache Redis (60 dtk). Gagal -> pakai data lama, baru null kalau memang belum pernah ada.
const getLatestPost = () => withLastGood<LatestPost>('home:latest-post', fetchLatestPost)

async function fetchLatestPost(): Promise<LatestPost | null> {
  try {
    const posts = await getPosts(undefined)
    const [first] = [...posts].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    if (!first) return null
    return {rkey: first.rkey, title: String(first.title), publishedAt: first.publishedAt, image: findPostImage(first)}
  } catch (err) {
    console.error('Home latest post error:', err)
    return null
  }
}

// Foto terbaru dari Gallery. Urutan: cache Gallery -> cache khusus -> ambil langsung dari Bluesky
// (cuma ~2 request, timeout 4 dtk, lalu di-cache 10 menit) supaya beranda tidak ikut lambat.
const HANDLE = 'mutho.my.id'
const wsrv = (url: string, w: number, q: number) =>
  `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=${w}&q=${q}&output=webp&we=1`

const getLatestPhoto = () => withLastGood<LatestPhoto>('home:latest-photo', fetchLatestPhoto)

async function fetchLatestPhoto(): Promise<LatestPhoto | null> {
  try {
    const gallery = await getCachedGallery<{posts: {images: {thumb: string; alt: string}[]; createdAt: string}[]}>()
    const first = gallery?.posts?.[0]
    if (first?.images?.[0]) return {thumb: first.images[0].thumb, alt: first.images[0].alt, createdAt: first.createdAt}

    const cached = await getCachedLatestPhoto<LatestPhoto>()
    if (cached) return cached

    const t = () => ({signal: AbortSignal.timeout(4000)})
    const {did} = await (await fetch(`https://bsky.social/xrpc/com.atproto.identity.resolveHandle?handle=${HANDLE}`, t())).json()
    const list = await (
      await fetch(
        `https://bsky.social/xrpc/com.atproto.repo.listRecords?repo=${did}&collection=app.photosky.postMeta&limit=6&reverse=true`,
        t(),
      )
    ).json()
    for (const meta of list.records ?? []) {
      const rkey = String(meta.uri).split('/').pop()
      const res = await fetch(
        `https://bsky.social/xrpc/com.atproto.repo.getRecord?repo=${did}&collection=app.bsky.feed.post&rkey=${rkey}`,
        t(),
      )
      if (!res.ok) continue
      const {value} = await res.json()
      const img = (value?.embed?.images ?? value?.embed?.media?.images ?? []).find((i: any) => i?.image?.ref?.$link)
      if (!img) continue
      const blobUrl = `https://bsky.social/xrpc/com.atproto.sync.getBlob?did=${did}&cid=${img.image.ref.$link}`
      const photo: LatestPhoto = {
        thumb: wsrv(blobUrl, 480, 60),
        alt: img.alt ?? '',
        createdAt: value.createdAt ?? meta.value?.createdAt,
      }
      await setCachedLatestPhoto(photo)
      return photo
    }
    return null
  } catch (err) {
    console.error('Home latest photo error:', err)
    return null
  }
}

// Presence Discord diambil di SERVER lewat REST Lanyard, jadi avatar & status langsung ada di HTML pertama.
// Dulu avatar baru muncul setelah halaman selesai dimuat + WebSocket tersambung (itu yang terasa lambat).
// Timeout 1,5 dtk + cache memori 30 dtk supaya beranda tidak ikut tertahan kalau Lanyard lambat.
let _presence: {at: number; data: LanyardData} | null = null
async function getPresence(): Promise<LanyardData | null> {
  if (_presence && Date.now() - _presence.at < 30_000) return _presence.data
  try {
    const res = await fetch(`https://api.lanyard.rest/v1/users/${DISCORD_USER_ID}`, {signal: AbortSignal.timeout(1500)})
    if (!res.ok) return _presence?.data ?? null
    const body = await res.json()
    if (!body?.success) return _presence?.data ?? null
    _presence = {at: Date.now(), data: body.data as LanyardData}
    return _presence.data
  } catch {
    return _presence?.data ?? null
  }
}

export const loader = async () => {
  const [post, photo, presence] = await Promise.all([getLatestPost(), getLatestPhoto(), getPresence()])
  return json({post, photo, presence})
}

const LANGUAGES = ['Indonesian', 'English', 'Turkish', 'Arabic']

export default function About() {
  const {post, photo, presence} = useLoaderData<typeof loader>()

  // Desktop: scroll mouse di mana pun (termasuk kolom kiri) menggerakkan kolom kanan.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !window.matchMedia('(min-width: 1024px)').matches) return
      const right = document.querySelector<HTMLElement>('.home-right')
      if (!right || right.contains(e.target as Node)) return
      // Layar pendek: kalau isi kolom kiri terpotong, biarkan kolom kiri bisa di-scroll.
      const left = document.querySelector<HTMLElement>('.home-left')
      if (left && left.contains(e.target as Node) && left.scrollHeight > left.clientHeight + 1) return
      e.preventDefault()
      right.scrollBy({top: e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY})
    }
    window.addEventListener('wheel', onWheel, {passive: false})
    return () => window.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div className="home-grid mx-auto w-full max-w-3xl lg:max-w-[1120px] px-6 md:px-14 lg:px-10 pt-8 pb-3 sm:py-12 lg:py-16 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)] lg:gap-16 xl:gap-24">

      {/* ── Kolom kiri: profil (menempel saat scroll di desktop) ── */}
      <aside className="home-left">

        <Hero initial={presence as unknown as LanyardData | null} />

        <p className="font-sans text-[15px] sm:text-[16px] text-[var(--n-c9c9cf)] leading-[1.75] max-w-[540px] lg:max-w-none mb-6 lg:mb-8">
          A vagabond, forever teacher and student. A coffee addict who loves to ramble about coffee,
          manga, anime, movies, books, JRPGs, philosophy, and psychology.
        </p>

        {/* Now playing — di HP & desktop tampil di sini (kartu lengkap dengan progress) */}
        <NowPlayingCard className="mb-6 lg:mb-8" />
        <VisitBadge />
      </aside>

      {/* ── Kolom kanan: tulisan/foto terbaru + timeline ── */}
      <div className="home-right min-w-0 lg:pt-1">
        {/* Dua kartu atas: tulisan terbaru & foto terbaru. Sekaligus jalan pintas ke Writing/Gallery. */}
        <HomeTiles post={post} photo={photo} />

        <Section label="Work Experience">
          <WorkItem company="Teacher" period="2022 — Present" />
          <WorkItem company="Web Developer" period="2018 — 2022" />
          <WorkItem company="IT Support" period="2016 — 2018" />
          <WorkItem company="Accountant" period="2015 — 2016" />
          <WorkItem company="Turkish - Indonesian Translator" period="2013 — 2015" />
        </Section>

        <Section label="Education">
          <WorkItem company="Universitas Jambi" role="Jambi, Indonesia" period="2018 — 2022" />
          <WorkItem company="Sulaimaniyah Boarding School" role="Istanbul, Turkey" period="2009 — 2013" />
        </Section>

        <Section label="Community">
          <WorkItem company="KIKEN" href="https://discord.gg/DNcNBQaqgM" role="Discord Server" period="Dec 2026 — Present" />
        </Section>

        <Section label="Languages">
          <li className="text-[16px] text-[var(--n-f0f0f0)]">{LANGUAGES.join(', ')}</li>
        </Section>
      </div>

    </div>
  )
}

/* ── Hero: avatar bercincin + nama + status Discord live (Lanyard) ── */

function Hero({initial}: {initial: LanyardData | null}) {
  const live = useLanyard()
  // Pakai data dari server dulu; begitu WebSocket tersambung, data live yang menggantikan.
  const data = live.data ?? initial
  const status = data ? 'ready' : live.status
  const statusMeta = data ? DISCORD_STATUS_META[data.discord_status] ?? DISCORD_STATUS_META.offline : null

  const avatarUrl = data?.discord_user.avatar
    ? `https://cdn.discordapp.com/avatars/${data.discord_user.id}/${data.discord_user.avatar}.${
        data.discord_user.avatar.startsWith('a_') ? 'gif' : 'png'
      }?size=256`
    : null
  const avatarDecorationUrl = data?.discord_user.avatar_decoration_data
    ? `https://cdn.discordapp.com/avatar-decoration-presets/${data.discord_user.avatar_decoration_data.asset}.png?size=256`
    : null

  // Custom status (type 4) dan aktivitas lain (game/app). Spotify sudah punya kartu sendiri.
  const customStatus = data?.activities.find(a => a.type === 4)
  const otherActivities = (data?.activities ?? []).filter(a => a.type !== 4 && a.type !== 2 && !/spotify|youtube music|yt music/i.test(a.name))
  const hasExtras = Boolean(customStatus?.state || customStatus?.emoji || otherActivities.length > 0)

  const sizeCls = 'w-[84px] h-[84px] sm:w-[120px] sm:h-[120px] lg:w-[112px] lg:h-[112px]'
  const ringCls = 'rounded-full ring-2 ring-[#4a9eff]/45 ring-offset-[3px] ring-offset-[var(--n-0a0a0a)]'

  return (
    <section className="mb-5 lg:mb-6">
      <div className="flex items-center gap-4 sm:gap-6 lg:flex-col lg:items-start lg:gap-6">
        {status === 'loading' ? (
          <div className={`skeleton-line ${sizeCls} rounded-full shrink-0`} aria-hidden="true" />
        ) : (
          <a
            href={`https://discord.com/users/${data?.discord_user.id ?? DISCORD_USER_ID}`}
            target="_blank"
            rel="noopener noreferrer"
            title={data?.discord_user.global_name || data?.discord_user.username || 'Mutho on Discord'}
            className={`group relative inline-block shrink-0 ${sizeCls}`}>
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt="Mutho's Discord avatar"
                className={`w-full h-full ${ringCls} transition-transform group-hover:scale-[1.03]`}
              />
            ) : (
              <div
                className={`w-full h-full flex items-center justify-center text-white text-3xl sm:text-4xl font-display ${ringCls}`}
                style={{background: 'linear-gradient(135deg, #4a9eff, #7c6ff7)'}}
                aria-hidden="true">
                M
              </div>
            )}
            {avatarDecorationUrl && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center transition-transform group-hover:scale-[1.03]">
                <img src={avatarDecorationUrl} alt="" className="w-[118%] h-[118%] max-w-none" />
              </div>
            )}
            {statusMeta && (
              <span
                className="absolute bottom-0.5 right-0.5 w-5 h-5 sm:w-6 sm:h-6 rounded-full border-[3px] border-[var(--n-0a0a0a)]"
                style={{background: statusMeta.color}}
                title={statusMeta.label}
              />
            )}
          </a>
        )}

        <div className="min-w-0">
          <h1 className="font-display text-[52px]  leading-none text-[var(--n-f0f0f0)] tracking-[-0.045em]">
            Mutho<span className="text-[#4a9eff]">.</span>
          </h1>
          {statusMeta && (
            <p className="font-mono text-[12px] text-[var(--n-8b8b93)] mt-2 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full shrink-0" style={{background: statusMeta.color}} />
              {statusMeta.label} on Discord
            </p>
          )}
        </div>
      </div>

      {hasExtras && (
        <div className="mt-4 rounded-xl border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] p-3 flex flex-col gap-2 max-w-[420px]">
          {customStatus && (customStatus.state || customStatus.emoji) && (
            <div className="font-mono text-sm text-[var(--n-f0f0f0)] flex items-center gap-1.5">
              {customStatus.emoji && !customStatus.emoji.id && <span>{customStatus.emoji.name}</span>}
              {customStatus.state && <span className="truncate">{customStatus.state}</span>}
            </div>
          )}
          {otherActivities.map(activity => (
            <div key={activity.id} className="font-mono text-sm text-[var(--n-cccccc)] truncate">
              <span className="text-[var(--n-666666)]">{activityVerb(activity.type)} </span>
              {activity.name}
              {activity.details && <span className="text-[var(--n-888888)]"> — {activity.details}</span>}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

/** Discord activity `type` → the verb Discord's own client uses for it. */
function activityVerb(type: number): string {
  switch (type) {
    case 0:
      return 'Playing'
    case 1:
      return 'Streaming'
    case 2:
      return 'Listening to'
    case 3:
      return 'Watching'
    case 5:
      return 'Competing in'
    default:
      return 'Using'
  }
}

/* ── Kartu tulisan terbaru + foto terbaru (HP) ── */

// Gambar di kartu diredupkan (filter + lapisan gelap, makin gelap ke bawah) supaya teks putih selalu terbaca,
// bahkan di atas gambar yang sangat terang (mis. panel manga putih).
const IMG_DIM = {filter: 'brightness(0.72) saturate(0.9)'}
const DIM_OVERLAY = {background: 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.62) 50%, rgba(0,0,0,0.48) 100%)'}
const TEXT_SHADOW = {textShadow: '0 1px 8px rgba(0,0,0,0.65)'}

function HomeTiles({post, photo}: {post: LatestPost | null; photo: LatestPhoto | null}) {
  const cardCls = 'relative block h-[168px] lg:h-[210px] rounded-2xl border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] overflow-hidden transition-transform active:scale-[0.98] lg:hover:border-[#2c2c32]'
  return (
    <div className="grid grid-cols-2 gap-2.5 lg:gap-4 mb-8 lg:mb-14">
      {post ? (
        post.image ? (
          // Tulisan terbaru punya gambar -> tampil seperti kartu foto: gambar penuh + judul di atas gradasi
          <Link to={`/posts/${post.rkey}`} prefetch="intent" className={cardCls}>
            <ResilientImage src={post.image} className="absolute inset-0 w-full h-full object-cover" style={IMG_DIM} />
            <div className="absolute inset-0" style={DIM_OVERLAY} aria-hidden="true" />
            <span
              className="absolute top-3 left-3.5 lg:top-4 lg:left-5 font-mono text-[10px] lg:text-[11px]  text-[#f0f0f0]"
              style={{textShadow: '0 1px 6px rgba(0,0,0,0.7)'}}>
              Latest writing
            </span>
            <div className="absolute inset-x-0 bottom-0 p-3.5 lg:p-5">
              <h3 className="font-display text-[18px] lg:text-[21px] leading-snug text-[#f0f0f0] line-clamp-3" style={TEXT_SHADOW}>{post.title}</h3>
              <p className="font-mono text-[11px] text-[#d4d4da] mt-1.5" style={TEXT_SHADOW}>{formatDate(post.publishedAt)}</p>
            </div>
          </Link>
        ) : (
          <Link to={`/posts/${post.rkey}`} prefetch="intent" className={`${cardCls} p-3.5 lg:p-5 flex flex-col justify-between`}>
            <span className="font-mono text-[10px]  text-[#4a9eff]">Latest writing</span>
            <div>
              <h3 className="font-display text-[18px] lg:text-[21px] leading-snug text-[var(--n-f0f0f0)] line-clamp-4">{post.title}</h3>
              <p className="font-mono text-[11px] text-[var(--n-8b8b93)] mt-2">{formatDate(post.publishedAt)}</p>
            </div>
          </Link>
        )
      ) : (
        <NavTile to="/blog" title="Writing →" hint="latest posts" icon="blog" />
      )}

      {photo ? (
        <Link to="/gallery" prefetch="intent" className={cardCls} aria-label="Gallery — latest photo">
          <ResilientImage
            src={photo.thumb}
            alt={photo.alt || 'Latest photo from the gallery'}
            className="absolute inset-0 w-full h-full object-cover"
            style={IMG_DIM}
          />
          <div className="absolute inset-0" style={DIM_OVERLAY} aria-hidden="true" />
          <span
            className="absolute top-3 left-3.5 lg:top-4 lg:left-5 font-mono text-[10px] lg:text-[11px]  text-[#f0f0f0]"
            style={{textShadow: '0 1px 6px rgba(0,0,0,0.7)'}}>
            Latest photo
          </span>
          <div className="absolute inset-x-0 bottom-0 p-3.5 lg:p-5">
            <div className="font-mono text-[14px] lg:text-[16px] text-[#f0f0f0]" style={TEXT_SHADOW}>Gallery →</div>
            <div className="font-mono text-[11px] text-[#d4d4da] mt-0.5" style={TEXT_SHADOW}>{formatDate(photo.createdAt)}</div>
          </div>
        </Link>
      ) : (
        <NavTile to="/gallery" title="Gallery →" hint="photos & moments" icon="gallery" />
      )}
    </div>
  )
}

/* ── Kartu navigasi biasa (cadangan kalau data tulisan/foto tidak tersedia) ── */

function NavTile({to, title, hint, icon}: {to: string; title: string; hint: string; icon: 'blog' | 'gallery'}) {
  return (
    <Link
      to={to}
      prefetch="intent"
      className="flex flex-col justify-between min-h-[92px] rounded-2xl border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] p-3.5 transition-transform active:scale-[0.98]">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#4a9eff"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-[22px] h-[22px]"
        aria-hidden="true">
        {icon === 'blog' ? (
          <>
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z" />
            <path d="M14 3v6h6M8.5 13h7M8.5 17h4.5" />
          </>
        ) : (
          <>
            <rect x="3" y="3" width="18" height="18" rx="2.5" />
            <circle cx="8.5" cy="9" r="1.6" />
            <path d="M21 16.5l-5.2-5.2a1.5 1.5 0 0 0-2.1 0L5 20" />
          </>
        )}
      </svg>
      <div>
        <div className="font-mono text-[14px] text-[var(--n-f0f0f0)]">{title}</div>
        <div className="font-sans text-[11.5px] text-[var(--n-8b8b93)] mt-0.5">{hint}</div>
      </div>
    </Link>
  )
}

/* ── Timeline Work / Community ── */

function Section({label, children}: {label: string; children: React.ReactNode}) {
  return (
    <section className="grid gap-2 border-t border-[var(--n-1f1f1f)] py-5 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-6 lg:py-6">
      <h2 className="font-sans text-[14px] leading-7 text-[var(--n-8b8b93)]">{label}</h2>
      <ul>{children}</ul>
    </section>
  )
}

function WorkItem({
  company,
  href,
  role,
  period,
}: {
  company: string
  href?: string
  role?: string
  period: string
}) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 py-1">
      <div className="min-w-0">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[16px] text-[var(--n-f0f0f0)] underline decoration-[var(--n-3f3f46)] underline-offset-4 hover:decoration-[#4a9eff]">
            {company}
          </a>
        ) : (
          <span className="text-[16px] text-[var(--n-f0f0f0)]">{company}</span>
        )}
        {role && <span className="block text-[13px] text-[var(--n-8b8b93)]">{role}</span>}
      </div>
      <span className="font-mono text-[12px] text-[var(--n-8b8b93)] whitespace-nowrap">{period}</span>
    </li>
  )
}
