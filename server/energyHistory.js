import fs from 'fs/promises'
import path from 'path'

const dataDir = path.join(process.cwd(), 'server', 'data')
const historyFile = path.join(dataDir, 'energy-history.json')
const retentionMs = 30 * 24 * 60 * 60 * 1000
const minSampleIntervalMs = 9000

const ranges = {
  hour: { durationMs: 60 * 60 * 1000, buckets: 12 },
  day: { durationMs: 24 * 60 * 60 * 1000, buckets: 24 },
  week: { durationMs: 7 * 24 * 60 * 60 * 1000, buckets: 7 },
  month: { durationMs: 30 * 24 * 60 * 60 * 1000, buckets: 30 },
}

let loaded = false
let history = []
let writeQueue = Promise.resolve()
let pollTimer = null

export async function recordEnergieSamples(devices = [], options = {}) {
  await ensureLoaded()
  const now = Date.now()
  const cutoff = now - retentionMs
  history = history.filter((sample) => timestampMs(sample.timestamp) >= cutoff)

  let changed = false

  for (const device of devices) {
    if (!device?.id) continue
    const previous = findLastSample(device.id)
    const nextTime = timestampMs(device.updatedAt) || now
    if (!options.force && previous && nextTime - timestampMs(previous.timestamp) < minSampleIntervalMs) continue

    history.push({
      deviceId: String(device.id),
      timestamp: new Date(nextTime).toISOString(),
      watts: cleanNumber(device.online ? device.watts : 0),
      voltage: cleanNumber(device.online ? device.voltage : 0),
      current: cleanNumber(device.online ? device.current : 0),
      totalWh: cleanNumber(device.online ? device.totalWh : 0),
      temperature: cleanNumber(device.online ? device.temperature : 0),
      enabled: Boolean(device.enabled),
      online: Boolean(device.online),
    })
    changed = true
  }

  if (changed) {
    history.sort((a, b) => timestampMs(a.timestamp) - timestampMs(b.timestamp))
    await queueWrite()
  }

  return changed
}

export async function getEnergieHistory(options = {}, configuredGeraete = []) {
  await ensureLoaded()
  const range = ranges[options.range] ? options.range : 'day'
  const metric = normalizeMetric(options.metric)
  const deviceId = options.deviceId || 'all'
  const rangeConfig = ranges[range]
  const end = Date.now()
  const start = end - rangeConfig.durationMs
  const samples = history.filter((sample) => {
    const time = timestampMs(sample.timestamp)
    return time >= start && time <= end && (deviceId === 'all' || sample.deviceId === deviceId)
  })

  const allRangeSamples = history.filter((sample) => {
    const time = timestampMs(sample.timestamp)
    return time >= start && time <= end
  })

  return {
    range,
    metric,
    deviceId,
    devices: configuredGeraete.map((device) => ({
      id: device.id,
      name: device.name || device.modelName || device.id,
      modelName: device.modelName || device.id,
      hasData: allRangeSamples.some((sample) => sample.deviceId === device.id),
    })),
    summary: summarizeSamples(samples),
    series: buildSeries(samples, rangeConfig, metric, start, end),
    deviceRows: buildDeviceRows(configuredGeraete, allRangeSamples),
    events: buildEvents(samples),
  }
}

export async function getEnergieSummary(configuredGeraete = []) {
  return getEnergieHistory({ range: 'day', deviceId: 'all', metric: 'watts' }, configuredGeraete)
}

export function startEnergieHistoryPolling(readGeraete, intervalMs = 10000) {
  if (pollTimer || typeof readGeraete !== 'function') return

  const poll = async () => {
    try {
      const devices = await readGeraete()
      await recordEnergieSamples(devices)
    } catch (error) {
      console.warn(`Energie history poll failed: ${error.message}`)
    }
  }

  poll()
  pollTimer = setInterval(poll, intervalMs)
}

async function ensureLoaded() {
  if (loaded) return
  await fs.mkdir(dataDir, { recursive: true })
  try {
    const raw = await fs.readFile(historyFile, 'utf8')
    const parsed = JSON.parse(raw)
    history = Array.isArray(parsed.samples) ? parsed.samples.filter(isValidSample) : []
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`Energie history could not be loaded: ${error.message}`)
    }
    history = []
  }
  loaded = true
}

function queueWrite() {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true })
    const tmpFile = `${historyFile}.tmp`
    await fs.writeFile(tmpFile, JSON.stringify({ samples: history }, null, 2), 'utf8')
    await fs.rename(tmpFile, historyFile)
  }).catch((error) => {
    console.warn(`Energie history could not be saved: ${error.message}`)
  })
  return writeQueue
}

function findLastSample(deviceId) {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index].deviceId === deviceId) return history[index]
  }
  return null
}

function buildSeries(samples, rangeConfig, metric, start, end) {
  if (!samples.length) return []
  const step = rangeConfig.durationMs / rangeConfig.buckets

  return Array.from({ length: rangeConfig.buckets }, (_, index) => {
    const bucketStart = start + step * index
    const bucketEnd = index === rangeConfig.buckets - 1 ? end : bucketStart + step
    const bucketSamples = samples.filter((sample) => {
      const time = timestampMs(sample.timestamp)
      return time >= bucketStart && time < bucketEnd
    })

    return {
      label: formatBucketLabel(bucketStart, step),
      timestamp: new Date(bucketStart).toISOString(),
      value: metric === 'energy'
        ? totalEnergieWh(bucketSamples)
        : average(bucketSamples.map((sample) => metricValue(sample, metric)).filter(Number.isFinite)),
    }
  })
}

