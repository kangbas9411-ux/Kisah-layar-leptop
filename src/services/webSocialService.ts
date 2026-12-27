import type { SocialAccountStatus, SocialPlatformId } from '../types/studio';
import { base64ToBlob, normalizeFileMimeType } from '../utils/format';

export interface WebSocialUploadMetadata {
  title: string;
  description: string;
  tags?: string;
  privacyStatus?: 'public' | 'unlisted' | 'private';
  publishAt?: string;
  categoryId?: string;
  madeForKids?: boolean;
  containsSyntheticMedia?: boolean;
  facebookMode?: 'feed' | 'reels';
  thumbnailBase64?: string;
  thumbnailMimeType?: string;
}

/**
 * Converts local date ("YYYY-MM-DD") and time ("HH:MM") inputs into an ISO 8601 UTC string
 * required by YouTube Data API v3 `status.publishAt`.
 */
export function formatScheduledPublishIso(dateStr: string, timeStr: string): string | null {
  const cleanDate = dateStr.trim();
  const cleanTime = timeStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !/^\d{2}:\d{2}$/.test(cleanTime)) {
    return null;
  }
  const [year, month, day] = cleanDate.split('-').map(Number);
  const [hour, minute] = cleanTime.split(':').map(Number);
  const dt = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt.toISOString();
}

/**
 * Validates that a scheduled YouTube publish timestamp is in the future (min 2 minutes ahead).
 */
export function validateScheduledPublishTime(iso: string | null, nowMs = Date.now()): string | null {
  if (!iso) {
    return 'Pilih tanggal dan jam tayang terlebih dahulu.';
  }
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) {
    return 'Format tanggal atau jam tayang tidak valid.';
  }
  if (ts < nowMs + 2 * 60 * 1000) {
    return 'Waktu tayang harus minimal 2 menit dari sekarang agar YouTube bisa menjadwalkannya.';
  }
  return null;
}

export interface WebSocialUploadResult {
  platform: SocialPlatformId;
  videoId: string;
  url: string;
  title: string;
  thumbnailUploaded?: boolean;
  thumbnailWarning?: string;
}

interface StoredYtAccountRecord {
  channelId: string;
  channelTitle: string;
  accessToken: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

interface StoredWebSocialState {
  youtube: {
    activeChannelId: string;
    accounts: StoredYtAccountRecord[];
  };
  youtube_shorts: {
    activeChannelId: string;
    accounts: StoredYtAccountRecord[];
  };
  facebook: {
    connected: boolean;
    pageId: string;
    pageName: string;
    accessToken: string;
    pages: Array<{ id: string; name: string; accessToken?: string }>;
  };
}

const WEB_SOCIAL_STATE_KEY = 'kisahlayar_web_social_sessions_v1';
const TRUSTED_GOOGLE_UPLOAD_ORIGIN = /^https:\/\/(?:www\.)?googleapis\.com\//i;
const TRUSTED_FACEBOOK_UPLOAD_ORIGIN = /^https:\/\/(?:graph|graph-video|rupload)\.facebook\.com\//i;

const DEFAULT_WEB_STATE: StoredWebSocialState = {
  youtube: { activeChannelId: '', accounts: [] },
  youtube_shorts: { activeChannelId: '', accounts: [] },
  facebook: { connected: false, pageId: '', pageName: '', accessToken: '', pages: [] },
};

export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractCleanApiErrorMessage(rawBody: string, status: number, fallback: string): string {
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string; status?: string; error_description?: string } | string;
        error_description?: string;
        message?: string;
      };
      if (typeof parsed.error === 'string' && parsed.error) {
        return parsed.error_description
          ? `${parsed.error}: ${stripHtmlTags(parsed.error_description)}`
          : stripHtmlTags(parsed.error);
      }
      if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
        return stripHtmlTags(parsed.error.message);
      }
      if (parsed.error_description) {
        return stripHtmlTags(parsed.error_description);
      }
      if (parsed.message) {
        return stripHtmlTags(parsed.message);
      }
    } catch {
      // fall through to HTML sanitizer
    }
  }
  const cleaned = stripHtmlTags(trimmed);
  if (!cleaned) {
    return `${fallback} (HTTP ${status}).`;
  }
  if (status === 401) {
    return 'Sesi token sudah kedaluwarsa atau tidak valid. Silakan hubungkan ulang akun atau perbarui token.';
  }
  if (status === 403) {
    return `Akses ditolak (HTTP 403): ${cleaned.slice(0, 220)}`;
  }
  return cleaned.slice(0, 240);
}

