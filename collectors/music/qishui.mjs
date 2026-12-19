import { parseQishuiHtml } from '../../news/music-core.js'

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// One public share page per observation. No credentials, storage, retries or notifications.
export async function fetchPlaylistPublic(playlist, request = fetch) {
  try {
    const res = await request(playlist.url, {
      headers: { 'user-agent': USER_AGENT, 'accept-language': 'zh-CN,zh;q=0.9' },
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) {
      return {
        playlistId: playlist.id,
        ok: false,
        status: res.status === 403 || res.status === 429 ? 'limited' : 'error',
        reason: `HTTP ${res.status}`,
      }
    }
    const parsed = parseQishuiHtml(await res.text(), playlist.playlistId)
    return { ...parsed, playlistId: playlist.id }
  } catch (err) {
    return { playlistId: playlist.id, ok: false, status: 'error', reason: err?.message || '网络请求失败' }
  }
}