function buildDeviceRows(configuredGeraete, samples) {
  return configuredGeraete.map((device) => {
    const deviceSamples = samples.filter((sample) => sample.deviceId === device.id)
    const last = deviceSamples[deviceSamples.length - 1]
    const watts = deviceSamples.map((sample) => sample.watts).filter(Number.isFinite)

    return {
      deviceId: device.id,
      name: device.name || device.modelName || device.id,
      modelName: device.modelName || device.id,
      hasData: deviceSamples.length > 0,
      online: Boolean(last?.online),
      enabled: Boolean(last?.enabled),
      currentWatts: cleanNumber(last?.watts),
      totalWh: totalEnergieWh(deviceSamples),
      averageWatts: average(watts),
      maxWatts: watts.length ? Math.max(...watts) : 0,
      lastUpdated: last?.timestamp || null,
    }
  })
}

function summarizeSamples(samples) {
  if (!samples.length) {
    return {
      hasData: false,
      samples: 0,
      totalWh: 0,
      averageWatts: 0,
      maxWatts: 0,
      peakAt: null,
      onlinePercent: 0,
      lastUpdated: null,
    }
  }

  const watts = samples.map((sample) => sample.watts).filter(Number.isFinite)
  const peak = samples.reduce((best, sample) => (sample.watts > (best?.watts ?? -1) ? sample : best), null)

  return {
    hasData: true,
    samples: samples.length,
    totalWh: totalEnergieWh(samples),
    averageWatts: average(watts),
    maxWatts: peak?.watts || 0,
    peakAt: peak?.timestamp || null,
    onlinePercent: Math.round((samples.filter((sample) => sample.online).length / samples.length) * 100),
    lastUpdated: samples[samples.length - 1]?.timestamp || null,
  }
}

function buildEvents(samples) {
  const events = []
  const byDevice = groupByDevice(samples)

  for (const [deviceId, deviceSamples] of byDevice.entries()) {
    const sorted = [...deviceSamples].sort((a, b) => timestampMs(a.timestamp) - timestampMs(b.timestamp))
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1]
      const current = sorted[index]
      if (previous.enabled !== current.enabled) {
        events.push({
          type: current.enabled ? 'switch_on' : 'switch_off',
          deviceId,
          title: current.enabled ? 'Einschalten' : 'Ausschalten',
          detail: `${Math.round(current.watts)} W`,
          timestamp: current.timestamp,
        })
      }
      if (previous.online !== current.online) {
        events.push({
          type: current.online ? 'online' : 'offline',
          deviceId,
          title: current.online ? 'Geraet online' : 'Geraet offline',
          detail: current.online ? 'Shelly antwortet' : 'Keine Verbindung',
          timestamp: current.timestamp,
        })
      }
    }
  }

  const peakSamples = [...samples]
    .filter((sample) => sample.online && sample.watts > 0)
    .sort((a, b) => b.watts - a.watts)
    .slice(0, 5)

  peakSamples.forEach((sample) => {
    events.push({
      type: 'peak',
      deviceId: sample.deviceId,
      title: 'Lastspitze',
      detail: `${Math.round(sample.watts)} W`,
      timestamp: sample.timestamp,
    })
  })

  return events
    .sort((a, b) => timestampMs(b.timestamp) - timestampMs(a.timestamp))
    .slice(0, 10)
}

function totalEnergieWh(samples) {
  let total = 0
  for (const deviceSamples of groupByDevice(samples).values()) {
    const sorted = [...deviceSamples]
      .filter((sample) => Number.isFinite(sample.totalWh) && sample.totalWh > 0)
      .sort((a, b) => timestampMs(a.timestamp) - timestampMs(b.timestamp))
    if (sorted.length < 2) continue
    const delta = sorted[sorted.length - 1].totalWh - sorted[0].totalWh
    if (delta > 0) total += delta
  }
  return total
}

function groupByDevice(samples) {
  return samples.reduce((map, sample) => {
    if (!map.has(sample.deviceId)) map.set(sample.deviceId, [])
    map.get(sample.deviceId).push(sample)
    return map
  }, new Map())
}

function normalizeMetric(metric) {
  return ['watts', 'energy', 'voltage', 'temperature'].includes(metric) ? metric : 'watts'
}

function metricValue(sample, metric) {
  if (metric === 'voltage') return sample.voltage
  if (metric === 'temperature') return sample.temperature
  return sample.watts
}

function average(values) {
  if (!values.length) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function cleanNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function timestampMs(value) {
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : 0
}

function formatBucketLabel(timestamp, step) {
  const date = new Date(timestamp)
  if (step >= 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  }
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

function isValidSample(sample) {
  return Boolean(sample?.deviceId && sample.timestamp && Number.isFinite(timestampMs(sample.timestamp)))
}