export function isTrustedUploadLocation(url: string, provider: 'google' | 'facebook'): boolean {
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false;
  return provider === 'google'
    ? TRUSTED_GOOGLE_UPLOAD_ORIGIN.test(trimmed)
    : TRUSTED_FACEBOOK_UPLOAD_ORIGIN.test(trimmed);
}

export function getPlatformUploadPageUrl(
  platform: SocialPlatformId,
  facebookMode: 'feed' | 'reels' = 'feed',
): string {
  if (platform === 'facebook') {
    return facebookMode === 'reels'
      ? 'https://www.facebook.com/reels/create'
      : 'https://business.facebook.com/latest/composer';
  }
  return 'https://studio.youtube.com/';
}

export function readWebSocialState(): StoredWebSocialState {
  try {
    const raw = window.localStorage.getItem(WEB_SOCIAL_STATE_KEY);
    if (!raw) return structuredClone(DEFAULT_WEB_STATE);
    const parsed = JSON.parse(raw) as Partial<StoredWebSocialState>;
    return {
      youtube: {
        activeChannelId: parsed.youtube?.activeChannelId ?? '',
        accounts: Array.isArray(parsed.youtube?.accounts) ? parsed.youtube!.accounts : [],
      },
      youtube_shorts: {
        activeChannelId: parsed.youtube_shorts?.activeChannelId ?? '',
        accounts: Array.isArray(parsed.youtube_shorts?.accounts)
          ? parsed.youtube_shorts!.accounts
          : [],
      },
      facebook: {
        connected: Boolean(parsed.facebook?.connected && parsed.facebook?.pageId),
        pageId: parsed.facebook?.pageId ?? '',
        pageName: parsed.facebook?.pageName ?? '',
        accessToken: parsed.facebook?.accessToken ?? '',
        pages: Array.isArray(parsed.facebook?.pages) ? parsed.facebook!.pages : [],
      },
    };
  } catch {
    return structuredClone(DEFAULT_WEB_STATE);
  }
}

