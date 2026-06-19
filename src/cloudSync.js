import { isSupabaseConfigured, supabase } from './supabaseClient.js'
import { currentProfileHomeId, readStoredProfile } from './simpleAuth.js'

export const cloudHomeId = import.meta.env.VITE_AIX_HOME_ID || 'aix-home-main'

function activeCloudHomeId() {
  return currentProfileHomeId() || cloudHomeId
}

function activeSessionToken() {
  return readStoredProfile()?.sessionToken || ''
}

export const cloudSyncedStorageKeys = new Set([
  'aix-home-device-names',
  'aix-home-device-bindings',
  'aix-home-device-images',
  'aix-home-device-placements',
  'aix-home-deleted-devices',
  'aix-home-device-locks',
  'aix-home-thermostat-modes',
  'aix-home-room-learning',
  'aix-home-device-rooms',
  'aix-home-device-room-assignments',
  'aix-home-device-room-expanded',
  'aix-home-hidden-device-ids',
  'aix-home-room-control-state',
  'aix-home-room-temperature-history',
  'aix-home-weather-cache',
  'aix-home-energy-overview-cache',
  'aix-home-stats-data-cache',
  'aix-home-hidden-widgets',
  'aix-home-widget-layout-v32',
])

export function canUseCloud() {
  return isSupabaseConfigured && supabase
}

export async function fetchCloudBootstrap() {
  if (!canUseCloud()) return { devices: [], appState: {} }
  const sessionToken = activeSessionToken()
  if (sessionToken) {
    const { data, error } = await supabase.rpc('smart_home_profile_bootstrap', {
      input_session_token: sessionToken,
    })
    if (error) throw error
    return {
      appState: data?.appState || data?.app_state || {},
      devices: Array.isArray(data?.devices) ? data.devices : [],
      homeId: data?.homeId || data?.home_id || activeCloudHomeId(),
    }
  }
  const homeId = activeCloudHomeId()
  const [{ data: states, error: statesError }, { data: appStateRows, error: appStateError }] = await Promise.all([
    supabase
      .from('smart_home_device_states')
      .select('device_id,state,updated_at')
      .eq('home_id', homeId),
    supabase
      .from('smart_home_app_state')
      .select('key,value,updated_at')
      .eq('home_id', homeId),
  ])
  if (statesError) throw statesError
  if (appStateError) throw appStateError
  return {
    appState: Object.fromEntries((appStateRows || []).map((row) => [row.key, row.value])),
    devices: (states || []).map((row) => row.state).filter(Boolean),
  }
}

export function splitCloudDevices(devices = []) {
  const shelly = []
  const gatewaysById = new Map()
  devices.forEach((device) => {
    if (!device?.id) return
    if (device.kind !== 'thermostat') {
      shelly.push(device)
      return
    }
    const gatewayId = device.gatewayId || 'cloud-gateway'
    const thermostatId = extractCloudThermostatId(device, gatewayId)
    const gateway = gatewaysById.get(gatewayId) || {
      id: gatewayId,
      name: 'Shelly BLU Gateway',
      online: true,
      thermostats: [],
      updatedAt: device.updatedAt,
    }
    gateway.thermostats.push({
      ...device,
      id: thermostatId,
      thermostatId,
      gatewayId,
    })
    gatewaysById.set(gatewayId, gateway)
  })
  return { gateways: [...gatewaysById.values()], shelly }
}

function extractCloudThermostatId(device, gatewayId) {
  if (device?.thermostatId) return String(device.thermostatId)
  const id = String(device?.id || '')
  const prefix = `thermostat-${gatewayId}-`
  if (id.startsWith(prefix)) return id.slice(prefix.length)
  return id.replace(/^thermostat-/, '')
}

export function subscribeCloudDevices(onDevices, onAppState) {
  if (!canUseCloud()) return () => {}
  let stopped = false
  let lastDevicesSignature = ''
  let lastAppStateSignature = ''
  const poll = async () => {
    try {
      const { devices, appState } = await fetchCloudBootstrap()
      if (stopped) return
      const devicesSignature = JSON.stringify(devices || [])
      if (devicesSignature !== lastDevicesSignature) {
        lastDevicesSignature = devicesSignature
        if (Array.isArray(devices) && devices.length) onDevices?.(devices)
      }
      const appStateSignature = JSON.stringify(appState || {})
      if (appStateSignature !== lastAppStateSignature) {
        lastAppStateSignature = appStateSignature
        Object.entries(appState || {}).forEach(([key, value]) => onAppState?.(key, value))
      }
    } catch {
      // Cloud polling is best-effort; local hub polling keeps the home screen alive.
    }
  }
  poll()
  const timer = window.setInterval(poll, 1800)
  return () => {
    stopped = true
    window.clearInterval(timer)
  }
}

export async function syncCloudAppState(key, value) {
  if (!canUseCloud() || !cloudSyncedStorageKeys.has(key)) return
  const sessionToken = activeSessionToken()
  if (sessionToken) {
    await supabase.rpc('smart_home_upsert_app_state', {
      input_session_token: sessionToken,
      input_key: key,
      input_value: value,
    })
    return
  }
  await supabase.from('smart_home_app_state').upsert({
    home_id: activeCloudHomeId(),
    key,
    value,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'home_id,key' })
}

export async function queueShellyPowerCommand(device, enabled) {
  if (!canUseCloud() || !device?.shellyId) return null
  const sessionToken = activeSessionToken()
  if (sessionToken) {
    const { data, error } = await supabase.rpc('smart_home_queue_command', {
      input_session_token: sessionToken,
      input_command_type: 'switch.set',
      input_target_id: device.shellyId,
      input_payload: { on: Boolean(enabled), sourceDeviceId: device.id },
    })
    if (error) throw error
    return { id: data }
  }
  const { data, error } = await supabase.from('smart_home_commands').insert({
    home_id: activeCloudHomeId(),
    command_type: 'switch.set',
    target_id: device.shellyId,
    payload: { on: Boolean(enabled), sourceDeviceId: device.id },
    status: 'pending',
  }).select('id').single()
  if (error) throw error
  return data
}

export async function queueThermostatTargetCommand(gatewayId, thermostatId, targetC) {
  if (!canUseCloud()) return null
  const sessionToken = activeSessionToken()
  if (sessionToken) {
    const targetId = `thermostat-${gatewayId}-${thermostatId}`
    const { data, error } = await supabase.rpc('smart_home_queue_command', {
      input_session_token: sessionToken,
      input_command_type: 'thermostat.target.set',
      input_target_id: targetId,
      input_payload: { gatewayId, thermostatId, targetC },
    })
    if (error) throw error
    return { id: data }
  }
  const { data, error } = await supabase.from('smart_home_commands').insert({
    home_id: activeCloudHomeId(),
    command_type: 'thermostat.target.set',
    target_id: `thermostat-${gatewayId}-${thermostatId}`,
    payload: { gatewayId, thermostatId, targetC },
    status: 'pending',
  }).select('id').single()
  if (error) throw error
  return data
}
