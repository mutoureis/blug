import React from 'react'
import {
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useLocation,
  useNavigate,
  useNavigation,
  useRouteError,
} from '@remix-run/react'
import {json, LinksFunction} from '@remix-run/node'
import styles from './tailwind.css?url'
import {getProfile} from 'src/atproto'
import {AppBskyActorDefs} from '@atproto/api'
import {BackgroundMusic} from './components/background-music'

// Font dimuat lewat useEffect (bukan <link rel="stylesheet"> di <head>): stylesheet di <head> menahan
// eksekusi JavaScript sampai selesai diunduh, jadi kalau Google Fonts lambat seluruh situs "mati"
// (komentar macet di "Memuat…", foto tidak muncul, pencarian tidak jalan). Selama font belum datang,
// teks tampil dengan font sistem lalu berganti sendiri.
const FONT_CSS =
  'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap'

export const links: LinksFunction = () => [
  {rel: 'stylesheet', href: styles},
  {rel: 'icon', href: '/favicon.ico'},
  {rel: 'manifest', href: '/manifest.webmanifest'},
  {rel: 'preconnect', href: 'https://fonts.googleapis.com'},
  {rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous'},
]

export const loader = async () => {
  try {
    const profile = await getProfile()
    return json({profile})
  } catch (err) {
    console.error('Failed to load profile:', err)
    return json({profile: null})
  }
}

const PAGE_ORDER = ['/', '/blog', '/gallery', '/social']

export function Layout({children}: {children: React.ReactNode}) {
  const data = useLoaderData<{profile: AppBskyActorDefs.ProfileViewDetailed | null}>()
  const profile = data?.profile ?? null
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const isNavigating = navigation.state !== 'idle'

  const isOn = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path)

  const isMainPage = PAGE_ORDER.includes(location.pathname)
  const currentIndex = PAGE_ORDER.indexOf(location.pathname)

  // Swipe state — live drag offset tracked in a ref, committed to state only for re-render
  const touchStartX = React.useRef(0)
  const touchStartY = React.useRef(0)
  const dragging = React.useRef(false)
  const swipeBlocked = React.useRef(false)
  const [dragOffset, setDragOffset] = React.useState(0)

  React.useEffect(() => {
    if (document.getElementById('plex-fonts')) return
    const l = document.createElement('link')
    l.id = 'plex-fonts'
    l.rel = 'stylesheet'
    l.href = FONT_CSS
    document.head.appendChild(l)
  }, [])

  // Tinggi navigasi bawah diukur supaya isi halaman (dan "↑ top") berhenti tepat di atasnya.
  const navRef = React.useRef<HTMLElement | null>(null)
  React.useEffect(() => {
    const el = navRef.current
    if (!el) return
    const set = () => document.documentElement.style.setProperty('--nav-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    if (document.fonts) document.fonts.ready.then(set)
    return () => ro.disconnect()
  }, [])

  const navItems: NavItemDef[] = [
    {key: 'home', label: 'Home', href: '/', selected: location.pathname === '/'},
    {key: 'blog', label: 'Writing', href: '/blog', selected: isOn('/blog')},
    {key: 'gallery', label: 'Gallery', href: '/gallery', selected: isOn('/gallery')},
    {key: 'social', label: 'Social', href: '/social', selected: isOn('/social')},
  ]

  React.useEffect(() => {
        if (!isMainPage) return

    const onTouchStart = (e: TouchEvent) => {
      // Jangan aktifkan page swipe kalau lightbox sedang terbuka
      if (document.querySelector('[style*="z-index: 9999"]')) return
      // Area yang scroll horizontal sendiri (mis. baris chip) ditandai data-no-swipe
      swipeBlocked.current = !!(e.target as Element | null)?.closest?.('[data-no-swipe]')
      touchStartX.current = e.touches[0].clientX
      touchStartY.current = e.touches[0].clientY
      dragging.current = false
      setDragOffset(0)
    }

    const onTouchMove = (e: TouchEvent) => {
      if (swipeBlocked.current) return
      if (document.querySelector('[style*="z-index: 9999"]')) return
      const dx = e.touches[0].clientX - touchStartX.current
      const dy = Math.abs(e.touches[0].clientY - touchStartY.current)
      // Only hijack if mostly horizontal
      if (!dragging.current && Math.abs(dx) < 8) return
      if (!dragging.current && dy > Math.abs(dx) * 0.8) return
      dragging.current = true
      // Resist at edges
      if ((dx > 0 && currentIndex === 0) || (dx < 0 && currentIndex === PAGE_ORDER.length - 1)) {
        setDragOffset(dx * 0.2) // rubber-band
      } else {
        setDragOffset(dx)
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (swipeBlocked.current) {
        swipeBlocked.current = false
        return
      }
      if (document.querySelector('[style*="z-index: 9999"]')) return
      const dx = touchStartX.current - e.changedTouches[0].clientX
      const dy = Math.abs(touchStartY.current - e.changedTouches[0].clientY)
      setDragOffset(0)
      dragging.current = false
      if (Math.abs(dx) < 60 || dy > Math.abs(dx) * 0.6) return
      if (dx > 0 && currentIndex < PAGE_ORDER.length - 1) {
        navigate(PAGE_ORDER[currentIndex + 1])
      } else if (dx < 0 && currentIndex > 0) {
        navigate(PAGE_ORDER[currentIndex - 1])
      }
    }

    document.addEventListener('touchstart', onTouchStart, {passive: true})
    document.addEventListener('touchmove', onTouchMove, {passive: true})
    document.addEventListener('touchend', onTouchEnd, {passive: true})
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
    }
  }, [isMainPage, currentIndex, navigate])

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#05070d" />
        {/* Site-wide social preview defaults — individual routes can still
            override title/description via their own meta() export. */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="mutho." />
        <meta property="og:image" content="https://www.mutho.my.id/og-image.png" />
        <meta name="twitter:card" content="summary_large_image" />
        <script dangerouslySetInnerHTML={{__html: `try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}`}} />
        <Meta />
        <Links />
        <script async src="https://embed.bsky.app/static/embed.js" />
      </head>
      <body
        className="flex flex-col min-h-screen bg-[var(--n-0a0a0a)] text-[var(--n-f0f0f0)] antialiased font-sans pb-[var(--nav-h,64px)] sm:pb-0">

        {/* Scroll progress bar */}
        <div id="scroll-progress" className="fixed top-0 left-0 h-[2px] bg-[#4a9eff] z-[200] w-0 transition-[width] duration-100" />

        <div className="flex flex-col flex-1">
          {/* NAV — cuma dipakai di desktop, karena mobile udah dihandle pill bawah */}
          <header className="relative z-40">
            <div className="mx-auto w-full max-w-[1080px] px-5 pt-5 pb-6 flex items-center justify-between">
            <Link to="/" className="font-display text-[27px] leading-none tracking-[-0.03em]">
              mutho<span className="text-[#4a9eff]">.</span>my<span className="text-[#4a9eff]">.</span>id
            </Link>
            <nav className="hidden sm:flex gap-1">
              {navItems.map(item => <PillNavItem key={item.key} item={item} />)}
            </nav>
            <div className="flex items-center gap-5">
              <BackgroundMusic />
              <ThemeButton />
            </div>
            </div>
          </header>

          {/* ── Mobile: pill nav ngambang di bawah layar ── */}
          <nav
            ref={navRef}
            style={{background: 'color-mix(in srgb, var(--n-0a0a0a) 82%, transparent)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)'}}
            className="sm:hidden fixed inset-x-0 bottom-0 z-50 flex justify-center gap-1.5 border-t border-[var(--n-1e1e1e)] px-3 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom,0px))]">
            {navItems.map(item => <PillNavItem key={item.key} item={item} />)}
          </nav>

          {/* Konten — live drag transform saat swipe, plus fade halus tiap ganti halaman/loader jalan */}
          <main
            className="flex-1 flex flex-col"
            style={{
              transform: isMainPage && dragOffset !== 0 ? `translateX(${dragOffset}px)` : 'none',
              opacity: isNavigating ? 0.6 : 1,
              transition: dragOffset === 0
                ? 'transform 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94), opacity 0.12s ease-out'
                : 'none',
              willChange: 'transform, opacity',
            }}>
            {children}
          </main>
        </div>

        <ScrollRestoration />
        <Scripts />

        <script dangerouslySetInnerHTML={{__html: `
          window.addEventListener('scroll', function() {
            var doc = document.documentElement;
            var pct = (doc.scrollTop / (doc.scrollHeight - doc.clientHeight)) * 100;
            var bar = document.getElementById('scroll-progress');
            if (bar) bar.style.width = pct + '%';
          });
        `}} />
      </body>
    </html>
  )
}

function ThemeButton({className = ''}: {className?: string}) {
  const toggle = () => {
    const el = document.documentElement
    el.dataset.theme = el.dataset.theme === 'light' ? 'dark' : 'light'
    try {
      localStorage.setItem('theme', el.dataset.theme)
    } catch {}
  }
  return (
    <button type="button" onClick={toggle} aria-label="Ganti tema terang/gelap" className={`mr-3 text-[20px] leading-none text-[var(--n-8b8b93)] ${className}`}>
      ◐
    </button>
  )
}

export default function App() {
  return <Outlet />
}

type NavItemDef = {
  key: string
  label: string
  selected: boolean
  href?: string
  onClick?: () => void
}

function PillNavItem({item}: {item: NavItemDef}) {
  // Teks saja + titik biru kecil sebagai penanda halaman aktif.
  const inner = (
    <div
      className={`relative px-3 pt-2 pb-3.5 text-center text-[16px] font-medium leading-none transition-colors sm:px-4 sm:pb-4 ${
        item.selected ? 'text-[var(--n-f0f0f0)]' : 'text-[var(--n-666666)] hover:text-[var(--n-aaaaaa)]'
      }`}>
      {item.label}
      <span
        className={`absolute left-1/2 bottom-1 -ml-0.5 h-1 w-1 rounded-full bg-[#4a9eff] transition-transform ${
          item.selected ? 'scale-100' : 'scale-0'
        }`}
      />
    </div>
  )
  const cls = 'flex-1 max-w-[120px] sm:flex-none sm:max-w-none'
  if (item.href) {
    return <Link to={item.href} prefetch="intent" className={cls}>{inner}</Link>
  }
  return (
    <button type="button" onClick={item.onClick} aria-pressed={item.selected} className={cls}>
      {inner}
    </button>
  )
}

export function ErrorBoundary() {
  const error = useRouteError()
  console.error(error)
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="bg-[var(--n-0a0a0a)] text-[var(--n-f0f0f0)] antialiased font-sans">
        <div className="container mx-auto pt-10 md:pt-20 pb-20 text-center">
          <p className="font-mono text-[13px] tracking-[0.12em] uppercase text-[var(--n-555555)] mb-6">Error</p>
          <h1 className="font-display text-5xl md:text-7xl text-[var(--n-f0f0f0)]">Something broke.</h1>
          <div className="p-10 flex justify-center">
            <img src="/monkey.jpg" alt="Monkey muppet meme" className="rounded-lg shadow-2xl shadow-black/40 max-w-sm" />
          </div>
          <a href="/blog" className="inline-block font-mono text-xs text-[#4a9eff] hover:text-[#7c6ff7] transition-colors">
            ← back to writing
          </a>
        </div>
        <Scripts />
      </body>
    </html>
  )
}
