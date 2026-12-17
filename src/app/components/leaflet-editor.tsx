import {useRef, useState} from 'react'
import type {AspectRatio, LeafletFacet, LeafletFacetFeature} from '../../types.js'
import type {SerializedEditorBlock} from '../lib/studio.server.js'

export type EditorBlockType = SerializedEditorBlock['type']

export type EditorBlock = {
  id: string
  type: EditorBlockType
  html?: string
  level?: 1 | 2 | 3
  textSize?: 'default' | 'small' | 'large'
  items?: {id: string; html: string}[]
  code?: string
  file?: File | null
  previewUrl?: string | null
  alt?: string
  aspectRatio?: AspectRatio
  src?: string
  title?: string
  description?: string
  postUrl?: string
}

const SLASH_COMMANDS: {
  type: EditorBlockType
  level?: 1 | 2 | 3
  label: string
  desc: string
  icon: string
}[] = [
  {type: 'text', label: 'Paragraf', desc: 'Teks biasa dengan format tebal/miring/link', icon: '¶'},
  {type: 'header', level: 1, label: 'Heading 1', desc: 'Judul bagian besar', icon: 'H1'},
  {type: 'header', level: 2, label: 'Heading 2', desc: 'Subjudul utama', icon: 'H2'},
  {type: 'header', level: 3, label: 'Heading 3', desc: 'Subjudul kecil', icon: 'H3'},
  {type: 'list', label: 'Daftar Poin', desc: 'Bullet list (Enter untuk baris baru)', icon: '•'},
  {type: 'blockquote', label: 'Kutipan', desc: 'Blok kutipan bergaris biru', icon: '“'},
  {type: 'code', label: 'Blok Kode', desc: 'Potongan kode monospace', icon: '</>'},
  {type: 'image', label: 'Gambar', desc: 'Sisipkan foto tepat di posisi ini', icon: 'Img'},
  {type: 'horizontalRule', label: 'Pemisah', desc: 'Garis jeda antar bagian (· · ·)', icon: '···'},
  {type: 'website', label: 'Kartu Website', desc: 'Embed pratinjau tautan web', icon: 'Web'},
  {type: 'bskyPost', label: 'Embed Bluesky', desc: 'Sematkan postingan Bluesky', icon: 'BS'},
]

export function makeBlockId(): string {
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export function createEmptyBlock(type: EditorBlockType = 'text', level: 1 | 2 | 3 = 2): EditorBlock {
  const id = makeBlockId()
  switch (type) {
    case 'header':
      return {id, type: 'header', level, html: ''}
    case 'blockquote':
      return {id, type: 'blockquote', html: ''}
    case 'list':
      return {id, type: 'list', items: [{id: makeBlockId(), html: ''}]}
    case 'code':
      return {id, type: 'code', code: ''}
    case 'horizontalRule':
      return {id, type: 'horizontalRule'}
    case 'image':
      return {id, type: 'image', file: null, previewUrl: null, alt: ''}
    case 'website':
      return {id, type: 'website', src: '', title: '', description: ''}
    case 'bskyPost':
      return {id, type: 'bskyPost', postUrl: ''}
    default:
      return {id, type: 'text', textSize: 'default', html: ''}
  }
}

/* ── Serializer: HTML Visual -> Leaflet Plaintext + UTF-8 Byte-Offset Facets ── */

export function htmlToPlaintextAndFacets(html: string): {
  plaintext: string
  facets: LeafletFacet[]
} {
  if (typeof document === 'undefined' || !html) {
    return {plaintext: (html || '').replace(/<[^>]+>/g, ''), facets: []}
  }

  const encoder = new TextEncoder()
  const container = document.createElement('div')
  container.innerHTML = html

  let plaintext = ''
  const facets: LeafletFacet[] = []

  const walk = (node: Node, activeFeatures: LeafletFacetFeature[]) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const val = (node.nodeValue || '').replace(/\u00a0/g, ' ')
      if (!val) return
      const byteStart = encoder.encode(plaintext).length
      plaintext += val
      const byteEnd = encoder.encode(plaintext).length
      if (activeFeatures.length > 0 && byteEnd > byteStart) {
        facets.push({
          index: {byteStart, byteEnd},
          features: activeFeatures.map(f => ({...f})),
        })
      }
      return
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()

    if (tag === 'br') {
      plaintext += '\n'
      return
    }

    const nextFeatures = [...activeFeatures]
    if (tag === 'strong' || tag === 'b') {
      nextFeatures.push({$type: 'pub.leaflet.richtext.facet#bold'})
    } else if (tag === 'em' || tag === 'i') {
      nextFeatures.push({$type: 'pub.leaflet.richtext.facet#italic'})
    } else if (tag === 's' || tag === 'strike' || tag === 'del') {
      nextFeatures.push({$type: 'pub.leaflet.richtext.facet#strikethrough'})
    } else if (tag === 'code') {
      nextFeatures.push({$type: 'pub.leaflet.richtext.facet#code'})
    } else if (tag === 'a') {
      const href = el.getAttribute('href')
      if (href && /^https?:\/\//i.test(href)) {
        nextFeatures.push({$type: 'pub.leaflet.richtext.facet#link', uri: href})
      }
    }

    for (const child of Array.from(node.childNodes)) {
      walk(child, nextFeatures)
    }

    if ((tag === 'div' || tag === 'p') && el.nextSibling) {
      plaintext += '\n'
    }
  }

  for (const child of Array.from(container.childNodes)) {
    walk(child, [])
  }

  // Bersihkan spasi kosong di ujung kanan sambil jaga offset tetap valid
  const trimmedEnd = plaintext.trimEnd()
  const maxBytes = encoder.encode(trimmedEnd).length
  const safeFacets = facets
    .filter(f => f.index.byteStart < maxBytes)
    .map(f => ({
      ...f,
      index: {
        byteStart: f.index.byteStart,
        byteEnd: Math.min(f.index.byteEnd, maxBytes),
      },
    }))

  return {plaintext: trimmedEnd, facets: safeFacets}
}

