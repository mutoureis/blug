import {EMAIL, GROUPS} from '../components/social-sheet'

export const meta = () => [{title: 'Find me · mutho.'}]

export default function Social() {
  return (
    <div className="narrow">
      <h1 className="pg">Find me<span className="text-[#4a9eff]">.</span></h1>
      <p className="sub">Say hi anywhere below.</p>
      <div className="grid gap-3">
        {GROUPS.flatMap(g => g.items).map(item => (
          <a key={item.key} href={item.href} target="_blank" rel="noopener noreferrer" className="box">
            <b>{item.label}</b>
            <span className="block text-[13px] text-[var(--n-8b8b93)]">{item.sub}</span>
          </a>
        ))}
        <a href={`mailto:${EMAIL}`} className="box">
          <b>Email</b>
          <span className="block text-[13px] text-[var(--n-8b8b93)]">{EMAIL}</span>
        </a>
      </div>
    </div>
  )
}
