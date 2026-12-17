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
import {VisitBadge} from './components/visit-badge.js'

export const links: LinksFunction = () => [
  {rel: 'stylesheet', href: styles},
  {rel: 'icon', href: '/favicon.ico'},
  {rel: 'manifest', href: '/manifest.webmanifest'},
  {rel: 'preconnect', href: 'https://fonts.googleapis.com'},
  {rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous'},
  {href: 'https://fonts.googleapis.com/css2?family=Literata:ital,opsz,wght@0,7..72,400..700;1,7..72,400..700&display=swap', rel: 'stylesheet'},
  {href: 'https://fonts.googleapis.com/css2?family=Recursive:wght,CASL,MONO@400..600,0..1,0..1&display=swap', rel: 'stylesheet'},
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
        <meta name="theme-color" content="#0a0a0a" />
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
        className="flex flex-col min-h-screen bg-[var(--n-0a0a0a)] text-[var(--n-f0f0f0)] antialiased font-sans pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] sm:pb-0">

        {/* Scroll progress bar */}
        <div id="scroll-progress" className="fixed top-0 left-0 h-[2px] bg-[#4a9eff] z-[200] w-0 transition-[width] duration-100" />

        <div className="flex flex-col flex-1">
          {/* NAV — cuma dipakai di desktop, karena mobile udah dihandle pill bawah */}
          <header className="sticky top-0 z-40 bg-[var(--n-0a0a0a)] border-b border-[var(--n-1e1e1e)]">
            <div className="mx-auto w-full max-w-[1080px] px-5 py-3 flex items-center justify-between">
            <Link to="/" className="font-display text-[20px]">
              mutho<span className="text-[#4a9eff]">.</span>my<span className="text-[#4a9eff]">.</span>id
            </Link>
            <nav className="hidden sm:flex gap-1">
              {navItems.map(item => <PillNavItem key={item.key} item={item} />)}
            </nav>
            <ThemeButton />
            </div>
          </header>

          {/* ── Mobile: pill nav ngambang di bawah layar ── */}
          <nav className="sm:hidden fixed inset-x-0 bottom-0 z-50 flex justify-around border-t border-[var(--n-1e1e1e)] bg-[var(--n-111111)] px-2 pt-2 pb-[calc(8px+env(safe-area-inset-bottom,0px))]">
            {navItems.map(item => <PillNavItem key={item.key} item={item} />)}
          </nav>

          {/* Konten — live drag transform saat swipe, plus fade halus tiap ganti halaman/loader jalan */}
          <main
            className="flex-1"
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

          <footer className="mx-auto w-full max-w-[720px] px-5 py-6 flex items-center justify-between text-[13px] text-[var(--n-8b8b93)]">
            <span>
              <Link to="/privacy">Privacy</Link> · <Link to="/studio">Studio</Link>
            </span>
            <VisitBadge />
          </footer>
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
  const inner = (
    // Mobile: ikon di atas label (pill bawah). Desktop (sm+): ikon & label sebaris, label 13px supaya nyaman dibaca.
    <div className={`flex flex-col items-center gap-0.5 px-3.5 py-1.5 rounded-full transition-colors sm:flex-row sm:gap-2 sm:px-4 sm:py-2 ${
      item.selected ? 'bg-white/[0.08] text-[var(--n-f0f0f0)]' : 'text-[var(--n-666666)] hover:text-[var(--n-aaaaaa)]'
    }`}>
      <span className="font-mono text-[14px] tracking-[0.04em] leading-none">{item.label}</span>
    </div>
  )
  if (item.href) {
    return <Link to={item.href} prefetch="intent" className="shrink-0">{inner}</Link>
  }
  return (
    <button type="button" onClick={item.onClick} aria-pressed={item.selected} className="shrink-0">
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
