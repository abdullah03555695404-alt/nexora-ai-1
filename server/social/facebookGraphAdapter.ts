import { createHash } from 'node:crypto';
import type { SocialPlatformAdapter, PublishInput, PublishReceipt } from './socialPosting.ts';
import { getStoredFacebookPageToken } from './facebookOAuth.ts';

type GraphObject = Record<string, unknown>;
type GraphError = Error & { retryAfterMs?: number };

async function config() {
  const appId = (process.env.FB_APP_ID || '').trim();
  const appSecret = (process.env.FB_APP_SECRET || '').trim();
  const pageId = (process.env.FB_PAGE_ID || '').trim();
  const pageToken = (process.env.FB_PAGE_ACCESS_TOKEN || '').trim() || (await getStoredFacebookPageToken()) || '';
  if (!appId || !appSecret || !pageId || !pageToken) {
    throw new Error('FACEBOOK_CREDENTIALS_NOT_CONFIGURED: FB_APP_ID, FB_APP_SECRET, FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN are required.');
  }
  if (!/^[0-9]{5,30}$/.test(pageId)) throw new Error('FACEBOOK_PAGE_ID_INVALID');
  const version = (process.env.FB_GRAPH_API_VERSION || 'v27.0').trim();
  if (!/^v[0-9]{1,2}\.0$/.test(version)) throw new Error('FACEBOOK_GRAPH_API_VERSION_INVALID');
  const mode = (process.env.FB_PUBLISH_MODE || 'development').trim().toLowerCase();
  if (mode !== 'development' && mode !== 'live') throw new Error('FB_PUBLISH_MODE_MUST_BE_DEVELOPMENT_OR_LIVE');
  return { appId, appSecret, pageId, pageToken, version, mode };
}

function graphError(data: GraphObject, status: number, retryAfterMs = 0): GraphError {
  const detail = data.error && typeof data.error === 'object' ? data.error as GraphObject : {};
  const code = Number(detail.code || 0);
  const subcode = Number(detail.error_subcode || 0);
  const rateLimited = status === 429 || [4, 17, 32, 613].includes(code);
  const error = new Error(rateLimited ? 'FACEBOOK_RATE_LIMITED' :
    status === 401 || code === 190 ? 'FACEBOOK_PAGE_TOKEN_INVALID_OR_EXPIRED' :
    code === 100 || code === 200 ? 'FACEBOOK_PAGE_ID_OR_PERMISSION_INVALID' :
    'FACEBOOK_GRAPH_API_REQUEST_FAILED') as GraphError;
  error.retryAfterMs = rateLimited ? Math.min(30 * 60_000, Math.max(1000, retryAfterMs)) : 0;
  if (subcode === 463 || subcode === 467) error.message = 'FACEBOOK_PAGE_TOKEN_EXPIRED';
  return error;
}

async function request(url: URL, init: RequestInit = {}): Promise<GraphObject> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  let data: GraphObject;
  try { data = await response.json() as GraphObject; }
  catch { throw new Error('FACEBOOK_GRAPH_API_INVALID_RESPONSE'); }
  if (!response.ok || data.error) {
    const retry = Number(response.headers.get('retry-after') || 0) * 1000;
    throw graphError(data, response.status, retry);
  }
  return data;
}

export function createFacebookPageAdapter(): SocialPlatformAdapter {
  return {
    async publish(input: PublishInput): Promise<PublishReceipt> {
      if (input.platform !== 'facebook') throw new Error('FACEBOOK_ADAPTER_PLATFORM_MISMATCH');
      const c = await config();
      const text = String(input.content.text || input.content.caption || '').trim();
      if (!text) throw new Error('FACEBOOK_POST_TEXT_REQUIRED');
      if (text.length > 63_206) throw new Error('FACEBOOK_POST_TEXT_TOO_LONG');
      if (JSON.stringify(input.content).length > 200_000) throw new Error('FACEBOOK_POST_PAYLOAD_TOO_LARGE');

      const base = new URL(`https://graph.facebook.com/${c.version}/`);
      const appToken = `${c.appId}|${c.appSecret}`;
      const debug = new URL(`${c.version}/debug_token`, 'https://graph.facebook.com/');
      debug.searchParams.set('input_token', c.pageToken);
      debug.searchParams.set('access_token', appToken);
      const debugData = await request(debug);
      const tokenData = (debugData.data && typeof debugData.data === 'object') ? debugData.data as GraphObject : {};
      const scopes = Array.isArray(tokenData.scopes) ? tokenData.scopes.map(String) : [];
      const requiredScopes = ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'];
      if (tokenData.is_valid !== true || String(tokenData.app_id || '') !== c.appId) {
        throw new Error('FACEBOOK_PAGE_TOKEN_INVALID_OR_WRONG_APP');
      }
      if (requiredScopes.some(scope => !scopes.includes(scope))) throw new Error('FACEBOOK_PAGE_TOKEN_MISSING_REQUIRED_PERMISSIONS');

      const page = new URL(`${c.version}/${encodeURIComponent(c.pageId)}`, 'https://graph.facebook.com/');
      page.searchParams.set('fields', 'id');
      page.searchParams.set('access_token', c.pageToken);
      const pageData = await request(page);
      if (String(pageData.id || '') !== c.pageId) throw new Error('FACEBOOK_PAGE_ID_MISMATCH');

      const marker = `[NEXORA-${createHash('sha256').update(input.id).digest('hex').slice(0, 20)}]`;
      const message = `${text}\n\n${marker}`;
      const feed = new URL(`${c.version}/${encodeURIComponent(c.pageId)}/feed`, 'https://graph.facebook.com/');
      feed.searchParams.set('fields', 'id,message');
      feed.searchParams.set('limit', '100');
      feed.searchParams.set('access_token', c.pageToken);
      const existing = await request(feed);
      const rows = Array.isArray(existing.data) ? existing.data as GraphObject[] : [];
      const duplicate = rows.find(row => typeof row.message === 'string' && row.message.includes(marker));
      if (duplicate && typeof duplicate.id === 'string') {
        const postId = duplicate.id;
        return { externalPostId: postId, url: `https://www.facebook.com/${postId}` };
      }

      const publishUrl = new URL(`${c.version}/${encodeURIComponent(c.pageId)}/feed`, 'https://graph.facebook.com/');
      const body = new URLSearchParams({ message, access_token: c.pageToken });
      if (c.mode === 'development') body.set('published', 'false');
      const posted = await request(publishUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (typeof posted.id !== 'string' || !posted.id) throw new Error('FACEBOOK_PUBLISH_RECEIPT_INVALID');
      return { externalPostId: posted.id, url: `https://www.facebook.com/${posted.id}` };
    },
    async verify(url: string): Promise<boolean> {
      const c = await config();
      let parsed: URL;
      try { parsed = new URL(url); } catch { return false; }
      if (parsed.protocol !== 'https:' || !['facebook.com', 'www.facebook.com'].includes(parsed.hostname)) return false;
      const postId = parsed.pathname.split('/').filter(Boolean).pop();
      if (!postId || !/^\d+_\d+$/.test(postId)) return false;
      const verifyUrl = new URL(`${c.version}/${encodeURIComponent(postId)}`, 'https://graph.facebook.com/');
      verifyUrl.searchParams.set('fields', 'id,permalink_url');
      verifyUrl.searchParams.set('access_token', c.pageToken);
      try {
        const result = await request(verifyUrl);
        return String(result.id || '') === postId;
      } catch { return false; }
    }
  };
}
