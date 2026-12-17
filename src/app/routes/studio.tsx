import {json, ActionFunctionArgs, LoaderFunctionArgs, MetaFunction} from '@remix-run/node'
import {Form, Link, useActionData, useLoaderData, useNavigation, useSubmit} from '@remix-run/react'
import {FormEvent, useEffect, useState} from 'react'
import {
  getPlatformStatus,
  isStudioAuthenticated,
  loginStudio,
  logoutStudio,
  publishGalleryPhoto,
  publishLeafletWriting,
  publishSocialStatus,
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
    })
  }

  return json({
    authed: true as const,
    platforms: getPlatformStatus(),
  })
}

type ActionResult =
  | {ok: true; kind: 'status'; message: string; link: string; extras: string[]}
  | {ok: true; kind: 'photo'; message: string; link: string}
  | {ok: true; kind: 'writing'; message: string; link: string}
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

    return json<ActionResult>({ok: false, error: 'Aksi tidak dikenal.'}, {status: 400})
  } catch (err: any) {
    console.error('[studio action error]', err)
    return json<ActionResult>(
      {ok: false, error: err?.message || 'Terjadi kesalahan saat memproses permintaan.'},
      {status: 500},
    )
  }
}

/* ── Kompresi Gambar Otomatis di Browser (agar selalu < 900KB & lolos limit 4.5MB Vercel) ── */
async function compressImageFile(file: File, maxDim = 1600, maxBytes = 850_000): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= maxBytes) {
    return file
  }

  return new Promise(resolve => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = async () => {
      URL.revokeObjectURL(url)
      let {width, height} = img
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width)
          width = maxDim
        } else {
          width = Math.round((width * maxDim) / height)
          height = maxDim
        }
      }

      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(file)
        return
      }
      ctx.drawImage(img, 0, 0, width, height)

      let quality = 0.84
      let blob: Blob | null = null
      while (quality >= 0.45) {
        blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', quality))
        if (blob && blob.size <= maxBytes) break
        quality -= 0.12
      }

      if (!blob) {
        resolve(file)
        return
      }

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo'
      resolve(new File([blob], `${baseName}.jpg`, {type: 'image/jpeg'}))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(file)
    }
    img.src = url
  })
}

