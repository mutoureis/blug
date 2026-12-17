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


