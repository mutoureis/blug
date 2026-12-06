import {json, ActionFunctionArgs, LoaderFunctionArgs, MetaFunction} from '@remix-run/node'
import {Form, Link, useActionData, useLoaderData, useNavigation, useRevalidator, useSearchParams} from '@remix-run/react'
import {useEffect, useRef, useState} from 'react'
import {
  fetchUnifiedNotifications,
  getPlatformStatus,
  isStudioAuthenticated,
  loginStudio,
  logoutStudio,
  markInboxAllRead,
  publishGalleryPhoto,
  publishLeafletWriting,
  publishSocialStatus,
  replyToNotification,
  requireStudioAuth,
} from '../lib/studio.server.js'

export const meta: MetaFunction = () => [
  {title: 'Studio | mutho.'},
  {name: 'robots', content: 'noindex, nofollow'},
]

export const loader = async ({request}: LoaderFunctionArgs) => {
  const authed = await isStudioAuthenticated(request)
  if (!authed) {
    return json({
      authed: false as const,
      platforms: null,
      inbox: {items: [], unreadCount: 0},
    })
  }

  const [platforms, inbox] = await Promise.all([
    Promise.resolve(getPlatformStatus()),
    fetchUnifiedNotifications(),
  ])

  return json({
    authed: true as const,
    platforms,
    inbox,
  })
}

type ActionResult =
  | {ok: true; kind: 'status'; message: string; link: string; extras: string[]}
  | {ok: true; kind: 'photo'; message: string; link: string}
  | {ok: true; kind: 'writing'; message: string; link: string}
  | {ok: true; kind: 'inbox'; message: string}
  | {ok: false; error: string}

export const action = async ({request}: ActionFunctionArgs) => {
  const formData = await request.formData()
  const intent = String(formData.get('intent') || '')

  if (intent === 'login') {
    const password = String(formData.get('password') || '')
    const res = await loginStudio(request, password)
    if (res instanceof Response) return res
    return json<ActionResult>(res, {status: 401})
  }

  if (intent === 'logout') {
    return logoutStudio(request)
  }

  await requireStudioAuth(request)

  try {
    if (intent === 'status') {
      const text = String(formData.get('text') || '')
      const files = formData.getAll('images').filter((v): v is File => v instanceof File)
      const alts = [
        String(formData.get('alt0') || ''),
        String(formData.get('alt1') || ''),
        String(formData.get('alt2') || ''),
        String(formData.get('alt3') || ''),
      ]
      const crossThreads = formData.get('crossThreads') === 'on'
      const crossX = formData.get('crossX') === 'on'

      const out = await publishSocialStatus({text, files, alts, crossThreads, crossX})
      const extras = [out.threadsStatus, out.xStatus].filter((x): x is string => Boolean(x))

      return json<ActionResult>({
        ok: true,
        kind: 'status',
        message: 'Postingan berhasil diterbitkan ke Bluesky.',
        link: out.bskyUrl,
        extras,
      })
    }

    if (intent === 'photo') {
      const files = formData.getAll('photos').filter((v): v is File => v instanceof File)
      const caption = String(formData.get('caption') || '')
      const alt = String(formData.get('alt') || '')
      const alsoPostToBluesky = formData.get('alsoPostToBluesky') === 'on'

      const out = await publishGalleryPhoto({files, caption, alt, alsoPostToBluesky})
      return json<ActionResult>({
        ok: true,
        kind: 'photo',
        message: `${out.count} foto berhasil diunggah ke Zeens & Gallery.`,
        link: '/gallery',
      })
    }

    if (intent === 'writing') {
      const title = String(formData.get('title') || '')
      const description = String(formData.get('description') || '')
      const markdown = String(formData.get('markdown') || '')
      const tagsRaw = String(formData.get('tags') || '')
      const cover = formData.get('cover')
      const coverFile = cover instanceof File && cover.size > 0 ? cover : null

      const out = await publishLeafletWriting({title, description, markdown, tagsRaw, coverFile})
      return json<ActionResult>({
        ok: true,
        kind: 'writing',
        message: `Tulisan "${out.title}" terbit di Leaflet & Writing.`,
        link: `/posts/${out.rkey}`,
      })
    }

    if (intent === 'mark_read') {
      await markInboxAllRead()
      return json<ActionResult>({
        ok: true,
        kind: 'inbox',
        message: 'Semua notifikasi ditandai sudah dibaca.',
      })
    }

    if (intent === 'reply_notif') {
      const platform = formData.get('platform') === 'threads' ? 'threads' : 'bluesky'
      const text = String(formData.get('replyText') || '')
      const targetId = String(formData.get('targetId') || '')
      const targetCid = String(formData.get('targetCid') || '') || undefined
      const rootUri = String(formData.get('rootUri') || '') || undefined
      const rootCid = String(formData.get('rootCid') || '') || undefined

      const msg = await replyToNotification({
        platform,
        text,
        targetId,
        targetCid,
        rootUri,
        rootCid,
      })
      return json<ActionResult>({
        ok: true,
        kind: 'inbox',
        message: msg,
      })
    }

    return json<ActionResult>({ok: false, error: 'Aksi tidak dikenal.'}, {status: 400})
  } catch (err: any) {
    console.error('[studio action error]', err)
    return json<ActionResult>(
      {ok: false, error: err?.message || 'Terjadi kesalahan saat memproses permintaan.'},
      {status: 500},
    )
  }
}