function writeWebSocialState(state: StoredWebSocialState): void {
  try {
    window.localStorage.setItem(WEB_SOCIAL_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function overlayWebSocialState(base: SocialAccountStatus): SocialAccountStatus {
  const ws = readWebSocialState();
  const applyYt = (target: 'youtube' | 'youtube_shorts') => {
    const st = ws[target];
    const active =
      st.accounts.find((a) => a.channelId === st.activeChannelId) ?? st.accounts[0];
    if (!active) return base[target];
    return {
      ...base[target],
      connected: true,
      channelId: active.channelId,
      channelTitle: active.channelTitle,
      accessToken: active.accessToken || base[target].accessToken,
      clientId: active.clientId || base[target].clientId,
      clientSecret: active.clientSecret || base[target].clientSecret,
      hasClientSecret: Boolean(active.clientSecret || base[target].hasClientSecret),
      hasRefreshToken: Boolean(active.refreshToken),
      accounts: st.accounts.map((a) => ({
        channelId: a.channelId,
        channelTitle: a.channelTitle,
      })),
    };
  };

  const fbConnected = Boolean(ws.facebook.connected && ws.facebook.pageId);
  return {
    ...base,
    youtube: applyYt('youtube'),
    youtube_shorts: applyYt('youtube_shorts'),
    facebook: fbConnected
      ? {
          ...base.facebook,
          connected: true,
          pageId: ws.facebook.pageId,
          pageName: ws.facebook.pageName,
          accessToken: ws.facebook.accessToken || base.facebook.accessToken,
          hasAccessToken: Boolean(ws.facebook.accessToken || base.facebook.hasAccessToken),
          pages: ws.facebook.pages.map((p) => ({ id: p.id, name: p.name })),
        }
      : base.facebook,
  };
}

async function fetchYouTubeChannelInfo(
  accessToken: string,
): Promise<{ channelId: string; channelTitle: string }> {
  const resp = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(
      extractCleanApiErrorMessage(text, resp.status, 'Gagal memverifikasi token YouTube'),
    );
  }
  const data = JSON.parse(text) as {
    items?: Array<{ id?: string; snippet?: { title?: string } }>;
  };
  const first = data.items?.[0];
  if (!first?.id) {
    throw new Error('Akun Google ini belum memiliki channel YouTube yang aktif.');
  }
  return {
    channelId: first.id,
    channelTitle: first.snippet?.title?.trim() || 'Channel YouTube',
  };
}

function upsertYtAccount(
  target: 'youtube' | 'youtube_shorts',
  record: StoredYtAccountRecord,
): StoredWebSocialState {
  const state = readWebSocialState();
  const list = state[target].accounts.filter((a) => a.channelId !== record.channelId);
  list.unshift(record);
  state[target] = {
    activeChannelId: record.channelId,
    accounts: list,
  };
  writeWebSocialState(state);
  return state;
}

export async function connectYouTubeTokenWeb(params: {
  accessToken: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  targetPlatform: 'youtube' | 'youtube_shorts';
  baseStatus: SocialAccountStatus;
}): Promise<SocialAccountStatus> {
  const cleanToken = params.accessToken.trim().replace(/^Bearer\s+/i, '').trim();
  if (!cleanToken) {
    throw new Error('Masukkan OAuth Access Token terlebih dahulu.');
  }
  // Verify BEFORE modifying any active saved session (protects active session from unverified drafts)
  const channel = await fetchYouTubeChannelInfo(cleanToken);
  upsertYtAccount(params.targetPlatform, {
    channelId: channel.channelId,
    channelTitle: channel.channelTitle,
    accessToken: cleanToken,
    refreshToken: params.refreshToken?.trim() || undefined,
    clientId: params.clientId?.trim() || undefined,
    clientSecret: params.clientSecret?.trim() || undefined,
  });
  return overlayWebSocialState(params.baseStatus);
}

export function getWebOAuthRedirectConfig(originOverride?: string): {
  origin: string;
  redirectUri: string;
} {
  const rawOrigin =
    originOverride !== undefined
      ? originOverride
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';
  const origin = rawOrigin.trim().replace(/\/+$/, '');
  return {
    origin,
    redirectUri: origin ? `${origin}/` : '/',
  };
}

/**
 * Starts a standard browser OAuth 2.0 popup flow using Google's OAuth 2.0 endpoint
 * for laptop web desktop usage. Uses implicit token flow with a single stable
 * same-origin redirect URI (`${origin}/`) so Google Cloud Console Web application
 * clients match reliably on SPA/Cloudflare deployments.
 */
export async function startYouTubeWebOAuthPopup(params: {
  clientId: string;
  clientSecret?: string;
  targetPlatform: 'youtube' | 'youtube_shorts';
  baseStatus: SocialAccountStatus;
}): Promise<SocialAccountStatus> {
  const cid = params.clientId.trim();
  if (!cid) {
    throw new Error('Isi Google OAuth Client ID (tipe Web application) terlebih dahulu.');
  }

  const { origin, redirectUri } = getWebOAuthRedirectConfig();
  const stateNonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const scope = [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube.readonly',
  ].join(' ');

  const authUrl =
    `https://accounts.google.com/o/oauth2/v2/auth` +
    `?client_id=${encodeURIComponent(cid)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=token` +
    `&scope=${encodeURIComponent(scope)}` +
    `&include_granted_scopes=true` +
    `&prompt=select_account` +
    `&state=${encodeURIComponent(stateNonce)}`;

  const width = 520;
  const height = 640;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
  const popup = window.open(
    authUrl,
    'kisahlayar_google_oauth',
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );

  if (!popup) {
    throw new Error(
      'Popup login diblokir browser. Izinkan popup untuk situs ini atau tempel OAuth Access Token di menu Token Manual.',
    );
  }

  const tokenFromPopup = await new Promise<string>((resolve, reject) => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        reject(
          new Error(
            `Jendela login Google ditutup sebelum selesai. Jika muncul Error 400 redirect_uri_mismatch, pastikan Client ID bertipe Web application dan Authorized redirect URI diisi persis: ${redirectUri} (lalu tunggu 1–2 menit setelah klik Save).`,
          ),
        );
        return;
      }
      if (Date.now() - startedAt > 180_000) {
        window.clearInterval(timer);
        try {
          popup.close();
        } catch {
          // ignore
        }
        reject(new Error('Waktu login Google habis. Silakan coba lagi.'));
        return;
      }
      try {
        const href = popup.location.href;
        if (href && origin && href.startsWith(origin)) {
          const hash = popup.location.hash.replace(/^#/, '');
          const search = popup.location.search.replace(/^\?/, '');
          const hashParams = new URLSearchParams(hash);
          const queryParams = new URLSearchParams(search);
          const err = hashParams.get('error') || queryParams.get('error');
          const returnedState = hashParams.get('state') || queryParams.get('state');
          const accessToken = hashParams.get('access_token');
          if (err) {
            window.clearInterval(timer);
            popup.close();
            const cleanErr = stripHtmlTags(err);
            if (cleanErr === 'access_denied') {
              reject(
                new Error(
                  'Akses ditolak Google (access_denied). Jika aplikasi masih mode Testing, tambahkan email akun YouTube Anda di Google Cloud Console → OAuth consent screen → Test users (atau klik Publish app).',
                ),
              );
              return;
            }
            if (cleanErr === 'redirect_uri_mismatch') {
              reject(
                new Error(
                  `Error redirect_uri_mismatch: pastikan Client ID bertipe Web application dan tambahkan Authorized redirect URI persis: ${redirectUri}`,
                ),
              );
              return;
            }
            reject(new Error(`Login Google dibatalkan: ${cleanErr}`));
            return;
          }
          if (accessToken) {
            if (returnedState && returnedState !== stateNonce) {
              window.clearInterval(timer);
              popup.close();
              reject(new Error('Verifikasi keamanan OAuth (state) tidak cocok. Coba ulangi login.'));
              return;
            }
            window.clearInterval(timer);
            popup.close();
            resolve(accessToken);
          }
        }
      } catch {
        // Cross-origin while still on accounts.google.com — expected
      }
    }, 250);
  });

  return connectYouTubeTokenWeb({
    accessToken: tokenFromPopup,
    clientId: cid,
    clientSecret: undefined,
    targetPlatform: params.targetPlatform,
    baseStatus: params.baseStatus,
  });
}

