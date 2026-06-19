import { isSupabaseConfigured, supabase } from './supabaseClient.js'

const profileStorageKey = 'aix-home-profile-session'
const kioskDeviceIdStorageKey = 'aix-home-kiosk-device-id'
const localPairingPrefix = 'aix-home-local-pairing-'
const googlePairingIntentKey = 'aix-home-google-pairing-intent'
const fallbackProfile = {
  profileId: 'local-test-profile-2143',
  username: '2143',
  displayName: '2143',
  homeId: import.meta.env.VITE_AIX_HOME_ID || 'aix-home-main',
  role: 'owner',
}

export function readStoredProfile() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const parsed = JSON.parse(window.localStorage.getItem(profileStorageKey) || 'null')
    if (!parsed?.homeId || !parsed?.username) return null
    if (isSupabaseConfigured && !parsed.sessionToken) return null
    return parsed
  } catch {
    return null
  }
}

export function writeStoredProfile(profile) {
  if (typeof window === 'undefined' || !window.localStorage) return
  if (!profile) {
    window.localStorage.removeItem(profileStorageKey)
    return
  }
  window.localStorage.setItem(profileStorageKey, JSON.stringify(profile))
}

export function getKioskDeviceId() {
  if (typeof window === 'undefined' || !window.localStorage) return 'aix-panel-local'
  const current = window.localStorage.getItem(kioskDeviceIdStorageKey)
  if (current) return current
  const next = `aix-panel-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`
  window.localStorage.setItem(kioskDeviceIdStorageKey, next)
  return next
}

export function currentProfileHomeId() {
  return readStoredProfile()?.homeId || import.meta.env.VITE_AIX_HOME_ID || 'aix-home-main'
}

export async function loginProfile(username, password) {
  const cleanUsername = String(username || '').trim()
  const cleanPassword = String(password || '')
  if (!cleanUsername || !cleanPassword) {
    throw new Error('Enter login and password.')
  }

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('smart_home_login_profile', {
      input_username: cleanUsername,
      input_password: cleanPassword,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    const profile = normalizeSessionProfile(row)
    if (!profile) throw new Error('Wrong login or password.')
    writeStoredProfile(profile)
    return profile
  }

  if (cleanUsername === fallbackProfile.username && cleanPassword === '2143') {
    writeStoredProfile(fallbackProfile)
    return fallbackProfile
  }
  throw new Error('Wrong login or password.')
}

function normalizeSessionProfile(row) {
  if (!row?.home_id) return null
  return {
    profileId: row.profile_id,
    username: row.username,
    displayName: row.display_name || row.username,
    homeId: row.home_id,
    role: row.role || 'member',
    sessionToken: row.session_token,
  }
}

function canUseLocalApi() {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname
  return isLocalAuthHost(host) || window.location.origin === publicAuthOrigin
}

async function postLocalApi(path, body) {
  if (!canUseLocalApi()) throw new Error('Local API is not available.')
  const url = new URL(path, window.location.origin)
  Object.entries(body || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
  })
  const response = await fetch(url.pathname + url.search, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error || `Local API returned ${response.status}`)
  }
  return payload
}

const publicAuthOrigin = (
  import.meta.env.VITE_AUTH_REDIRECT_ORIGIN ||
  import.meta.env.VITE_PUBLIC_APP_URL ||
  'https://aix-smarthome.vercel.app'
).replace(/\/$/, '')

function isLocalAuthHost(hostname = '') {
  const host = String(hostname).toLowerCase()
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  )
}

function googleRedirectUrl(pairingCode = '') {
  if (typeof window === 'undefined') return publicAuthOrigin
  const currentUrl = new URL(window.location.href)
  const targetOrigin = isLocalAuthHost(currentUrl.hostname) ? publicAuthOrigin : currentUrl.origin
  const url = new URL(currentUrl.pathname || '/', targetOrigin)
  const cleanCode = String(pairingCode || currentUrl.searchParams.get('pair') || '').replace(/\D/g, '').slice(0, 6)
  url.searchParams.set('connect', '1')
  if (cleanCode) {
    url.searchParams.set('pair', cleanCode)
  }
  return url.toString()
}

export async function startGoogleLogin(pairingCode = '') {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Google sign-in is not configured.')
  }
  const cleanCode = String(pairingCode || '').replace(/\D/g, '').slice(0, 6)
  if (typeof window !== 'undefined' && window.sessionStorage) {
    window.sessionStorage.setItem(googlePairingIntentKey, JSON.stringify({
      code: cleanCode,
      startedAt: Date.now(),
    }))
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: googleRedirectUrl(cleanCode),
      queryParams: {
        access_type: 'offline',
        prompt: 'select_account',
      },
    },
  })
  if (error) throw error
}

export function readGooglePairingIntent() {
  if (typeof window === 'undefined' || !window.sessionStorage) return null
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(googlePairingIntentKey) || 'null')
    if (!parsed || Date.now() - Number(parsed.startedAt || 0) > 30 * 60 * 1000) return null
    return {
      code: String(parsed.code || '').replace(/\D/g, '').slice(0, 6),
    }
  } catch {
    return null
  }
}

