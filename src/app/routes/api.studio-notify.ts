import {json, LoaderFunctionArgs} from '@remix-run/node'
import {dispatchNewNotificationsToDiscord} from '../lib/studio.server.js'

export const loader = async ({request}: LoaderFunctionArgs) => {
  const url = new URL(request.url)
  const key = url.searchParams.get('key') || request.headers.get('x-cron-key')
  const expected = process.env.CRON_SECRET

  if (!expected || key !== expected) {
    return json({ok: false, error: 'Unauthorized'}, {status: 401})
  }

  try {
    const result = await dispatchNewNotificationsToDiscord()
    return json({ok: true, ...result})
  } catch (err: any) {
    console.error('[api.studio-notify] error:', err)
    return json({ok: false, error: err?.message || 'Error'}, {status: 500})
  }
}
