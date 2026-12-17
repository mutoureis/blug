import {useEffect} from 'react'
import {EMAIL, GROUPS} from '../components/social-sheet'

export const meta = () => [{title: 'Find me · mutho.'}]

export default function Social() {
  const items = GROUPS.flatMap(g => g.items)

  // Kunci scroll halaman hanya saat berada di /social supaya tidak bergeser di HP maupun desktop.
  useEffect(() => {
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
    }
  }, [])

  return (
    <div className="fixed inset-x-0 top-[53px] bottom-[calc(56px+env(safe-area-inset-bottom,0px))] sm:top-[61px] sm:bottom-0 flex flex-col justify-center overflow-hidden px-5">
      <div className="mx-auto w-full max-w-[720px]">
        <div className="mb-4 sm:mb-6">
          <h1 className="font-display text-[2.2rem] sm:text-[3.2rem] leading-[1.05] tracking-[-0.025em] text-[var(--n-f0f0f0)]">
            Find me<span className="text-[#4a9eff]">.</span>
          </h1>
          <p className="text-[14px] sm:text-[15px] text-[var(--n-8b8b93)] mt-1">
            Say hi anywhere below.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {items.map(item => (
            <a
              key={item.key}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col justify-center rounded-[14px] border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] px-3.5 py-3 sm:px-4 sm:py-3.5 hover:border-[#4a9eff]/60 hover:bg-[var(--n-161616)] transition-colors min-w-0">
              <b className="font-display text-[16px] sm:text-[17px] leading-snug text-[var(--n-f0f0f0)] truncate">
                {item.label}
              </b>
              <span className="block text-[12px] sm:text-[13px] text-[var(--n-8b8b93)] truncate mt-0.5">
                {item.sub}
              </span>
            </a>
          ))}

          <a
            href={`mailto:${EMAIL}`}
            className="col-span-2 flex items-center justify-between gap-3 rounded-[14px] border border-[var(--n-1e1e1e)] bg-[var(--n-111111)] px-3.5 py-3 sm:px-4 sm:py-3.5 hover:border-[#4a9eff]/60 hover:bg-[var(--n-161616)] transition-colors min-w-0">
            <div className="min-w-0">
              <b className="font-display text-[16px] sm:text-[17px] leading-snug text-[var(--n-f0f0f0)] block">
                Email
              </b>
              <span className="block text-[12px] sm:text-[13px] text-[var(--n-8b8b93)] truncate mt-0.5">
                {EMAIL}
              </span>
            </div>
            <span className="shrink-0 text-[16px] text-[var(--n-666666)]" aria-hidden="true">
              ↗
            </span>
          </a>
        </div>
      </div>
    </div>
  )
}
