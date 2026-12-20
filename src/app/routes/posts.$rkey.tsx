import {Link, useLoaderData} from '@remix-run/react'
import {getPost, getProfile} from '../../atproto'
import {json, LoaderFunctionArgs, MetaFunction} from '@remix-run/node'
import {AppBskyActorDefs} from '@atproto/api'
import {
  LeafletBlock,
  LeafletBlockquoteBlock,
  LeafletCodeBlock,
  LeafletDocument,
  LeafletFacet,
  LeafletHeaderBlock,
  LeafletImageBlock,
  LeafletUnorderedListBlock,
  LeafletWebsiteBlock,
} from 'src/types'
import {getDid} from 'src/atproto/getDid'
import {useRef} from 'react'
import {Link as ExternalLink} from '../components/link'
import {BskyEmbed} from '../components/bsky-embed'
import {Comments} from '../components/comments'
import {googleClientId as getGoogleClientId, listComments, readSession} from '../lib/comments.server.js'
import {TopRow} from '../components/top-row'
import {estimateReadingMinutes, formatDate} from '../lib/post-utils.js'

function extractPostSeo(post: LeafletDocument, did?: string) {
  let postText = ''
  let ogImageUrl: string | undefined = post.coverImage?.ref?.$link && did
    ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${post.coverImage.ref.$link}@jpeg`
    : undefined

  for (const page of post.content?.pages ?? []) {
    for (const block of page.blocks ?? []) {
      if (block.block.$type === 'pub.leaflet.blocks.text') {
        postText += ` ${block.block.plaintext}`
      } else if (!ogImageUrl && did && block.block.$type === 'pub.leaflet.blocks.image' && block.block.image?.ref?.$link) {
        ogImageUrl = `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${block.block.image.ref.$link}@jpeg`
      }
    }
  }

  const normalized = postText.replace(/\s+/g, ' ').trim()
  const fallbackDesc = normalized.length > 160 ? `${normalized.slice(0, 157).trimEnd()}...` : normalized
  const description = post.description?.trim() || fallbackDesc || `${post.title} — mutho.`
  return {description, ogImageUrl}
}

export const loader = async ({params, request}: LoaderFunctionArgs) => {
  const {rkey} = params
  const [post, profile, initialComments] = await Promise.all([
    getPost(rkey!),
    getProfile(),
    listComments(rkey!).catch(() => []),
  ])
  const session = readSession(request)
  const initialMe = session ? {name: session.name, email: session.email, isAdmin: session.isAdmin} : null
  const initialGoogleClientId = getGoogleClientId()
  const siteUrl = (process.env.SITE_URL ?? 'https://www.mutho.my.id').replace(/\/+$/, '')
  return json({did: getDid(), post, profile, rkey, siteUrl, initialComments, initialMe, initialGoogleClientId})
}

export const meta: MetaFunction<typeof loader> = ({data}) => {
  if (!data?.post) {
    return [{title: 'Post Not Found | mutho.'}]
  }

  const {post, did, rkey, siteUrl} = data
  const title = String(post.title)
  const {description, ogImageUrl} = extractPostSeo(post, did)
  const canonicalUrl = `${siteUrl}/posts/${encodeURIComponent(rkey ?? post.rkey)}`

  return [
    {title: `${title} | mutho.`},
    {name: 'description', content: description},
    {tagName: 'link', rel: 'canonical', href: canonicalUrl},
    {property: 'og:type', content: 'article'},
    {property: 'og:url', content: canonicalUrl},
    {property: 'og:title', content: title},
    {property: 'og:description', content: description},
    ...(post.publishedAt ? [{property: 'article:published_time', content: post.publishedAt}] : []),
    ...(ogImageUrl ? [{property: 'og:image', content: ogImageUrl}] : []),
    {name: 'twitter:title', content: title},
    {name: 'twitter:description', content: description},
    ...(ogImageUrl ? [{name: 'twitter:image', content: ogImageUrl}] : []),
    // Penanda dokumen standard.site (verifikasi/penemuan post oleh aplikasi ATProto lain).
    ...(did ? [{tagName: 'link', rel: 'site.standard.document', href: `at://${did}/site.standard.document/${rkey}`}] : []),
  ]
}

