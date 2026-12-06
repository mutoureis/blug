import {json, type ActionFunctionArgs, type LoaderFunctionArgs, type MetaFunction} from '@remix-run/node'
import {useActionData, useLoaderData, useNavigation, useSubmit} from '@remix-run/react'
import {useEffect, useRef, useState} from 'react'
import {requireStudioAuth} from '../../studio/auth.server.js'
import {publishBluesky} from '../../studio/bluesky.server.js'
import {publishLeaflet} from '../../studio/leaflet.server.js'
import {publishZeen} from '../../studio/zeen.server.js'
import {fetchNotifications, getUnreadCount} from '../../studio/notifications.server.js'

export const meta: MetaFunction = () => [
  {title: 'Mutho Studio | mutho.'},
  {name: 'robots', content: 'noindex,nofollow'},
]

export async function loader({request}: LoaderFunctionArgs) {
  const url = new URL(request.url)
  const key = url.searchParams.get('key') || ''
  try {
    const [notifications, unread] = await Promise.all([
      fetchNotifications(20).catch(() => []),
      getUnreadCount().catch(() => 0),
    ])
    return json({
      notifications,
      unread,
      hasThreads: Boolean(process.env.THREADS_ACCESS_TOKEN && process.env.THREADS_USER_ID),
      hasX: Boolean(process.env.X_API_KEY && process.env.X_ACCESS_TOKEN),
      needPin: Boolean(process.env.STUDIO_SECRET) && key !== process.env.STUDIO_SECRET,
    })
  } catch {
    return json({notifications: [], unread: 0, hasThreads: false, hasX: false, needPin: false})
  }
}

export async function action({request}: ActionFunctionArgs) {
  try {
    await requireStudioAuth(request)
    const formData = await request.formData()
    const intent = String(formData.get('intent') || '')

    if (intent === 'bluesky') {
      const text = String(formData.get('text') || '')
      const crossThreads = formData.get('crossThreads') === 'on'
      const crossX = formData.get('crossX') === 'on'
      const imageEntries = formData.getAll('images') as File[]
      const images: {buffer: Buffer; mimeType: string; alt: string}[] = []
      for (const file of imageEntries) {
        if (file && typeof file === 'object' && file.size > 0) {
          images.push({
            buffer: Buffer.from(await file.arrayBuffer()),
            mimeType: file.type || 'image/jpeg',
            alt: '',
          })
        }
      }
      const res = await publishBluesky({text, images, crossThreads, crossX})
      return json({ok: true, intent, res})
    }

    if (intent === 'leaflet') {
      const title = String(formData.get('title') || '')
      const subtitle = String(formData.get('subtitle') || '')
      const body = String(formData.get('body') || '')
      const tags = String(formData.get('tags') || '')
        .split(',')
        .map(t => t.trim())
        .filter(Boolean)
      const res = await publishLeaflet({title, subtitle, body, tags})
      return json({ok: true, intent, res})
    }

    if (intent === 'zeen') {
      const caption = String(formData.get('caption') || '')
      const fileEntries = formData.getAll('photos') as File[]
      const files: {buffer: Buffer; mimeType: string; alt: string}[] = []
      for (const file of fileEntries) {
        if (file && typeof file === 'object' && file.size > 0) {
          files.push({
            buffer: Buffer.from(await file.arrayBuffer()),
            mimeType: file.type || 'image/jpeg',
            alt: caption,
          })
        }
      }
      const res = await publishZeen({caption, files})
      return json({ok: true, intent, res})
    }

    return json({ok: false, error: 'Intent tidak dikenal'}, {status: 400})
  } catch (err: any) {
    return json({ok: false, error: err?.message || 'Gagal memproses permintaan'}, {status: 400})
  }
}

type Tab = 'bluesky' | 'leaflet' | 'zeen' | 'inbox'

