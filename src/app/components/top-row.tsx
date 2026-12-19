/** Baris "↑ top" di dasar halaman: menempel di paling bawah (tepat di atas navigasi). */
export function TopRow({className = ''}: {className?: string}) {
  return (
    <div className={`mt-auto pt-10 ${className}`}>
      <div className="border-t border-[var(--n-1e1e1e)] pt-5 pb-3.5">
        <button
          type="button"
          onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}
          className="block font-mono text-[15px] leading-[1.2] text-[var(--n-8b8b93)] hover:text-[#4a9eff] transition-colors">
          ↑ top
        </button>
      </div>
    </div>
  )
}