export default function Posts() {
  const {did, post, profile, rkey, siteUrl, initialComments, initialMe, initialGoogleClientId} = useLoaderData<{
    did: string
    post: LeafletDocument
    profile: AppBskyActorDefs.ProfileViewDetailed
    rkey: string
    siteUrl: string
    initialComments: any[]
    initialMe: {name: string; email: string; isAdmin: boolean} | null
    initialGoogleClientId: string | null
  }>()

  const bodyRef = useRef<HTMLDivElement>(null)

  if (!post) return <PostError />

  const publishedDate = new Date(post.publishedAt)
  const canonicalUrl = `${siteUrl}/posts/${encodeURIComponent(rkey)}`
  const {description, ogImageUrl} = extractPostSeo(post, did)
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: String(post.title),
    description,
    datePublished: publishedDate.toISOString(),
    url: canonicalUrl,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
    author: {
      '@type': 'Person',
      name: profile?.displayName || 'Mutho',
      url: siteUrl,
    },
    ...(ogImageUrl ? {image: [ogImageUrl]} : {}),
    ...(post.tags?.length ? {keywords: post.tags.join(', ')} : {}),
  }

  return (
    <div
      className="narrow post"
      style={{minHeight: 'calc(100vh - 52px - 48px)'}}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{__html: JSON.stringify(jsonLd).replace(/</g, '\\u003c')}}
      />

      <Link to="/blog" prefetch="intent" className="inline-block font-mono text-[13px] tracking-[0.14em] uppercase text-[var(--n-8b8b93)] hover:text-[#4a9eff] transition-colors mb-8">
        ← Writing
      </Link>

      <h1 className="font-display text-[38px] sm:text-[46px] text-[var(--n-f0f0f0)] leading-[1.08] tracking-[-0.04em] mb-0">
        {post.title}
      </h1>

      <p className="meta mt-[18px] mb-9">
        <time dateTime={publishedDate.toISOString()}>
          {formatDate(publishedDate)}
        </time>
        {` · ${estimateReadingMinutes(post)} min`}
        {post.tags && post.tags.length > 0 && ` · ${post.tags.join(' · ')}`}
      </p>

      <div className="post-body flex flex-col gap-[1.3em]" ref={bodyRef}>
        {post.content.pages.map((page, idx) => (
          <div className="flex flex-col gap-5" key={idx}>
            {page.blocks.map((block, i) => (
              // @ts-ignore
              <Block block={block} did={did} key={i} />
            ))}
          </div>
        ))}
      </div>

      {/* Kolom komentar sendiri (Redis) — tanpa akun, dengan notifikasi email balasan */}
      <div className="mt-14 pt-8 border-t border-[var(--n-1e1e1e)]">
        <Comments postId={rkey} postTitle={post.title} initialComments={initialComments} initialMe={initialMe} initialGoogleClientId={initialGoogleClientId} />
      </div>

      <TopRow />

    </div>
  )
}

/* ── Block renderers ── */

function Block({block, did}: {block: LeafletBlock; did: string}) {
  const b = block.block
  switch (b.$type) {
    case 'pub.leaflet.blocks.header': return <Header block={b} />
    case 'pub.leaflet.blocks.text': return <Text plaintext={b.plaintext} textSize={b.textSize} facets={b.facets} />
    case 'pub.leaflet.blocks.blockquote': return <BlockQuote block={b} />
    case 'pub.leaflet.blocks.image': return <Image block={b} did={did} />
    case 'pub.leaflet.blocks.code': return <Code block={b} />
    case 'pub.leaflet.blocks.horizontalRule': return <HorizontalRule />
    case 'pub.leaflet.blocks.list': return <BulletList block={b} did={did} />
    case 'pub.leaflet.blocks.website': return <Website block={b} did={did} />
    case 'pub.leaflet.blocks.bskyPost': return <BskyEmbed postUri={b.postRef.uri} />
  }
}