export async function refreshYouTubeSessionWeb(
  targetPlatform: 'youtube' | 'youtube_shorts',
  baseStatus: SocialAccountStatus,
): Promise<SocialAccountStatus> {
  const state = readWebSocialState();
  const slot = state[targetPlatform];
  const active =
    slot.accounts.find((a) => a.channelId === slot.activeChannelId) ?? slot.accounts[0];
  if (!active?.refreshToken || !active?.clientId) {
    throw new Error(
      'Tidak ada refresh token tersimpan di browser ini. Silakan login ulang via popup OAuth atau perbarui Token Manual.',
    );
  }
  const body = new URLSearchParams({
    client_id: active.clientId,
    grant_type: 'refresh_token',
    refresh_token: active.refreshToken,
  });
  if (active.clientSecret) {
    body.set('client_secret', active.clientSecret);
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(
      extractCleanApiErrorMessage(text, resp.status, 'Gagal memperbarui token YouTube'),
    );
  }
  const data = JSON.parse(text) as { access_token?: string; refresh_token?: string };
  if (!data.access_token) {
    throw new Error('Server Google tidak mengembalikan access token baru.');
  }
  active.accessToken = data.access_token;
  if (data.refresh_token) {
    active.refreshToken = data.refresh_token;
  }
  writeWebSocialState(state);
  return overlayWebSocialState(baseStatus);
}

export function selectYouTubeAccountWeb(
  channelId: string,
  targetPlatform: 'youtube' | 'youtube_shorts',
  baseStatus: SocialAccountStatus,
): SocialAccountStatus {
  const state = readWebSocialState();
  if (state[targetPlatform].accounts.some((a) => a.channelId === channelId)) {
    state[targetPlatform].activeChannelId = channelId;
    writeWebSocialState(state);
  }
  return overlayWebSocialState(baseStatus);
}

