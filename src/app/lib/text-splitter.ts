export type SplitMode = 'grapheme' | 'utf8' | 'x'

export const THREADS_PRESET_TAGS = [
  'Manga Threads',
  'Anime Threads',
  'Book Threads',
  'Film Threads',
  'Gaming Threads',
  'AI Threads',
] as const

export const ZEENS_PRESET_TAGS = [
  'photography',
  'street',
  'coffee',
  'daily',
  'landscape',
  'portrait',
  'night',
] as const

export const PLATFORM_LIMITS = {
  bluesky: 300, // graphemes
  threads: 500, // UTF-8 bytes (Meta Threads API counts emojis by UTF-8 bytes)
  x: 280, // weighted chars (URLs count as 23)
} as const

const encoder = new TextEncoder()
const URL_REGEX = /https?:\/\/[^\s)]+/gi

export function countGraphemes(text: string): number {
  if (!text) return 0
  if (typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function') {
    const segmenter = new (Intl as any).Segmenter(undefined, {granularity: 'grapheme'})
    let count = 0
    for (const _ of segmenter.segment(text)) count++
    return count
  }
  return Array.from(text).length
}

export function countUtf8Bytes(text: string): number {
  if (!text) return 0
  return encoder.encode(text).length
}

export function countXWeighted(text: string): number {
  if (!text) return 0
  // Di X, setiap URL https://... dihitung 23 karakter.
  const normalized = text.replace(URL_REGEX, 'x'.repeat(23))
  return countGraphemes(normalized)
}

export function measureText(text: string, mode: SplitMode): number {
  if (mode === 'utf8') return countUtf8Bytes(text)
  if (mode === 'x') return countXWeighted(text)
  return countGraphemes(text)
}

function splitIntoAtomicUnits(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function') {
    const segmenter = new (Intl as any).Segmenter(undefined, {granularity: 'grapheme'})
    return Array.from(segmenter.segment(text), (s: any) => String(s.segment))
  }
  return Array.from(text)
}

function hardSplitPiece(piece: string, maxUnits: number, mode: SplitMode): string[] {
  const units = splitIntoAtomicUnits(piece)
  const out: string[] = []
  let current = ''
  for (const unit of units) {
    if (measureText(current + unit, mode) > maxUnits) {
      if (current) out.push(current)
      current = unit
    } else {
      current += unit
    }
  }
  if (current) out.push(current)
  return out
}

function splitBySeparators(raw: string, maxUnits: number, mode: SplitMode): string[] {
  const text = raw.trim()
  if (!text) return []
  if (measureText(text, mode) <= maxUnits) return [text]

  const chunks: string[] = []
  // Pisah dulu berdasarkan paragraf (baris kosong), lalu baris baru, lalu kalimat, lalu spasi.
  const paragraphs = text.split(/\n{2,}/)
  let current = ''

  const pushCurrent = () => {
    const trimmed = current.trim()
    if (trimmed) chunks.push(trimmed)
    current = ''
  }

  const appendSegment = (segment: string, joiner: string) => {
    const seg = segment.trim()
    if (!seg) return
    const candidate = current ? `${current}${joiner}${seg}` : seg
    if (measureText(candidate, mode) <= maxUnits) {
      current = candidate
      return
    }
    pushCurrent()
    if (measureText(seg, mode) <= maxUnits) {
      current = seg
      return
    }
    // Pecah berdasarkan baris tunggal
    const lines = seg.split('\n')
    if (lines.length > 1) {
      for (const line of lines) {
        const l = line.trim()
        if (!l) continue
        if (measureText(current ? `${current}\n${l}` : l, mode) <= maxUnits) {
          current = current ? `${current}\n${l}` : l
        } else {
          pushCurrent()
          if (measureText(l, mode) <= maxUnits) {
            current = l
          } else {
            appendWordsOrSentences(l)
          }
        }
      }
      return
    }
    appendWordsOrSentences(seg)
  }

  const appendWordsOrSentences = (seg: string) => {
    // Coba pecah berdasarkan akhir kalimat (. ! ?)
    const sentences = seg.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [seg]
    for (const sentence of sentences) {
      const s = sentence.trim()
      if (!s) continue
      const candidate = current ? `${current} ${s}` : s
      if (measureText(candidate, mode) <= maxUnits) {
        current = candidate
        continue
      }
      pushCurrent()
      if (measureText(s, mode) <= maxUnits) {
        current = s
        continue
      }
      // Pecah berdasarkan kata (spasi)
      const words = s.split(/\s+/)
      for (const word of words) {
        if (!word) continue
        const wCand = current ? `${current} ${word}` : word
        if (measureText(wCand, mode) <= maxUnits) {
          current = wCand
        } else {
          pushCurrent()
          if (measureText(word, mode) <= maxUnits) {
            current = word
          } else {
            const forced = hardSplitPiece(word, maxUnits, mode)
            for (let i = 0; i < forced.length - 1; i++) {
              chunks.push(forced[i])
            }
            current = forced[forced.length - 1] ?? ''
          }
        }
      }
    }
  }

  for (const para of paragraphs) {
    appendSegment(para, '\n\n')
  }
  pushCurrent()
  return chunks
}

export function splitTextIntoThread(
  rawText: string,
  maxUnits: number,
  opts: {mode?: SplitMode; addCounter?: boolean} = {},
): string[] {
  const mode = opts.mode ?? 'grapheme'
  const addCounter = Boolean(opts.addCounter)
  const text = rawText.trim()
  if (!text) return ['']

  if (measureText(text, mode) <= maxUnits) {
    return [text]
  }

  // Cadangkan ruang untuk suffix " (99/99)" saat menghitung jika addCounter aktif.
  const reserve = addCounter ? 8 : 0
  let chunks = splitBySeparators(text, Math.max(20, maxUnits - reserve), mode)

  if (!addCounter || chunks.length <= 1) {
    return chunks
  }

  // Pastikan setelah diberi penomoran "1/N", setiap chunk tetap <= maxUnits.
  const total = chunks.length
  const numbered: string[] = []
  for (let i = 0; i < chunks.length; i++) {
    const suffix = `\n\n(${i + 1}/${total})`
    const full = `${chunks[i]}${suffix}`
    if (measureText(full, mode) <= maxUnits) {
      numbered.push(full)
    } else {
      const compactSuffix = ` (${i + 1}/${total})`
      numbered.push(`${chunks[i].trimEnd()}${compactSuffix}`)
    }
  }
  return numbered
}

/**
 * Sanitasi topic_tag untuk Meta Threads Graph API:
 * - Hapus tanda # di awal
 * - Hapus karakter `.` dan `&` (dilarang oleh Threads API)
 * - Pangkas spasi berlebih
 * - Maksimal 50 karakter
 */
export function sanitizeThreadsTag(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const cleaned = raw
    .replace(/^#+/, '')
    .replace(/[.&]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50)
  return cleaned || undefined
}

/**
 * Normalisasi daftar tags (dipisahkan koma atau array) menjadi array unik lowercase tanpa #.
 */
export function parseTagList(raw: string | string[]): string[] {
  const items = Array.isArray(raw) ? raw : raw.split(',')
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const cleaned = item.trim().replace(/^#+/, '').trim()
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}
