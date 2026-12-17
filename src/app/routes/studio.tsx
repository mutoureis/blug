import {json, ActionFunctionArgs, LoaderFunctionArgs, MetaFunction} from '@remix-run/node'
import {Form, Link, useActionData, useLoaderData, useNavigation, useSubmit} from '@remix-run/react'
import {FormEvent, useEffect, useMemo, useState} from 'react'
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
import {
  PLATFORM_LIMITS,
  THREADS_PRESET_TAGS,
  ZEENS_PRESET_TAGS,
  parseTagList,
  sanitizeThreadsTag,
  splitTextIntoThread,
} from '../lib/text-splitter.js'
import {
  LeafletEditor,
  createEmptyBlock,
  serializeBlocksForSubmit,
  type EditorBlock,
} from '../components/leaflet-editor.js'
import type {AspectRatio} from '../../types.js'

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
  | {
      ok: true
      kind: 'status'
      message: string
      link: string
      threadsUrl?: string
      xUrl?: string
      extras: string[]
    }
  | {ok: true; kind: 'photo'; message: string; link: string; bskyUrl?: string; extras: string[]}
  | {ok: true; kind: 'writing'; message: string; link: string}
  | {ok: false; error: string}

function parseAspectList(formData: FormData, prefix: string, count: number): (AspectRatio | undefined)[] {
  const out: (AspectRatio | undefined)[] = []
  for (let i = 0; i < count; i++) {
    const raw = String(formData.get(`${prefix}${i}`) || '')
    try {
      const parsed = JSON.parse(raw)
      if (parsed?.width > 0 && parsed?.height > 0) {
        out.push({width: Math.round(parsed.width), height: Math.round(parsed.height)})
        continue
      }
    } catch {
      // abaikan
    }
    out.push(undefined)
  }
  return out
}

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
      const alts = [0, 1, 2, 3].map(i => String(formData.get(`alt${i}`) || ''))
      const aspectRatios = parseAspectList(formData, 'aspect', 4)
      const rawVideo = formData.get('video')
      const videoFile = rawVideo instanceof File && rawVideo.size > 0 ? rawVideo : null
      const videoAlt = String(formData.get('videoAlt') || '')
      const videoAspectRatio = parseAspectList(formData, 'videoAspect', 1)[0]
      const addCounter = formData.get('addCounter') === 'on'
      const crossThreads = formData.get('crossThreads') === 'on'
      const threadsTag = String(formData.get('threadsTag') || '')
      const crossX = formData.get('crossX') === 'on'

      const out = await publishSocialStatus({
        text,
        files,
        alts,
        aspectRatios,
        videoFile,
        videoAlt,
        videoAspectRatio,
        addCounter,
        crossThreads,
        threadsTag,
        crossX,
      })
      const extras = [out.threadsStatus, out.xStatus].filter((x): x is string => Boolean(x))

      return json<ActionResult>({
        ok: true,
        kind: 'status',
        message:
          out.bskyCount > 1
            ? `Thread berhasil diterbitkan ke Bluesky (${out.bskyCount} bagian).`
            : 'Postingan berhasil diterbitkan ke Bluesky.',
        link: out.bskyUrl,
        threadsUrl: out.threadsUrl,
        xUrl: out.xUrl,
        extras,
      })
    }

    if (intent === 'photo') {
      const files = formData.getAll('photos').filter((v): v is File => v instanceof File)
      const alts = [0, 1, 2, 3].map(i => String(formData.get(`photoAlt${i}`) || ''))
      const aspectRatios = parseAspectList(formData, 'photoAspect', 4)
      const caption = String(formData.get('caption') || '')
      const tagsRaw = String(formData.get('tags') || '')
      const appendTagsToBsky = formData.get('appendTagsToBsky') === 'on'
      const location = String(formData.get('location') || '')
      const lang = String(formData.get('lang') || 'id')
      const contentLabel = String(formData.get('contentLabel') || 'none')
      const alsoPostToBluesky = formData.get('alsoPostToBluesky') === 'on'
      const crossThreads = formData.get('crossThreads') === 'on'
      const threadsTag = String(formData.get('threadsTag') || '')
      const crossX = formData.get('crossX') === 'on'

      const out = await publishGalleryPhoto({
        files,
        alts,
        aspectRatios,
        caption,
        tagsRaw,
        appendTagsToBsky,
        location,
        lang,
        contentLabel,
        alsoPostToBluesky,
        crossThreads,
        threadsTag,
        crossX,
      })
      return json<ActionResult>({
        ok: true,
        kind: 'photo',
        message: `${out.count} foto berhasil diunggah ke Zeens & Gallery.`,
        link: '/gallery',
        bskyUrl: out.bskyUrl,
        extras: out.extras,
      })
    }

    if (intent === 'writing') {
      const title = String(formData.get('title') || '')
      const description = String(formData.get('description') || '')
      const markdown = String(formData.get('markdown') || '')
      const blocksJson = String(formData.get('blocksJson') || '')
      const tagsRaw = String(formData.get('tags') || '')
      const cover = formData.get('cover')
      const coverFile = cover instanceof File && cover.size > 0 ? cover : null

      const out = await publishLeafletWriting({
        title,
        description,
        markdown,
        blocksJson,
        formData,
        tagsRaw,
        coverFile,
      })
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

/* ── Kompresi Gambar Otomatis di Browser (< 850KB agar lolos limit Vercel) ── */

type StagedPhoto = {
  id: string
  file: File
  previewUrl: string
  alt: string
  aspectRatio?: AspectRatio
}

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

async function readImageAspect(file: File): Promise<AspectRatio | undefined> {
  return new Promise(resolve => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve({width: img.naturalWidth || 1, height: img.naturalHeight || 1})
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(undefined)
    }
    img.src = url
  })
}