export default function StudioPage() {
  const {authed, platforms} = useLoaderData<typeof loader>()
  const actionData = useActionData<typeof action>()
  const navigation = useNavigation()
  const submit = useSubmit()
  const [isCompressing, setIsCompressing] = useState(false)
  const isSubmitting = isCompressing || navigation.state === 'submitting'

  const [tab, setTab] = useState<'status' | 'photo' | 'writing'>('status')
  const [statusText, setStatusText] = useState('')
  const [statusPreviews, setStatusPreviews] = useState<string[]>([])
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([])
  const [coverPreview, setCoverPreview] = useState<string | null>(null)

  useEffect(() => {
    if (actionData?.ok) {
      if (actionData.kind === 'status') {
        setStatusText('')
        setStatusPreviews([])
      } else if (actionData.kind === 'photo') {
        setPhotoPreviews([])
      } else if (actionData.kind === 'writing') {
        setCoverPreview(null)
      }
    }
  }, [actionData])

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

  const handleCompressedSubmit = async (
    e: FormEvent<HTMLFormElement>,
    fileFieldName: 'images' | 'photos' | 'cover',
    maxFiles: number,
  ) => {
    e.preventDefault()
    const form = e.currentTarget
    const rawData = new FormData(form)
    const rawFiles = rawData
      .getAll(fileFieldName)
      .filter((v): v is File => v instanceof File && v.size > 0)
      .slice(0, maxFiles)

    if (rawFiles.length === 0) {
      submit(form, {method: 'post', encType: 'multipart/form-data'})
      return
    }

    setIsCompressing(true)
    try {
      const compressed = await Promise.all(rawFiles.map(f => compressImageFile(f)))
      rawData.delete(fileFieldName)
      for (const file of compressed) {
        rawData.append(fileFieldName, file)
      }
      submit(rawData, {method: 'post', encType: 'multipart/form-data'})
    } finally {
      setIsCompressing(false)
    }
  }

  /* ── Tampilan Login ── */
  if (!authed) {
    return (
      <div className="max-w-md mx-auto px-5 py-16">
        <div className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#4a9eff] mb-2">
            Private Publisher
          </p>
          <h1 className="font-display text-[44px] text-[var(--n-f0f0f0)] tracking-[-0.02em] mb-1">
            Mutho Studio.
          </h1>
          <p className="text-[14px] text-[var(--n-777777)] mb-6">
            Satu pintu untuk Bluesky, Threads, X, Zeens Gallery, dan Leaflet Writing.
          </p>

          {actionData && !actionData.ok && (
            <div className="mb-4 rounded-xl border border-[#451a1a] bg-[var(--n-1f1010)] px-3.5 py-2.5 text-[13px] text-[#f87171]">
              {actionData.error}
            </div>
          )}

          <Form method="post" className="space-y-4">
            <input type="hidden" name="intent" value="login" />
            <div>
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
                Studio Password
              </label>
              <input
                type="password"
                name="password"
                required
                autoFocus
                placeholder="••••••••"
                className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2.5 text-[15px] text-[var(--n-f0f0f0)] outline-none focus:border-[#4a9eff]"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#4a9eff] px-4 py-2.5 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
              {isSubmitting ? 'Memeriksa...' : 'Masuk ke Studio'}
            </button>
          </Form>
        </div>
      </div>
    )
  }

  /* ── Tampilan Dashboard Studio ── */
  return (
    <div className="max-w-xl mx-auto px-5 py-7">
      <div className="flex items-center justify-between mb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#4a9eff]">
            Control Center
          </p>
          <h1 className="font-display text-[44px] text-[var(--n-f0f0f0)] leading-tight tracking-[-0.02em]">
            Mutho Studio<span className="text-[#4a9eff]">.</span>
          </h1>
        </div>
        <Form method="post">
          <input type="hidden" name="intent" value="logout" />
          <button
            type="submit"
            className="rounded-full border border-[var(--n-222222)] bg-[var(--n-141414)] px-3.5 py-1.5 font-mono text-[11px] text-[var(--n-888888)] hover:text-[var(--n-f0f0f0)] transition-colors">
            Keluar
          </button>
        </Form>
      </div>

      {platforms && (
        <div className="flex flex-wrap gap-2 mb-5">
          <StatusPill label="ATProto / Bluesky" active={platforms.atproto} />
          <StatusPill label="Threads API" active={platforms.threads} />
          <StatusPill label="X API" active={platforms.x} />
        </div>
      )}

      {actionData && (
        <div
          className={`mb-5 rounded-2xl border p-4 text-[14px] ${
            actionData.ok
              ? 'border-[#1e3a5f] bg-[var(--n-0f1722)] text-[var(--n-e0e0e0)]'
              : 'border-[#451a1a] bg-[var(--n-1f1010)] text-[#f87171]'
          }`}>
          {actionData.ok ? (
            <div className="space-y-1.5">
              <p className="font-medium text-[var(--n-f0f0f0)]">{actionData.message}</p>
              {actionData.kind === 'status' && actionData.extras.length > 0 && (
                <ul className="font-mono text-[12px] text-[var(--n-888888)] space-y-0.5">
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

      {/* 3-Tab Switcher */}
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-111111)] p-1 mb-6">
        {(
          [
            {id: 'status', label: 'Status'},
            {id: 'photo', label: 'Foto'},
            {id: 'writing', label: 'Writing'},
          ] as const
        ).map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex items-center justify-center rounded-xl py-2 font-mono text-[12px] tracking-wide transition-colors ${
              tab === item.id
                ? 'bg-[var(--n-1c1c1c)] text-[var(--n-f0f0f0)] border border-[var(--n-2a2a2a)]'
                : 'text-[var(--n-666666)] hover:text-[var(--n-aaaaaa)]'
            }`}>
            {item.label}
          </button>
        ))}
      </div>

      {/* ── TAB 1: STATUS (BLUESKY + THREADS + X) ── */}
      {tab === 'status' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={e => handleCompressedSubmit(e, 'images', 4)}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="status" />

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Catatan Harian
              </label>
              <span
                className={`font-mono text-[11px] ${
                  statusText.length > 300
                    ? 'text-[#f87171]'
                    : statusText.length > 280
                      ? 'text-[#fbbf24]'
                      : 'text-[var(--n-555555)]'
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
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-3.5 text-[15px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Lampiran Gambar (Opsional, maks. 4)
            </label>
            <input
              type="file"
              name="images"
              accept="image/*"
              multiple
              onChange={e => handlePreviewList(e.target.files, setStatusPreviews)}
              className="block w-full text-[13px] text-[var(--n-888888)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--n-1e1e1e)] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[var(--n-e0e0e0)]"
            />
            {statusPreviews.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                {statusPreviews.map((src, idx) => (
                  <div key={idx} className="space-y-1.5">
                    <img
                      src={src}
                      alt=""
                      className="h-28 w-full object-cover rounded-xl border border-[var(--n-242424)]"
                    />
                    <input
                      type="text"
                      name={`alt${idx}`}
                      placeholder={`Alt text foto ${idx + 1}`}
                      className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-2.5 py-1 text-[12px] text-[var(--n-cccccc)] outline-none focus:border-[#4a9eff]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[var(--n-1d1d1d)] pt-3.5 space-y-2.5">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
              Cross-Post Otomatis
            </p>
            <label className="flex items-center justify-between rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[var(--n-d4d4d8)]">
                Teruskan ke Threads
                {!platforms?.threads && (
                  <span className="ml-2 font-mono text-[11px] text-[var(--n-555555)]">(belum diatur)</span>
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

            <label className="flex items-center justify-between rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[var(--n-d4d4d8)]">
                Teruskan ke X (Twitter)
                {!platforms?.x && (
                  <span className="ml-2 font-mono text-[11px] text-[var(--n-555555)]">(belum diatur)</span>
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
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing ? 'Mengompres foto...' : isSubmitting ? 'Menerbitkan...' : 'Publish ke Bluesky'}
          </button>
        </Form>
      )}

      {/* ── TAB 2: FOTO ZEENS & GALLERY ── */}
      {tab === 'photo' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={e => handleCompressedSubmit(e, 'photos', 4)}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="photo" />

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Pilih Foto (Maks. 4 per post)
            </label>
            <input
              type="file"
              name="photos"
              accept="image/*"
              multiple
              required
              onChange={e => handlePreviewList(e.target.files, setPhotoPreviews)}
              className="block w-full text-[13px] text-[var(--n-888888)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--n-1e1e1e)] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[var(--n-e0e0e0)]"
            />
            {photoPreviews.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 mt-3">
                {photoPreviews.map((src, idx) => (
                  <img
                    key={idx}
                    src={src}
                    alt=""
                    className="h-32 w-full object-cover rounded-xl border border-[var(--n-242424)]"
                  />
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Caption / Cerita Singkat
            </label>
            <textarea
              name="caption"
              rows={2}
              placeholder="Catatan di balik foto ini..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-3 text-[14px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Alt Text (Deskripsi Foto)
            </label>
            <input
              type="text"
              name="alt"
              placeholder="Mis. Kopi sore di Depok..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2.5 text-[14px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <label className="flex items-center justify-between rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-3.5 py-2.5 cursor-pointer">
            <span className="text-[14px] text-[var(--n-d4d4d8)]">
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
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing
              ? 'Mengompres foto...'
              : isSubmitting
                ? 'Mengunggah ke PDS...'
                : 'Upload ke Zeens & Gallery'}
          </button>
        </Form>
      )}

      {/* ── TAB 3: WRITING KE LEAFLET ── */}
      {tab === 'writing' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={e => handleCompressedSubmit(e, 'cover', 1)}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="writing" />

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Judul Tulisan
            </label>
            <input
              type="text"
              name="title"
              required
              placeholder="Judul artikel..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2.5 font-display text-[18px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Ringkasan Singkat (SEO & Pratinjau)
            </label>
            <input
              type="text"
              name="description"
              placeholder="Satu atau dua kalimat pengantar..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2 text-[14px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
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
              className="block w-full text-[13px] text-[var(--n-888888)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--n-1e1e1e)] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[var(--n-e0e0e0)]"
            />
            {coverPreview && (
              <img
                src={coverPreview}
                alt=""
                className="mt-2.5 h-36 w-full object-cover rounded-xl border border-[var(--n-242424)]"
              />
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Isi Tulisan (Markdown)
              </label>
              <span className="font-mono text-[10px] text-[var(--n-555555)]">
                # Heading • **bold** • *italic* • &gt; Quote
              </span>
            </div>
            <textarea
              name="markdown"
              rows={11}
              required
              placeholder={`## Subjudul\n\nTulis ceritamu di sini. Mendukung **tebal**, *miring*, [tautan](https://mutho.my.id), kutipan (>), dan daftar (- item).`}
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-3.5 font-sans text-[15px] leading-relaxed text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Tags (Pisahkan dengan koma)
            </label>
            <input
              type="text"
              name="tags"
              placeholder="coffee, philosophy, life"
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2 font-mono text-[13px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing
              ? 'Mengompres sampul...'
              : isSubmitting
                ? 'Mengonversi & Menerbitkan...'
                : 'Publish ke Leaflet & Writing'}
          </button>
        </Form>
      )}
    </div>
  )
}

function StatusPill({label, active}: {label: string; active: boolean}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] px-3 py-1 font-mono text-[11px] text-[var(--n-999999)]">
      <span
        className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-[#4ade80]' : 'bg-[var(--n-444444)]'}`}
      />
      {label}
    </span>
  )
}
