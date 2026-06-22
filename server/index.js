import express from 'express'
import dotenv from 'dotenv'
import dgram from 'dgram'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { timingSafeEqual } from 'crypto'
import { promisify } from 'util'
import { fileURLToPath } from 'url'
import { siteData } from './siteData.js'
import { shellyGateways } from './shellyGateways.js'
import { shellyGeraete } from './shellyDevices.js'
import { getSupabaseServer, isSupabaseServerConfigured } from './supabaseServer.js'
import {
  fetchCloudBootstrap,
  homeId,
  isCloudConfigured,
  publishShellyStates,
  publishThermostatGateways,
  startCommandWorker,
  upsertCloudAppState,
} from './smartHomeCloud.js'
import {
  getEnergieHistory,
  getEnergieSummary,
  recordEnergieSamples,
  startEnergieHistoryPolling,
} from './energyHistory.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const rootDir = path.resolve(__dirname, '..')
dotenv.config({ path: path.join(rootDir, '.env.local') })
dotenv.config({ path: path.join(rootDir, '.env') })
const distDir = path.join(rootDir, 'dist')
const apiKeyPath = path.join(rootDir, 'server', 'api-key.txt')
const userShellyDevicesPath = path.join(rootDir, 'server', 'data', 'user-shelly-devices.json')
const userBleSensorsPath = path.join(rootDir, 'server', 'data', 'user-ble-sensors.json')
const provisioningLockPath = '/tmp/aixbox-provisioning.lock'

const app = express()
const execFileAsync = promisify(execFile)
const port = process.env.PORT || 3001
const oauthCallbackPort = process.env.OAUTH_CALLBACK_PORT || 3000
const ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
const ollamaContext = Number.parseInt(process.env.OLLAMA_NUM_CTX || '4096', 10)
const ollamaKeepAlive = process.env.OLLAMA_KEEP_ALIVE || '10m'

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  if (req.method === 'OPTIONS') {
    res.sendStatus(204)
    return
  }
  next()
})
app.use(express.json({ limit: '90mb' }))
app.use('/assets', express.static(path.join(rootDir, 'public', 'assets')))

app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
  }
  next()
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/api/supabase/status', async (_req, res) => {
  if (!isSupabaseServerConfigured()) {
    res.status(503).json({ ok: false, configured: false })
    return
  }

  try {
    const client = getSupabaseServer()
    const { error } = await client.auth.getUser('health-check')
    res.json({
      ok: !error || error.status === 401 || error.message?.toLowerCase().includes('invalid'),
      configured: true,
      cloud: isCloudConfigured(),
      homeId,
      url: process.env.SUPABASE_URL,
    })
  } catch (error) {
    res.status(500).json({
      ok: false,
      configured: true,
      error: error.message || 'Supabase status check failed',
    })
  }
})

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

async function callSupabaseRpc(name, params) {
  if (!isSupabaseServerConfigured()) {
    const error = new Error('Supabase server is not configured.')
    error.statusCode = 503
    throw error
  }
  const client = getSupabaseServer()
  const { data, error } = await client.rpc(name, params)
  if (error) throw error
  return Array.isArray(data) ? data[0] : data
}

async function readApprovedPairingProfile(code) {
  if (!isSupabaseServerConfigured()) return null
  const client = getSupabaseServer()
  const { data: pairing, error: pairingError } = await client
    .from('smart_home_pairing_codes')
    .select('profile_id,home_id,role,approved_session_token')
    .eq('pairing_code', code)
    .not('approved_at', 'is', null)
    .maybeSingle()
  if (pairingError) throw pairingError
  if (!pairing?.profile_id || !pairing?.approved_session_token) return null

  const { data: profile, error: profileError } = await client
    .from('smart_home_profiles')
    .select('profile_id,username,display_name')
    .eq('profile_id', pairing.profile_id)
    .maybeSingle()
  if (profileError) throw profileError
  if (!profile?.profile_id) return null

  return {
    profileId: profile.profile_id,
    username: profile.username,
    displayName: profile.display_name || profile.username,
    homeId: pairing.home_id,
    role: pairing.role || 'member',
    sessionToken: pairing.approved_session_token,
  }
}

app.post('/api/auth/pairing/create', async (req, res) => {
  try {
    const deviceId = String(req.body?.deviceId || req.query.deviceId || 'unknown')
    const row = await callSupabaseRpc('smart_home_create_pairing_code', {
      input_device_id: deviceId,
    })
    if (!row?.pairing_code) {
      res.status(502).json({ ok: false, error: 'Pairing code was not created.' })
      return
    }
    res.json({ ok: true, code: row.pairing_code, expiresAt: row.expires_at, cloud: true })
  } catch (error) {
    res.status(error.statusCode || 500).json({ ok: false, error: error.message })
  }
})

app.post('/api/auth/pairing/check', async (req, res) => {
  try {
    const code = String(req.body?.code || req.query.code || '')
    const row = await callSupabaseRpc('smart_home_check_pairing_code', {
      input_pairing_code: code,
    })
    const rpcProfile = normalizeSessionProfile(row)
    const fallbackProfile = rpcProfile ? null : await readApprovedPairingProfile(code)
    const profile = rpcProfile || fallbackProfile
    res.json({ ok: true, profile })
  } catch (error) {
    res.status(error.statusCode || 500).json({ ok: false, error: error.message })
  }
})

app.post('/api/auth/pairing/approve', async (req, res) => {
  try {
    const code = String(req.body?.code || req.query.code || '')
    const sessionToken = String(req.body?.sessionToken || req.query.sessionToken || '')
    const approved = await callSupabaseRpc('smart_home_approve_pairing_code', {
      input_pairing_code: code,
      input_session_token: sessionToken,
    })
    res.json({ ok: Boolean(approved) })
  } catch (error) {
    res.status(error.statusCode || 500).json({ ok: false, error: error.message })
  }
})

app.get('/api/cloud/bootstrap', async (_req, res) => {
  try {
    res.json(await fetchCloudBootstrap())
  } catch (error) {
    res.status(500).json({ configured: isCloudConfigured(), error: error.message })
  }
})

app.put('/api/cloud/app-state/:key', async (req, res) => {
  try {
    await upsertCloudAppState(req.params.key, req.body?.value ?? req.body ?? {})
    res.json({ ok: true })
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message })
  }
})

app.get('/api/site-data', (_req, res) => {
  res.json(siteData)
})