export function serializeBlocksForSubmit(blocks: EditorBlock[]): {
  serialized: SerializedEditorBlock[]
  imageEntries: {fieldName: string; file: File}[]
} {
  const serialized: SerializedEditorBlock[] = []
  const imageEntries: {fieldName: string; file: File}[] = []

  for (const block of blocks) {
    switch (block.type) {
      case 'header': {
        const {plaintext, facets} = htmlToPlaintextAndFacets(block.html || '')
        if (!plaintext.trim()) break
        serialized.push({
          id: block.id,
          type: 'header',
          level: block.level ?? 2,
          plaintext,
          facets,
        })
        break
      }
      case 'text': {
        const {plaintext, facets} = htmlToPlaintextAndFacets(block.html || '')
        if (!plaintext.trim()) break
        serialized.push({
          id: block.id,
          type: 'text',
          textSize: block.textSize ?? 'default',
          plaintext,
          facets,
        })
        break
      }
      case 'blockquote': {
        const {plaintext, facets} = htmlToPlaintextAndFacets(block.html || '')
        if (!plaintext.trim()) break
        serialized.push({
          id: block.id,
          type: 'blockquote',
          plaintext,
          facets,
        })
        break
      }
      case 'list': {
        const items = (block.items ?? [])
          .map(li => htmlToPlaintextAndFacets(li.html))
          .filter(res => res.plaintext.trim().length > 0)
        if (items.length === 0) break
        serialized.push({
          id: block.id,
          type: 'list',
          items,
        })
        break
      }
      case 'code': {
        if (!(block.code ?? '').trim()) break
        serialized.push({
          id: block.id,
          type: 'code',
          plaintext: block.code ?? '',
        })
        break
      }
      case 'horizontalRule': {
        serialized.push({id: block.id, type: 'horizontalRule'})
        break
      }
      case 'image': {
        if (!block.file) break
        const fieldName = `block_image_${block.id}`
        imageEntries.push({fieldName, file: block.file})
        serialized.push({
          id: block.id,
          type: 'image',
          imageField: fieldName,
          alt: block.alt ?? '',
          aspectRatio: block.aspectRatio,
        })
        break
      }
      case 'website': {
        if (!(block.src ?? '').trim()) break
        serialized.push({
          id: block.id,
          type: 'website',
          src: block.src ?? '',
          title: block.title ?? '',
          description: block.description ?? '',
        })
        break
      }
      case 'bskyPost': {
        if (!(block.postUrl ?? '').trim()) break
        serialized.push({
          id: block.id,
          type: 'bskyPost',
          postUrl: block.postUrl ?? '',
        })
        break
      }
    }
  }

  return {serialized, imageEntries}
}