export default function StudioPage() {
  const {notifications, unread, hasThreads, hasX} = useLoaderData<typeof loader>()
  const actionData = useActionData<typeof action>()
  const nav = useNavigation()
  const submit = useSubmit()
  const busy = nav.state !== 'idle'

  const [tab, setTab] = useState<Tab>('bluesky')
  const [pin, setPin] = useState('')
  const [bskyText, setBskyText] = useState('')
  const [crossThreads, setCrossThreads] = useState(hasThreads)
  const [crossX, setCrossX] = useState(false)
  const [notifPerm, setNotifPerm] = useState<string>('default')
  const fileRef = useRef<HTMLInputElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const saved = localStorage.getItem('mutho_studio_pin')
    if (saved) setPin(saved)
    if ('Notification' in window) setNotifPerm(Notification.permission)
  }, [])

  function handlePinChange(v: string) {
    setPin(v)
    localStorage.setItem('mutho_studio_pin', v)
  }

  async function enablePush() {
    if (!('Notification' in window)) return
    const p = await Notification.requestPermission()
    setNotifPerm(p)
    if (p === 'granted' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready
      reg.showNotification('Mutho Studio aktif', {
        body: 'Notifikasi Bluesky & Threads siap muncul.',
        icon: '/favicon.ico',
      })
    }
  }

  function submitForm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    fd.set('pin', pin)
    submit(fd, {method: 'post', encType: 'multipart/form-data'})
  }

  return (
    <div style={{maxWidth: '640px', margin: '0 auto', padding: '24px 16px 80px'}}>
      {/* Header */}
      <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px'}}>
        <div>
          <h1 style={{fontSize: '20px', fontWeight: 700, color: '#f0f0f0', margin: 0}}>
            Mutho Studio
          </h1>
          <p style={{fontSize: '12px', color: '#8b8b93', margin: '4px 0 0'}}>
            AT Protocol Control Center · mutho.my.id
          </p>
        </div>
        {notifPerm !== 'granted' && (
          <button
            type="button"
            onClick={enablePush}
            style={{
              fontSize: '11px',
              padding: '6px 12px',
              borderRadius: '999px',
              border: '1px solid #26262b',
              backgroundColor: '#141416',
              color: '#d4d4d8',
              cursor: 'pointer',
            }}
          >
            🔔 Aktifkan Notif
          </button>
        )}
      </div>

      {/* PIN Bar */}
      <div style={{marginBottom: '16px'}}>
        <input
          type="password"
          value={pin}
          onChange={e => handlePinChange(e.target.value)}
          placeholder="PIN Studio (opsional jika STUDIO_SECRET diset)"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            borderRadius: '10px',
            border: '1px solid #26262b',
            backgroundColor: '#111113',
            color: '#f0f0f0',
            padding: '10px 12px',
            fontSize: '13px',
            outline: 'none',
          }}
        />
      </div>

      {/* Tabs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '6px',
          backgroundColor: '#111113',
          border: '1px solid #26262b',
          borderRadius: '12px',
          padding: '4px',
          marginBottom: '20px',
        }}
      >
        {(
          [
            ['bluesky', 'Bluesky'],
            ['leaflet', 'Leaflet'],
            ['zeen', 'Zeen'],
            ['inbox', `Inbox${unread > 0 ? ` (${unread})` : ''}`],
          ] as [Tab, string][]
        ).map(([id, label]) => {
          const active = tab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              style={{
                borderRadius: '8px',
                padding: '8px 4px',
                fontSize: '12px',
                fontWeight: 600,
                border: 'none',
                backgroundColor: active ? '#4a9eff' : 'transparent',
                color: active ? '#ffffff' : '#8b8b93',
                cursor: 'pointer',
              }}
            >
              {label}
            </button>
          )
        })}
      </div>

      {/* Feedback Banner */}
      {actionData && (
        <div
          style={{
            marginBottom: '16px',
            borderRadius: '12px',
            border: `1px solid ${actionData.ok ? '#14532d' : '#7f1d1d'}`,
            backgroundColor: actionData.ok ? '#052e16' : '#450a0a',
            color: actionData.ok ? '#86efac' : '#fca5a5',
            padding: '12px 14px',
            fontSize: '12px',
          }}
        >
          {actionData.ok ? (
            <div>
              <strong>Berhasil dipublikasikan!</strong>
              {actionData.res?.threadsError && (
                <div style={{marginTop: '4px', color: '#fde047'}}>
                  Threads warning: {actionData.res.threadsError}
                </div>
              )}
              {actionData.res?.xError && (
                <div style={{marginTop: '4px', color: '#fde047'}}>
                  X warning: {actionData.res.xError}
                </div>
              )}
            </div>
          ) : (
            <div>Error: {actionData.error}</div>
          )}
        </div>
      )}

      {/* TAB 1: BLUESKY + CROSSPOST */}
      {tab === 'bluesky' && (
        <form
          onSubmit={submitForm}
          style={{
            backgroundColor: '#111113',
            border: '1px solid #26262b',
            borderRadius: '16px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <input type="hidden" name="intent" value="bluesky" />
          <textarea
            name="text"
            rows={4}
            maxLength={300}
            required
            value={bskyText}
            onChange={e => setBskyText(e.target.value)}
            placeholder="Apa yang sedang dipikirkan? Tulis catatan singkat..."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '12px',
              fontSize: '14px',
              lineHeight: 1.5,
              resize: 'vertical',
              outline: 'none',
            }}
          />

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '12px',
              color: '#8b8b93',
            }}
          >
            <label style={{cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px'}}>
              <span>📷 Lampirkan gambar</span>
              <input ref={fileRef} type="file" name="images" accept="image/*" multiple style={{display: 'none'}} />
            </label>
            <span>{bskyText.length}/300</span>
          </div>

          <div
            style={{
              borderTop: '1px solid #1e1e22',
              paddingTop: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              fontSize: '12px',
              color: '#d4d4d8',
            }}
          >
            <label style={{display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer'}}>
              <input
                type="checkbox"
                name="crossThreads"
                checked={crossThreads}
                onChange={e => setCrossThreads(e.target.checked)}
                disabled={!hasThreads}
              />
              <span>
                Cross-post ke Threads {!hasThreads && <span style={{color: '#71717a'}}>(token belum diset)</span>}
              </span>
            </label>
            <label style={{display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer'}}>
              <input
                type="checkbox"
                name="crossX"
                checked={crossX}
                onChange={e => setCrossX(e.target.checked)}
                disabled={!hasX}
              />
              <span>
                Cross-post ke X {!hasX && <span style={{color: '#71717a'}}>(API key belum diset)</span>}
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy || !bskyText.trim()}
            style={{
              width: '100%',
              borderRadius: '12px',
              border: 'none',
              backgroundColor: busy || !bskyText.trim() ? '#27272a' : '#4a9eff',
              color: busy || !bskyText.trim() ? '#71717a' : '#ffffff',
              padding: '11px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: busy || !bskyText.trim() ? 'not-allowed' : 'pointer',
            }}
          >
            {busy ? 'Mengirim...' : 'Post ke Bluesky'}
          </button>
        </form>
      )}

      {/* TAB 2: LEAFLET ARTICLE */}
      {tab === 'leaflet' && (
        <form
          onSubmit={submitForm}
          style={{
            backgroundColor: '#111113',
            border: '1px solid #26262b',
            borderRadius: '16px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <input type="hidden" name="intent" value="leaflet" />
          <input
            type="text"
            name="title"
            required
            placeholder="Judul tulisan..."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '10px 12px',
              fontSize: '14px',
              fontWeight: 600,
              outline: 'none',
            }}
          />
          <input
            type="text"
            name="subtitle"
            placeholder="Subjudul / ringkasan singkat (opsional)"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '10px 12px',
              fontSize: '12px',
              outline: 'none',
            }}
          />
          <textarea
            name="body"
            rows={10}
            required
            placeholder="Tulis artikel di sini... (mendukung # Heading dan > Quote)"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '12px',
              fontSize: '14px',
              lineHeight: 1.6,
              resize: 'vertical',
              outline: 'none',
            }}
          />
          <input
            type="text"
            name="tags"
            placeholder="Tag dipisah koma, misal: kopi, catatan, pendidikan"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '10px 12px',
              fontSize: '12px',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={busy}
            style={{
              width: '100%',
              borderRadius: '12px',
              border: 'none',
              backgroundColor: busy ? '#27272a' : '#4a9eff',
              color: busy ? '#71717a' : '#ffffff',
              padding: '11px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy ? 'Menerbitkan...' : 'Publish ke Leaflet (Writing)'}
          </button>
        </form>
      )}

      {/* TAB 3: ZEEN GALLERY UPLOAD */}
      {tab === 'zeen' && (
        <form
          onSubmit={submitForm}
          style={{
            backgroundColor: '#111113',
            border: '1px solid #26262b',
            borderRadius: '16px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <input type="hidden" name="intent" value="zeen" />
          <div
            style={{
              borderRadius: '12px',
              border: '1px dashed #2e2e34',
              backgroundColor: '#0a0a0c',
              padding: '24px 16px',
              textAlign: 'center',
            }}
          >
            <input
              ref={photoRef}
              type="file"
              name="photos"
              accept="image/*"
              multiple
              required
              style={{fontSize: '12px', color: '#d4d4d8'}}
            />
            <p style={{fontSize: '11px', color: '#71717a', margin: '8px 0 0'}}>
              Pilih hingga 4 foto. Otomatis muncul di halaman Gallery mutho.my.id.
            </p>
          </div>
          <textarea
            name="caption"
            rows={3}
            placeholder="Caption foto..."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              borderRadius: '12px',
              border: '1px solid #26262b',
              backgroundColor: '#0a0a0c',
              color: '#f0f0f0',
              padding: '12px',
              fontSize: '14px',
              resize: 'vertical',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={busy}
            style={{
              width: '100%',
              borderRadius: '12px',
              border: 'none',
              backgroundColor: busy ? '#27272a' : '#4a9eff',
              color: busy ? '#71717a' : '#ffffff',
              padding: '11px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy ? 'Mengunggah...' : 'Upload ke Zeen (Gallery)'}
          </button>
        </form>
      )}

      {/* TAB 4: UNIFIED INBOX */}
      {tab === 'inbox' && (
        <div style={{display: 'flex', flexDirection: 'column', gap: '10px'}}>
          {notifications.length === 0 ? (
            <div
              style={{
                borderRadius: '16px',
                border: '1px solid #26262b',
                backgroundColor: '#111113',
                padding: '24px',
                textAlign: 'center',
                fontSize: '13px',
                color: '#8b8b93',
              }}
            >
              Belum ada notifikasi terbaru dari Bluesky maupun Threads.
            </div>
          ) : (
            notifications.map((n: any) => (
              <div
                key={n.id}
                style={{
                  borderRadius: '12px',
                  border: '1px solid #26262b',
                  backgroundColor: '#111113',
                  padding: '12px 14px',
                  fontSize: '13px',
                }}
              >
                <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px'}}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      color: n.source === 'bluesky' ? '#60a5fa' : '#d4d4d8',
                    }}
                  >
                    {n.source === 'bluesky' ? 'Bluesky' : 'Threads'} · {n.reason}
                  </span>
                  <span style={{fontSize: '11px', color: '#71717a'}}>
                    {new Date(n.createdAt).toLocaleString('id-ID', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div style={{color: '#f0f0f0', fontWeight: 500}}>{n.author}</div>
                {n.text && <p style={{color: '#a1a1aa', fontSize: '12px', margin: '4px 0 0'}}>{n.text}</p>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