app.get('/api/weather', async (req, res) => {
  const lat = Number(req.query.lat)
  const lon = Number(req.query.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.status(400).json({ error: 'lat and lon are required.' })
    return
  }

  try {
    const weatherUrl = new URL('https://api.open-meteo.com/v1/forecast')
    weatherUrl.searchParams.set('latitude', String(lat))
    weatherUrl.searchParams.set('longitude', String(lon))
    weatherUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m')
    weatherUrl.searchParams.set('hourly', 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m')
    weatherUrl.searchParams.set('daily', 'sunrise,sunset')
    weatherUrl.searchParams.set('forecast_days', '2')
    weatherUrl.searchParams.set('timezone', 'auto')

    const placeUrl = new URL('https://nominatim.openstreetmap.org/reverse')
    placeUrl.searchParams.set('format', 'jsonv2')
    placeUrl.searchParams.set('lat', String(lat))
    placeUrl.searchParams.set('lon', String(lon))
    placeUrl.searchParams.set('accept-language', 'de')

    const [weatherResponse, placeResponse] = await Promise.all([
      fetch(weatherUrl),
      fetch(placeUrl, { headers: { 'User-Agent': 'AIX-Home/1.0', 'Accept-Language': 'de,en;q=0.8' } }).catch(() => null),
    ])
    const weather = await weatherResponse.json()
    const place = placeResponse?.ok ? await placeResponse.json().catch(() => ({})) : {}
    if (!weatherResponse.ok) throw new Error(weather.reason || `Wetter returned ${weatherResponse.status}`)

    const address = place.address || {}
    const rawCity = address.city || address.town || address.village || address.municipality || address.county || 'Ihre Stadt'
    const city = /[\u0400-\u04ff]/.test(rawCity) ? 'Essen' : rawCity
    const current = weather.current || {}

    res.json({
      city,
      temperature: Number(current.temperature_2m),
      humidity: Number(current.relative_humidity_2m),
      windSpeed: Number(current.wind_speed_10m),
      code: Number(current.weather_code),
      description: weatherCodeDescription(Number(current.weather_code)),
      forecast: normalizeWeatherForecast(weather.hourly),
      lighting: normalizeLightingSunTimes(weather.daily),
      location: { lat, lon },
      timezone: weather.timezone || '',
      updatedAt: current.time || new Date().toISOString(),
    })
  } catch (error) {
    res.status(502).json({ error: error.message })
  }
})

app.get('/api/shelly/devices', async (_req, res) => {
  const configuredDevices = await getConfiguredShellyDevices()
  const deviceGroups = await Promise.all(configuredDevices.map(readShellyDeviceChannels))
  const devices = deviceGroups.flat()
  await recordEnergieSamples(devices)
  publishShellyStates(devices).catch((error) => console.warn(`Shelly cloud publish failed: ${error.message}`))
  res.json({ devices })
})

app.get('/api/shelly/discover', async (_req, res) => {
  try {
    const discovered = await discoverShellyDevices()
    res.json({ devices: discovered })
  } catch (error) {
    res.status(502).json({ devices: [], error: error.message })
  }
})

app.get('/api/shelly/provisioning/scan', async (_req, res) => {
  try {
    await removeStaleProvisioningLock()
    const setupCandidates = await discoverShellyProvisioningCandidates()
    const networkDevices = await discoverShellyDevices().catch(() => [])
    const configuredDevices = await discoverConfiguredShellyDevices().catch(() => [])
    res.json({
      devices: networkDevices,
      candidates: setupCandidates,
      configuredDevices,
      hub: {
        linux: process.platform === 'linux',
        bleRpcHelper: Boolean(process.env.SHELLY_BLE_RPC_COMMAND),
      },
    })
  } catch (error) {
    res.status(502).json({ devices: [], candidates: [], error: error.message })
  }
})

app.post('/api/shelly/provisioning/provision', async (req, res) => {
  try {
    const result = await provisionShellyCandidate(req.body || {})
    res.json(result)
  } catch (error) {
    res.status(400).json({ ok: false, error: error.message })
  }
})

app.post('/api/shelly/devices', async (req, res) => {
  try {
    const saved = await addUserShellyDevice(req.body || {})
    const status = await readShellyDevice(saved)
    res.status(201).json({ device: status })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.delete('/api/shelly/devices/:id', async (req, res) => {
  try {
    const removed = await removeUserShellyDevice(req.params.id)
    res.json({ ok: true, removed })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

app.get('/api/shelly/devices/:id/status', async (req, res) => {
  const device = await findShellyDevice(req.params.id)
  if (!device) {
    res.status(404).json({ error: 'Shelly device is not configured.' })
    return
  }

  const channelId = parseShellyChannelId(req.params.id)
  const next = await readShellyDevice(device, channelId)
  await recordEnergieSamples([next], { force: true })
  res.json(next)
})

app.post('/api/shelly/devices/:id/switch', async (req, res) => {
  const on = Boolean(req.body?.on)
  try {
    const next = await setShellyPowerById(req.params.id, on)
    res.json(next)
  } catch (error) {
    const device = await findShellyDevice(req.params.id)
    const offline = {
      ...(device ? offlineShellyState(device, parseShellyChannelId(req.params.id)) : { id: req.params.id, online: false }),
      error: error.message,
    }
    await recordEnergieSamples([offline], { force: true })
    res.status(502).json(offline)
  }
})

app.get('/api/thermostats/gateways', async (_req, res) => {
  const gateways = await Promise.all((await getConfiguredShellyGateways()).map(readShellyGateway))
  publishThermostatGateways(gateways).catch((error) => console.warn(`Thermostat cloud publish failed: ${error.message}`))
  res.json({ gateways })
})

app.post('/api/thermostats/gateways/:id/discover', async (req, res) => {
  const gateway = await findShellyGateway(req.params.id)
  if (!gateway) {
    res.status(404).json({ error: 'Shelly BLU gateway is not configured.' })
    return
  }

  try {
    const result = await startGatewayAssociation(gateway)
    const next = await readShellyGateway(gateway)
    res.json({ ok: true, result, gateway: next })
  } catch (error) {
    res.status(502).json({ ok: false, error: error.message })
  }
})

app.get('/api/thermostats/gateways/:gatewayId/trv/:trvId/status', async (req, res) => {
  const gateway = await findShellyGateway(req.params.gatewayId)
  if (!gateway) {
    res.status(404).json({ error: 'Shelly BLU gateway is not configured.' })
    return
  }

  try {
    res.json(await readBluTrv(gateway, req.params.trvId))
  } catch (error) {
    res.status(502).json({ error: error.message })
  }
})

app.post('/api/thermostats/gateways/:gatewayId/trv/:trvId/target', async (req, res) => {
  const gateway = await findShellyGateway(req.params.gatewayId)
  if (!gateway) {
    res.status(404).json({ error: 'Shelly BLU gateway is not configured.' })
    return
  }

  const target = Number(req.body?.targetC)
  if (!Number.isFinite(target) || target < 4 || target > 30) {
    res.status(400).json({ error: 'targetC must be a number from 4 to 30.' })
    return
  }

  try {
    const updated = await setThermostatTargetById(req.params.gatewayId, req.params.trvId, target)
    res.json(updated || {
      id: String(req.params.trvId),
      gatewayId: gateway.id,
      name: `Thermostat ${req.params.trvId}`,
      online: true,
      targetC: Math.round(target * 10) / 10,
      updatedAt: new Date().toISOString(),
    })
  } catch (error) {
    res.status(502).json({ error: error.message })
  }
})

app.get('/api/energy/history', async (req, res) => {
  try {
    res.json(await getEnergieHistory(req.query, await getConfiguredShellyDevices()))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

app.get('/api/energy/summary', async (_req, res) => {
  try {
    res.json(await getEnergieSummary(await getConfiguredShellyDevices()))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

app.get('/api/models', async (_req, res) => {
  try {
    const response = await fetch(`${ollamaUrl}/api/tags`)
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`)
    const data = await response.json()
    res.json({ models: data.models || [] })
  } catch (error) {
    res.status(502).json({
      models: [],
      error: `Ollama-Modellliste konnte nicht geladen werden: ${error.message}`,
    })
  }
})

app.get('/api/v1/models', requireApiKey, async (_req, res) => {
  try {
    const response = await fetch(`${ollamaUrl}/api/tags`)
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`)
    const data = await response.json()
    res.json({ models: data.models || [] })
  } catch (error) {
    res.status(502).json({
      models: [],
      error: `Could not load Ollama models: ${error.message}`,
    })
  }
})

app.post('/api/analyze', async (req, res) => {
  await analyzeWithOllama(req, res)
})

app.post('/api/v1/analyze', requireApiKey, async (req, res) => {
  await analyzeWithOllama(req, res)
})

async function analyzeWithOllama(req, res) {
  const { model = 'qwen3.6:latest', prompt = '', systemHint = '', media = [] } = req.body || {}
  const images = Array.isArray(media) ? media.map((item) => item.data).filter(Boolean).slice(0, 6) : []

  const userPrompt = [
    prompt,
    images.length
      ? `\nAngehaengte Bilder/Frames: ${images.length}. Analysiere jeden Frame, gib aber eine gemeinsame Zusammenfassung.`
      : '',
  ].join('\n')

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 300000)

  try {
    const response = await fetch(`${ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        keep_alive: ollamaKeepAlive,
        messages: [
          {
            role: 'system',
            content: systemHint || 'Du hilfst, Haushaltsgeraete und Elektronik anhand von Fotos zu diagnostizieren.',
          },
          {
            role: 'user',
            content: userPrompt,
            images,
          },
        ],
        options: {
          num_ctx: Number.isFinite(ollamaContext) ? ollamaContext : 4096,
          temperature: 0.2,
          top_p: 0.9,
        },
      }),
    })

    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(data.error || `Ollama returned ${response.status}`)
    }

    res.json({
      answer: data.message?.content || 'Das Modell hat keine Textantwort geliefert.',
      model,
    })
  } catch (error) {
    const message =
      error.name === 'AbortError'
        ? 'Ollama antwortet zu langsam. Versuche weniger Frames oder ein kleineres Modell.'
        : error.message
    res.status(502).json({ error: message })
  } finally {
    clearTimeout(timeout)
  }
}

function requireApiKey(req, res, next) {
  const apiKey = process.env.DIAGNOSTIC_API_KEY || readApiKey(apiKeyPath)

  if (!apiKey) {
    res.status(500).json({ error: 'API key is not configured on the server.' })
    return
  }

  const headerKey = req.get('x-api-key')
  const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '')
  const providedKey = headerKey || bearer || ''

  if (safeEqual(providedKey, apiKey)) {
    next()
    return
  }

  res.status(401).json({ error: 'Invalid or missing API key.' })
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)
  return leftBuffer.length === rightBuffer.length && cryptoTimingSafeEqual(leftBuffer, rightBuffer)
}

function cryptoTimingSafeEqual(left, right) {
  return left.length === right.length && timingSafeEqual(left, right)
}

function readApiKey(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim()
  } catch {
    return ''
  }
}

async function findShellyDevice(id) {
  const devices = await getConfiguredShellyDevices()
  const baseId = parseShellyBaseId(id)
  return devices.find((device) => normalizeKey(device.id) === normalizeKey(baseId))
}

async function findShellyGateway(id) {
  const gateways = await getConfiguredShellyGateways()
  return gateways.find((gateway) => (
    normalizeKey(gateway.id) === normalizeKey(id) ||
    normalizeKey(gateway.deviceId) === normalizeKey(id)
  ))
}

async function readShellyDeviceChannels(device) {
  try {
    const status = await callShelly(device, '/rpc/Shelly.GetStatus')
    return buildShellyChannelStates(device, status)
  } catch (error) {
    const expectedChannels = expectedShellyChannelCount(device)
    return Array.from({ length: expectedChannels }, (_, channelId) => (
      offlineShellyState(device, channelId, expectedChannels > 1, error.message)
    ))
  }
}

async function readShellyDevice(device, channelId = 0) {
  try {
    const status = await callShelly(device, '/rpc/Shelly.GetStatus')
    const channels = buildShellyChannelStates(device, status)
    return channels.find((channel) => channel.channelId === channelId) || channels[0] || offlineShellyState(device, channelId)
  } catch (error) {
    return offlineShellyState(device, channelId, false, error.message)
  }
}

async function readShellyGateway(gateway) {
  try {
    const [info, status, components] = await Promise.all([
      callShelly(gateway, '/rpc/Shelly.GetDeviceInfo'),
      callShelly(gateway, '/rpc/Shelly.GetStatus'),
      callShelly(gateway, '/rpc/Shelly.GetComponents'),
    ])
    const trvIds = extractComponentIds(components, 'blutrv')
    const thermostats = await Promise.all(trvIds.map((id) => readBluTrv(gateway, id).catch((error) => ({
      id,
      gatewayId: gateway.id,
      online: false,
      error: error.message,
    }))))

    return {
      id: gateway.id,
      name: gateway.name,
      ip: gateway.ip,
      online: true,
      model: info.model || '',
      app: info.app || '',
      deviceId: info.id || '',
      mac: info.mac || status.sys?.mac || '',
      rssi: status.wifi?.rssi || 0,
      thermostats,
      updatedAt: new Date().toISOString(),
    }
  } catch (error) {
    return {
      id: gateway.id,
      name: gateway.name,
      ip: gateway.ip,
      online: false,
      thermostats: [],
      error: error.message,
      updatedAt: new Date().toISOString(),
    }
  }
}

async function readBluTrv(gateway, id) {
  const [status, config] = await Promise.all([
    callShelly(gateway, `/rpc/BluTrv.GetStatus?id=${encodeURIComponent(id)}`),
    callShelly(gateway, `/rpc/BluTrv.GetConfig?id=${encodeURIComponent(id)}`).catch(() => ({})),
  ])
  const remote = await callShelly(gateway, `/rpc/BluTrv.GetRemoteStatus?id=${encodeURIComponent(id)}`).catch(() => null)
  const remoteTrv = remote?.status?.['trv:0'] || {}
  const remoteTemp = remote?.status?.['temperature:0'] || {}

  return {
    id: String(id),
    gatewayId: gateway.id,
    name: config.name || `Thermostat ${id}`,
    address: config.addr || '',
    online: Boolean(status.paired ?? true),
    paired: Boolean(status.paired),
    rpc: Boolean(status.rpc),
    currentC: numberOrNull(status.current_C ?? remoteTrv.current_C ?? remoteTemp.tC),
    targetC: numberOrNull(status.target_C ?? remoteTrv.target_C),
    valvePosition: numberOrNull(status.pos ?? remoteTrv.pos),
    battery: numberOrNull(status.battery),
    rssi: numberOrNull(status.rssi),
    errors: Array.isArray(status.errors) ? status.errors : [],
    lastUpdatedTs: status.last_updated_ts || remote?.ts || null,
    raw: { status, config, remote },
    updatedAt: new Date().toISOString(),
  }
}

async function startGatewayAssociation(gateway) {
  const attempts = [
    () => callShellyRpc(gateway, 'BTHome.StartDeviceDiscovery', { duration: 120, rssi_thr: -80 }),
    () => callShelly(gateway, '/rpc/BTHome.StartDeviceDiscovery?duration=120&rssi_thr=-80'),
    () => callShelly(gateway, '/rpc/BluTrv.StartAssociations?duration=120&rssi_thr=-80'),
  ]
  let lastError
  for (const attempt of attempts) {
    try {
      return await attempt()
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function extractComponentIds(componentsData, prefix) {
  return (componentsData.components || [])
    .map((component) => String(component.key || '').match(new RegExp(`^${prefix}:(\\d+)$`, 'i'))?.[1])
    .filter(Boolean)
}

function numberOrNull(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function weatherCodeDescription(code) {
  if (code === 0) return 'Sonnig'
  if ([1, 2].includes(code)) return 'Teilweise bewoelkt'
  if (code === 3) return 'Bewoelkt'
  if ([45, 48].includes(code)) return 'Nebel'
  if ([51, 53, 55, 56, 57].includes(code)) return 'Nieselregen'
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'Regen'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Schnee'
  if ([95, 96, 99].includes(code)) return 'Gewitter'
  return 'Wetter'
}

function normalizeWeatherForecast(hourly = {}) {
  const times = Array.isArray(hourly.time) ? hourly.time : []
  const temperatures = Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m : []
  const humidities = Array.isArray(hourly.relative_humidity_2m) ? hourly.relative_humidity_2m : []
  const codes = Array.isArray(hourly.weather_code) ? hourly.weather_code : []
  const windSpeeds = Array.isArray(hourly.wind_speed_10m) ? hourly.wind_speed_10m : []
  const now = Date.now()

  return times
    .map((time, index) => ({
      time,
      ts: Date.parse(time),
      temperature: Number(temperatures[index]),
      humidity: Number(humidities[index]),
      code: Number(codes[index]),
      windSpeed: Number(windSpeeds[index]),
      description: weatherCodeDescription(Number(codes[index])),
    }))
    .filter((point) => (
      Number.isFinite(point.ts) &&
      point.ts >= now - 60 * 60 * 1000 &&
      Number.isFinite(point.temperature)
    ))
    .slice(0, 24)
}

function normalizeLightingSunTimes(daily = {}) {
  const sunrise = Array.isArray(daily.sunrise) ? daily.sunrise[0] : ''
  const sunset = Array.isArray(daily.sunset) ? daily.sunset[0] : ''
  return {
    sunrise: sunrise || '',
    sunset: sunset || '',
  }
}

async function setShellyPowerById(id, on) {
  const device = await findShellyDevice(id)
  if (!device) throw new Error('Shelly device is not configured.')
  const channelId = parseShellyChannelId(id)
  await callShelly(device, `/rpc/Switch.Set?id=${channelId}&on=${on ? 'true' : 'false'}`)
  const next = optimisticShellySwitchState(device, channelId, on)
  recordEnergieSamples([next], { force: true }).catch((error) => console.warn(`Energy sample failed: ${error.message}`))
  readShellyDevice(device, channelId)
    .then((fresh) => {
      recordEnergieSamples([fresh], { force: true }).catch(() => null)
      publishShellyStates([fresh]).catch((error) => console.warn(`Shelly cloud publish failed: ${error.message}`))
    })
    .catch(() => null)
  return next
}

function optimisticShellySwitchState(device, channelId, on) {
  const multiChannel = expectedShellyChannelCount(device) > 1
  const id = shellyChannelDeviceId(device.id, channelId, multiChannel)
  return {
    id,
    name: multiChannel ? `${device.name || device.id}-${channelId + 1}` : (device.name || device.id),
    modelName: device.modelName || device.id,
    ip: device.ip,
    deviceType: device.deviceType || 'plug',
    channelId,
    enabled: Boolean(on),
    online: true,
    watts: on ? 1 : 0,
    voltage: 0,
    current: 0,
    totalWh: 0,
    temperature: 0,
    raw: {},
    updatedAt: new Date().toISOString(),
  }
}

async function setThermostatTargetById(gatewayId, trvId, targetC) {
  const gateway = await findShellyGateway(gatewayId)
  if (!gateway) throw new Error('Shelly BLU gateway is not configured.')
  const target = Number(targetC)
  if (!Number.isFinite(target) || target < 4 || target > 30) {
    throw new Error('targetC must be a number from 4 to 30.')
  }
  await callShellyRpc(gateway, 'BluTrv.Call', {
    id: Number(trvId),
    method: 'TRV.SetTarget',
    params: { id: 0, target_C: Math.round(target * 10) / 10 },
  })
  const updated = await readBluTrv(gateway, trvId).catch(() => null)
  const next = updated || {
    id: String(trvId),
    gatewayId: gateway.id,
    name: `Thermostat ${trvId}`,
    online: true,
    targetC: Math.round(target * 10) / 10,
    updatedAt: new Date().toISOString(),
  }
  await publishThermostatGateways([{ ...gateway, online: true, thermostats: [next] }])
    .catch((error) => console.warn(`Thermostat cloud publish failed: ${error.message}`))
  return next
}

function buildShellyChannelStates(device, status) {
  const switches = Object.entries(status || {})
    .map(([key, value]) => {
      const match = key.match(/^switch:(\d+)$/)
      return match ? { id: Number(match[1]), status: value || {} } : null
    })
    .filter(Boolean)
    .sort((left, right) => left.id - right.id)

  if (!switches.length) return []
  const channels = switches
  const multiChannel = channels.length > 1
  return channels.map((channel) => {
    const switchStatus = channel.status
    return {
      id: shellyChannelDeviceId(device.id, channel.id, multiChannel),
      baseId: device.id,
      channelId: channel.id,
      channelName: multiChannel ? `Channel ${channel.id + 1}` : '',
      deviceType: normalizeShellyDeviceType(device.deviceType),
      modelName: device.modelName,
      name: multiChannel ? `${device.name} ${channel.id + 1}` : device.name,
      ip: device.ip,
      online: true,
      enabled: Boolean(switchStatus.output),
      watts: Math.max(0, Math.round(Number(switchStatus.apower || 0))),
      voltage: Number(switchStatus.voltage || 0),
      current: Number(switchStatus.current || 0),
      totalWh: Number(switchStatus.aenergy?.total || 0),
      temperature: Number(status['temperature:0']?.tC || switchStatus.temperature?.tC || 0),
      raw: status,
      updatedAt: new Date().toISOString(),
    }
  })
}

function shellyChannelDeviceId(baseId, channelId, multiChannel = true) {
  return multiChannel ? `${baseId}-ch${channelId}` : baseId
}

function parseShellyBaseId(id = '') {
  return String(id).replace(/-ch\d+$/i, '')
}

function parseShellyChannelId(id = '') {
  const match = String(id).match(/-ch(\d+)$/i)
  return match ? Number(match[1]) : 0
}

function offlineShellyState(device, channelId = 0, multiChannel = false, error = '') {
  return {
    id: shellyChannelDeviceId(device.id, channelId, multiChannel),
    baseId: device.id,
    channelId,
    channelName: multiChannel ? `Channel ${channelId + 1}` : '',
    deviceType: normalizeShellyDeviceType(device.deviceType),
    modelName: device.modelName,
    name: multiChannel ? `${device.name} ${channelId + 1}` : device.name,
    ip: device.ip,
    online: false,
    enabled: false,
    watts: 0,
    voltage: 0,
    current: 0,
    totalWh: 0,
    temperature: 0,
    ...(error ? { error } : {}),
    updatedAt: new Date().toISOString(),
  }
}

function expectedShellyChannelCount(device = {}) {
  const source = [device.id, device.modelName, device.name].filter(Boolean).join(' ').toLowerCase()
  if (source.includes('2pm')) return 2
  return 1
}

async function callShelly(device, pathName) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 2500)

  try {
    const response = await fetch(`http://${device.ip}${pathName}`, {
      signal: controller.signal,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(data.error || `Shelly returned ${response.status}`)
    }
    return data
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Shelly ${device.ip} did not respond in time`)
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

async function callShellyRpc(device, method, params = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)

  try {
    const response = await fetch(`http://${device.ip}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ id: 1, method, params }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.error) {
      throw new Error(data.error?.message || data.error || `Shelly returned ${response.status}`)
    }
    return data.result
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Shelly ${device.ip} did not respond in time`)
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function normalizeKey(value = '') {
  return String(value).trim().toLowerCase()
}

function normalizeShellyDeviceType(value = '') {
  return ['plug', 'light', 'thermostat'].includes(String(value).trim().toLowerCase())
    ? String(value).trim().toLowerCase()
    : 'plug'
}

async function getConfiguredShellyDevices() {
  const userDevices = await readUserShellyDevices()
  const byId = new Map()
  shellyGeraete.forEach((device) => byId.set(device.id, device))
  userDevices.forEach((device) => {
    if (device?.id && !byId.has(device.id)) byId.set(device.id, device)
  })
  return [...byId.values()]
}

async function getConfiguredShellyGateways() {
  const configuredDevices = await getConfiguredShellyDevices()
  const discoveredGateways = configuredDevices.filter(isShellyBluGatewayDevice)
  if (!shellyGateways.length) return discoveredGateways.map(toShellyGateway)

  const fallbackGateway = discoveredGateways[0]
  return shellyGateways.map((gateway) => {
    const matching = discoveredGateways.find((device) => (
      normalizeKey(device.id) === normalizeKey(gateway.deviceId || gateway.id) ||
      normalizeKey(device.ip) === normalizeKey(gateway.ip) ||
      normalizeKey(device.name) === normalizeKey(gateway.name)
    )) || fallbackGateway
    return matching ? {
      ...gateway,
      deviceId: matching.id,
      name: gateway.name || matching.name,
      modelName: matching.modelName,
      ip: matching.ip,
    } : gateway
  })
}

function isShellyBluGatewayDevice(device = {}) {
  const source = [device.id, device.modelName, device.name].filter(Boolean).join(' ').toLowerCase()
  return source.includes('s3gw') || source.includes('blugw') || source.includes('blu gateway')
}

function toShellyGateway(device) {
  return {
    id: device.id,
    deviceId: device.id,
    name: device.name || device.id,
    modelName: device.modelName || '',
    ip: device.ip,
  }
}

async function readUserShellyDevices() {
  try {
    const raw = await fs.promises.readFile(userShellyDevicesPath, 'utf8')
    const parsed = JSON.parse(raw)
    const devices = Array.isArray(parsed.devices) ? parsed.devices : []
    return devices.filter((device) => device?.id && device?.ip)
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`User Shelly devices could not be loaded: ${error.message}`)
    return []
  }
}

async function writeUserShellyDevices(devices) {
  await fs.promises.mkdir(path.dirname(userShellyDevicesPath), { recursive: true })
  const tmpFile = `${userShellyDevicesPath}.tmp`
  await fs.promises.writeFile(tmpFile, JSON.stringify({ devices }, null, 2), 'utf8')
  await fs.promises.rename(tmpFile, userShellyDevicesPath)
}

async function addUserShellyDevice(input) {
  const ip = String(input.ip || '').trim()
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error('A valid IPv4 address is required.')
  const probe = {
    id: createSafeShellyId(input.id || input.name || ip),
    modelName: createSafeShellyId(input.modelName || input.name || ip),
    name: String(input.name || `Shelly ${ip}`).trim(),
    deviceType: normalizeShellyDeviceType(input.deviceType),
    ip,
  }
  const status = await readShellyDevice(probe)
  const id = createSafeShellyId(input.id || status.raw?.sys?.mac || status.name || input.name || ip)
  const nextDevice = {
    id,
    deviceType: normalizeShellyDeviceType(input.deviceType),
    modelName: createSafeShellyId(input.modelName || id),
    name: String(input.name || status.name || `Shelly ${ip}`).trim(),
    ip,
  }

  const userDevices = await readUserShellyDevices()
  const builtIn = shellyGeraete.find((device) => normalizeKey(device.id) === normalizeKey(nextDevice.id) || device.ip === ip)
  if (builtIn) return builtIn
  const existingIndex = userDevices.findIndex((device) => normalizeKey(device.id) === normalizeKey(nextDevice.id) || device.ip === ip)
  if (existingIndex >= 0) userDevices[existingIndex] = nextDevice
  else userDevices.push(nextDevice)
  await writeUserShellyDevices(userDevices)
  return nextDevice
}

async function removeUserShellyDevice(id) {
  const userDevices = await readUserShellyDevices()
  const before = userDevices.length
  const baseId = parseShellyBaseId(id)
  const next = userDevices.filter((device) => normalizeKey(device.id) !== normalizeKey(baseId))
  if (next.length !== before) await writeUserShellyDevices(next)
  return before - next.length
}

async function discoverShellyProvisioningCandidates() {
  const [wifiCandidates, bleCandidates] = await Promise.all([
    scanShellySetupWifi().catch((error) => [{ source: 'wifi-ap', error: error.message }]),
    scanShellyBle().catch((error) => [{ source: 'ble', error: error.message }]),
  ])
  const byKey = new Map()
  ;[...wifiCandidates, ...bleCandidates].forEach((candidate) => {
    if (!candidate || candidate.error) return
    const key = normalizeKey(candidate.address || candidate.bssid || candidate.ssid || candidate.name || candidate.id)
    if (!key || byKey.has(key)) return
    byKey.set(key, candidate)
  })
  return [...byKey.values()].sort((a, b) => String(a.name || a.ssid).localeCompare(String(b.name || b.ssid)))
}

async function scanShellySetupWifi() {
  if (process.platform !== 'linux') return []
  const scanSession = await prepareShellySetupWifiScan()
  try {
    const scanTargets = scanSession.interfaces.length ? scanSession.interfaces : [{ device: '', connection: '' }]
    const scans = await Promise.all(scanTargets.map(async (iface) => {
      const args = [
        '-t',
        '-f',
        'SSID,BSSID,SIGNAL,SECURITY,IN-USE',
        'dev',
        'wifi',
        'list',
      ]
      if (iface.device) args.push('ifname', iface.device)
      args.push('--rescan', 'yes')
      const { stdout } = await runNmcliRoot(args, 15000)
      return { iface, stdout }
    }))

    return scans
      .flatMap(({ iface, stdout }) => stdout
        .split(/\r?\n/)
        .map(parseNmcliWifiLine)
        .filter((item) => item?.ssid && /shelly/i.test(item.ssid))
        .map((item) => ({
          id: createSafeShellyId(item.ssid || item.bssid),
          source: 'wifi-ap',
          kind: detectShellyProvisioningKind(item.ssid),
          name: item.ssid,
          ssid: item.ssid,
          bssid: item.bssid,
          iface: iface.device || '',
          restoreConnection: iface.connection || '',
          signal: Number(item.signal) || 0,
          security: item.security || '',
          setupIp: '192.168.33.1',
          provisioning: true,
        })))
  } finally {
    await restoreShellySetupWifiScan(scanSession)
  }
}

async function prepareShellySetupWifiScan() {
  const interfaces = await listWifiInterfaces()
  const hubApName = process.env.VITE_AIX_HUB_WIFI_SSID || 'AixBox-2'
  const hubAp = interfaces.find((iface) => iface.connection === hubApName)
  const hasWiredUplink = await hasConnectedEthernet()
  if (!hubAp || !hasWiredUplink) return { interfaces, restore: null }

  await createProvisioningLock()
  await runNmcliRoot(['connection', 'modify', hubApName, 'connection.autoconnect', 'no'], 8000).catch(() => null)
  await runNmcliRoot(['connection', 'down', hubApName], 12000).catch(() => null)
  await runNmcliRoot(['device', 'set', hubAp.device, 'autoconnect', 'no'], 8000).catch(() => null)
  await runNmcliRoot(['device', 'disconnect', hubAp.device], 8000).catch(() => null)
  await delay(3000)

  const nextInterfaces = await listWifiInterfaces().catch(() => interfaces)
  const scanInterfaces = nextInterfaces.length ? nextInterfaces : [{ ...hubAp, connection: '' }]
  return {
    interfaces: scanInterfaces.map((iface) => (
      iface.device === hubAp.device ? { ...iface, restoreConnection: hubApName } : iface
    )),
    restore: {
      device: hubAp.device,
      connection: hubApName,
    },
  }
}

async function restoreShellySetupWifiScan(scanSession) {
  if (!scanSession?.restore) return
  const { device, connection } = scanSession.restore
  await removeProvisioningLock()
  await runNmcliRoot(['device', 'disconnect', device], 8000).catch(() => null)
  await runNmcliRoot(['device', 'set', device, 'autoconnect', 'yes'], 8000).catch(() => null)
  await runNmcliRoot(['connection', 'modify', connection, 'connection.autoconnect', 'yes'], 8000).catch(() => null)
  await runNmcliRoot(['connection', 'up', connection, 'ifname', device], 15000).catch(() => null)
}

async function scanShellyBle() {
  if (process.platform !== 'linux') return []
  await ensureBluetoothReady()
  const scanScript = [
    "printf 'menu scan\\ntransport le\\nback\\nscan on\\n' | bluetoothctl >/tmp/aixbox-ble-scan.log 2>&1 &",
    'scan_pid=$!',
    'sleep 12',
    "printf 'scan off\\n' | bluetoothctl >/dev/null 2>&1 || true",
    'wait $scan_pid 2>/dev/null || true',
    'cat /tmp/aixbox-ble-scan.log',
    'bluetoothctl devices',
  ].join('; ')
  const { stdout } = await runHubCommand('bash', ['-lc', scanScript], 18000)
  return stdout
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(/(?:Device|NEW\]\s+Device)\s+([0-9A-F:]{17})\s+(.+)$/i)
      if (!match) return null
      const name = match[2].trim()
      if (!/shelly|blu|sbbt|sbht|trv/i.test(name)) return null
      return {
        id: createSafeShellyId(name || match[1]),
        source: 'ble',
        kind: detectShellyProvisioningKind(name),
        name,
        address: match[1],
        provisioning: true,
      }
    })
    .filter(Boolean)
}

async function ensureBluetoothReady() {
  await runHubCommand('rfkill', ['unblock', 'bluetooth'], 5000).catch(() => null)
  await runHubCommand('systemctl', ['start', 'bluetooth'], 8000).catch(() => null)
  await runHubCommand('bluetoothctl', ['power', 'on'], 8000).catch(() => null)
}

async function provisionShellyCandidate(input) {
  await removeStaleProvisioningLock()
  const candidate = input.candidate || {}
  const wifiSsid = String(input.wifiSsid || '').trim()
  const wifiPassword = String(input.wifiPassword || '')
  const deviceType = normalizeShellyDeviceType(input.deviceType)
  const name = String(input.name || candidate.name || candidate.ssid || 'Shelly device').trim()

  if (!candidate.source && input.ip) {
    const saved = await addUserShellyDevice({ ip: input.ip, name, deviceType })
    return { ok: true, path: 'ip', device: await readShellyDevice(saved), saved }
  }

  if (candidate.kind === 'blu') {
    const sensor = await addUserBleSensor({
      id: candidate.address || candidate.id || name,
      name,
      address: candidate.address || '',
      modelName: candidate.name || 'Shelly BLU',
    })
    return {
      ok: true,
      path: 'ble-sensor',
      sensor,
      message: 'Shelly BLU was added as a BLE sensor. It does not receive Wi-Fi credentials.',
    }
  }

  if (!wifiSsid) throw new Error('Home Wi-Fi name is required for provisioning.')

  const attempts = []
  if (candidate.source === 'ble' || candidate.address) {
    attempts.push(() => provisionShellyViaBleRpc(candidate, { wifiSsid, wifiPassword }))
  }
  attempts.push(() => provisionShellyViaWifiAp(candidate, { wifiSsid, wifiPassword }))

  let lastError = null
  for (const attempt of attempts) {
    try {
      const provisioned = await attempt()
      const device = await waitForProvisionedShelly(provisioned, name, deviceType)
      return { ok: true, path: provisioned.path, device, provisioned }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || new Error('Shelly provisioning failed.')
}

async function provisionShellyViaBleRpc(candidate, wifiConfig) {
  const helper = process.env.SHELLY_BLE_RPC_COMMAND
  if (!helper) throw new Error('BLE RPC helper is not configured on this hub.')
  const payload = JSON.stringify({
    address: candidate.address,
    method: 'Wifi.SetConfig',
    params: shellyWifiConfigParams(wifiConfig),
  })
  const { stdout } = await runHubCommand(helper, [payload], 30000)
  return {
    path: 'ble-rpc',
    candidate,
    result: stdout.trim(),
  }
}

async function provisionShellyViaWifiAp(candidate, wifiConfig) {
  if (process.platform !== 'linux') throw new Error('Wi-Fi AP provisioning must run on the Linux hub.')
  let ssid = candidate.ssid || candidate.name
  if (!ssid) throw new Error('Shelly setup Wi-Fi network was not found.')
  const provisionInterface = await chooseProvisionWifiInterface(candidate)
  await createProvisioningLock()
  try {
    await prepareProvisionWifiInterface(provisionInterface)
    const freshSetupNetwork = await findShellySetupNetwork(provisionInterface.device, candidate)
    ssid = freshSetupNetwork?.ssid || ssid
    const connectArgs = ['device', 'wifi', 'connect', ssid, 'ifname', provisionInterface.device]
    if (freshSetupNetwork?.bssid) connectArgs.push('bssid', freshSetupNetwork.bssid)
    await runNmcliRoot(connectArgs, 30000)

    const setupDevice = { ip: candidate.setupIp || '192.168.33.1' }
    let rpcResult = null
    rpcResult = await callShellyRpc(setupDevice, 'Wifi.SetConfig', shellyWifiConfigParams(wifiConfig))
      .catch(() => callShellyRpc(setupDevice, 'WiFi.SetConfig', shellyWifiConfigParams(wifiConfig)))
      .catch(() => provisionLegacyShellyWifi(setupDevice.ip, wifiConfig))
    await callShellyRpc(setupDevice, 'Shelly.Reboot', {}).catch(() => null)
    return {
      path: 'wifi-ap',
      candidate: { ...candidate, ssid, bssid: freshSetupNetwork?.bssid || candidate.bssid },
      iface: provisionInterface.device,
      result: rpcResult,
    }
  } finally {
    await removeProvisioningLock()
    await restoreProvisionWifiInterface(provisionInterface)
  }
}

async function findShellySetupNetwork(device, candidate = {}) {
  const wanted = normalizeKey(candidate.ssid || candidate.name || candidate.id)
  await runNmcliRoot(['device', 'wifi', 'rescan', 'ifname', device], 12000).catch(() => null)
  await delay(2500)
  const { stdout } = await runNmcliRoot([
    '-t',
    '-f',
    'SSID,BSSID,SIGNAL,SECURITY,IN-USE',
    'device',
    'wifi',
    'list',
    'ifname',
    device,
    '--rescan',
    'yes',
  ], 18000)
  const networks = stdout
    .split(/\r?\n/)
    .map(parseNmcliWifiLine)
    .filter((item) => item?.ssid && /shelly/i.test(item.ssid))
    .sort((a, b) => (Number(b.signal) || 0) - (Number(a.signal) || 0))
  const exact = networks.find((item) => normalizeKey(item.ssid) === wanted)
  const bssid = networks.find((item) => normalizeKey(item.bssid) === normalizeKey(candidate.bssid))
  const selected = exact || bssid || networks[0]
  if (!selected) {
    throw new Error(`Shelly setup Wi-Fi network was not found on ${device}. Put the Shelly device into setup mode and scan again.`)
  }
  return selected
}

async function createProvisioningLock() {
  await fs.promises.writeFile(provisioningLockPath, String(Date.now()), 'utf8').catch(() => null)
}

async function removeProvisioningLock() {
  await fs.promises.rm(provisioningLockPath, { force: true }).catch(() => null)
}

async function removeStaleProvisioningLock(maxAgeMs = 120000) {
  try {
    const stat = await fs.promises.stat(provisioningLockPath)
    if (Date.now() - stat.mtimeMs > maxAgeMs) await removeProvisioningLock()
  } catch {}
}

async function prepareProvisionWifiInterface(provisionInterface) {
  if (provisionInterface.restoreConnection) {
    await runNmcli(['connection', 'modify', provisionInterface.restoreConnection, 'connection.autoconnect', 'no'], 8000).catch(() => null)
    await runNmcli(['connection', 'down', provisionInterface.restoreConnection], 12000).catch(() => null)
  }
  await runNmcli(['device', 'set', provisionInterface.device, 'autoconnect', 'no'], 8000).catch(() => null)
  await runNmcli(['device', 'disconnect', provisionInterface.device], 8000).catch(() => null)
  await delay(1500)
}

async function waitForProvisionedShelly(provisioned, name, deviceType) {
  const startedAt = Date.now()
  const candidateKey = normalizeKey([
    provisioned?.candidate?.id,
    provisioned?.candidate?.name,
    provisioned?.candidate?.ssid,
    provisioned?.candidate?.address,
  ].filter(Boolean).join(' '))
  while (Date.now() - startedAt < 60000) {
    await delay(3000)
    const discovered = await discoverShellyDevices().catch(() => [])
    const match = discovered.find((device) => {
      const source = normalizeKey([device.id, device.name, device.modelName].filter(Boolean).join(' '))
      return candidateKey && (source.includes(candidateKey) || candidateKey.includes(source))
    }) || discovered[0]
    if (match?.ip) {
      const saved = await addUserShellyDevice({
        ...match,
        name: name || match.name,
        deviceType,
      })
      return readShellyDevice(saved)
    }
  }
  throw new Error('Wi-Fi credentials were sent, but the Shelly did not appear on the home network yet.')
}

async function chooseProvisionWifiInterface(candidate = {}) {
  if (process.env.SHELLY_PROVISION_WIFI_IFACE) {
    return {
      device: process.env.SHELLY_PROVISION_WIFI_IFACE,
      restoreConnection: process.env.SHELLY_PROVISION_RESTORE_CONNECTION || process.env.VITE_AIX_HUB_WIFI_SSID || 'AixBox-2',
    }
  }
  const wifi = await listWifiInterfaces()
  const hubApName = process.env.VITE_AIX_HUB_WIFI_SSID || 'AixBox-2'
  const scannedInterface = candidate.iface ? wifi.find((item) => item.device === candidate.iface) : null
  const scannedConnection = candidate.restoreConnection || scannedInterface?.connection || ''
  const scannedIsHomeUplink = scannedInterface && scannedConnection && scannedConnection !== hubApName
  const hasWiredUplink = await hasConnectedEthernet()
  const accessPoint = wifi.find((item) => item.connection === hubApName)
  if (accessPoint) return { device: accessPoint.device, restoreConnection: accessPoint.connection }
  const disconnectedProvisionAdapter = wifi.find((item) => item.device !== candidate.iface && item.state !== 'connected')
  if (disconnectedProvisionAdapter) return { device: disconnectedProvisionAdapter.device, restoreConnection: '' }
  const secondaryAdapter = wifi.find((item) => item.device !== candidate.iface)
  if (secondaryAdapter) return { device: secondaryAdapter.device, restoreConnection: secondaryAdapter.connection || '' }
  if (candidate.iface) {
    if (scannedIsHomeUplink && !hasWiredUplink) {
      throw new Error('Shelly setup Wi-Fi was seen on the home Wi-Fi adapter. Connect LAN or the second provisioning antenna, so the hub does not disconnect itself.')
    }
    return {
      device: candidate.iface,
      restoreConnection: scannedConnection,
    }
  }
  const disconnected = wifi.find((item) => item.state !== 'connected')
  if (disconnected) return { device: disconnected.device, restoreConnection: '' }
  if (wifi.length > 1) return { device: wifi[wifi.length - 1].device, restoreConnection: wifi[wifi.length - 1].connection }
  throw new Error('Second Wi-Fi adapter was not found. Connect the provisioning antenna or set SHELLY_PROVISION_WIFI_IFACE.')
}

async function listWifiInterfaces() {
  const { stdout } = await runHubCommand('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device', 'status'], 5000)
  return stdout
    .split(/\r?\n/)
    .map((line) => splitNmcliLine(line))
    .filter((parts) => parts[1] === 'wifi')
    .map((parts) => ({
      device: parts[0],
      state: parts[2] || '',
      connection: parts[3] || '',
    }))
}

async function hasConnectedEthernet() {
  try {
    const { stdout } = await runHubCommand('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device', 'status'], 5000)
    return stdout
      .split(/\r?\n/)
      .map((line) => splitNmcliLine(line))
      .some((parts) => parts[1] === 'ethernet' && parts[2] === 'connected')
  } catch {
    return false
  }
}

async function restoreProvisionWifiInterface(provisionInterface) {
  await runNmcli(['device', 'disconnect', provisionInterface.device], 8000).catch(() => null)
  await runNmcli(['device', 'set', provisionInterface.device, 'autoconnect', 'yes'], 8000).catch(() => null)
  if (provisionInterface.restoreConnection) {
    await runNmcli(['connection', 'modify', provisionInterface.restoreConnection, 'connection.autoconnect', 'yes'], 8000).catch(() => null)
    await runNmcli(['connection', 'up', provisionInterface.restoreConnection, 'ifname', provisionInterface.device], 15000).catch(() => null)
  }
}

async function runNmcli(args, timeoutMs = 10000) {
  try {
    return await runHubCommand('nmcli', args, timeoutMs)
  } catch (error) {
    if (!/not authorized|permission|secrets were required/i.test(error.message)) throw error
    return runNmcliRoot(args, timeoutMs)
  }
}

async function runNmcliRoot(args, timeoutMs = 10000) {
  return runHubCommand('sudo', ['-n', 'nmcli', ...args], timeoutMs)
}

function shellyWifiConfigParams({ wifiSsid, wifiPassword }) {
  return {
    config: {
      sta: {
        enable: true,
        ssid: wifiSsid,
        pass: wifiPassword,
      },
      ap: {
        enable: false,
      },
    },
  }
}

async function provisionLegacyShellyWifi(ip, { wifiSsid, wifiPassword }) {
  const url = new URL(`http://${ip}/settings/sta`)
  url.searchParams.set('enabled', '1')
  url.searchParams.set('ssid', wifiSsid)
  url.searchParams.set('key', wifiPassword)
  const response = await fetchWithTimeout(url.toString(), null, 10000)
  if (!response.ok) throw new Error(`Legacy Shelly setup returned ${response.status}`)
  return response.json().catch(() => ({ ok: true }))
}

async function addUserBleSensor(input) {
  const sensor = {
    id: createSafeShellyId(input.id || input.address || input.name),
    name: String(input.name || 'Shelly BLU sensor').trim(),
    address: String(input.address || '').trim(),
    modelName: String(input.modelName || 'Shelly BLU').trim(),
    deviceType: 'ble-sensor',
    addedAt: new Date().toISOString(),
  }
  const sensors = await readUserBleSensors()
  const existingIndex = sensors.findIndex((item) => (
    normalizeKey(item.id) === normalizeKey(sensor.id) ||
    (sensor.address && normalizeKey(item.address) === normalizeKey(sensor.address))
  ))
  if (existingIndex >= 0) sensors[existingIndex] = { ...sensors[existingIndex], ...sensor }
  else sensors.push(sensor)
  await fs.promises.mkdir(path.dirname(userBleSensorsPath), { recursive: true })
  await fs.promises.writeFile(userBleSensorsPath, JSON.stringify({ sensors }, null, 2), 'utf8')
  return sensor
}

async function readUserBleSensors() {
  try {
    const raw = await fs.promises.readFile(userBleSensorsPath, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed.sensors) ? parsed.sensors : []
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`BLE sensors could not be loaded: ${error.message}`)
    return []
  }
}

function detectShellyProvisioningKind(value = '') {
  const source = String(value || '').toLowerCase()
  if (source.includes('blu') || source.includes('sbbt') || source.includes('sbht') || source.includes('bthome')) return 'blu'
  if (source.includes('plus') || source.includes('gen2') || source.includes('gen3') || source.includes('g3') || source.includes('mini') || source.includes('pro')) return 'gen2'
  return 'legacy'
}

function parseNmcliWifiLine(line = '') {
  const [ssid, bssid, signal, security, inUse] = splitNmcliLine(line)
  if (!ssid) return null
  return {
    ssid,
    bssid,
    signal,
    security,
    inUse,
  }
}

function splitNmcliLine(line = '') {
  const fields = []
  let current = ''
  let escaped = false
  for (const char of String(line)) {
    if (escaped) {
      current += char
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (char === ':') {
      fields.push(current)
      current = ''
      continue
    }
    current += char
  }
  fields.push(current)
  return fields
}

async function runHubCommand(command, args = [], timeoutMs = 10000) {
  return execFileAsync(command, args, {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  })
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, {
    ...options,
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout))
}

async function discoverShellyDevices() {
  const [socketMdnsCandidates, avahiMdnsCandidates] = await Promise.all([
    discoverShellyMdns().catch((error) => {
      console.warn(`Shelly mDNS discovery failed: ${error.message}`)
      return []
    }),
    discoverShellyAvahi().catch((error) => {
      console.warn(`Shelly Avahi discovery failed: ${error.message}`)
      return []
    }),
  ])
  const mdnsCandidates = dedupeDevicesByIp([...socketMdnsCandidates, ...avahiMdnsCandidates])
  const mdnsDevices = (await Promise.all(mdnsCandidates.map(async (device) => {
    const enriched = await enrichShellyDeviceInfo(device)
    const status = await readShellyDevice(enriched)
    return status.online && isSwitchShellyStatus(status) ? enriched : null
  }))).filter(Boolean)
  const knownDevices = await getConfiguredShellyDevices()
  const onlineKnownDevices = (await Promise.all(knownDevices.map(async (device) => {
    const status = await readShellyDevice(device)
    return status.online && isSwitchShellyStatus(status) ? device : null
  }))).filter(Boolean)
  const configuredIps = new Set(knownDevices.map((device) => device.ip).filter(Boolean))
  const byIp = new Map()
  ;[...onlineKnownDevices, ...mdnsDevices].forEach((device) => {
    if (!device?.ip || byIp.has(device.ip)) return
    if (configuredIps.has(device.ip)) return
    byIp.set(device.ip, {
      ...device,
      configured: false,
    })
  })
  return [...byIp.values()].sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)))
}

async function discoverConfiguredShellyDevices() {
  const knownDevices = await getConfiguredShellyDevices()
  const avahiDevices = await discoverShellyAvahi().catch(() => [])
  const visibleIps = new Set(avahiDevices.map((device) => device.ip).filter(Boolean))
  const onlineKnownDevices = (await Promise.all(knownDevices.map(async (device) => {
    const status = await readShellyDevice(device)
    const visible = status.online || visibleIps.has(device.ip)
    return visible ? {
      ...device,
      configured: true,
      online: true,
      output: Boolean(status.raw?.['switch:0']?.output),
    } : null
  }))).filter(Boolean)
  return onlineKnownDevices.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)))
}

async function discoverShellyAvahi(timeoutMs = 6500) {
  if (process.platform !== 'linux') return []
  const { stdout } = await runHubCommand('avahi-browse', ['-rt', '_shelly._tcp'], timeoutMs)
  const devices = []
  let current = null
  stdout.split(/\r?\n/).forEach((line) => {
    const serviceMatch = line.match(/^=\s+(.+?)\s+(IPv4|IPv6)\s+(.+?)\s+_shelly\._tcp\s+local/i)
    if (serviceMatch) {
      current = {
        iface: serviceMatch[1].trim(),
        family: serviceMatch[2],
        service: serviceMatch[3].trim(),
      }
      return
    }
    if (!current || current.family !== 'IPv4') return
    const hostMatch = line.match(/hostname\s+=\s+\[(.+?)\]/i)
    if (hostMatch) current.hostname = hostMatch[1]
    const addressMatch = line.match(/address\s+=\s+\[(.+?)\]/i)
    if (addressMatch) {
      const ip = addressMatch[1]
      devices.push({
        id: createSafeShellyId(current.hostname || current.service || ip),
        modelName: createSafeShellyId(current.service || current.hostname || ip),
        name: current.service || current.hostname || `Shelly ${ip}`,
        ip,
        iface: current.iface,
      })
      current = null
    }
  })
  return dedupeDevicesByIp(devices)
}

function dedupeDevicesByIp(devices = []) {
  const byIp = new Map()
  devices.forEach((device) => {
    if (!device?.ip || byIp.has(device.ip)) return
    byIp.set(device.ip, device)
  })
  return [...byIp.values()]
}

function isSwitchShellyStatus(status) {
  return Boolean(status?.raw?.['switch:0'])
}

function discoverShellyMdns(timeoutMs = 1800) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    const found = new Map()
    const finish = () => {
      try { socket.close() } catch {}
      resolve([...found.values()])
    }
    const timer = setTimeout(finish, timeoutMs)
    socket.on('message', (message) => {
      parseShellyMdnsPacket(message).forEach((device) => {
        if (device.ip && !found.has(device.ip)) found.set(device.ip, device)
      })
    })
    socket.on('error', () => {
      clearTimeout(timer)
      finish()
    })
    socket.bind(0, () => {
      socket.setMulticastTTL(255)
      const packet = buildMdnsPtrQuery('_shelly._tcp.local')
      socket.send(packet, 5353, '224.0.0.251')
    })
  })
}

async function enrichShellyDeviceInfo(device) {
  const info = await callShelly(device, '/rpc/Shelly.GetDeviceInfo').catch(() => null)
  const id = createSafeShellyId(info?.id || device.id || device.ip)
  const model = info?.model || info?.app || device.modelName || id
  return {
    id,
    modelName: createSafeShellyId(model),
    name: info?.name || info?.model || info?.app || device.name || `Shelly ${device.ip}`,
    ip: device.ip,
  }
}

function buildMdnsPtrQuery(name) {
  const labels = name.split('.').filter(Boolean)
  const parts = [Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])]
  labels.forEach((label) => parts.push(Buffer.from([label.length]), Buffer.from(label)))
  parts.push(Buffer.from([0, 0, 12, 0, 1]))
  return Buffer.concat(parts)
}

