import {getPosts} from '../../atproto/index.js'

const SITE_URL = (process.env.SITE_URL ?? 'https://www.mutho.my.id').replace(/\/+$/, '')

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

type SitemapEntry = {
  loc: string
  lastmod?: string
  changefreq?: string
  priority?: string
}

export const loader = async () => {
  const entries: SitemapEntry[] = [
    {loc: `${SITE_URL}/`, changefreq: 'weekly', priority: '1.0'},
    {loc: `${SITE_URL}/blog`, changefreq: 'daily', priority: '0.9'},
    {loc: `${SITE_URL}/gallery`, changefreq: 'weekly', priority: '0.7'},
  ]

  try {
    const posts = await getPosts(undefined)
    const sorted = [...posts].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    )

    for (const post of sorted) {
      if (!post.rkey) continue
      const parsed = Date.parse(post.publishedAt)
      entries.push({
        loc: `${SITE_URL}/posts/${encodeURIComponent(post.rkey)}`,
        lastmod: Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString(),
        changefreq: 'monthly',
        priority: '0.8',
      })
    }
  } catch (err) {
    console.error('[sitemap.xml] Failed to fetch posts:', err)
  }

  const urls = entries
    .map(entry => {
      const lines = [
        `  <url>`,
        `    <loc>${escapeXml(entry.loc)}</loc>`,
        entry.lastmod ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>` : null,
        entry.changefreq ? `    <changefreq>${entry.changefreq}</changefreq>` : null,
        entry.priority ? `    <priority>${entry.priority}</priority>` : null,
        `  </url>`,
      ].filter(Boolean)
      return lines.join('\n')
    })
    .join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600',
    },
  })
}
