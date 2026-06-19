import { getSupabaseServer, isSupabaseServerConfigured } from './supabaseServer.js'

export const homeId = process.env.AIX_HOME_ID || 'aix-home-main'

export function isCloudConfigured() {
  return isSupabaseServerConfigured()
}

export function isCloudHubEnabled() {
  const value = String(process.env.AIX_CLOUD_HUB || process.env.AIX_CLOUD_PUBLISHER || '').trim().toLowerCase()
  return isCloudConfigured() && ['1', 'true', 'yes', 'on'].includes(value)
}

export async function publishShellyStates(devices = []) {
  if (!isCloudHubEnabled() || !Array.isArray(devices) || !devices.length) return
  const client = getSupabaseServer()
  const now = new Date().toISOString()
  const deviceRows = devices.filter((device) => device?.id).map((device) => ({
    home_id: homeId,
    device_id: device.id,
    kind: device.deviceType || 'plug',
    name: device.name || device.id,
    metadata: {
      baseId: device.baseId,
      channelId: device.channelId,
      channelName: device.channelName,
      ip: device.ip,
      modelName: device.modelName,
      type: 'shelly',
    },
    updated_at: now,
  }))
  const stateRows = devices.filter((device) => device?.id).map((device) => ({
    home_id: homeId,
    device_id: device.id,
    state: device,
    online: device.online !== false,
    updated_at: device.updatedAt || now,
  }))
  const stableStateRows = await ignoreBriefOfflineShellyFrames(client, stateRows)
  await Promise.all([
    client.from('smart_home_devices').upsert(deviceRows, { onConflict: 'home_id,device_id' }),
    stableStateRows.length
      ? client.from('smart_home_device_states').upsert(stableStateRows, { onConflict: 'home_id,device_id' })
      : Promise.resolve({ error: null }),
  ])
}

export async function publishThermostatGateways(gateways = []) {
  if (!isCloudHubEnabled() || !Array.isArray(gateways) || !gateways.length) return
  const client = getSupabaseServer()
  const now = new Date().toISOString()
  const thermostats = gateways.flatMap((gateway) => (
    (gateway.thermostats || []).map((thermostat) => {
      const id = `thermostat-${gateway.id}-${thermostat.id}`
      const state = {
        ...thermostat,
        gatewayId: gateway.id,
        id,
        thermostatId: thermostat.id,
        kind: 'thermostat',
        online: gateway.online && thermostat.online !== false,
        updatedAt: thermostat.updatedAt || gateway.updatedAt || now,
      }
      return {
        device: {
          home_id: homeId,
          device_id: id,
          kind: 'thermostat',
          name: thermostat.name || `Thermostat ${thermostat.id}`,
          metadata: {
            gatewayId: gateway.id,
            gatewayIp: gateway.ip,
            thermostatId: thermostat.id,
            type: 'thermostat',
          },
          updated_at: now,
        },
        state: {
          home_id: homeId,
          device_id: id,
          state,
          online: state.online,
          updated_at: state.updatedAt,
        },
      }
    })
  ))
  if (!thermostats.length) return
  await Promise.all([
    client.from('smart_home_devices').upsert(thermostats.map((row) => row.device), { onConflict: 'home_id,device_id' }),
    client.from('smart_home_device_states').upsert(thermostats.map((row) => row.state), { onConflict: 'home_id,device_id' }),
  ])
}

export async function fetchCloudBootstrap() {
  if (!isCloudConfigured()) {
    return { configured: false, devices: [], appState: {} }
  }
  const client = getSupabaseServer()
  const [{ data: states, error: statesError }, { data: appStateRows, error: stateError }] = await Promise.all([
    client.from('smart_home_device_states').select('device_id,state,updated_at').eq('home_id', homeId),
    client.from('smart_home_app_state').select('key,value,updated_at').eq('home_id', homeId),
  ])
  if (statesError) throw statesError
  if (stateError) throw stateError
  return {
    configured: true,
    devices: (states || []).map((row) => row.state).filter(Boolean),
    appState: Object.fromEntries((appStateRows || []).map((row) => [row.key, row.value])),
    homeId,
  }
}

export async function upsertCloudAppState(key, value) {
  if (!isCloudConfigured() || !key) return
  const client = getSupabaseServer()
  const { error } = await client.from('smart_home_app_state').upsert({
    home_id: homeId,
    key,
    value: value && typeof value === 'object' ? value : { value },
    updated_at: new Date().toISOString(),
  }, { onConflict: 'home_id,key' })
  if (error) throw error
}