/* ── Konverter Markdown sederhana -> Visual Blocks (untuk tombol Impor Markdown) ── */

function markdownInlineToHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
}

function parseMarkdownToEditorBlocks(md: string): EditorBlock[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const out: EditorBlock[] = []
  let inCode = false
  let codeBuf: string[] = []
  let listBuf: {id: string; html: string}[] = []
  let paraBuf: string[] = []

  const flushPara = () => {
    if (paraBuf.length === 0) return
    const text = paraBuf.join(' ').trim()
    paraBuf = []
    if (text) out.push({id: makeBlockId(), type: 'text', textSize: 'default', html: markdownInlineToHtml(text)})
  }
  const flushList = () => {
    if (listBuf.length === 0) return
    out.push({id: makeBlockId(), type: 'list', items: listBuf})
    listBuf = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('```')) {
      flushPara()
      flushList()
      if (!inCode) {
        inCode = true
        codeBuf = []
      } else {
        out.push({id: makeBlockId(), type: 'code', code: codeBuf.join('\n')})
        inCode = false
        codeBuf = []
      }
      continue
    }
    if (inCode) {
      codeBuf.push(line)
      continue
    }
    if (!trimmed) {
      flushPara()
      flushList()
      continue
    }
    if (/^---+$/.test(trimmed)) {
      flushPara()
      flushList()
      out.push(createEmptyBlock('horizontalRule'))
      continue
    }
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (hMatch) {
      flushPara()
      flushList()
      out.push({
        id: makeBlockId(),
        type: 'header',
        level: hMatch[1].length as 1 | 2 | 3,
        html: markdownInlineToHtml(hMatch[2]),
      })
      continue
    }
    if (trimmed.startsWith('> ')) {
      flushPara()
      flushList()
      out.push({
        id: makeBlockId(),
        type: 'blockquote',
        html: markdownInlineToHtml(trimmed.slice(2)),
      })
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      flushPara()
      listBuf.push({id: makeBlockId(), html: markdownInlineToHtml(trimmed.replace(/^[-*]\s+/, ''))})
      continue
    }
    flushList()
    paraBuf.push(trimmed)
  }
  flushPara()
  flushList()
  return out.length > 0 ? out : [createEmptyBlock('text')]
}

/* ── Komponen ContentEditable Terkontrol (mencegah cursor lompat) ── */

function RichEditable({
  html,
  placeholder,
  className,
  onChange,
  onSlash,
  onEnter,
}: {
  html: string
  placeholder: string
  className: string
  onChange: (nextHtml: string) => void
  onSlash?: () => void
  onEnter?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const lastHtmlRef = useRef(html)

  // Sinkronkan DOM hanya ketika nilai eksternal berubah (mis. impor Markdown / ganti tipe)
  if (ref.current && lastHtmlRef.current !== html && ref.current.innerHTML !== html) {
    ref.current.innerHTML = html
    lastHtmlRef.current = html
  }

  return (
    <div
      ref={el => {
        ;(ref as any).current = el
        if (el && el.innerHTML !== html && document.activeElement !== el) {
          el.innerHTML = html
          lastHtmlRef.current = html
        }
      }}
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder}
      className={`outline-none min-h-[1.5em] empty:before:content-[attr(data-placeholder)] empty:before:text-[var(--n-444444)] empty:before:pointer-events-none ${className}`}
      onInput={e => {
        const next = e.currentTarget.innerHTML
        const textOnly = (e.currentTarget.textContent || '').trim()
        if (onSlash && textOnly === '/') {
          onSlash()
          e.currentTarget.innerHTML = ''
          lastHtmlRef.current = ''
          onChange('')
          return
        }
        lastHtmlRef.current = next
        onChange(next)
      }}
      onKeyDown={e => {
        if (onEnter && e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          onEnter()
        }
      }}
    />
  )
}

/* ── Komponen Utama LeafletEditor ── */

export type ImportedMarkdownMeta = {
  title?: string
  description?: string
  tags?: string
}

