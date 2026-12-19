import {useEffect} from 'react'
import {json, MetaFunction} from '@remix-run/node'
import {Link, useLoaderData} from '@remix-run/react'
import {getPosts} from '../../atproto/index.js'
import {useLanyard, DISCORD_STATUS_META, DISCORD_USER_ID} from '../hooks/use-lanyard.js'
import type {LanyardData} from '../hooks/use-lanyard.js'
import {formatDate} from '../lib/post-utils.js'
import {TopRow} from '../components/top-row'
import {getLastGood, setLastGood} from '../../redis/redis.js'

export const meta: MetaFunction = () => [
  {title: 'About | mutho.'},
  {name: 'description', content: 'About Mutho — hanya seorang guru dan murid abadi'},
]

type LatestPost = {rkey: string; title: string; publishedAt: string}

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

// Tulisan terbaru (hanya teks). getPosts sudah di-cache Redis (60 dtk). Gagal -> pakai data lama.
const getLatestPost = () => withLastGood<LatestPost>('home:latest-post', fetchLatestPost)

async function fetchLatestPost(): Promise<LatestPost | null> {
  try {
    const posts = await getPosts(undefined)
    const [first] = [...posts].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    if (!first) return null
    return {rkey: first.rkey, title: String(first.title), publishedAt: first.publishedAt}
  } catch (err) {
    console.error('Home latest post error:', err)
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
  const [post, presence] = await Promise.all([getLatestPost(), getPresence()])
  return json({post, presence})
}

const LANGUAGES = ['Indonesian', 'English', 'Turkish', 'Arabic']

export default function About() {
  const {post, presence} = useLoaderData<typeof loader>()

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
    <div className="home-grid mx-auto w-full max-w-3xl lg:max-w-[1120px] px-5 md:px-14 lg:px-10 pt-4 pb-0 sm:pt-12 lg:py-16 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)] lg:gap-16 xl:gap-24">

      {/* ── Kolom kiri: profil + tulisan terbaru (teks saja) ── */}
      <aside className="home-left">
        <Hero initial={presence as unknown as LanyardData | null} />

        <p className="text-[18px] text-[var(--n-8b8b93)] leading-[1.65] max-w-[540px] lg:max-w-none mb-5">
          A coffee addict who loves to ramble about manga, anime, movies, books, JRPGs, philosophy, and psychology.
        </p>

        {post && (
          <Link to={`/posts/${post.rkey}`} prefetch="intent" className="group block mb-7 lg:mb-4">
            <div className="eyebrow">Latest writing</div>
            <h3 className="font-display text-[34px] leading-[1.12] mt-2.5 text-[var(--n-f0f0f0)] transition-colors group-hover:text-[#4a9eff]">
              {post.title} →
            </h3>
            <p className="meta mt-2.5">{formatDate(new Date(post.publishedAt))}</p>
          </Link>
        )}
      </aside>

      {/* ── Kolom kanan: timeline ── */}
      <div className="home-right min-w-0 lg:pt-1">
        <Section label="Work Experience">
          <WorkItem company="Teacher" period="2022 — Present" current />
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

        <Section label="Languages" last>
          <li className="text-[20px] text-[var(--n-8b8b93)] leading-snug">{LANGUAGES.join(', ')}</li>
        </Section>

        <TopRow />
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

  const sizeCls = 'w-[84px] h-[84px] sm:w-[96px] sm:h-[96px] lg:w-[104px] lg:h-[104px]'
  const ringCls = 'rounded-full ring-1 ring-[#4a9eff]/60 ring-offset-2 ring-offset-[var(--n-0a0a0a)]'

  return (
    <section className="mb-5 lg:mb-6">
      <div className="flex items-center gap-5 sm:gap-6 lg:flex-col lg:items-start lg:gap-6">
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
                className="absolute bottom-0.5 right-0.5 w-[15px] h-[15px] sm:w-4 sm:h-4 rounded-full border-2 border-[var(--n-0a0a0a)]"
                style={{background: statusMeta.color}}
                title={statusMeta.label}
              />
            )}
          </a>
        )}

        <div className="min-w-0">
          <h1 className="font-display text-[64px] leading-none text-[var(--n-f0f0f0)] tracking-[-0.045em]">
            Mutho<span className="text-[#4a9eff]">.</span>
          </h1>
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

/* ── Timeline Work / Education / Community ── */

function Section({label, children, last}: {label: string; children: React.ReactNode; last?: boolean}) {
  return (
    <section className={`border-t border-[var(--n-1e1e1e)] pt-[26px] ${last ? 'pb-0' : 'pb-[18px]'}`}>
      <h2 className="eyebrow mb-[18px]">{label}</h2>
      <ul>{children}</ul>
    </section>
  )
}

function WorkItem({
  company,
  href,
  role,
  period,
  current,
}: {
  company: string
  href?: string
  role?: string
  period: string
  current?: boolean
}) {
  // Hanya yang masih berjalan (current) yang menyala; sisanya sedikit redup.
  const tone = current ? 'text-[var(--n-f0f0f0)]' : 'text-[var(--n-8b8b93)]'
  return (
    <li className="pb-[22px]">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={`block font-display text-[24px] leading-[1.2] ${tone}`}>
          <span className="underline decoration-[#4a9eff] decoration-1 underline-offset-[5px]">{company}</span>
        </a>
      ) : (
        <span className={`block font-display text-[24px] leading-[1.2] ${tone}`}>{company}</span>
      )}
      {role && <span className="block text-[19px] leading-[1.35] text-[var(--n-8b8b93)] mt-1.5">{role}</span>}
      <span className="meta block mt-[9px]">{period}</span>
    </li>
  )
}