function Header({block}: {block: LeafletHeaderBlock}) {
  const sizes: Record<number, string> = {
    1: 'font-display text-[34px] text-[var(--n-f0f0f0)] pt-8 leading-[1.15]',
    2: 'font-display text-[28px] text-[var(--n-f0f0f0)] pt-7 leading-[1.2]',
    3: 'font-display text-[22px] text-[var(--n-f0f0f0)] pt-6 leading-[1.25]',
    4: 'font-display text-[19px] text-[var(--n-f0f0f0)] pt-5 leading-[1.3]',
    5: 'font-display text-[17px] text-[var(--n-f0f0f0)] pt-4 leading-[1.3]',
    6: 'font-mono uppercase tracking-[0.14em] text-[13px] text-[var(--n-8b8b93)] pt-4',
  }
  const level = block.level ?? 3
  const Tag = (['h1','h2','h3','h4','h5','h6'] as const)[level - 1]
  return <Tag className={sizes[level] ?? sizes[3]}>{renderRichText(block.plaintext, block.facets)}</Tag>
}

function Text({plaintext, facets, textSize = 'default'}: {
  plaintext: string
  facets?: LeafletFacet[]
  textSize?: 'default' | 'small' | 'large'
}) {
  const sizeClass = textSize === 'default' ? 'text-[18px]' : textSize === 'small' ? 'text-[15px]' : 'text-[18px]'
  return (
    <p className={`${sizeClass} post-text`}>
      {renderRichText(plaintext, facets)}
    </p>
  )
}

function renderRichText(text: string, facets?: LeafletFacet[]): React.ReactNode {
  if (!facets?.length) return text
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const bytes = encoder.encode(text)
  const sortedFacets = [...facets].sort((a, b) => a.index.byteStart - b.index.byteStart)
  const segments: React.ReactNode[] = []
  let lastIndex = 0
  sortedFacets.forEach((facet, i) => {
    const {byteStart, byteEnd} = facet.index
    if (byteStart > lastIndex) segments.push(decoder.decode(bytes.slice(lastIndex, byteStart)))
    const facetText = decoder.decode(bytes.slice(byteStart, byteEnd))
    let element: React.ReactNode = facetText
    for (const feature of facet.features) {
      switch (feature.$type) {
        case 'pub.leaflet.richtext.facet#bold': element = <strong key={`b-${i}`}>{element}</strong>; break
        case 'pub.leaflet.richtext.facet#italic': element = <em key={`i-${i}`}>{element}</em>; break
        case 'pub.leaflet.richtext.facet#strikethrough': element = <s key={`s-${i}`}>{element}</s>; break
        case 'pub.leaflet.richtext.facet#link':
          element = <ExternalLink key={`l-${i}`} href={feature.uri} className="text-[var(--n-f0f0f0)] underline decoration-[#4a9eff] decoration-1 underline-offset-4 hover:text-[#4a9eff] transition-colors">{element}</ExternalLink>; break
        case 'pub.leaflet.richtext.facet#code':
          element = <code className="bg-[var(--n-111111)] text-[var(--n-f0f0f0)] px-1.5 py-0.5 rounded text-[0.85em] font-mono">{element}</code>
      }
    }
    segments.push(<span key={i}>{element}</span>)
    lastIndex = byteEnd
  })
  if (lastIndex < bytes.length) segments.push(decoder.decode(bytes.slice(lastIndex)))
  return segments
}

function BlockQuote({block}: {block: LeafletBlockquoteBlock}) {
  return (
    <blockquote className="border-l-2 border-[#4a9eff] pl-[18px] my-2 font-sans text-[20px] text-[var(--n-8b8b93)] leading-[1.6]">
      {renderRichText(block.plaintext, block.facets)}
    </blockquote>
  )
}