export function disconnectYouTubeAccountWeb(
  targetPlatform: 'youtube' | 'youtube_shorts',
  channelId: string,
  baseStatus: SocialAccountStatus,
): SocialAccountStatus {
  const state = readWebSocialState();
  if (channelId) {
    state[targetPlatform].accounts = state[targetPlatform].accounts.filter(
      (a) => a.channelId !== channelId,
    );
  } else {
    state[targetPlatform].accounts = [];
  }
  state[targetPlatform].activeChannelId = state[targetPlatform].accounts[0]?.channelId ?? '';
  writeWebSocialState(state);
  return overlayWebSocialState(baseStatus);
}

export async function connectFacebookAccountWeb(params: {
  accessToken: string;
  pageId?: string;
  baseStatus: SocialAccountStatus;
}): Promise<SocialAccountStatus> {
  const cleanToken = params.accessToken.trim().replace(/^Bearer\s+/i, '').trim();
  if (!cleanToken) {
    throw new Error('Masukkan Facebook Access Token terlebih dahulu.');
  }
  const preferredPageId = (params.pageId ?? '').trim();

  // Verify BEFORE mutating active stored Facebook session
  if (preferredPageId) {
    const resp = await fetch(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(preferredPageId)}?fields=id,name,access_token&access_token=${encodeURIComponent(cleanToken)}`,
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(
        extractCleanApiErrorMessage(text, resp.status, 'Gagal memverifikasi Halaman Facebook'),
      );
    }
    const page = JSON.parse(text) as { id?: string; name?: string; access_token?: string };
    const state = readWebSocialState();
    const resolvedToken = page.access_token || cleanToken;
    const entry = {
      id: page.id || preferredPageId,
      name: page.name || `Halaman ${preferredPageId}`,
      accessToken: resolvedToken,
    };
    const otherPages = state.facebook.pages.filter((p) => p.id !== entry.id);
    state.facebook = {
      connected: true,
      pageId: entry.id,
      pageName: entry.name,
      accessToken: resolvedToken,
      pages: [entry, ...otherPages],
    };
    writeWebSocialState(state);
    return overlayWebSocialState(params.baseStatus);
  }

  const accountsResp = await fetch(
    `https://graph.facebook.com/v20.0/me/accounts?fields=id,name,access_token&access_token=${encodeURIComponent(cleanToken)}`,
  );
  const accountsText = await accountsResp.text();
  if (!accountsResp.ok) {
    throw new Error(
      extractCleanApiErrorMessage(accountsText, accountsResp.status, 'Gagal memverifikasi token Facebook'),
    );
  }
  const parsed = JSON.parse(accountsText) as {
    data?: Array<{ id?: string; name?: string; access_token?: string }>;
  };
  const pages = (parsed.data ?? [])
    .filter((p): p is { id: string; name?: string; access_token?: string } => Boolean(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name?.trim() || `Halaman ${p.id}`,
      accessToken: p.access_token || cleanToken,
    }));

  if (pages.length === 0) {
    throw new Error(
      'Token valid tetapi tidak ditemukan Halaman Facebook. Isi Facebook Page ID secara manual atau gunakan Page Access Token.',
    );
  }
  const state = readWebSocialState();
  state.facebook = {
    connected: true,
    pageId: pages[0].id,
    pageName: pages[0].name,
    accessToken: pages[0].accessToken || cleanToken,
    pages,
  };
  writeWebSocialState(state);
  return overlayWebSocialState(params.baseStatus);
}

export function selectFacebookPageWeb(
  pageId: string,
  baseStatus: SocialAccountStatus,
): SocialAccountStatus {
  const state = readWebSocialState();
  const match = state.facebook.pages.find((p) => p.id === pageId);
  if (match) {
    state.facebook.pageId = match.id;
    state.facebook.pageName = match.name;
    if (match.accessToken) {
      state.facebook.accessToken = match.accessToken;
    }
    writeWebSocialState(state);
  }
  return overlayWebSocialState(baseStatus);
}

export function disconnectFacebookAccountWeb(
  baseStatus: SocialAccountStatus,
): SocialAccountStatus {
  const state = readWebSocialState();
  state.facebook = { connected: false, pageId: '', pageName: '', accessToken: '', pages: [] };
  writeWebSocialState(state);
  return overlayWebSocialState(baseStatus);
}

