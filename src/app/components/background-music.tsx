import {useCallback, useEffect, useRef, useState} from 'react'

/**
 * Letakkan file audio di folder `public/audio/` lalu samakan nama file di sini.
 * Contoh: public/audio/music.mp3  ->  '/audio/music.mp3'
 */
const AUDIO_SRC = '/audio/music.mp3'
const VOLUME = 0.4 // 0 - 1, sengaja pelan
const STORAGE_KEY = 'bgm'

/**
 * Musik latar. Browser TIDAK mengizinkan suara otomatis sebelum pengunjung berinteraksi
 * (Chrome, Brave, Safari), jadi musik dimulai pada sentuhan/klik/tombol pertama di halaman mana pun.
 * Pengunjung bisa mematikannya lewat tombol kecil di header; pilihannya diingat.
 * Karena ada di root, musik terus berjalan saat pindah halaman.
 */
export function BackgroundMusic() {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const wantedRef = useRef(true) // pengunjung belum mematikan musik
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [detail, setDetail] = useState('') // keterangan singkat penyebab gagal

  const tryPlay = useCallback(async () => {
    const a = audioRef.current
    if (!a || !wantedRef.current) return false
    try {
      await a.play()
      return true
    } catch {
      return false // diblokir browser; dicoba lagi saat ada interaksi
    }
  }, [])

  useEffect(() => {
    try {
      wantedRef.current = localStorage.getItem(STORAGE_KEY) !== 'off'
    } catch {}

    const a = new Audio(AUDIO_SRC)
    a.loop = true
    a.volume = VOLUME
    a.preload = 'auto'
    audioRef.current = a
    a.addEventListener('play', () => setPlaying(true))
    a.addEventListener('pause', () => setPlaying(false))
    a.addEventListener('error', () => {
      setFailed(true)
      // Cek langsung ke server supaya penyebabnya jelas: 404 = file tidak ada di server, dst.
      const code = a.error?.code
      fetch(AUDIO_SRC, {method: 'HEAD'})
        .then(r => {
          const type = r.headers.get('content-type') || ''
          setDetail(r.ok && type.includes('audio') ? `format (${code})` : r.ok ? `bukan audio (${type.split(';')[0] || '?'})` : `http ${r.status}`)
        })
        .catch(() => setDetail(`jaringan (${code})`))
      console.warn(
        `[musik] Gagal memuat ${AUDIO_SRC} (kode ${a.error?.code}). Pastikan file ada di public${AUDIO_SRC}, ` +
          'namanya persis sama (huruf besar/kecil berpengaruh), dan formatnya mp3/m4a/ogg/wav.',
      )
    })

    // Coba langsung (berhasil kalau browser mengizinkan); kalau tidak, tunggu interaksi pertama.
    const events = ['pointerdown', 'touchend', 'keydown', 'click'] as const
    const onGesture = async () => {
      if (await tryPlay()) events.forEach(e => window.removeEventListener(e, onGesture))
    }
    tryPlay().then(ok => {
      if (!ok) events.forEach(e => window.addEventListener(e, onGesture, {passive: true}))
    })

    // Hemat baterai: jeda saat tab disembunyikan, lanjut saat kembali.
    const onVisibility = () => {
      if (document.hidden) a.pause()
      else if (wantedRef.current && a.currentTime > 0) void tryPlay()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      events.forEach(e => window.removeEventListener(e, onGesture))
      document.removeEventListener('visibilitychange', onVisibility)
      a.pause()
      audioRef.current = null
    }
  }, [tryPlay])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      wantedRef.current = true
      try { localStorage.setItem(STORAGE_KEY, 'on') } catch {}
      void tryPlay()
    } else {
      wantedRef.current = false
      try { localStorage.setItem(STORAGE_KEY, 'off') } catch {}
      a.pause()
    }
  }

  // File gagal dimuat: tombol tetap terlihat supaya masalahnya ketahuan (ketuk untuk coba lagi).
  if (failed) {
    return (
      <button
        type="button"
        onClick={() => window.location.reload()}
        title={`File audio tidak ditemukan: ${AUDIO_SRC}`}
        aria-label="File audio tidak ditemukan, ketuk untuk memuat ulang"
        className="flex items-center gap-1.5 font-mono text-[12px] leading-none tracking-[0.16em] uppercase text-[#e5786d]">
        <span aria-hidden="true">♪</span>error{detail ? ` · ${detail}` : ''}
      </button>
    )
  }


  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={playing}
      aria-label={playing ? 'Matikan musik' : 'Nyalakan musik'}
      className={`flex items-center gap-1.5 font-mono text-[12px] leading-none tracking-[0.16em] uppercase transition-colors ${
        playing ? 'text-[var(--n-f0f0f0)]' : 'text-[var(--n-666666)] hover:text-[var(--n-aaaaaa)]'
      }`}>
      <span className={playing ? 'text-[#4a9eff]' : ''} aria-hidden="true">♪</span>
      {playing ? 'on' : 'off'}
    </button>
  )
}
