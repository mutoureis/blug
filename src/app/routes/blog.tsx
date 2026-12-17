import {json, MetaFunction} from '@remix-run/node'
import {getPosts} from '../../atproto/index.js'
import {getDid} from '../../atproto/getDid.js'
import {Link, useLoaderData} from '@remix-run/react'
import {useMemo, useState, useEffect} from 'react'
import {LeafletDocument} from 'src/types'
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
          image: p.image,
          excerpt: p.description,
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
        className="box w-full mb-3 outline-none focus:border-[#4a9eff]"
      />
      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-4" aria-label="Filter by tag">
          {['', ...allTags].map(t => (
            <button
              key={t || 'all'}
              type="button"
              onClick={() => setTag(t)}
              aria-pressed={tag === t}
              className={`rounded-full border px-3 py-1 text-[13px] ${tag === t ? 'border-[#4a9eff] text-[#4a9eff]' : 'border-[var(--n-1e1e1e)] text-[var(--n-8b8b93)]'}`}>
              {t || 'All'}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3">
        {filtered.map((entry, i) => (
          <Link key={entry.key} to={entry.href} prefetch="intent" className="box relative overflow-hidden min-h-[96px]">
            {entry.image && (
              <>
                <img src={entry.image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover grayscale opacity-30" />
                <span className="absolute inset-0 bg-gradient-to-r from-[var(--n-111111)] via-[rgba(var(--paper),0.6)] to-transparent" />
              </>
            )}
            <h3 className="relative font-display text-[19px] leading-snug">{entry.title}</h3>
            <p className="relative text-[13px] text-[var(--n-8b8b93)]">
              {i === 0 && !q && !tag ? 'Latest · ' : ''}{formatDate(entry.date)}
            </p>
          </Link>
        ))}
        {filtered.length === 0 && <p className="sub">Nothing here yet.</p>}
      </div>
    </div>
  )
}