async function uploadVideoToYouTubeWeb(params: {
  blob: Blob;
  fileName: string;
  platform: 'youtube' | 'youtube_shorts';
  metadata: WebSocialUploadMetadata;
  onProgress?: (percent: number, label: string) => void;
  fallbackAccessToken?: string;
}): Promise<WebSocialUploadResult> {
  const state = readWebSocialState();
  const slot = state[params.platform];
  const active =
    slot.accounts.find((a) => a.channelId === slot.activeChannelId) ?? slot.accounts[0];
  let accessToken = active?.accessToken || params.fallbackAccessToken || '';
  if (!accessToken) {
    throw new Error(
      `Hubungkan akun ${params.platform === 'youtube_shorts' ? 'YouTube Shorts' : 'YouTube'} terlebih dahulu di panel Akun.`,
    );
  }

  const cleanMime = normalizeFileMimeType(params.blob.type, params.fileName);
  const tagList = (params.metadata.tags ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 30);

  const scheduledIso = params.metadata.publishAt?.trim() || undefined;
  const snippetPayload = {
    snippet: {
      title: params.metadata.title.trim().slice(0, 100),
      description: params.metadata.description.trim(),
      tags: tagList.length > 0 ? tagList : undefined,
      categoryId: params.metadata.categoryId || '24',
    },
    status: {
      // YouTube Data API v3 requires privacyStatus='private' when scheduling via publishAt
      privacyStatus: scheduledIso ? 'private' : params.metadata.privacyStatus || 'public',
      publishAt: scheduledIso,
      selfDeclaredMadeForKids: Boolean(params.metadata.madeForKids),
      containsSyntheticMedia:
        typeof params.metadata.containsSyntheticMedia === 'boolean'
          ? params.metadata.containsSyntheticMedia
          : undefined,
    },
  };

  const initSession = async (token: string) =>
    fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(params.blob.size),
          'X-Upload-Content-Type': cleanMime,
        },
        body: JSON.stringify(snippetPayload),
      },
    );

  params.onProgress?.(10, 'Membuka sesi upload YouTube...');
  let initResp = await initSession(accessToken);

  // Automatic 401 token refresh & single retry
  if (initResp.status === 401 && active?.refreshToken && active?.clientId) {
    params.onProgress?.(12, 'Memperbarui sesi token YouTube...');
    try {
      const refreshed = await refreshYouTubeSessionWeb(params.platform, {
        youtube: { connected: false, clientId: '', channelId: '', channelTitle: '', hasRefreshToken: false },
        youtube_shorts: { connected: false, clientId: '', channelId: '', channelTitle: '', hasRefreshToken: false },
        facebook: { connected: false, pageId: '', pageName: '', pages: [] },
      });
      const newToken = refreshed[params.platform].accessToken;
      if (newToken) {
        accessToken = newToken;
        initResp = await initSession(accessToken);
      }
    } catch {
      // let original 401 error flow cleanly below
    }
  }

  if (!initResp.ok) {
    const errText = await initResp.text();
    throw new Error(
      extractCleanApiErrorMessage(errText, initResp.status, 'Gagal memulai upload YouTube'),
    );
  }

  const uploadLocation = initResp.headers.get('location') ?? '';
  if (!isTrustedUploadLocation(uploadLocation, 'google')) {
    throw new Error('Lokasi upload dari Google tidak valid atau bukan HTTPS tepercaya.');
  }

  params.onProgress?.(25, 'Mengunggah video ke YouTube...');
  const uploadResult = await new Promise<{ id?: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadLocation, true);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('Content-Type', cleanMime);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(92, Math.max(25, Math.round(25 + (ev.loaded / ev.total) * 67)));
        params.onProgress?.(pct, `Mengunggah video ke YouTube (${pct}%)...`);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText || '{}') as { id?: string });
        } catch {
          resolve({});
        }
      } else {
        reject(
          new Error(
            extractCleanApiErrorMessage(
              xhr.responseText || '',
              xhr.status,
              'Gagal mengunggah file video ke YouTube',
            ),
          ),
        );
      }
    };
    xhr.onerror = () => {
      reject(
        new Error(
          'Koneksi ke server YouTube terputus atau diblokir CORS browser. Anda dapat mengunduh video dan mengunggah lewat YouTube Studio.',
        ),
      );
    };
    xhr.send(params.blob);
  });

  const videoId = uploadResult.id ?? '';
  let thumbnailUploaded = false;
  let thumbnailWarning: string | undefined;

  if (videoId && params.metadata.thumbnailBase64) {
    params.onProgress?.(94, 'Mengunggah thumbnail ke YouTube...');
    try {
      const thumbMime = params.metadata.thumbnailMimeType || 'image/jpeg';
      const thumbBlob = base64ToBlob(params.metadata.thumbnailBase64, thumbMime);
      const thumbResp = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': thumbMime,
          },
          body: thumbBlob,
        },
      );
      if (thumbResp.ok) {
        thumbnailUploaded = true;
      } else {
        const tErr = await thumbResp.text();
        thumbnailWarning = extractCleanApiErrorMessage(
          tErr,
          thumbResp.status,
          'Thumbnail gagal diunggah',
        );
      }
    } catch (err) {
      thumbnailWarning = err instanceof Error ? err.message : 'Thumbnail gagal diunggah.';
    }
  }

  params.onProgress?.(100, 'Upload selesai!');
  return {
    platform: params.platform,
    videoId,
    url: videoId
      ? params.platform === 'youtube_shorts'
        ? `https://www.youtube.com/shorts/${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`
      : 'https://studio.youtube.com/',
    title: params.metadata.title,
    thumbnailUploaded,
    thumbnailWarning,
  };
}