/* ── Komponen Pemilih Topic Tag Threads ── */

function ThreadsTagPicker({
  selectedPreset,
  customTag,
  onSelectPreset,
  onChangeCustom,
}: {
  selectedPreset: string
  customTag: string
  onSelectPreset: (tag: string) => void
  onChangeCustom: (val: string) => void
}) {
  const effectiveRaw = selectedPreset === '__custom__' ? customTag : selectedPreset
  const sanitized = sanitizeThreadsTag(effectiveRaw)

  return (
    <div className="rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--n-777777)]">
          Threads Topic Tag (maks. 1 tag)
        </span>
        {sanitized && (
          <span className="font-mono text-[10px] text-[#4a9eff]">
            #{sanitized}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => onSelectPreset('')}
          className={`rounded-full px-2.5 py-1 font-mono text-[11px] border transition-colors ${
            selectedPreset === ''
              ? 'border-[#4a9eff] bg-[#13253a] text-[#4a9eff]'
              : 'border-[var(--n-242424)] bg-[var(--n-141414)] text-[var(--n-888888)] hover:text-[var(--n-e0e0e0)]'
          }`}>
          Tanpa tag
        </button>

        {THREADS_PRESET_TAGS.map(tag => (
          <button
            key={tag}
            type="button"
            onClick={() => onSelectPreset(tag)}
            className={`rounded-full px-2.5 py-1 font-mono text-[11px] border transition-colors ${
              selectedPreset === tag
                ? 'border-[#4a9eff] bg-[#13253a] text-[#4a9eff]'
                : 'border-[var(--n-242424)] bg-[var(--n-141414)] text-[var(--n-888888)] hover:text-[var(--n-e0e0e0)]'
            }`}>
            {tag}
          </button>
        ))}

        <button
          type="button"
          onClick={() => onSelectPreset('__custom__')}
          className={`rounded-full px-2.5 py-1 font-mono text-[11px] border transition-colors ${
            selectedPreset === '__custom__'
              ? 'border-[#4a9eff] bg-[#13253a] text-[#4a9eff]'
              : 'border-[var(--n-242424)] bg-[var(--n-141414)] text-[var(--n-888888)] hover:text-[var(--n-e0e0e0)]'
          }`}>
          Custom...
        </button>
      </div>

      {selectedPreset === '__custom__' && (
        <div>
          <input
            type="text"
            value={customTag}
            onChange={e => onChangeCustom(e.target.value)}
            maxLength={50}
            placeholder="Ketik tag custom (tanpa . atau &)"
            className="w-full rounded-lg border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3 py-1.5 font-mono text-[12px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
          />
          <p className="mt-1 font-mono text-[10px] text-[var(--n-555555)]">
            Maks. 50 karakter. Karakter titik (.) dan &amp; otomatis dihapus sesuai aturan Threads API.
          </p>
        </div>
      )}
    </div>
  )
}

export default function StudioPage() {
  const {authed, platforms} = useLoaderData<typeof loader>()
  const actionData = useActionData<typeof action>()
  const navigation = useNavigation()
  const submit = useSubmit()
  const [isCompressing, setIsCompressing] = useState(false)
  const isSubmitting = isCompressing || navigation.state === 'submitting'

  const [tab, setTab] = useState<'status' | 'photo' | 'writing'>('status')

  /* ── State Tab Status ── */
  const [statusText, setStatusText] = useState('')
  const [statusPhotos, setStatusPhotos] = useState<StagedPhoto[]>([])
  const [statusVideo, setStatusVideo] = useState<{
    file: File
    previewUrl: string
    alt: string
    aspectRatio?: AspectRatio
  } | null>(null)
  const [addCounter, setAddCounter] = useState(true)
  const [crossThreads, setCrossThreads] = useState(Boolean(platforms?.threads))
  const [crossX, setCrossX] = useState(Boolean(platforms?.x))
  const [threadsPresetTag, setThreadsPresetTag] = useState('')
  const [threadsCustomTag, setThreadsCustomTag] = useState('')

  /* ── State Tab Foto (Zeens) ── */
  const [zeensPhotos, setZeensPhotos] = useState<StagedPhoto[]>([])
  const [zeensCaption, setZeensCaption] = useState('')
  const [zeensTags, setZeensTags] = useState('')
  const [zeensLocation, setZeensLocation] = useState('')
  const [zeensLang, setZeensLang] = useState('id')
  const [zeensLabel, setZeensLabel] = useState('none')
  const [zeensCrossThreads, setZeensCrossThreads] = useState(false)
  const [zeensThreadsPreset, setZeensThreadsPreset] = useState('')
  const [zeensThreadsCustom, setZeensThreadsCustom] = useState('')

  /* ── State Tab Writing (Leaflet Visual) ── */
  const [writingTitle, setWritingTitle] = useState('')
  const [writingDesc, setWritingDesc] = useState('')
  const [writingTags, setWritingTags] = useState('')
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState<string | null>(null)
  const [editorBlocks, setEditorBlocks] = useState<EditorBlock[]>(() => [
    createEmptyBlock('text'),
  ])

  useEffect(() => {
    if (actionData?.ok) {
      if (actionData.kind === 'status') {
        setStatusText('')
        setStatusPhotos([])
        setStatusVideo(null)
      } else if (actionData.kind === 'photo') {
        setZeensPhotos([])
        setZeensCaption('')
        setZeensTags('')
        setZeensLocation('')
      } else if (actionData.kind === 'writing') {
        setWritingTitle('')
        setWritingDesc('')
        setWritingTags('')
        setCoverFile(null)
        setCoverPreview(null)
        setEditorBlocks([createEmptyBlock('text')])
      }
    }
  }, [actionData])

  // Live preview jumlah bagian thread per platform
  const threadCounts = useMemo(() => {
    const trimmed = statusText.trim()
    if (!trimmed) return {bsky: 0, threads: 0, x: 0}
    return {
      bsky: splitTextIntoThread(trimmed, PLATFORM_LIMITS.bluesky, {
        mode: 'grapheme',
        addCounter,
      }).length,
      threads: splitTextIntoThread(trimmed, PLATFORM_LIMITS.threads, {
        mode: 'utf8',
        addCounter,
      }).length,
      x: splitTextIntoThread(trimmed, PLATFORM_LIMITS.x, {
        mode: 'x',
        addCounter,
      }).length,
    }
  }, [statusText, addCounter])

  const addPhotosToList = async (
    fileList: FileList | null,
    current: StagedPhoto[],
    setter: (next: StagedPhoto[]) => void,
    maxFiles = 4,
  ) => {
    if (!fileList || fileList.length === 0) return
    const remaining = maxFiles - current.length
    if (remaining <= 0) return
    const chosen = Array.from(fileList).slice(0, remaining)
    const staged: StagedPhoto[] = []
    for (const file of chosen) {
      const aspectRatio = await readImageAspect(file)
      staged.push({
        id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        alt: '',
        aspectRatio,
      })
    }
    setter([...current, ...staged])
  }

  const movePhoto = (
    list: StagedPhoto[],
    setter: (next: StagedPhoto[]) => void,
    index: number,
    delta: -1 | 1,
  ) => {
    const target = index + delta
    if (target < 0 || target >= list.length) return
    const copy = [...list]
    const [item] = copy.splice(index, 1)
    copy.splice(target, 0, item)
    setter(copy)
  }

  const toggleZeensPresetTag = (tag: string) => {
    const current = parseTagList(zeensTags)
    const exists = current.some(t => t.toLowerCase() === tag.toLowerCase())
    const next = exists
      ? current.filter(t => t.toLowerCase() !== tag.toLowerCase())
      : [...current, tag]
    setZeensTags(next.join(', '))
  }

  const handleStatusSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formData = new FormData(e.currentTarget)
    const effectiveTag =
      threadsPresetTag === '__custom__' ? threadsCustomTag : threadsPresetTag
    formData.set('threadsTag', sanitizeThreadsTag(effectiveTag) ?? '')

    setIsCompressing(true)
    try {
      formData.delete('images')
      formData.delete('video')
      if (statusVideo) {
        formData.set('video', statusVideo.file)
        formData.set('videoAlt', statusVideo.alt)
        if (statusVideo.aspectRatio) {
          formData.set('videoAspect0', JSON.stringify(statusVideo.aspectRatio))
        }
      } else {
        for (let i = 0; i < statusPhotos.length; i++) {
          const compressed = await compressImageFile(statusPhotos[i].file)
          formData.append('images', compressed)
          formData.set(`alt${i}`, statusPhotos[i].alt)
          if (statusPhotos[i].aspectRatio) {
            formData.set(`aspect${i}`, JSON.stringify(statusPhotos[i].aspectRatio))
          }
        }
      }
      submit(formData, {method: 'post', encType: 'multipart/form-data'})
    } finally {
      setIsCompressing(false)
    }
  }

  const handlePhotoSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (zeensPhotos.length === 0) return
    const formData = new FormData(e.currentTarget)
    const effectiveTag =
      zeensThreadsPreset === '__custom__' ? zeensThreadsCustom : zeensThreadsPreset
    formData.set('threadsTag', sanitizeThreadsTag(effectiveTag) ?? '')

    setIsCompressing(true)
    try {
      formData.delete('photos')
      for (let i = 0; i < zeensPhotos.length; i++) {
        const compressed = await compressImageFile(zeensPhotos[i].file)
        formData.append('photos', compressed)
        formData.set(`photoAlt${i}`, zeensPhotos[i].alt)
        if (zeensPhotos[i].aspectRatio) {
          formData.set(`photoAspect${i}`, JSON.stringify(zeensPhotos[i].aspectRatio))
        }
      }
      submit(formData, {method: 'post', encType: 'multipart/form-data'})
    } finally {
      setIsCompressing(false)
    }
  }

  const handleWritingSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formData = new FormData()
    formData.set('intent', 'writing')
    formData.set('title', writingTitle)
    formData.set('description', writingDesc)
    formData.set('tags', writingTags)

    setIsCompressing(true)
    try {
      if (coverFile) {
        const compressedCover = await compressImageFile(coverFile)
        formData.set('cover', compressedCover)
      }

      const {serialized, imageEntries} = serializeBlocksForSubmit(editorBlocks)
      formData.set('blocksJson', JSON.stringify(serialized))

      for (const entry of imageEntries) {
        const compressedInline = await compressImageFile(entry.file)
        formData.set(entry.fieldName, compressedInline)
      }

      submit(formData, {method: 'post', encType: 'multipart/form-data'})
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
              {'extras' in actionData && actionData.extras.length > 0 && (
                <ul className="font-mono text-[12px] text-[var(--n-888888)] space-y-0.5">
                  {actionData.extras.map((ex, idx) => (
                    <li key={idx}>• {ex}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-3 pt-1">
                {actionData.link.startsWith('http') ? (
                  <a
                    href={actionData.link}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                    Lihat di Bluesky →
                  </a>
                ) : (
                  <Link
                    to={actionData.link}
                    className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                    Lihat hasil di website →
                  </Link>
                )}
                {actionData.kind === 'status' && actionData.threadsUrl && (
                  <a
                    href={actionData.threadsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                    Lihat di Threads →
                  </a>
                )}
                {actionData.kind === 'status' && actionData.xUrl && (
                  <a
                    href={actionData.xUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                    Lihat di X →
                  </a>
                )}
                {actionData.kind === 'photo' && actionData.bskyUrl && (
                  <a
                    href={actionData.bskyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[12px] text-[#4a9eff] hover:underline">
                    Lihat di Bluesky →
                  </a>
                )}
              </div>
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

      {/* ── TAB 1: STATUS (BLUESKY + THREADS + X + AUTO-THREAD) ── */}
      {tab === 'status' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={handleStatusSubmit}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="status" />

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Catatan Harian / Thread
              </label>
              <span className="font-mono text-[11px] text-[var(--n-777777)]">
                {statusText.length} karakter
              </span>
            </div>
            <textarea
              name="text"
              rows={5}
              value={statusText}
              onChange={e => setStatusText(e.target.value)}
              placeholder="Apa yang sedang kamu pikirkan? Jika melewati batas karakter, otomatis dibuatkan thread reply di Bluesky, Threads & X."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-3.5 text-[15px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />

            {/* Live Preview Pembagian Thread */}
            {statusText.trim().length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="rounded-full border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--n-999999)]">
                  Bluesky: {threadCounts.bsky} bagian
                </span>
                <span className="rounded-full border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--n-999999)]">
                  Threads: {threadCounts.threads} bagian
                </span>
                <span className="rounded-full border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--n-999999)]">
                  X: {threadCounts.x} bagian
                </span>
              </div>
            )}
          </div>

          <label className="flex items-center justify-between rounded-xl border border-[var(--n-202020)] bg-[var(--n-0d0d0d)] px-3.5 py-2 cursor-pointer">
            <span className="text-[13px] text-[var(--n-aaaaaa)]">
              Otomatis beri nomor urut saat menjadi thread (1/3, 2/3...)
            </span>
            <input
              type="checkbox"
              name="addCounter"
              checked={addCounter}
              onChange={e => setAddCounter(e.target.checked)}
              className="h-4 w-4 accent-[#4a9eff]"
            />
          </label>

          {/* Lampiran Gambar (maks. 4) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Lampiran Media (Opsional)
              </label>
              <span className="font-mono text-[11px] text-[var(--n-555555)]">
                {statusVideo ? '1 video' : `${statusPhotos.length} / 4 foto`}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {!statusVideo && statusPhotos.length < 4 && (
                <label className="cursor-pointer rounded-lg border border-[var(--n-262626)] bg-[var(--n-1a1a1a)] px-3 py-1.5 font-mono text-[12px] text-[var(--n-e0e0e0)] hover:border-[#4a9eff] transition-colors">
                  + Pilih Foto
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={e => {
                      void addPhotosToList(e.target.files, statusPhotos, setStatusPhotos, 4)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}

              {statusPhotos.length === 0 && !statusVideo && (
                <label className="cursor-pointer rounded-lg border border-[var(--n-262626)] bg-[var(--n-1a1a1a)] px-3 py-1.5 font-mono text-[12px] text-[#4a9eff] hover:border-[#4a9eff] transition-colors">
                  + Upload Video (MP4/MOV)
                  <input
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm,video/*"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      const previewUrl = URL.createObjectURL(file)
                      setStatusVideo({file, previewUrl, alt: ''})
                      const probe = document.createElement('video')
                      probe.preload = 'metadata'
                      probe.onloadedmetadata = () => {
                        if (probe.videoWidth && probe.videoHeight) {
                          setStatusVideo(prev =>
                            prev && prev.previewUrl === previewUrl
                              ? {...prev, aspectRatio: {width: probe.videoWidth, height: probe.videoHeight}}
                              : prev,
                          )
                        }
                      }
                      probe.src = previewUrl
                    }}
                  />
                </label>
              )}
            </div>

            {statusVideo && (
              <div className="space-y-2 rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] p-2.5">
                <div className="relative">
                  <video
                    src={statusVideo.previewUrl}
                    controls
                    playsInline
                    className="max-h-56 w-full rounded-lg border border-[var(--n-242424)] bg-black"
                  />
                  <button
                    type="button"
                    onClick={() => setStatusVideo(null)}
                    className="absolute top-2 right-2 h-6 w-6 rounded-full bg-black/75 text-[12px] text-white">
                    ×
                  </button>
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-[var(--n-777777)]">
                  <span className="truncate max-w-[70%]">{statusVideo.file.name}</span>
                  <span className={statusVideo.file.size > 4_000_000 ? 'text-[#f87171]' : ''}>
                    {(statusVideo.file.size / (1024 * 1024)).toFixed(2)} MB
                  </span>
                </div>
                {statusVideo.file.size > 4_000_000 && (
                  <p className="font-mono text-[11px] text-[#f87171]">
                    Ukuran video melebihi 4 MB — upload langsung lewat Vercel dibatasi ~4.5 MB. Kompres videonya dulu agar tidak gagal.
                  </p>
                )}
                <input
                  type="text"
                  value={statusVideo.alt}
                  onChange={e =>
                    setStatusVideo(prev => (prev ? {...prev, alt: e.target.value} : null))
                  }
                  placeholder="Alt text / deskripsi video (opsional)"
                  className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-2.5 py-1.5 text-[12px] text-[var(--n-cccccc)] outline-none focus:border-[#4a9eff]"
                />
              </div>
            )}

            {statusPhotos.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5">
                {statusPhotos.map((photo, idx) => (
                  <div key={photo.id} className="space-y-1.5 rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] p-2">
                    <div className="relative">
                      <img
                        src={photo.previewUrl}
                        alt=""
                        className="h-28 w-full object-cover rounded-lg border border-[var(--n-242424)]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setStatusPhotos(prev => prev.filter(item => item.id !== photo.id))
                        }
                        className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full bg-black/70 text-[12px] text-white">
                        ×
                      </button>
                    </div>
                    <input
                      type="text"
                      value={photo.alt}
                      onChange={e =>
                        setStatusPhotos(prev =>
                          prev.map(item =>
                            item.id === photo.id ? {...item, alt: e.target.value} : item,
                          ),
                        )
                      }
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
                checked={crossThreads}
                onChange={e => setCrossThreads(e.target.checked)}
                disabled={!platforms?.threads}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>

            {crossThreads && platforms?.threads && (
              <ThreadsTagPicker
                selectedPreset={threadsPresetTag}
                customTag={threadsCustomTag}
                onSelectPreset={setThreadsPresetTag}
                onChangeCustom={setThreadsCustomTag}
              />
            )}

            <label className="flex items-center justify-between rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[var(--n-d4d4d8)]">
                Teruskan ke X (Twitter)
                {!platforms?.x && (
                  <span className="ml-2 font-mono text-[11px] text-[var(--n-555555)]">(belum diatur di Vercel)</span>
                )}
              </span>
              <input
                type="checkbox"
                name="crossX"
                checked={crossX}
                onChange={e => setCrossX(e.target.checked)}
                disabled={!platforms?.x}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || (!statusText.trim() && statusPhotos.length === 0 && !statusVideo)}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing
              ? 'Mengompres foto...'
              : isSubmitting
                ? 'Menerbitkan...'
                : Math.max(threadCounts.bsky, crossThreads ? threadCounts.threads : 0, crossX ? threadCounts.x : 0) > 1
                  ? 'Publish sebagai Thread'
                  : 'Publish ke Bluesky'}
          </button>
        </Form>
      )}

      {/* ── TAB 2: FOTO ZEENS & GALLERY (FITUR LENGKAP) ── */}
      {tab === 'photo' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={handlePhotoSubmit}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="photo" />

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Pilih Foto Zeens
              </label>
              <span className="font-mono text-[11px] text-[#4a9eff]">
                {zeensPhotos.length} / 4 foto per post
              </span>
            </div>

            {zeensPhotos.length < 4 && (
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={e => {
                  void addPhotosToList(e.target.files, zeensPhotos, setZeensPhotos, 4)
                  e.target.value = ''
                }}
                className="block w-full text-[13px] text-[var(--n-888888)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--n-1e1e1e)] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[var(--n-e0e0e0)]"
              />
            )}

            {zeensPhotos.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {zeensPhotos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className="rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] p-2.5 space-y-2">
                    <div className="relative">
                      <img
                        src={photo.previewUrl}
                        alt=""
                        className="h-36 w-full object-cover rounded-lg border border-[var(--n-242424)]"
                      />
                      <span className="absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] text-white">
                        #{idx + 1}
                        {photo.aspectRatio
                          ? ` • ${photo.aspectRatio.width}×${photo.aspectRatio.height}`
                          : ''}
                      </span>
                      <div className="absolute top-1.5 right-1.5 flex gap-1">
                        {idx > 0 && (
                          <button
                            type="button"
                            title="Geser kiri"
                            onClick={() => movePhoto(zeensPhotos, setZeensPhotos, idx, -1)}
                            className="h-6 w-6 rounded-full bg-black/70 text-[11px] text-white">
                            ←
                          </button>
                        )}
                        {idx < zeensPhotos.length - 1 && (
                          <button
                            type="button"
                            title="Geser kanan"
                            onClick={() => movePhoto(zeensPhotos, setZeensPhotos, idx, 1)}
                            className="h-6 w-6 rounded-full bg-black/70 text-[11px] text-white">
                            →
                          </button>
                        )}
                        <button
                          type="button"
                          title="Hapus foto"
                          onClick={() =>
                            setZeensPhotos(prev => prev.filter(item => item.id !== photo.id))
                          }
                          className="h-6 w-6 rounded-full bg-black/70 text-[12px] text-[#f87171]">
                          ×
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={photo.alt}
                      onChange={e =>
                        setZeensPhotos(prev =>
                          prev.map(item =>
                            item.id === photo.id ? {...item, alt: e.target.value} : item,
                          ),
                        )
                      }
                      placeholder={`Alt text foto ${idx + 1} (muncul di lightbox)`}
                      className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-2.5 py-1.5 text-[12px] text-[var(--n-cccccc)] outline-none focus:border-[#4a9eff]"
                    />
                  </div>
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
              value={zeensCaption}
              onChange={e => setZeensCaption(e.target.value)}
              placeholder="Catatan di balik foto ini..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-3 text-[14px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          {/* Tags Zeens */}
          <div className="space-y-2">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
              Tags / Kategori Foto
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ZEENS_PRESET_TAGS.map(tag => {
                const active = parseTagList(zeensTags).some(
                  t => t.toLowerCase() === tag.toLowerCase(),
                )
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleZeensPresetTag(tag)}
                    className={`rounded-full px-2.5 py-1 font-mono text-[11px] border transition-colors ${
                      active
                        ? 'border-[#4a9eff] bg-[#13253a] text-[#4a9eff]'
                        : 'border-[var(--n-242424)] bg-[var(--n-141414)] text-[var(--n-888888)] hover:text-[var(--n-e0e0e0)]'
                    }`}>
                    #{tag}
                  </button>
                )
              })}
            </div>
            <input
              type="text"
              name="tags"
              value={zeensTags}
              onChange={e => setZeensTags(e.target.value)}
              placeholder="coffee, street, depok (pisahkan dengan koma)"
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2 font-mono text-[13px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
            <label className="flex items-center gap-2 text-[12px] text-[var(--n-888888)] cursor-pointer">
              <input
                type="checkbox"
                name="appendTagsToBsky"
                defaultChecked
                className="h-3.5 w-3.5 accent-[#4a9eff]"
              />
              Sertakan #tag otomatis ke caption Bluesky &amp; X
            </label>
          </div>

          {/* Metadata Zeens: Lokasi, Bahasa, Label Konten */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--n-666666)] mb-1">
                Lokasi (Opsional)
              </label>
              <input
                type="text"
                name="location"
                value={zeensLocation}
                onChange={e => setZeensLocation(e.target.value)}
                placeholder="Mis. Depok"
                className="w-full rounded-lg border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-2.5 py-1.5 text-[13px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--n-666666)] mb-1">
                Bahasa
              </label>
              <select
                name="lang"
                value={zeensLang}
                onChange={e => setZeensLang(e.target.value)}
                className="w-full rounded-lg border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-2.5 py-1.5 text-[13px] text-[var(--n-f0f0f0)] outline-none focus:border-[#4a9eff]">
                <option value="id">Indonesia (id)</option>
                <option value="en">English (en)</option>
                <option value="both">id + en</option>
              </select>
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--n-666666)] mb-1">
                Label Konten
              </label>
              <select
                name="contentLabel"
                value={zeensLabel}
                onChange={e => setZeensLabel(e.target.value)}
                className="w-full rounded-lg border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-2.5 py-1.5 text-[13px] text-[var(--n-f0f0f0)] outline-none focus:border-[#4a9eff]">
                <option value="none">Tidak ada</option>
                <option value="spoiler">Spoiler</option>
                <option value="sensitive">Sensitif / Graphic</option>
                <option value="nudity">Nudity</option>
              </select>
            </div>
          </div>

          <div className="border-t border-[var(--n-1d1d1d)] pt-3.5 space-y-2.5">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
              Syndikasi / Cross-Post Foto
            </p>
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

            <label className="flex items-center justify-between rounded-xl border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-3.5 py-2.5 cursor-pointer">
              <span className="text-[14px] text-[var(--n-d4d4d8)]">
                Teruskan ke Threads (otomatis carousel jika &gt; 1 foto)
                {!platforms?.threads && (
                  <span className="ml-2 font-mono text-[11px] text-[var(--n-555555)]">(belum diatur)</span>
                )}
              </span>
              <input
                type="checkbox"
                name="crossThreads"
                checked={zeensCrossThreads}
                onChange={e => setZeensCrossThreads(e.target.checked)}
                disabled={!platforms?.threads}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>

            {zeensCrossThreads && platforms?.threads && (
              <ThreadsTagPicker
                selectedPreset={zeensThreadsPreset}
                customTag={zeensThreadsCustom}
                onSelectPreset={setZeensThreadsPreset}
                onChangeCustom={setZeensThreadsCustom}
              />
            )}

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
                disabled={!platforms?.x}
                className="h-4 w-4 accent-[#4a9eff]"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || zeensPhotos.length === 0}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing
              ? 'Mengompres foto...'
              : isSubmitting
                ? 'Mengunggah ke PDS...'
                : `Upload ${zeensPhotos.length > 0 ? `${zeensPhotos.length} Foto ` : ''}ke Zeens & Gallery`}
          </button>
        </Form>
      )}

      {/* ── TAB 3: WRITING KE LEAFLET (VISUAL BLOCK EDITOR) ── */}
      {tab === 'writing' && (
        <Form
          method="post"
          encType="multipart/form-data"
          onSubmit={handleWritingSubmit}
          className="rounded-2xl border border-[var(--n-1f1f1f)] bg-[var(--n-121212)] p-5 space-y-4">
          <input type="hidden" name="intent" value="writing" />

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Judul Tulisan
            </label>
            <input
              type="text"
              required
              value={writingTitle}
              onChange={e => setWritingTitle(e.target.value)}
              placeholder="Judul artikel..."
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2.5 font-display text-[22px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Ringkasan Singkat (SEO &amp; Pratinjau)
            </label>
            <input
              type="text"
              value={writingDesc}
              onChange={e => setWritingDesc(e.target.value)}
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
              accept="image/*"
              onChange={e => {
                const file = e.target.files?.[0] ?? null
                setCoverFile(file)
                setCoverPreview(file ? URL.createObjectURL(file) : null)
              }}
              className="block w-full text-[13px] text-[var(--n-888888)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--n-1e1e1e)] file:px-3 file:py-1.5 file:font-mono file:text-[12px] file:text-[var(--n-e0e0e0)]"
            />
            {coverPreview && (
              <div className="relative mt-2.5">
                <img
                  src={coverPreview}
                  alt=""
                  className="h-36 w-full object-cover rounded-xl border border-[var(--n-242424)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setCoverFile(null)
                    setCoverPreview(null)
                  }}
                  className="absolute top-2 right-2 h-6 w-6 rounded-full bg-black/70 text-[12px] text-white">
                  ×
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)]">
                Isi Tulisan (Visual Editor Leaflet)
              </label>
              <span className="font-mono text-[10px] text-[var(--n-555555)]">
                Ketik / untuk menu blok
              </span>
            </div>
            <LeafletEditor
              blocks={editorBlocks}
              onChange={setEditorBlocks}
              onImportMeta={meta => {
                if (meta.title) setWritingTitle(meta.title)
                if (meta.description) setWritingDesc(meta.description)
                if (meta.tags) setWritingTags(meta.tags)
              }}
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--n-666666)] mb-1.5">
              Tags (Pisahkan dengan koma)
            </label>
            <input
              type="text"
              value={writingTags}
              onChange={e => setWritingTags(e.target.value)}
              placeholder="coffee, philosophy, life"
              className="w-full rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3.5 py-2 font-mono text-[13px] text-[var(--n-f0f0f0)] placeholder-[var(--n-444444)] outline-none focus:border-[#4a9eff]"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting || !writingTitle.trim()}
            className="w-full rounded-xl bg-[#4a9eff] px-4 py-3 font-mono text-[13px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90 disabled:opacity-50 transition-opacity">
            {isCompressing
              ? 'Mengompres gambar...'
              : isSubmitting
                ? 'Menerbitkan ke Leaflet...'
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