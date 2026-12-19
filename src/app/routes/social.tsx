import {GROUPS, EMAIL} from '../components/social-sheet'
import {TopRow} from '../components/top-row'

export const meta = () => [{title: 'Find me · mutho.'}]

export default function Social() {
  const items = GROUPS.flatMap(g => g.items)

  return (
    <div className="narrow">
      <h1 className="pg">Find me<span className="text-[#4a9eff]">.</span></h1>
      <p className="sub">Say hi anywhere below.</p>

      <div className="border-t border-[var(--n-1e1e1e)]">
        {items.map(item => (
          <SocialRow key={item.key} href={item.href} label={item.label} external />
        ))}
        <SocialRow href={`mailto:${EMAIL}`} label="Email" />
      </div>

      <TopRow />
    </div>
  )
}

function SocialRow({href, label, external}: {href: string; label: string; external?: boolean}) {
  return (
    <a
      href={href}
      {...(external ? {target: '_blank', rel: 'noopener noreferrer'} : {})}
      className="group flex items-center justify-between gap-3 border-b border-[var(--n-1e1e1e)] py-[22px] transition-[padding] duration-300 hover:pl-1.5">
      <b className="font-display text-[28px] leading-tight text-[var(--n-f0f0f0)]">{label}</b>
      <span
        className="text-[20px] text-[var(--n-666666)] transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#4a9eff]"
        aria-hidden="true">
        ↗
      </span>
    </a>
  )
}