async function uploadVideoToFacebookWeb(params: {
  blob: Blob;
  fileName: string;
  metadata: WebSocialUploadMetadata;
  onProgress?: (percent: number, label: string) => void;
  fallbackPageId?: string;
  fallbackAccessToken?: string;
}): Promise<WebSocialUploadResult> {
  const state = readWebSocialState();
  const pageId = state.facebook.pageId || params.fallbackPageId || '';
  const accessToken = state.facebook.accessToken || params.fallbackAccessToken || '';
  if (!pageId || !accessToken) {
    throw new Error('Hubungkan Halaman Facebook terlebih dahulu di panel Akun.');
  }

  params.onProgress?.(20, 'Mengunggah video ke Halaman Facebook...');
  const form = new FormData();
  form.append('access_token', accessToken);
  form.append('title', params.metadata.title.trim());
  form.append('description', params.metadata.description.trim());
  const cleanMime = normalizeFileMimeType(params.blob.type, params.fileName);
  form.append('source', new File([params.blob], params.fileName, { type: cleanMime }));

  const endpoint = `https://graph-video.facebook.com/v20.0/${encodeURIComponent(pageId)}/videos`;
  const resp = await fetch(endpoint, { method: 'POST', body: form });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(
      extractCleanApiErrorMessage(text, resp.status, 'Gagal mengunggah video ke Facebook'),
    );
  }
  const parsed = JSON.parse(text) as { id?: string };
  const videoId = parsed.id ?? '';
  params.onProgress?.(100, 'Upload Facebook selesai!');
  return {
    platform: 'facebook',
    videoId,
    url: videoId
      ? `https://www.facebook.com/${encodeURIComponent(pageId)}/videos/${encodeURIComponent(videoId)}`
      : 'https://business.facebook.com/',
    title: params.metadata.title,
  };
}

export async function uploadVideoToSocialPlatformWeb(params: {
  blob: Blob;
  fileName: string;
  platform: SocialPlatformId;
  metadata: WebSocialUploadMetadata;
  onProgress?: (percent: number, label: string) => void;
  fallbackYtToken?: string;
  fallbackFbPageId?: string;
  fallbackFbToken?: string;
}): Promise<WebSocialUploadResult> {
  if (params.platform === 'facebook') {
    return uploadVideoToFacebookWeb({
      blob: params.blob,
      fileName: params.fileName,
      metadata: params.metadata,
      onProgress: params.onProgress,
      fallbackPageId: params.fallbackFbPageId,
      fallbackAccessToken: params.fallbackFbToken,
    });
  }
  return uploadVideoToYouTubeWeb({
    blob: params.blob,
    fileName: params.fileName,
    platform: params.platform,
    metadata: params.metadata,
    onProgress: params.onProgress,
    fallbackAccessToken: params.fallbackYtToken,
  });
}