export function startCommandWorker({ setShellyPower, setThermostatTarget }) {
  if (!isCloudHubEnabled()) return () => {}
  let running = false
  const runOnce = async () => {
    if (running) return
    running = true
    try {
      await processPendingCommands({ setShellyPower, setThermostatTarget })
    } catch (error) {
      console.warn(`Cloud command worker failed: ${error.message}`)
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => {
    runOnce()
  }, Number(process.env.CLOUD_COMMAND_POLL_MS || 500))
  runOnce()
  return () => clearInterval(timer)
}

async function ignoreBriefOfflineShellyFrames(client, stateRows = []) {
  const offlineRows = stateRows.filter((row) => row?.state?.online === false)
  if (!offlineRows.length) return stateRows

  const { data: existingRows, error } = await client
    .from('smart_home_device_states')
    .select('device_id,state,updated_at')
    .eq('home_id', homeId)
    .in('device_id', offlineRows.map((row) => row.device_id))
  if (error) return stateRows

  const existingById = new Map((existingRows || []).map((row) => [row.device_id, row]))
  const freshOnlineWindowMs = Number(process.env.CLOUD_OFFLINE_DEBOUNCE_MS || 60000)
  const nowMs = Date.now()

  return stateRows.flatMap((row) => {
    if (row?.state?.online !== false) return [row]
    const existing = existingById.get(row.device_id)
    const existingTime = Date.parse(existing?.updated_at || existing?.state?.updatedAt || '')
    const wasFreshlyOnline = existing?.state?.online !== false &&
      Number.isFinite(existingTime) &&
      nowMs - existingTime < freshOnlineWindowMs

    if (wasFreshlyOnline) return []

    return [{
      ...row,
      state: {
        ...row.state,
        enabled: existing?.state?.enabled ?? row.state.enabled,
      },
    }]
  })
}

async function processPendingCommands(handlers) {
  const client = getSupabaseServer()
  const staleProcessingBefore = new Date(Date.now() - Number(process.env.CLOUD_COMMAND_STALE_MS || 20000)).toISOString()
  await client
    .from('smart_home_commands')
    .update({ status: 'pending', claimed_at: null, error: null })
    .eq('home_id', homeId)
    .eq('status', 'processing')
    .lt('claimed_at', staleProcessingBefore)

  const { data: commands, error } = await client
    .from('smart_home_commands')
    .select('*')
    .eq('home_id', homeId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(50)
  if (error) throw error
  const latestByTarget = new Map()
  ;(commands || []).forEach((command) => {
    latestByTarget.set(`${command.command_type}:${command.target_id}`, command.id)
  })
  for (const command of commands || []) {
    if (latestByTarget.get(`${command.command_type}:${command.target_id}`) !== command.id) {
      await client.from('smart_home_commands').update({
        completed_at: new Date().toISOString(),
        result: { skipped: true, reason: 'superseded by newer command' },
        status: 'done',
      }).eq('id', command.id).eq('status', 'pending')
      continue
    }
    await processCommand(command, handlers)
  }
}

async function processCommand(command, handlers) {
  const client = getSupabaseServer()
  const now = new Date().toISOString()
  const { data: claimed, error: claimError } = await client
    .from('smart_home_commands')
    .update({ status: 'processing', claimed_at: now })
    .eq('id', command.id)
    .eq('status', 'pending')
    .select('id')
    .single()
  if (claimError || !claimed) return

  try {
    let result = null
    if (command.command_type === 'switch.set') {
      result = await handlers.setShellyPower(command.target_id, Boolean(command.payload?.on))
    } else if (command.command_type === 'thermostat.target.set') {
      result = await handlers.setThermostatTarget(
        command.payload?.gatewayId,
        command.payload?.thermostatId,
        Number(command.payload?.targetC),
      )
    } else {
      throw new Error(`Unknown command type: ${command.command_type}`)
    }
    await client.from('smart_home_commands').update({
      completed_at: new Date().toISOString(),
      result: result || {},
      status: 'done',
    }).eq('id', command.id)
  } catch (error) {
    await client.from('smart_home_commands').update({
      completed_at: new Date().toISOString(),
      error: error.message || 'Command failed',
      status: 'error',
    }).eq('id', command.id)
  }
}