function BulletList({block, did}: {block: LeafletUnorderedListBlock; did: string}) {
  return (
    <ul className="list-disc pl-6 space-y-2 text-[18px] text-[var(--n-d4d4d8)] marker:text-[var(--n-666666)]">
      {block.children.content.map((child, idx) => {
        if (child.$type === 'pub.leaflet.blocks.text') {
          return <li key={idx}>{renderRichText(child.plaintext, child.facets)}</li>
        }
        if (child.$type === 'pub.leaflet.blocks.header') {
          return <li key={idx} className="font-display">{renderRichText(child.plaintext, child.facets)}</li>
        }
        if (child.$type === 'pub.leaflet.blocks.image') {
          return (
            <li key={idx} className="list-none -ml-6">
              <Image block={child} did={did} />
            </li>
          )
        }
        return null
      })}
    </ul>
  )
}

function Code({block}: {block: LeafletCodeBlock}) {
  return (
    <pre className="bg-[var(--n-111111)] text-[var(--n-d4d4d8)] py-4 px-5 rounded-lg overflow-x-auto my-2 font-mono text-[14px] leading-[1.6] border border-[var(--n-1e1e1e)]">
      {block.plaintext}
    </pre>
  )
}

function HorizontalRule() {
  return <hr className="my-6 border-0 border-t border-[var(--n-1e1e1e)]" />
}

function Image({block, did}: {block: LeafletImageBlock; did: string}) {
  const cdnUrl = `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${block.image.ref.$link}@jpeg`
  return (
    <figure className="my-2">
      <img src={cdnUrl} alt={block.alt} className="block mx-auto max-w-full max-h-[70vh] w-auto h-auto rounded-lg" />
      {block.alt && (
        <figcaption className="meta mt-2.5 text-center">
          {block.alt}
        </figcaption>
      )}
    </figure>
  )
}

function Website({block, did}: {block: LeafletWebsiteBlock; did: string}) {
  const cdnUrl = block.previewImage
    ? `https://cdn.bsky.app/img/feed_thumbnail/plain/${did}/${block.previewImage.ref.$link}@jpeg`
    : null
  return (
    <a
      href={block.src}
      className="border border-[var(--n-1e1e1e)] rounded-md flex gap-4 p-4 bg-[var(--n-111111)] hover:bg-[var(--n-161616)] hover:border-[var(--n-2a2a2a)] transition-colors group my-2">
      <div className="flex-1 min-w-0">
        <h3 className="font-display text-[18px] text-[var(--n-e0e0e0)] truncate group-hover:text-[#4a9eff] transition-colors">
          {block.title || block.src}
        </h3>
        {block.description && (
          <p className="font-sans text-[var(--n-555555)] mt-1 line-clamp-2 text-[18px]">{block.description}</p>
        )}
        <p className="font-mono text-[var(--n-444444)] mt-2 text-[18px] uppercase tracking-wider truncate">
          {(() => { try { return new URL(block.src).hostname.replace(/^www\./, '') } catch { return block.src } })()}
        </p>
      </div>
      {cdnUrl && <img src={cdnUrl} className="rounded h-[72px] object-cover flex-shrink-0" />}
    </a>
  )
}

function PostError() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-6">
      <p className="font-mono text-[13px] tracking-[0.12em] uppercase text-[var(--n-555555)] mb-4">404</p>
      <h1 className="font-display text-[40px] md:text-[56px] text-[var(--n-f0f0f0)] leading-tight">
        That post wandered off.
      </h1>
      <div className="py-10">
        <img src="/monkey.jpg" alt="Monkey muppet meme" className="rounded-md shadow-2xl shadow-black/40 max-w-[280px]" />
      </div>
      <Link to="/blog" prefetch="intent" className="font-mono text-[23px] text-[#4a9eff] hover:text-[#7c6ff7] transition-colors">
        ← back to writing
      </Link>
    </div>
  )
}