function parseShellyMdnsPacket(buffer) {
  const names = []
  const ips = []
  const readName = (offset, depth = 0) => {
    if (depth > 8) return { name: '', offset }
    const labels = []
    let cursor = offset
    while (cursor < buffer.length) {
      const length = buffer[cursor]
      if ((length & 0xc0) === 0xc0) {
        const pointer = ((length & 0x3f) << 8) | buffer[cursor + 1]
        const pointed = readName(pointer, depth + 1)
        if (pointed.name) labels.push(pointed.name)
        cursor += 2
        break
      }
      if (length === 0) {
        cursor += 1
        break
      }
      labels.push(buffer.slice(cursor + 1, cursor + 1 + length).toString('utf8'))
      cursor += length + 1
    }
    return { name: labels.join('.'), offset: cursor }
  }
  if (buffer.length < 12) return []
  const questionCount = buffer.readUInt16BE(4)
  const answerCount = buffer.readUInt16BE(6) + buffer.readUInt16BE(8) + buffer.readUInt16BE(10)
  let offset = 12
  for (let index = 0; index < questionCount; index += 1) {
    const questionName = readName(offset)
    offset = questionName.offset + 4
  }
  for (let index = 0; index < answerCount && offset + 10 <= buffer.length; index += 1) {
    const recordName = readName(offset)
    offset = recordName.offset
    if (offset + 10 > buffer.length) break
    const type = buffer.readUInt16BE(offset)
    const length = buffer.readUInt16BE(offset + 8)
    offset += 10
    const dataStart = offset
    if (type === 1 && length === 4) ips.push([...buffer.slice(offset, offset + 4)].join('.'))
    if ((type === 12 || type === 33) && recordName.name.toLowerCase().includes('shelly')) names.push(recordName.name)
    offset = dataStart + length
  }
  return ips.map((ip, index) => ({
    id: createSafeShellyId(names[index] || `shelly-${ip}`),
    modelName: createSafeShellyId(names[index] || `shelly-${ip}`),
    name: names[index] || `Shelly ${ip}`,
    ip,
  }))
}