function extractFrontmatter(raw: string): {meta: ImportedMarkdownMeta; body: string} {
  const normalized = raw.replace(/\r\n/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/)
  if (!match) return {meta: {}, body: normalized}

  const meta: ImportedMarkdownMeta = {}
  const fmLines = match[1].split('\n')
  for (const line of fmLines) {
    const idx = line.indexOf(':')
    if (idx === -1) continue
    const key = line.slice(0, idx).trim().toLowerCase()
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '')
    if (!val) continue
    if (key === 'title') meta.title = val
    else if (key === 'description' || key === 'summary' || key === 'excerpt') meta.description = val
    else if (key === 'tags') {
      meta.tags = val.replace(/^\[|\]$/g, '').split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean).join(', ')
    }
  }
  return {meta, body: normalized.slice(match[0].length)}
}

export function LeafletEditor({
  blocks,
  onChange,
  onImportMeta,
}: {
  blocks: EditorBlock[]
  onChange: (next: EditorBlock[]) => void
  onImportMeta?: (meta: ImportedMarkdownMeta) => void
}) {
  const [slashOpenFor, setSlashOpenFor] = useState<string | null>(null)
  const [showAddMenu, setShowAddMenu] = useState(false)
  const [showImportMd, setShowImportMd] = useState(false)
  const [importMdText, setImportMdText] = useState('')

  const updateBlock = (id: string, patch: Partial<EditorBlock>) => {
    onChange(blocks.map(b => (b.id === id ? {...b, ...patch} : b)))
  }

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= blocks.length) return
    const copy = [...blocks]
    const [item] = copy.splice(index, 1)
    copy.splice(target, 0, item)
    onChange(copy)
  }

  const removeBlock = (id: string) => {
    const next = blocks.filter(b => b.id !== id)
    onChange(next.length > 0 ? next : [createEmptyBlock('text')])
  }

  const insertBlockAfter = (index: number, type: EditorBlockType, level: 1 | 2 | 3 = 2) => {
    const created = createEmptyBlock(type, level)
    const copy = [...blocks]
    copy.splice(index + 1, 0, created)
    onChange(copy)
    setSlashOpenFor(null)
    setShowAddMenu(false)
  }

  const replaceBlockType = (id: string, type: EditorBlockType, level: 1 | 2 | 3 = 2) => {
    const replacement = createEmptyBlock(type, level)
    onChange(blocks.map(b => (b.id === id ? replacement : b)))
    setSlashOpenFor(null)
  }

  const handleImagePick = (id: string, file: File | undefined) => {
    if (!file) return
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      updateBlock(id, {
        file,
        previewUrl: url,
        aspectRatio: {width: img.naturalWidth || 1600, height: img.naturalHeight || 1200},
      })
    }
    img.onerror = () => {
      updateBlock(id, {file, previewUrl: url})
    }
    img.src = url
  }

  const applyInlineFormat = (cmd: 'bold' | 'italic' | 'strikeThrough' | 'code' | 'link') => {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return

    if (cmd === 'code') {
      const selected = selection.toString()
      if (!selected) return
      document.execCommand('insertHTML', false, `<code>${selected.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`)
      return
    }
    if (cmd === 'link') {
      const url = window.prompt('Masukkan URL tautan (https://...):', 'https://')
      if (!url || !url.trim()) return
      const safe = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`
      document.execCommand('createLink', false, safe)
      return
    }
    document.execCommand(cmd, false)
  }

  return (
    <div className="space-y-3">
      {/* Toolbar Format Visual Inline (selalu mudah dijangkau) */}
      <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--n-242424)] bg-[var(--n-111111)]/95 backdrop-blur px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1">
          <ToolbarBtn label="B" title="Tebal (Bold)" className="font-bold" onClick={() => applyInlineFormat('bold')} />
          <ToolbarBtn label="I" title="Miring (Italic)" className="italic" onClick={() => applyInlineFormat('italic')} />
          <ToolbarBtn label="S" title="Coret (Strikethrough)" className="line-through" onClick={() => applyInlineFormat('strikeThrough')} />
          <ToolbarBtn label="</>" title="Kode Inline" className="font-mono text-[11px]" onClick={() => applyInlineFormat('code')} />
          <ToolbarBtn label="Link" title="Tambah Tautan" className="font-mono text-[11px]" onClick={() => applyInlineFormat('link')} />
          <span className="mx-1 h-4 w-px bg-[var(--n-262626)]" />
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault()
              insertBlockAfter(blocks.length - 1, 'image')
            }}
            className="rounded-lg border border-[var(--n-262626)] bg-[var(--n-1a1a1a)] px-2.5 py-1 font-mono text-[11px] text-[#4a9eff] hover:border-[#4a9eff] transition-colors">
            + Gambar
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <label
            title="Upload file .md dari perangkat"
            className="cursor-pointer rounded-lg border border-[var(--n-262626)] bg-[var(--n-1a1a1a)] px-2 py-1 font-mono text-[10px] text-[#4a9eff] hover:border-[#4a9eff] transition-colors">
            Upload .md
            <input
              type="file"
              accept=".md,.markdown,text/markdown,text/plain"
              className="hidden"
              onChange={async e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                const raw = await file.text()
                const {meta, body} = extractFrontmatter(raw)
                // Jika tidak ada frontmatter title, pakai nama file sebagai judul cadangan
                if (!meta.title && file.name) {
                  meta.title = file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ').trim()
                }
                if (onImportMeta && (meta.title || meta.description || meta.tags)) {
                  onImportMeta(meta)
                }
                onChange(parseMarkdownToEditorBlocks(body))
                setShowImportMd(false)
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setShowImportMd(v => !v)}
            className="rounded-lg border border-[var(--n-242424)] px-2 py-1 font-mono text-[10px] text-[var(--n-888888)] hover:text-[var(--n-f0f0f0)] transition-colors">
            {showImportMd ? 'Tutup Impor' : 'Tempel MD'}
          </button>
        </div>
      </div>

      {/* Panel Impor Markdown opsional */}
      {showImportMd && (
        <div className="rounded-xl border border-[var(--n-262626)] bg-[var(--n-0d0d0d)] p-3 space-y-2">
          <p className="font-mono text-[11px] text-[var(--n-888888)]">
            Tempel teks Markdown untuk langsung diubah menjadi blok visual Leaflet:
          </p>
          <textarea
            rows={5}
            value={importMdText}
            onChange={e => setImportMdText(e.target.value)}
            placeholder="## Subjudul\n\nParagraf dengan **tebal** dan [tautan](https://mutho.my.id)..."
            className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] p-2.5 font-mono text-[12px] text-[var(--n-e0e0e0)] outline-none focus:border-[#4a9eff]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImportMd(false)}
              className="rounded-lg px-3 py-1 font-mono text-[11px] text-[var(--n-777777)] hover:text-[var(--n-e0e0e0)]">
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                if (!importMdText.trim()) return
                onChange(parseMarkdownToEditorBlocks(importMdText))
                setImportMdText('')
                setShowImportMd(false)
              }}
              className="rounded-lg bg-[#4a9eff] px-3 py-1 font-mono text-[11px] font-medium text-[var(--n-0a0a0a)] hover:opacity-90">
              Ubah ke Blok Visual
            </button>
          </div>
        </div>
      )}

      {/* Kanvas Blok Visual (gaya sama dengan posts.$rkey.tsx) */}
      <div className="rounded-xl border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] p-4 space-y-4">
        {blocks.map((block, index) => (
          <div
            key={block.id}
            className="group relative rounded-lg border border-transparent hover:border-[var(--n-222222)] focus-within:border-[var(--n-262626)] px-2 py-1.5 transition-colors">
            {/* Bar Kontrol Blok */}
            <div className="flex items-center justify-between gap-2 mb-1 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--n-666666)]">
                  {block.type === 'header' ? `H${block.level ?? 2}` : block.type}
                </span>
                {block.type === 'header' && (
                  <div className="flex gap-1">
                    {([1, 2, 3] as const).map(lv => (
                      <button
                        key={lv}
                        type="button"
                        onClick={() => updateBlock(block.id, {level: lv})}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          block.level === lv
                            ? 'bg-[#4a9eff] text-[var(--n-0a0a0a)]'
                            : 'bg-[var(--n-1a1a1a)] text-[var(--n-888888)]'
                        }`}>
                        H{lv}
                      </button>
                    ))}
                  </div>
                )}
                {block.type === 'text' && (
                  <div className="flex gap-1">
                    {(['small', 'default', 'large'] as const).map(sz => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => updateBlock(block.id, {textSize: sz})}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          (block.textSize ?? 'default') === sz
                            ? 'bg-[var(--n-2a2a2a)] text-[var(--n-f0f0f0)]'
                            : 'text-[var(--n-666666)]'
                        }`}>
                        {sz === 'small' ? 'S' : sz === 'large' ? 'L' : 'M'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Naikkan blok"
                  disabled={index === 0}
                  onClick={() => moveBlock(index, -1)}
                  className="rounded px-1.5 py-0.5 font-mono text-[11px] text-[var(--n-777777)] hover:text-[var(--n-f0f0f0)] disabled:opacity-30">
                  ↑
                </button>
                <button
                  type="button"
                  title="Turunkan blok"
                  disabled={index === blocks.length - 1}
                  onClick={() => moveBlock(index, 1)}
                  className="rounded px-1.5 py-0.5 font-mono text-[11px] text-[var(--n-777777)] hover:text-[var(--n-f0f0f0)] disabled:opacity-30">
                  ↓
                </button>
                <button
                  type="button"
                  title="Sisipkan blok di bawah"
                  onClick={() => setSlashOpenFor(slashOpenFor === block.id ? null : block.id)}
                  className="rounded px-1.5 py-0.5 font-mono text-[11px] text-[#4a9eff] hover:bg-[var(--n-181818)]">
                  +
                </button>
                <button
                  type="button"
                  title="Hapus blok"
                  onClick={() => removeBlock(block.id)}
                  className="rounded px-1.5 py-0.5 font-mono text-[11px] text-[#f87171] hover:bg-[var(--n-1f1010)]">
                  ×
                </button>
              </div>
            </div>

            {/* Isi Blok Sesuai Tipe */}
            {block.type === 'header' && (
              <RichEditable
                html={block.html || ''}
                placeholder={`Judul bagian (H${block.level ?? 2})...`}
                className={
                  block.level === 1
                    ? 'font-display text-[32px] text-[var(--n-f0f0f0)] leading-tight'
                    : block.level === 3
                      ? 'font-display text-[21px] text-[var(--n-e0e0e0)] leading-tight'
                      : 'font-display text-[26px] text-[var(--n-f0f0f0)] leading-tight'
                }
                onChange={nextHtml => updateBlock(block.id, {html: nextHtml})}
                onEnter={() => insertBlockAfter(index, 'text')}
              />
            )}

            {block.type === 'text' && (
              <RichEditable
                html={block.html || ''}
                placeholder='Tulis paragraf... (ketik "/" untuk menu blok Leaflet)'
                className={`font-sans leading-relaxed text-[var(--n-d4d4d8)] [&_a]:text-[#4a9eff] [&_a]:underline [&_code]:bg-[var(--n-1a1a1a)] [&_code]:text-[#4a9eff] [&_code]:px-1 [&_code]:rounded [&_code]:font-mono ${
                  block.textSize === 'small'
                    ? 'text-[14px]'
                    : block.textSize === 'large'
                      ? 'text-[18px]'
                      : 'text-[16px]'
                }`}
                onChange={nextHtml => updateBlock(block.id, {html: nextHtml})}
                onSlash={() => setSlashOpenFor(block.id)}
                onEnter={() => insertBlockAfter(index, 'text')}
              />
            )}

            {block.type === 'blockquote' && (
              <div className="border-l-[2px] border-[#4a9eff] pl-4 py-1">
                <RichEditable
                  html={block.html || ''}
                  placeholder="Tulis kutipan..."
                  className="font-sans italic text-[16px] text-[var(--n-888888)] leading-relaxed"
                  onChange={nextHtml => updateBlock(block.id, {html: nextHtml})}
                  onEnter={() => insertBlockAfter(index, 'text')}
                />
              </div>
            )}

            {block.type === 'list' && (
              <div className="space-y-1.5 pl-1">
                {(block.items ?? []).map((li, liIdx) => (
                  <div key={li.id} className="flex items-start gap-2.5">
                    <span className="mt-1 text-[#4a9eff] select-none">•</span>
                    <RichEditable
                      html={li.html}
                      placeholder={`Poin ${liIdx + 1}...`}
                      className="flex-1 font-sans text-[15px] text-[var(--n-d4d4d8)] leading-relaxed [&_a]:text-[#4a9eff] [&_a]:underline"
                      onChange={nextHtml => {
                        const nextItems = (block.items ?? []).map(x =>
                          x.id === li.id ? {...x, html: nextHtml} : x,
                        )
                        updateBlock(block.id, {items: nextItems})
                      }}
                      onEnter={() => {
                        const nextItems = [...(block.items ?? [])]
                        nextItems.splice(liIdx + 1, 0, {id: makeBlockId(), html: ''})
                        updateBlock(block.id, {items: nextItems})
                      }}
                    />
                    {(block.items?.length ?? 0) > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateBlock(block.id, {
                            items: (block.items ?? []).filter(x => x.id !== li.id),
                          })
                        }
                        className="text-[12px] text-[var(--n-555555)] hover:text-[#f87171]">
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {block.type === 'code' && (
              <textarea
                rows={4}
                value={block.code ?? ''}
                onChange={e => updateBlock(block.id, {code: e.target.value})}
                placeholder="// Tulis potongan kode di sini..."
                className="w-full rounded-lg border border-[var(--n-1f1f1f)] bg-[var(--n-111111)] p-3 font-mono text-[13px] leading-relaxed text-[var(--n-b0b0b0)] outline-none focus:border-[#4a9eff]"
              />
            )}

            {block.type === 'horizontalRule' && (
              <div className="flex justify-center py-2 text-[var(--n-555555)] select-none font-mono text-xs tracking-[0.4em]">
                · · ·
              </div>
            )}

            {block.type === 'image' && (
              <div className="rounded-xl border border-dashed border-[var(--n-2a2a2a)] bg-[var(--n-111111)] p-3 space-y-2.5">
                {block.previewUrl ? (
                  <div className="relative">
                    <img
                      src={block.previewUrl}
                      alt={block.alt || ''}
                      className="block mx-auto max-h-72 w-auto rounded-lg border border-[var(--n-242424)]"
                    />
                    <label className="mt-2 inline-block cursor-pointer rounded-lg border border-[var(--n-262626)] bg-[var(--n-1a1a1a)] px-2.5 py-1 font-mono text-[11px] text-[var(--n-cccccc)]">
                      Ganti gambar
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={e => handleImagePick(block.id, e.target.files?.[0])}
                      />
                    </label>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center py-6 cursor-pointer text-center">
                    <span className="font-mono text-[12px] text-[#4a9eff]">
                      Pilih gambar untuk disisipkan di sini
                    </span>
                    <span className="font-mono text-[10px] text-[var(--n-555555)] mt-1">
                      Otomatis dikompres &amp; disimpan ke ATProto PDS
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={e => handleImagePick(block.id, e.target.files?.[0])}
                    />
                  </label>
                )}
                <input
                  type="text"
                  value={block.alt ?? ''}
                  onChange={e => updateBlock(block.id, {alt: e.target.value})}
                  placeholder="Caption / Alt text gambar (opsional)..."
                  className="w-full rounded-lg border border-[var(--n-242424)] bg-[var(--n-0a0a0a)] px-3 py-1.5 text-[12px] text-[var(--n-cccccc)] outline-none focus:border-[#4a9eff]"
                />
              </div>
            )}

            {block.type === 'website' && (
              <div className="rounded-xl border border-[var(--n-242424)] bg-[var(--n-111111)] p-3 space-y-2">
                <input
                  type="url"
                  value={block.src ?? ''}
                  onChange={e => updateBlock(block.id, {src: e.target.value})}
                  placeholder="https://contoh-situs.com"
                  className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-3 py-1.5 font-mono text-[12px] text-[#4a9eff] outline-none focus:border-[#4a9eff]"
                />
                <input
                  type="text"
                  value={block.title ?? ''}
                  onChange={e => updateBlock(block.id, {title: e.target.value})}
                  placeholder="Judul kartu tautan..."
                  className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-3 py-1.5 text-[13px] text-[var(--n-f0f0f0)] outline-none focus:border-[#4a9eff]"
                />
                <input
                  type="text"
                  value={block.description ?? ''}
                  onChange={e => updateBlock(block.id, {description: e.target.value})}
                  placeholder="Deskripsi singkat (opsional)..."
                  className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-3 py-1.5 text-[12px] text-[var(--n-aaaaaa)] outline-none focus:border-[#4a9eff]"
                />
              </div>
            )}

            {block.type === 'bskyPost' && (
              <div className="rounded-xl border border-[var(--n-242424)] bg-[var(--n-111111)] p-3 space-y-1.5">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#4a9eff]">
                  Embed Post Bluesky
                </p>
                <input
                  type="text"
                  value={block.postUrl ?? ''}
                  onChange={e => updateBlock(block.id, {postUrl: e.target.value})}
                  placeholder="https://bsky.app/profile/mutho.my.id/post/..."
                  className="w-full rounded-lg border border-[var(--n-222222)] bg-[var(--n-0a0a0a)] px-3 py-1.5 font-mono text-[12px] text-[var(--n-e0e0e0)] outline-none focus:border-[#4a9eff]"
                />
              </div>
            )}

            {/* Menu Slash / Sisipkan Blok di bawah blok ini */}
            {slashOpenFor === block.id && (
              <div className="mt-2 rounded-xl border border-[var(--n-2a2a2a)] bg-[var(--n-141414)] p-2 shadow-xl">
                <div className="flex items-center justify-between px-2 pb-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--n-666666)]">
                    Pilih Blok Leaflet
                  </span>
                  <button
                    type="button"
                    onClick={() => setSlashOpenFor(null)}
                    className="font-mono text-[10px] text-[var(--n-666666)] hover:text-[var(--n-e0e0e0)]">
                    Tutup
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {SLASH_COMMANDS.map(cmd => (
                    <button
                      key={cmd.label}
                      type="button"
                      onClick={() => {
                        const isCurrentEmptyText =
                          block.type === 'text' && !(block.html || '').replace(/<[^>]+>/g, '').trim()
                        if (isCurrentEmptyText) {
                          replaceBlockType(block.id, cmd.type, cmd.level)
                        } else {
                          insertBlockAfter(index, cmd.type, cmd.level)
                        }
                      }}
                      className="flex items-center gap-2 rounded-lg border border-[var(--n-222222)] bg-[var(--n-0d0d0d)] px-2.5 py-2 text-left hover:border-[#4a9eff] transition-colors">
                      <span className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded bg-[var(--n-1c1c1c)] font-mono text-[10px] text-[#4a9eff]">
                        {cmd.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[12px] text-[var(--n-e0e0e0)] truncate">
                          {cmd.label}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Tombol Tambah Blok di bagian bawah */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowAddMenu(v => !v)}
          className="w-full rounded-xl border border-dashed border-[var(--n-2a2a2a)] bg-[var(--n-0e0e0e)] py-2 font-mono text-[12px] text-[var(--n-888888)] hover:border-[#4a9eff] hover:text-[#4a9eff] transition-colors">
          {showAddMenu ? 'Tutup Menu Blok' : '+ Tambah Blok Leaflet (Heading, Gambar, Quote, List, Kode, Embed...)'}
        </button>

        {showAddMenu && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 rounded-xl border border-[var(--n-242424)] bg-[var(--n-111111)] p-2">
            {SLASH_COMMANDS.map(cmd => (
              <button
                key={cmd.label}
                type="button"
                onClick={() => insertBlockAfter(blocks.length - 1, cmd.type, cmd.level)}
                className="flex items-center gap-2 rounded-lg border border-[var(--n-202020)] bg-[var(--n-0a0a0a)] px-2.5 py-2 text-left hover:border-[#4a9eff] transition-colors">
                <span className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded bg-[var(--n-1a1a1a)] font-mono text-[10px] text-[#4a9eff]">
                  {cmd.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-[12px] text-[var(--n-e0e0e0)] truncate">{cmd.label}</span>
                  <span className="block text-[10px] text-[var(--n-555555)] truncate">{cmd.desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function ToolbarBtn({
  label,
  title,
  className = '',
  onClick,
}: {
  label: string
  title: string
  className?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={e => {
        e.preventDefault() // jaga seleksi teks tetap aktif di contentEditable
        onClick()
      }}
      className={`min-w-[30px] h-7 px-2 rounded-lg border border-[var(--n-242424)] bg-[var(--n-181818)] text-[12px] text-[var(--n-e0e0e0)] hover:border-[#4a9eff] transition-colors ${className}`}>
      {label}
    </button>
  )
}
