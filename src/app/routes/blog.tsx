import {json, MetaFunction} from '@remix-run/node'
import {getPosts} from '../../atproto/index.js'
import {getDid} from '../../atproto/getDid.js'
import {Link, useLoaderData} from '@remix-run/react'
import {useMemo, useState, useEffect} from 'react'
import {LeafletDocument} from 'src/types'
import {TopRow} from '../components/top-row'
import {estimateReadingMinutes, formatDate} from '../lib/post-utils.js'

type SlimPost = {
  rkey: string
  title: string
  publishedAt: string
  tags: string[]
  description?: string
  readingMinutes: number
  image: string | null
}

// Gambar pertama dalam tulisan: cover kalau ada, kalau tidak blok gambar pertama (termasuk di dalam daftar).
// Pakai thumbnail CDN Bluesky supaya ringan.
function findPostImage(post: LeafletDocument, did: string): string | null {
  const cdn = (cid: string) => `https://cdn.bsky.app/img/feed_thumbnail/plain/${did}/${cid}@jpeg`
  const cover = post.coverImage?.ref?.$link
  if (cover) return cdn(cover)
  for (const page of post.content?.pages ?? []) {
    for (const {block} of page.blocks) {
      if (block.$type === 'pub.leaflet.blocks.image' && block.image?.ref?.$link) return cdn(block.image.ref.$link)
      if (block.$type === 'pub.leaflet.blocks.list') {
        for (const child of block.children.content) {
          if (child.$type === 'pub.leaflet.blocks.image' && child.image?.ref?.$link) return cdn(child.image.ref.$link)
        }
      }
    }
  }
  return null
}

export const loader = async () => {
  const did = getDid()
  try {
    const rawPosts = await getPosts(undefined)
    // Kirim ke browser hanya yang dibutuhkan daftar (bukan seluruh isi tulisan) -> halaman Writing lebih ringan.
    const posts: SlimPost[] = rawPosts.map(p => ({
      rkey: p.rkey,
      title: String(p.title),
      publishedAt: p.publishedAt,
      tags: p.tags ?? [],
      description: p.description?.slice(0, 180),
      readingMinutes: estimateReadingMinutes(p),
      image: findPostImage(p, did),
    }))
    return json({posts, did})
  } catch (err) {
    console.error('Blog loader error:', err)
    return json({posts: [] as SlimPost[], did})
  }
}

export const meta: MetaFunction = () => [
  {title: 'Blog | mutho.'},
  {name: 'description', content: 'thoughts and vibes from mutho'},
]



export default function Blog() {
  const {posts} = useLoaderData<typeof loader>()
  const [query, setQuery] = useState('')

  const entries = useMemo(
    () =>
      posts
        .map(p => ({
          key: `post-${p.rkey}`,
          href: `/posts/${p.rkey}`,
          title: String(p.title),
          date: new Date(p.publishedAt),
          tags: p.tags ?? [],
          excerpt: p.description,
          minutes: p.readingMinutes,
        }))
        .sort((a, b) => b.date.getTime() - a.date.getTime()),
    [posts],
  )

  const q = query.trim().toLowerCase()
  const [tag, setTag] = useState('')
  const allTags = [...new Set(entries.flatMap(e => e.tags))].sort()
  const filtered = entries.filter(
    e => (!tag || e.tags.includes(tag)) && (!q || [e.title, e.excerpt ?? '', ...e.tags].some(v => v.toLowerCase().includes(q))),
  )

  return (
    <div className="narrow">
      <h1 className="pg">Writing<span className="text-[#4a9eff]">.</span></h1>
      <p className="sub">Just writing random stuff here.</p>

      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Search writing…"
        aria-label="Search writing"
        className="w-full mb-4 bg-transparent border-0 border-b border-[var(--n-1e1e1e)] pb-2 text-[16px] text-[var(--n-f0f0f0)] placeholder:text-[var(--n-666666)] outline-none focus:border-[#4a9eff] transition-colors"
      />

      {allTags.length > 0 && (
        <div className="flex gap-5 overflow-x-auto mb-2 font-mono text-[12px] tracking-[0.16em] uppercase" aria-label="Filter by tag" data-no-swipe>
          {['', ...allTags].map(t => (
            <button
              key={t || 'all'}
              type="button"
              onClick={() => setTag(t)}
              aria-pressed={tag === t}
              className={`shrink-0 whitespace-nowrap py-1.5 border-b transition-colors ${
                tag === t ? 'border-[#4a9eff] text-[var(--n-f0f0f0)]' : 'border-transparent text-[var(--n-666666)]'
              }`}>
              {t || 'All'}
            </button>
          ))}
        </div>
      )}

      <div>
        {filtered.map((entry, i) => {
          const year = Number(formatDate(entry.date, {year: 'numeric'}))
          const showYear = i === 0 || year !== Number(formatDate(filtered[i - 1].date, {year: 'numeric'}))
          return (
            <div key={entry.key}>
              {showYear && (
                <div className="font-display text-[52px] leading-none text-[var(--n-666666)] opacity-70 pt-7 pb-1.5">{year}</div>
              )}
              <Link to={entry.href} prefetch="intent" className="group block border-b border-[var(--n-1e1e1e)] pt-[18px] pb-5 transition-[padding] duration-300 hover:pl-1.5">
                <h3 className="font-display text-[28px] leading-[1.15] text-[var(--n-f0f0f0)] transition-colors group-hover:text-[#4a9eff]">
                  {entry.title}
                </h3>
                <p className="meta mt-3">
                  {formatDate(entry.date, {month: 'short', day: 'numeric'})}
                  {entry.minutes ? ` · ${entry.minutes} min` : ''}
                </p>
              </Link>
            </div>
          )
        })}
        {filtered.length === 0 && <p className="sub">Nothing here yet.</p>}
      </div>

      <TopRow />
    </div>
  )
}