function createSafeShellyId(value = '') {
  return String(value || 'shelly-device')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 64) || 'shelly-device'
}

startEnergieHistoryPolling(
  () => getConfiguredShellyDevices()
    .then((devices) => Promise.all(devices.map(readShellyDeviceChannels)))
    .then((groups) => {
      const devices = groups.flat()
      publishShellyStates(devices).catch((error) => console.warn(`Shelly cloud publish failed: ${error.message}`))
      return devices
    }),
  10000,
)

startCommandWorker({
  setShellyPower: setShellyPowerById,
  setThermostatTarget: setThermostatTargetById,
})

app.get('/quick', (_req, res) => {
  res.type('html').send(pcDashboardHtml())
})

app.use(express.static(distDir, {
  setHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
  },
}))

app.get(/^(?!\/api).*/, (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'))
})

app.listen(port, () => {
  console.log(`Lobokay server running on http://localhost:${port}`)
})

if (String(oauthCallbackPort) !== String(port)) {
  app.listen(oauthCallbackPort, () => {
    console.log(`OAuth callback bridge running on http://localhost:${oauthCallbackPort}`)
  })
}

function pcDashboardHtml() {
  const hubUrl = (process.env.VITE_AIX_HUB_URL || 'http://192.168.212.79:3001').replace(/\/$/, '')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AIX Home - Smart Home</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: #eef2f0; color: #17201b; font-family: Arial, sans-serif; }
    main { max-width: 1100px; margin: 0 auto; padding: 32px; }
    header { align-items: center; display: flex; justify-content: space-between; margin-bottom: 24px; }
    h1 { font-size: 42px; line-height: 1; margin: 6px 0 0; }
    .eyebrow { color: #4b6758; font-size: 13px; font-weight: 700; text-transform: uppercase; }
    .panel { background: #fff; border: 1px solid #dce4df; border-radius: 8px; box-shadow: 0 18px 60px rgba(17,32,24,.08); padding: 22px; }
    .panel-head { align-items: center; display: flex; justify-content: space-between; }
    .status { color: #5f7067; margin: 8px 0 20px; }
    .grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
    .card { background: #f8faf8; border: 1px solid #e3e9e5; border-radius: 8px; display: grid; gap: 14px; padding: 16px; }
    .name { display: block; font-size: 18px; font-weight: 800; }
    .meta { color: #687870; display: block; margin-top: 4px; }
    .metrics { color: #35473d; display: flex; gap: 12px; font-weight: 700; }
    button, a.button { border: 0; border-radius: 7px; cursor: pointer; font-size: 15px; font-weight: 800; padding: 12px 14px; text-align: center; text-decoration: none; }
    .refresh, a.button { background: #17201b; color: #fff; }
    .power.on { background: #133d2b; color: #fff; }
    .power.off { background: #e7ece8; color: #17201b; }
    .power:disabled { cursor: not-allowed; opacity: .55; }
  </style>
</head>
<body>
  <main>
    <header>
      <div><span class="eyebrow">AIX Home</span><h1>Smart Home</h1></div>
      <a class="button" href="/?full=1">Full view</a>
    </header>
    <section class="panel">
      <div class="panel-head"><strong>Steckdosen</strong><button class="refresh" id="refresh" type="button">Refresh</button></div>
      <p class="status" id="status">Loading devices</p>
      <div class="grid" id="grid"></div>
    </section>
  </main>
  <script>
    (function () {
      var hubUrl = ${JSON.stringify(hubUrl)};
      var devices = [];
      var busyId = '';
      var grid = document.getElementById('grid');
      var status = document.getElementById('status');
      var refresh = document.getElementById('refresh');

      function setStatus(text) {
        status.textContent = text;
      }

      function isSwitchDevice(device) {
        var channel = 'switch:' + (device.channelId || 0);
        return Boolean(device.raw && (device.raw[channel] || device.raw['switch:0']));
      }

      function render() {
        grid.innerHTML = '';
        devices.forEach(function (device) {
          var card = document.createElement('article');
          card.className = 'card';
          var isBusy = busyId === device.id;
          var enabled = Boolean(device.enabled);
          card.innerHTML =
            '<div><span class="name"></span><small class="meta"></small></div>' +
            '<div class="metrics"><span class="watts"></span><span class="temp"></span></div>' +
            '<button class="power" type="button"></button>';
          card.querySelector('.name').textContent = device.name || device.id;
          card.querySelector('.meta').textContent = (device.ip || '') + ' - ' + (device.online ? 'online' : 'offline');
          card.querySelector('.watts').textContent = Math.round(Number(device.watts || 0)) + ' W';
          card.querySelector('.temp').textContent = (Number(device.temperature || 0)).toFixed(1) + ' C';
          var button = card.querySelector('.power');
          button.className = 'power ' + (enabled ? 'on' : 'off');
          button.disabled = !device.online || isBusy;
          button.textContent = isBusy ? 'Sending' : (enabled ? 'Turn off' : 'Turn on');
          button.onclick = function () { toggleDevice(device); };
          grid.appendChild(card);
        });
      }

      function fetchWithTimeout(url, options, timeoutMs) {
        var controller = new AbortController();
        var timer = window.setTimeout(function () { controller.abort(); }, timeoutMs || 12000);
        return fetch(url, Object.assign({}, options || {}, { signal: controller.signal }))
          .finally(function () { window.clearTimeout(timer); });
      }

      function loadDevices() {
        setStatus('Loading devices');
        return fetchWithTimeout(hubUrl + '/api/shelly/devices', null, 15000)
          .then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
          .then(function (result) {
            if (!result.response.ok) throw new Error(result.data.error || 'Hub API error');
            devices = (result.data.devices || []).filter(isSwitchDevice);
            var onlineCount = devices.filter(function (device) { return device.online; }).length;
            setStatus(onlineCount ? onlineCount + ' devices online' : 'No online devices');
            render();
          })
          .catch(function (error) {
            setStatus(error.name === 'AbortError' ? 'Hub did not answer in time' : (error.message || 'Hub is not reachable'));
          });
      }

      function toggleDevice(device) {
        if (!device || !device.id || busyId) return;
        var nextEnabled = !device.enabled;
        busyId = device.id;
        devices = devices.map(function (item) {
          return item.id === device.id ? Object.assign({}, item, { enabled: nextEnabled, watts: nextEnabled ? Math.max(1, Number(item.watts || 1)) : 0 }) : item;
        });
        render();
        fetchWithTimeout(hubUrl + '/api/shelly/devices/' + encodeURIComponent(device.id) + '/switch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: nextEnabled })
        }, 20000)
          .then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
          .then(function (result) {
            if (!result.response.ok) throw new Error(result.data.error || 'Command failed');
            devices = devices.map(function (item) { return item.id === device.id ? result.data : item; });
            setStatus((result.data.name || result.data.id) + ': ' + (result.data.enabled ? 'On' : 'Off'));
            render();
          })
          .catch(function (error) {
            setStatus(error.message || 'Command failed');
            loadDevices();
          })
          .finally(function () {
            busyId = '';
            render();
          });
      }

      refresh.onclick = loadDevices;
      loadDevices();
      window.setInterval(loadDevices, 5000);
    })();
  </script>
</body>
</html>`
}