function formatRelativeTime(iso: string) {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (diffSec < 60) return `${diffSec}d lalu`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m lalu`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}j lalu`
  const diffDay = Math.floor(diffHour / 24)
  return `${diffDay}h lalu`
}

export default function StudioPage() {
  const {authed, platforms, inbox} = useLoaderData<typeof loader>()
  const actionData = useActionData<typeof action>()
  const navigation = useNavigation()
  const revalidator = useRevalidator()
  const isSubmitting = navigation.state === 'submitting'

  const [searchParams] = useSearchParams()
  const initialTabParam = searchParams.get('tab')
  const initialFilterParam = searchParams.get('filter')
  const initialReplyParam = searchParams.get('reply')

  const [tab, setTab] = useState<'status' | 'photo' | 'writing' | 'inbox'>(
    initialTabParam === 'inbox' || initialTabParam === 'photo' || initialTabParam === 'writing'
      ? initialTabParam
      : 'status',
  )
  const [inboxFilter, setInboxFilter] = useState<'all' | 'bluesky' | 'threads'>(
    initialFilterParam === 'threads' || initialFilterParam === 'bluesky'
      ? initialFilterParam
      : 'all',
  )
  const [openReplyId, setOpenReplyId] = useState<string | null>(initialReplyParam)
  const [highlightedId, setHighlightedId] = useState<string | null>(initialReplyParam)
  const [statusText, setStatusText] = useState('')
  const [statusPreviews, setStatusPreviews] = useState<string[]>([])
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([])
  const [coverPreview, setCoverPreview] = useState<string | null>(null)
  const prevTopNotifId = useRef<string | null>(inbox.items[0]?.id ?? null)

  // Sinkronkan URL deep-link dari notifikasi Discord (?tab=inbox&filter=threads&reply=...)
  useEffect(() => {
    const t = searchParams.get('tab')
    const f = searchParams.get('filter')
    const r = searchParams.get('reply')
    if (t === 'inbox' || t === 'photo' || t === 'writing' || t === 'status') {
      setTab(t)
    }
    if (f === 'threads' || f === 'bluesky' || f === 'all') {
      setInboxFilter(f)
    }
    if (r) {
      setOpenReplyId(r)
      setHighlightedId(r)
      setTimeout(() => {
        document.getElementById(`notif-${r}`)?.scrollIntoView({behavior: 'smooth', block: 'center'})
      }, 150)
    }
  }, [searchParams])

  useEffect(() => {
    if (actionData?.ok) {
      if (actionData.kind === 'status') {
        setStatusText('')
        setStatusPreviews([])
      } else if (actionData.kind === 'photo') {
        setPhotoPreviews([])
      } else if (actionData.kind === 'writing') {
        setCoverPreview(null)
      } else if (actionData.kind === 'inbox') {
        setOpenReplyId(null)
      }
    }
  }, [actionData])

  // Auto-refresh Inbox tiap 60 detik selama aplikasi terbuka + notif browser lokal jika ada balasan baru
  useEffect(() => {
    if (!authed) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && revalidator.state === 'idle') {
        revalidator.revalidate()
      }
    }, 60_000)
    return () => clearInterval(timer)
  }, [authed, revalidator])

  useEffect(() => {
    const newest = inbox.items[0]
    if (!newest) return
    if (prevTopNotifId.current && newest.id !== prevTopNotifId.current && !newest.isRead) {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(`${newest.platform === 'threads' ? 'Threads' : 'Bluesky'} • ${newest.authorHandle}`, {
          body: newest.text,
        })
        n.onclick = () => window.open(newest.webUrl, '_blank')
      }
    }
    prevTopNotifId.current = newest.id
  }, [inbox.items])

  const handlePreviewList = (files: FileList | null, setter: (urls: string[]) => void) => {
    if (!files || files.length === 0) {
      setter([])
      return
    }
    const urls = Array.from(files)
      .slice(0, 4)
      .map(f => URL.createObjectURL(f))
    setter(urls)
  }

  /* ── Tampilan Login ── */
  if (!authed) {
    return (
      <div className="max-w-md mx-auto px-5 py-16">
        <div className="rounded-2xl border border-[#1f1f1f] bg-[#121212] p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#4a9eff] mb-2">
            Private Publisher
          </p>
          <h1 className="font-display text-[28px] text-[#f0f0f0] tracking-[-0.02em] mb-1">
            Mutho Studio.
          </h1>
          <p className="text-[14px] text-[#777] mb-6">
            Satu pintu untuk Bluesky, Threads, X, Zeens Gallery, dan Leaflet Writing.
          </p>

          {actionData && !actionData.ok && (
            <div className="mb-4 rounded-xl border border-[#451a1a] bg-[#1f1010] px-3.5 py-2.5 text-[13px] text-[#f87171]">
              {actionData.error}
            </div>
          )}

          <Form method="post" className="space-y-4">
            <input type="hidden" name="intent" value="login" />
            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
                Studio Password
              </label>
              <input
                type="password"
                name="password"
                required
                autoFocus
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] px-3.5 py-2.5 text-[15px] text-[#f0f0f0] outline-none focus:border-[#4a9eff]"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#4a9eff] px-4 py-2.5 font-mono text-[13px] font-medium text-[#0a0a0a] hover:opacity-90 disabled:opacity-50 transition-opacity">
              {isSubmitting ? 'Memeriksa...' : 'Masuk ke Studio'}
            </button>
          </Form>
        </div>
      </div>
    )
  }

  const filteredNotifs = inbox.items.filter(item =>
    inboxFilter === 'all' ? true : item.platform === inboxFilter,
  )

  /* ── Tampilan Dashboard Studio ── */
  return (
    <div className="max-w-xl mx-auto px-5 py-7">
      <div className="flex items-center justify-between mb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#4a9eff]">
            Control Center
          </p>
          <h1 className="font-display text-[28px] text-[#f0f0f0] leading-tight tracking-[-0.02em]">
            Mutho Studio<span className="text-[#4a9eff]">.</span>
          </h1>
        </div>
        <Form method="post">
          <input type="hidden" name="intent" value="logout" />
          <button
            type="submit"
            className="rounded-full border border-[#222] bg-[#141414] px-3.5 py-1.5 font-mono text-[11px] text-[#888] hover:text-[#f0f0f0] transition-colors">
            Keluar
          </button>
        </Form>
      </div>

      {platforms && (
        <div className="flex flex-wrap gap-2 mb-5">
          <StatusPill label="ATProto / Bluesky" active={platforms.atproto} />
          <StatusPill label="Threads API" active={platforms.threads} />
          <StatusPill label="X API" active={platforms.x} />
          <StatusPill label="Discord Push" active={platforms.discordPush} />
        </div>
      )}

      {actionData && (
        <div
          className={`mb-5 rounded-2xl border p-4 text-[14px] ${
            actionData.ok
              ? 'border-[#1e3a5f] bg-[#0f1722] text-[#e0e0e0]'
              : 'border-[#451a1a] bg-[#1f1010] text-[#f87171]'
          }`}>
          {actionData.ok ? (
            <div className="space-y-1.5">
              <p className="font-medium text-[#f0f0f0]">{actionData.message}</p>
              {actionData.kind === 'status' && actionData.extras.length > 0 && (
                <ul className="font-mono text-[12px] text-[#888] space-y-0.5">
                  {actionData.extras.map((ex, idx) => (
                    <li key={idx}>• {ex}</li>
                  ))}
                </ul>
              )}
              {'link' in actionData && actionData.link && (
                <div className="pt-1">
                  {actionData.link.startsWith('http') ? (
                    <a
                      href={actionData.link}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                      Lihat postingan →
                    </a>
                  ) : (
                    <Link
                      to={actionData.link}
                      className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                      Lihat hasil di website →
                    </Link>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p>{actionData.error}</p>
          )}
        </div>
      )}

      {/* 4-Tab Switcher */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-[#1f1f1f] bg-[#111] p-1 mb-6">
        {(
          [
            {id: 'status', label: 'Status'},
            {id: 'photo', label: 'Foto'},
            {id: 'writing', label: 'Writing'},
            {id: 'inbox', label: 'Inbox', badge: inbox.unreadCount},
          ] as const
        ).map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`relative flex items-center justify-center gap-1.5 rounded-xl py-2 font-mono text-[12px] tracking-wide transition-colors ${
              tab === item.id
                ? 'bg-[#1c1c1c] text-[#f0f0f0] border border-[#2a2a2a]'
                : 'text-[#666] hover:text-[#aaa]'
            }`}>
            <span>{item.label}</span>
            {'badge' in item && item.badge > 0 && (
              <span className="rounded-full bg-[#4a9eff] px-1.5 py-0.2 font-mono text-[10px] font-bold text-[#0a0a0a]">
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── TAB 1: STATUS (BLUESKY + THREADS + X) ── */}
      {tab === 'status' && (
        <Form
          method="post"
          encType="multipart/form-data"
          className="rounded-2xl border border-[#1f1f1f] bg-[#121212] p-5 space-y-4">
          <input type="hidden" name="intent" value="status" />

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[#666]">
                Catatan Harian
              </label>
              <span
                className={`font-mono text-[11px] ${
                  statusText.length > 300
                    ? 'text-[#f87171]'
                    : statusText.length > 280
                      ? 'text-[#fbbf24]'
                      : 'text-[#555]'
                }`}>
                {statusText.length}/300
              </span>
            </div>
            <textarea
              name="text"
              rows={4}
              value={statusText}
              onChange={e => setStatusText(e.target.value)}
              placeholder="Apa yang sedang kamu pikirkan atau kerjakan hari ini?"
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] p-3.5 text-[15px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Lampiran Gambar (Opsional, maks. 4)
            </label>
            <input
              type="file"
              name="images"
              accept="image/*"
              multiple
              onChange={e => handlePreviewList(e.target.files, setStatusPreviews)}
              className="block w-full text-[13px] text-[#888] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1e1e1e] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[#e0e0e0]"
            />
            {statusPreviews.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                {statusPreviews.map((src, idx) => (
                  <div key={idx} className="space-y-1.5">
                    <img
                      src={src}
                      alt=""
                      className="h-28 w-full object-cover rounded-xl border border-[#242424]"
                    />
                    <input
                      type="text"
                      name={`alt${idx}`}
                      placeholder={`Alt text foto ${idx + 1}`}
                      className="w-full rounded-lg border border-[#222] bg-[#0a0a0a] px-2.5 py-1 text-[12px] text-[#ccc] outline-none focus:border-[#4a9eff]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[#1d1d1d] pt-3.5 space-y-2.5">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#666]">
              Cross-Post Otomatis
            </p>
            <label className="flex items-center justify-between rounded-xl border border-[#222] bg-[#0d0d0d] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[#d4d4d8]">
                Teruskan ke Threads
                {!platforms?.threads && (
                  <span className="ml-2 font-mono text-[11px] text-[#555]">(belum diatur)</span>
                )}
              </span>
              <input
                type="checkbox"
                name="crossThreads"
                defaultChecked={Boolean(platforms?.threads)}
                disabled={!platforms?.threads}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-[#222] bg-[#0d0d0d] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[#d4d4d8]">
                Teruskan ke X (Twitter)
                {!platforms?.x && (
                  <span className="ml-2 font-mono text-[11px] text-[#555]">(belum diatur)</span>
                )}
              </span>
              <input
                type="checkbox"
                name="crossX"
                defaultChecked={Boolean(platforms?.x)}
                disabled={!platforms?.x}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || statusText.length > 300}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[#0a0a0a] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isSubmitting ? 'Menerbitkan...' : 'Publish ke Bluesky'}
          </button>
        </Form>
      )}

      {/* ── TAB 2: FOTO ZEENS & GALLERY ── */}
      {tab === 'photo' && (
        <Form
          method="post"
          encType="multipart/form-data"
          className="rounded-2xl border border-[#1f1f1f] bg-[#121212] p-5 space-y-4">
          <input type="hidden" name="intent" value="photo" />

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Pilih Foto (Maks. 4 per post)
            </label>
            <input
              type="file"
              name="photos"
              accept="image/*"
              multiple
              required
              onChange={e => handlePreviewList(e.target.files, setPhotoPreviews)}
              className="block w-full text-[13px] text-[#888] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1e1e1e] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[#e0e0e0]"
            />
            {photoPreviews.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                {photoPreviews.map((src, idx) => (
                  <img
                    key={idx}
                    src={src}
                    alt=""
                    className="h-32 w-full object-cover rounded-xl border border-[#242424]"
                  />
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Caption / Cerita Singkat
            </label>
            <textarea
              name="caption"
              rows={2}
              placeholder="Catatan di balik foto ini..."
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] p-3 text-[14px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Alt Text (Deskripsi Foto)
            </label>
            <input
              type="text"
              name="alt"
              placeholder="Mis. Kopi sore di Depok..."
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] px-3.5 py-2.5 text-[14px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <label className="flex items-center justify-between rounded-xl border border-[#222] bg-[#0d0d0d] px-3.5 py-2.5 cursor-pointer">
            <span className="text-[14px] text-[#d4d4d8]">
              Ikut tampilkan di feed Bluesky
            </span>
            <input
              type="checkbox"
              name="alsoPostToBluesky"
              defaultChecked
              className="h-4 w-4 accent-[#4a9eff]"
            />
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[#0a0a0a] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isSubmitting ? 'Mengunggah ke PDS...' : 'Upload ke Zeens & Gallery'}
          </button>
        </Form>
      )}

      {/* ── TAB 3: WRITING KE LEAFLET ── */}
      {tab === 'writing' && (
        <Form
          method="post"
          encType="multipart/form-data"
          className="rounded-2xl border border-[#1f1f1f] bg-[#121212] p-5 space-y-4">
          <input type="hidden" name="intent" value="writing" />

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Judul Tulisan
            </label>
            <input
              type="text"
              name="title"
              required
              placeholder="Judul artikel..."
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] px-3.5 py-2.5 font-display text-[18px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Ringkasan Singkat (SEO & Pratinjau)
            </label>
            <input
              type="text"
              name="description"
              placeholder="Satu atau dua kalimat pengantar..."
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] px-3.5 py-2 text-[14px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Gambar Sampul (Opsional)
            </label>
            <input
              type="file"
              name="cover"
              accept="image/*"
              onChange={e => {
                const file = e.target.files?.[0]
                setCoverPreview(file ? URL.createObjectURL(file) : null)
              }}
              className="block w-full text-[13px] text-[#888] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1e1e1e] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[#e0e0e0]"
            />
            {coverPreview && (
              <img
                src={coverPreview}
                alt=""
                className="mt-2.5 h-36 w-full object-cover rounded-xl border border-[#242424]"
              />
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[#666]">
                Isi Tulisan (Markdown)
              </label>
              <span className="font-mono text-[10px] text-[#555]">
                # Heading • **bold** • *italic* • &gt; Quote
              </span>
            </div>
            <textarea
              name="markdown"
              rows={11}
              required
              placeholder={`## Subjudul\n\nTulis ceritamu di sini. Mendukung **tebal**, *miring*, [tautan](https://mutho.my.id), kutipan (>), dan daftar (- item).`}
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] p-3.5 font-sans text-[15px] leading-relaxed text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#666] mb-1.5">
              Tags (Pisahkan dengan koma)
            </label>
            <input
              type="text"
              name="tags"
              placeholder="coffee, philosophy, life"
              className="w-full rounded-xl border border-[#242424] bg-[#0a0a0a] px-3.5 py-2 font-mono text-[13px] text-[#f0f0f0] placeholder-[#444] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[#0a0a0a] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isSubmitting ? 'Mengonversi & Menerbitkan...' : 'Publish ke Leaflet & Writing'}
          </button>
        </Form>
      )}

      {/* ── TAB 4: INBOX NOTIFIKASI (BLUESKY & THREADS) ── */}
      {tab === 'inbox' && (
        <div className="space-y-4">
          {/* Toolbar Filter & Tandai Dibaca */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#1f1f1f] bg-[#121212] p-3">
            <div className="flex items-center gap-1">
              {(
                [
                  {id: 'all', label: 'Semua'},
                  {id: 'bluesky', label: 'Bluesky'},
                  {id: 'threads', label: 'Threads'},
                ] as const
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setInboxFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    inboxFilter === f.id
                      ? 'bg-[#222] text-[#f0f0f0]'
                      : 'text-[#666] hover:text-[#aaa]'
                  }`}>
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => revalidator.revalidate()}
                className="rounded-lg border border-[#222] bg-[#0d0d0d] px-2.5 py-1 font-mono text-[11px] text-[#888] hover:text-[#f0f0f0]">
                {revalidator.state === 'loading' ? 'Memuat...' : 'Refresh'}
              </button>

              {inbox.unreadCount > 0 && (
                <Form method="post">
                  <input type="hidden" name="intent" value="mark_read" />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#1e3a5f] px-2.5 py-1 font-mono text-[11px] text-[#60a5fa] hover:opacity-90">
                    Tandai Dibaca
                  </button>
                </Form>
              )}
            </div>
          </div>

          {/* Daftar Kartu Notifikasi */}
          {filteredNotifs.length === 0 ? (
            <div className="rounded-2xl border border-[#1f1f1f] bg-[#121212] p-8 text-center">
              <p className="font-mono text-[12px] text-[#666]">
                Belum ada balasan atau mention terbaru.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredNotifs.map(item => (
                <div
                  key={item.id}
                  id={`notif-${item.id}`}
                  className={`rounded-2xl border p-4 space-y-3 transition-shadow ${
                    highlightedId === item.id ? 'ring-1 ring-[#4a9eff]' : ''
                  } ${
                    item.isRead
                      ? 'border-[#1d1d1d] bg-[#111]'
                      : 'border-[#1e3a5f] bg-[#12161d]'
                  }`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                            item.platform === 'threads'
                              ? 'bg-white/10 text-[#f0f0f0]'
                              : 'bg-[#4a9eff]/15 text-[#4a9eff]'
                          }`}>
                          {item.platform}
                        </span>
                        <span className="font-medium text-[14px] text-[#f0f0f0] truncate">
                          {item.authorName}
                        </span>
                        <span className="font-mono text-[11px] text-[#666] truncate">
                          {item.authorHandle}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#555] shrink-0">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>

                  <p className="text-[14px] text-[#d4d4d8] leading-relaxed whitespace-pre-wrap">
                    {item.text}
                  </p>

                  <div className="flex items-center justify-between pt-1 border-t border-[#1c1c1c]">
                    <button
                      type="button"
                      onClick={() => setOpenReplyId(openReplyId === item.id ? null : item.id)}
                      className="font-mono text-[11px] text-[#888] hover:text-[#4a9eff]">
                      {openReplyId === item.id ? 'Tutup balasan' : 'Balas cepat'}
                    </button>

                    <a
                      href={item.webUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-[#4a9eff] hover:underline">
                      Buka di web {item.platform === 'threads' ? 'Threads' : 'Bluesky'} →
                    </a>
                  </div>

                  {openReplyId === item.id && (
                    <Form method="post" className="pt-2 space-y-2">
                      <input type="hidden" name="intent" value="reply_notif" />
                      <input type="hidden" name="platform" value={item.platform} />
                      <input type="hidden" name="targetId" value={item.replyTargetId} />
                      {item.replyTargetCid && (
                        <input type="hidden" name="targetCid" value={item.replyTargetCid} />
                      )}
                      {item.replyRootUri && (
                        <input type="hidden" name="rootUri" value={item.replyRootUri} />
                      )}
                      {item.replyRootCid && (
                        <input type="hidden" name="rootCid" value={item.replyRootCid} />
                      )}
                      <textarea
                        name="replyText"
                        rows={2}
                        required
                        placeholder={`Balas ${item.authorHandle}...`}
                        className="w-full rounded-xl border border-[#262626] bg-[#0a0a0a] p-2.5 text-[13px] text-[#f0f0f0] placeholder-[#555] outline-none focus:border-[#4a9eff]"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="rounded-lg bg-[#4a9eff] px-3.5 py-1.5 font-mono text-[11px] font-medium text-[#0a0a0a] hover:opacity-90 disabled:opacity-50">
                          {isSubmitting ? 'Mengirim...' : 'Kirim Balasan'}
                        </button>
                      </div>
                    </Form>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function StatusPill({label, active}: {label: string; active: boolean}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1f1f1f] bg-[#121212] px-3 py-1 font-mono text-[11px] text-[#999]">
      <span
        className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-[#4ade80]' : 'bg-[#444]'}`}
      />
      {label}
    </span>
  )
}