export function clearGooglePairingIntent() {
  if (typeof window === 'undefined' || !window.sessionStorage) return
  window.sessionStorage.removeItem(googlePairingIntentKey)
}

export async function readGoogleAccount() {
  if (!isSupabaseConfigured || !supabase) return null
  const urlSession = await applyOAuthHashSession()
  const { data, error } = urlSession
    ? { data: { session: urlSession }, error: null }
    : await supabase.auth.getSession()
  if (error) throw error
  const user = data?.session?.user
  if (!user) return null
  return {
    email: user.email || '',
    name: user.user_metadata?.full_name || user.user_metadata?.name || user.email || 'Google account',
    avatarUrl: user.user_metadata?.avatar_url || '',
  }
}

export async function completeGoogleLogin() {
  if (!isSupabaseConfigured || !supabase) return null

  const urlSession = await applyOAuthHashSession()
  const { data: sessionData, error: sessionError } = urlSession
    ? { data: { session: urlSession }, error: null }
    : await supabase.auth.getSession()
  if (sessionError) throw sessionError
  if (!sessionData?.session?.user) return null

  const { data, error } = await supabase.rpc('smart_home_login_google')
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  const profile = normalizeSessionProfile(row)
  if (!profile) throw new Error('Google profile could not be linked.')
  writeStoredProfile(profile)
  return profile
}

async function applyOAuthHashSession() {
  if (typeof window === 'undefined' || !window.location.hash) return null
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
  const params = new URLSearchParams(hash)
  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (!accessToken || !refreshToken) return null

  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (error) throw error
  return data?.session || null
}

export function subscribeProfileAuth(callback) {
  if (!isSupabaseConfigured || !supabase) return () => {}
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (!session?.user || !['INITIAL_SESSION', 'SIGNED_IN', 'TOKEN_REFRESHED'].includes(event)) return
    completeGoogleLogin()
      .then((profile) => {
        if (profile?.homeId) callback(profile)
      })
      .catch((error) => {
        callback(null, error)
      })
  })
  return () => data?.subscription?.unsubscribe?.()
}

export async function createKioskPairingCode(deviceId = getKioskDeviceId()) {
  if (canUseLocalApi()) {
    try {
      return await postLocalApi('/api/auth/pairing/create', { deviceId })
    } catch {
      // Fall through to direct Supabase RPC when the local hub API is unavailable.
    }
  }

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('smart_home_create_pairing_code', {
      input_device_id: deviceId,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.pairing_code) throw new Error('Pairing code was not created.')
    return {
      code: row.pairing_code,
      expiresAt: row.expires_at,
      cloud: true,
    }
  }

  const code = String(Math.floor(100000 + Math.random() * 900000))
  window.localStorage?.setItem(`${localPairingPrefix}${code}`, JSON.stringify({
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  }))
  return {
    code,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    cloud: false,
  }
}

export async function checkKioskPairingCode(code) {
  const cleanCode = String(code || '').trim()
  if (!cleanCode) return null

  if (canUseLocalApi()) {
    try {
      const payload = await postLocalApi('/api/auth/pairing/check', { code: cleanCode })
      if (payload?.profile) writeStoredProfile(payload.profile)
      return payload?.profile || null
    } catch {
      // Fall through to direct Supabase RPC when the local hub API is unavailable.
    }
  }

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('smart_home_check_pairing_code', {
      input_pairing_code: cleanCode,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    const profile = normalizeSessionProfile(row)
    if (profile) writeStoredProfile(profile)
    return profile
  }

  try {
    const parsed = JSON.parse(window.localStorage?.getItem(`${localPairingPrefix}${cleanCode}`) || 'null')
    if (!parsed?.profile) return null
    writeStoredProfile(parsed.profile)
    return parsed.profile
  } catch {
    return null
  }
}

export async function approveKioskPairingCode(code, profile) {
  const cleanCode = String(code || '').trim()
  if (!cleanCode || !profile?.sessionToken) {
    throw new Error('Pairing code is missing.')
  }

  if (canUseLocalApi()) {
    try {
      const payload = await postLocalApi('/api/auth/pairing/approve', {
        code: cleanCode,
        sessionToken: profile.sessionToken,
      })
      return Boolean(payload?.ok)
    } catch {
      // Fall through to direct Supabase RPC when the local hub API is unavailable.
    }
  }

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('smart_home_approve_pairing_code', {
      input_pairing_code: cleanCode,
      input_session_token: profile.sessionToken,
    })
    if (error) throw error
    if (!data) throw new Error('Pairing code expired or already used.')
    return true
  }

  window.localStorage?.setItem(`${localPairingPrefix}${cleanCode}`, JSON.stringify({
    approvedAt: new Date().toISOString(),
    profile,
  }))
  return true
}

export function logoutProfile() {
  writeStoredProfile(null)
  if (supabase) {
    supabase.auth.signOut().catch(() => null)
  }
}
