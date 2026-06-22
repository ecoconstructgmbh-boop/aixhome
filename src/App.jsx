import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import {
  cloudSyncedStorageKeys,
  fetchCloudBootstrap,
  queueShellyPowerCommand,
  queueThermostatTargetCommand,
  splitCloudDevices,
  subscribeCloudDevices,
  syncCloudAppState,
} from './cloudSync.js'
import {
  approveKioskPairingCode,
  checkKioskPairingCode,
  clearGooglePairingIntent,
  completeGoogleLogin,
  createKioskPairingCode,
  getKioskDeviceId,
  loginProfile,
  readGoogleAccount,
  readGooglePairingIntent,
  logoutProfile,
  readStoredProfile,
  startGoogleLogin,
  subscribeProfileAuth,
} from './simpleAuth.js'

const defaultModelUrl = '/models/full2-building/full.fbx'
const defaultModelName = 'full.fbx'
const defaultModelMtlUrl = ''
const viewPresets = {
  front: { label: 'Fassade', position: [0, 2.4, 8] },
  top: { label: 'Von oben', position: [0.6, 8.5, 4.2] },
  angle: { label: 'Winkel', position: [7, 5.4, 8] },
}

const applianceProfiles = [
  { match: /stove|\u043f\u043b\u0438\u0442\u0430|\u043f\u0435\u0447\u044c/i, title: 'Elektroherd', watts: 1850, type: 'Kueche' },
  { match: /kettle|\u0447\u0430\u0439\u043d\u0438\u043a/i, title: 'Wasserkocher', watts: 1600, type: 'Kueche' },
  { match: /microwave|\u043c\u0438\u043a\u0440\u043e/i, title: 'Mikrowelle', watts: 900, type: 'Kueche' },
  { match: /fridge|\u0445\u043e\u043b\u043e\u0434/i, title: 'Kuehlschrank', watts: 180, type: 'Kueche' },
  { match: /\btv\b|television|\u0442\u0435\u043b\u0435\u0432\u0438\u0437/i, title: 'TV', watts: 120, type: 'Wohnzimmer' },
  { match: /socket|outlet|\u0440\u043e\u0437\u0435\u0442/i, title: 'Steckdose', watts: 35, type: 'Netz' },
]

const shellyPollMs = 5000
const energyPriceEurPerKwh = 0.37
const deviceNamesStorageKey = 'aix-home-device-names'
const deviceBindingsStorageKey = 'aix-home-device-bindings'
const deviceImagesStorageKey = 'aix-home-device-images'
const devicePlacementsStorageKey = 'aix-home-device-placements'
const deletedGeraeteStorageKey = 'aix-home-deleted-devices'
const deviceLocksStorageKey = 'aix-home-device-locks'
const thermostatHistoryStorageKey = 'aix-home-thermostat-history'
const appScreenStorageKey = 'aix-home-active-screen'
const thermostatModesStorageKey = 'aix-home-thermostat-modes'
const openDeviceDialogStorageKey = 'aix-home-open-device-dialog'
const roomLearningStorageKey = 'aix-home-room-learning'
const deviceRoomsStorageKey = 'aix-home-device-rooms'
const deviceRoomAssignmentsStorageKey = 'aix-home-device-room-assignments'
const deviceRoomExpandedStorageKey = 'aix-home-device-room-expanded'
const hiddenDeviceIdsStorageKey = 'aix-home-hidden-device-ids'
const devicesCacheStorageKey = 'aix-home-devices-cache'
const shellySnapshotStorageKey = 'aix-home-shelly-snapshot'
const thermostatGatewaysCacheStorageKey = 'aix-home-thermostat-gateways-cache'
const weatherCacheStorageKey = 'aix-home-weather-cache'
const energyOverviewCacheStorageKey = 'aix-home-energy-overview-cache'
const statsDataCacheStorageKey = 'aix-home-stats-data-cache'
const appPreferencesStorageKey = 'aix-home-app-preferences'
const roomControlStateStorageKey = 'aix-home-room-control-state'
const roomTemperatureHistoryStorageKey = 'aix-home-room-temperature-history'
const shellyProvisionWifiStorageKey = 'aix-home-shelly-provision-wifi'
const neutralDeviceRoomId = 'neutral-devices'
const forceCloudClient = import.meta.env.VITE_CLOUD_CLIENT === 'true'
const directHubUrl = (import.meta.env.VITE_AIX_HUB_URL || 'http://192.168.212.204:3001').replace(/\/$/, '')
const hubProvisionWifiSsid = import.meta.env.VITE_AIX_HUB_WIFI_SSID || 'AixBox-2'
const hubProvisionWifiPassword = import.meta.env.VITE_AIX_HUB_WIFI_PASSWORD || '21432143'
const defaultShellyHomeWifiSsid = import.meta.env.VITE_AIX_HOME_WIFI_SSID || 'EcoConstruct GmbH'
const shellyCommandTimeoutMs = 8000
const addDeviceTypeOptions = [
  { id: 'plug', label: 'Socket' },
  { id: 'light', label: 'Light' },
  { id: 'thermostat', label: 'Thermostat' },
]
const photoDeviceAssetPath = '/assets/devices/photo'
const deviceImageOptions = {
  light: [
    { id: 'light-bulb', label: 'Bulb', image: `${photoDeviceAssetPath}/bulb-photo.png` },
    { id: 'light-ceiling', label: 'Ceiling light', image: `${photoDeviceAssetPath}/ceiling-light-photo.png` },
    { id: 'light-table-lamp', label: 'Table lamp', image: `${photoDeviceAssetPath}/table-lamp-photo.png` },
    { id: 'light-floor-lamp', label: 'Floor lamp', image: `${photoDeviceAssetPath}/floor-lamp-photo.png` },
    { id: 'light-desk-lamp', label: 'Desk lamp', image: `${photoDeviceAssetPath}/desk-lamp-photo.png` },
    { id: 'light-switch', label: 'Switch', image: `${photoDeviceAssetPath}/switch-photo.png` },
  ],
  plug: [
    { id: 'socket', label: 'Socket', image: `${photoDeviceAssetPath}/socket-photo.png` },
    { id: 'coffee-machine', label: 'Coffee machine', image: `${photoDeviceAssetPath}/coffee-machine-photo.png` },
    { id: 'tv', label: 'TV', image: `${photoDeviceAssetPath}/tv-photo.png` },
    { id: 'computer', label: 'Computer', image: `${photoDeviceAssetPath}/computer-photo.png` },
    { id: 'fridge', label: 'Fridge', image: `${photoDeviceAssetPath}/fridge-photo.png` },
    { id: 'kettle', label: 'Kettle', image: `${photoDeviceAssetPath}/kettle-photo.png` },
    { id: 'washer', label: 'Washing machine', image: `${photoDeviceAssetPath}/washing-machine-photo.png` },
    { id: 'router', label: 'Router', image: `${photoDeviceAssetPath}/router-photo.png` },
    { id: 'speaker', label: 'Speaker', image: `${photoDeviceAssetPath}/speaker-photo.png` },
    { id: 'air-conditioner', label: 'Air conditioner', image: `${photoDeviceAssetPath}/air-conditioner-photo.png` },
  ],
  thermostat: [
    { id: 'thermostat', label: 'Thermostat', image: `${photoDeviceAssetPath}/thermostat-round-photo.png` },
    { id: 'wall-round', label: 'Wall thermostat', image: `${photoDeviceAssetPath}/wall-thermostat-photo.png` },
    { id: 'radiator', label: 'Radiator', image: `${photoDeviceAssetPath}/radiator-photo.png` },
    { id: 'panel-heater', label: 'Panel heater', image: `${photoDeviceAssetPath}/panel-heater-photo.png` },
    { id: 'radiator-valve', label: 'Radiator valve', image: `${photoDeviceAssetPath}/radiator-valve-photo.png` },
    { id: 'towel-radiator', label: 'Towel radiator', image: `${photoDeviceAssetPath}/towel-radiator-photo.png` },
  ],
}
const defaultDeviceBindings = {
  socket002: '192.168.212.183',
  socket: '192.168.212.64',
  socket007: '',
}
const lockedDeviceBindingIds = Object.keys(defaultDeviceBindings)
const pinnedModelSocketIds = Object.keys(defaultDeviceBindings)
const reservedDeviceBindings = Object.entries(defaultDeviceBindings)
  .filter(([, ip]) => ip)
  .reduce((map, [id, ip]) => ({ ...map, [normalizeKey(ip)]: id }), {})
const noopLoadingState = () => {}
const deviceRoomImageOptions = [
  { id: 'bedroom', label: 'Bedroom', image: '/assets/rooms/bedroom.png' },
  { id: 'kitchen', label: 'Kitchen', image: '/assets/rooms/kitchen.png' },
  { id: 'bathroom', label: 'Bathroom', image: '/assets/rooms/bathroom.png' },
  { id: 'kids', label: 'Kids room', image: '/assets/rooms/kids-room.png' },
  { id: 'toilet', label: 'Toilet', image: '/assets/rooms/toilet.png' },
  { id: 'living', label: 'Living room', image: '/assets/rooms/living-room.png' },
  { id: 'office', label: 'Office', image: '/assets/rooms/office.png' },
  { id: 'basement', label: 'Basement', image: '/assets/rooms/basement.png' },
  { id: 'garage', label: 'Garage', image: '/assets/rooms/garage.png' },
]

function App() {
  const [authProfile, setAuthProfile] = useState(() => readStoredProfile())
  const cloudClient = useMemo(() => isCloudClientOrigin(), [])
  const storedAppPreferences = useMemo(() => readStoredAppPreferences(), [])
  const [modelFile, setModelFile] = useState(null)
  const [modelUrl, setModelUrl] = useState(defaultModelUrl)
  const [loadingState, setLoadingState] = useState('Oeffne full.fbx')
  const [devices, setGeraete] = useState(() => (cloudClient ? [] : readStoredArray(devicesCacheStorageKey)))
  const [selectedDeviceId, setSelectedDeviceId] = useState('')
  const storedOpenDeviceDialog = useMemo(() => readStoredOpenDeviceDialog(), [])
  const [selectedThermostatId, setSelectedThermostatId] = useState(() => (
    storedOpenDeviceDialog.type === 'thermostat' ? storedOpenDeviceDialog.id : ''
  ))
  const [selectedPlugId, setSelectedPlugId] = useState(() => (
    storedOpenDeviceDialog.type === 'plug' ? storedOpenDeviceDialog.id : ''
  ))
  const [autoRotate, setAutoRotate] = useState(() => storedAppPreferences.autoRotate)
  const [wireframe, setWireframe] = useState(() => storedAppPreferences.wireframe)
  const [grid, setGrid] = useState(() => storedAppPreferences.grid)
  const [resetToken, setResetToken] = useState(0)
  const [view, setView] = useState(() => storedAppPreferences.view)
  const [panelOpen, setPanelOpen] = useState(() => storedAppPreferences.panelOpen)
  const [shellyStatus, setShellyStatus] = useState('Verbinde Shelly')
  const [detailMode, setDetailMode] = useState(false)
  const [appScreen, setAppScreen] = useState(() => readStoredAppScreen())
  const [pendingKioskShortcut, setPendingKioskShortcut] = useState('')
  const [energyOverview, setEnergieOverview] = useState(() => readStoredNullableObject(energyOverviewCacheStorageKey))
  const [statsModalOpen, setStatsModalOpen] = useState(false)
  const [statsRange, setStatsRange] = useState(() => storedAppPreferences.statsRange)
  const [statsDeviceId, setStatsDeviceId] = useState(() => storedAppPreferences.statsDeviceId)
  const [statsMetric, setStatsMetric] = useState(() => storedAppPreferences.statsMetric)
  const [statsData, setStatsData] = useState(() => readStoredNullableObject(statsDataCacheStorageKey))
  const [statsLoading, setStatsLoading] = useState(false)
  const [deviceNames, setDeviceNames] = useState(() => readStoredDeviceNames())
  const [deviceBindings, setDeviceBindings] = useState(() => readStoredDeviceBindings())
  const [deviceImages, setDeviceImages] = useState(() => readStoredObject(deviceImagesStorageKey))
  const [devicePlacements, setDevicePlacements] = useState(() => readStoredDevicePlacements())
  const [deviceLocks, setDeviceLocks] = useState(() => readStoredObject(deviceLocksStorageKey))
  const [deletedDeviceIds, setDeletedDeviceIds] = useState(() => readStoredDeletedGeraete())
  const [placementDeviceId, setPlacementDeviceId] = useState('')
  const [lastShellyGeraete, setLastShellyGeraete] = useState(() => (cloudClient ? [] : readStoredArray(shellySnapshotStorageKey)))
  const [thermostatGateways, setThermostatGateways] = useState(() => (cloudClient ? [] : readStoredArray(thermostatGatewaysCacheStorageKey)))
  const [shellyLoaded, setShellyLoaded] = useState(false)
  const [thermostatLoaded, setThermostatLoaded] = useState(false)
  const [weather, setWetter] = useState(() => readStoredWeather())
  const [pendingGooglePairing, setPendingGooglePairing] = useState(null)
  const [authFlowError, setAuthFlowError] = useState('')
  const [authBootstrapping, setAuthBootstrapping] = useState(() => {
    if (typeof window === 'undefined') return false
    return Boolean(window.location.hash?.includes('access_token='))
  })
  const kioskScreensaverEnabled = useMemo(() => isLinuxKioskScreen(), [])
  const [pairingCodeFromUrl, setPairingCodeFromUrl] = useState(() => {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('pair') || ''
  })
  const [googleConnectFromUrl, setGoogleConnectFromUrl] = useState(() => {
    if (typeof window === 'undefined') return false
    const params = new URLSearchParams(window.location.search)
    return params.get('connect') === '1'
  })
  const [thermostatStatus, setThermostatStatus] = useState('Gateway noch nicht geprueft')
  const pendingThermostatTargetsRef = useRef({})
  const pendingShellyCommandsRef = useRef({})
  const pendingShellyTimersRef = useRef({})
  const cloudHydratedRef = useRef(false)

  useEffect(() => {
    if (authProfile?.homeId) return undefined
    let cancelled = false
    completeGoogleLogin()
      .then((profile) => {
        if (!cancelled && profile?.homeId) {
          setAuthFlowError('')
          setAuthProfile(profile)
          const intent = readGooglePairingIntent()
          const intentCode = String(intent?.code || '').replace(/\D/g, '').slice(0, 6)
          if (!pairingCodeFromUrl && intentCode) {
            setPendingGooglePairing({ code: intentCode })
          } else {
            clearGooglePairingIntent()
            clearAuthFlowUrlParams()
            setGoogleConnectFromUrl(false)
          }
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setAuthFlowError(error?.message || 'Google sign-in could not be completed.')
        }
      })
      .finally(() => {
        if (!cancelled) setAuthBootstrapping(false)
      })
    return () => {
      cancelled = true
    }
  }, [authProfile?.homeId])

  useEffect(() => {
    if (!authProfile?.homeId || pairingCodeFromUrl || pendingGooglePairing) return
    if (!googleConnectFromUrl && !authBootstrapping) return
    clearGooglePairingIntent()
    clearAuthFlowUrlParams()
    setGoogleConnectFromUrl(false)
    setAuthBootstrapping(false)
  }, [authBootstrapping, authProfile?.homeId, googleConnectFromUrl, pairingCodeFromUrl, pendingGooglePairing])

  useEffect(() => {
    if (authProfile?.homeId) return undefined
    return subscribeProfileAuth((profile) => {
      if (profile?.homeId) {
        setAuthProfile(profile)
        const intent = readGooglePairingIntent()
        const intentCode = String(intent?.code || '').replace(/\D/g, '').slice(0, 6)
        if (!pairingCodeFromUrl && intentCode) {
          setPendingGooglePairing({ code: intentCode })
        } else {
          clearGooglePairingIntent()
          clearAuthFlowUrlParams()
          setGoogleConnectFromUrl(false)
        }
      }
    })
  }, [authProfile?.homeId, googleConnectFromUrl, pairingCodeFromUrl])

  useEffect(() => () => {
    Object.values(pendingShellyTimersRef.current).forEach((timer) => window.clearTimeout(timer))
    pendingShellyTimersRef.current = {}
  }, [])

  useEffect(() => {
    if (!modelFile) {
      setModelUrl(defaultModelUrl)
      setLoadingState('Oeffne full.fbx')
      return undefined
    }

    const nextUrl = URL.createObjectURL(modelFile)
    setModelUrl(nextUrl)
    setLoadingState('Modell wird geladen')

    return () => URL.revokeObjectURL(nextUrl)
  }, [modelFile])

  const socketGeraete = useMemo(() => buildSocketDashboardGeraete(devices), [devices])
  const thermostatSceneGeraete = useMemo(() => buildThermostatSceneGeraete(thermostatGateways, deviceNames), [deviceNames, thermostatGateways])
  const devicesWithImages = useMemo(() => applyCustomDeviceImages(devices, deviceImages), [deviceImages, devices])
  const thermostatSceneGeraeteWithImages = useMemo(() => applyCustomDeviceImages(thermostatSceneGeraete, deviceImages), [deviceImages, thermostatSceneGeraete])
  const selectedDevice = devicesWithImages.find((device) => device.id === selectedDeviceId) || devicesWithImages[0]
  const selectedPlug = devicesWithImages.find((device) => device.id === selectedPlugId)
  const visibleDevices = useMemo(() => devices.filter((device) => !isDeletedDevice(device, deletedDeviceIds)), [deletedDeviceIds, devices])
  const sceneGeraete = useMemo(() => applyCustomDeviceImages([...visibleDevices, ...thermostatSceneGeraete], deviceImages), [deviceImages, thermostatSceneGeraete, visibleDevices])
  const socketScreenDevices = useMemo(() => applyCustomDeviceImages([...devices, ...thermostatSceneGeraete], deviceImages), [deviceImages, devices, thermostatSceneGeraete])
  const selectedThermostat = thermostatSceneGeraeteWithImages.find((device) => device.id === selectedThermostatId)
  const primaryThermostat = thermostatGateways.flatMap((gateway) => gateway.thermostats || []).find((item) => (
    item.currentC != null || item.targetC != null
  ))
  const kioskRoomTemp = Number.isFinite(Number(primaryThermostat?.currentC)) ? Number(primaryThermostat.currentC) : 22
  const kioskConnectedDeviceCount = useMemo(
    () => sceneGeraete.filter((device) => device.online !== false).length,
    [sceneGeraete]
  )
  const overviewSeries = energyOverview?.series || []
  const overviewTopConsumers = useMemo(() => buildTopConsumerBars(energyOverview, devices), [devices, energyOverview])

  useEffect(() => {
    writeStoredObject(deviceNamesStorageKey, deviceNames)
  }, [deviceNames])

  useEffect(() => {
    writeStoredObject(deviceBindingsStorageKey, deviceBindings)
  }, [deviceBindings])

  useEffect(() => {
    writeStoredObject(deviceImagesStorageKey, deviceImages)
  }, [deviceImages])

  useEffect(() => {
    writeStoredObject(devicePlacementsStorageKey, devicePlacements)
  }, [devicePlacements])

  useEffect(() => {
    writeStoredObject(deviceLocksStorageKey, deviceLocks)
  }, [deviceLocks])

  useEffect(() => {
    writeStoredObject(appScreenStorageKey, { screen: appScreen })
  }, [appScreen])

  useEffect(() => {
    if (selectedThermostatId) {
      writeStoredOpenDeviceDialog({ type: 'thermostat', id: selectedThermostatId })
    } else if (selectedPlugId) {
      writeStoredOpenDeviceDialog({ type: 'plug', id: selectedPlugId })
    } else {
      writeStoredOpenDeviceDialog(null)
    }
  }, [selectedPlugId, selectedThermostatId])

  useEffect(() => {
    writeStoredArray(deletedGeraeteStorageKey, deletedDeviceIds)
  }, [deletedDeviceIds])

  useEffect(() => {
    writeStoredArray(devicesCacheStorageKey, devices)
  }, [devices])

  useEffect(() => {
    writeStoredArray(shellySnapshotStorageKey, lastShellyGeraete)
  }, [lastShellyGeraete])

  useEffect(() => {
    writeStoredArray(thermostatGatewaysCacheStorageKey, thermostatGateways)
  }, [thermostatGateways])

  useEffect(() => {
    if (!cloudClient || !authProfile?.homeId) return undefined
    cloudHydratedRef.current = false
    let ignore = false
    fetchCloudBootstrap()
      .then(({ appState, devices: cloudDevices }) => {
        if (ignore) return
        if (appState && typeof appState === 'object') {
          window.__aixCloudStorageHydrating = true
          Object.entries(appState).forEach(([key, value]) => {
            if (!cloudSyncedStorageKeys.has(key)) return
            try {
              window.localStorage?.setItem(key, JSON.stringify(value))
            } catch {
              // Local storage can be unavailable in embedded browsers.
            }
          })
          window.__aixCloudStorageHydrating = false
          setDeviceNames(readStoredDeviceNames())
          setDeviceBindings(readStoredDeviceBindings())
          setDeviceImages(readStoredObject(deviceImagesStorageKey))
          setDevicePlacements(readStoredDevicePlacements())
          setDeviceLocks(readStoredObject(deviceLocksStorageKey))
          setDeletedDeviceIds(readStoredDeletedGeraete())
          window.dispatchEvent(new CustomEvent('aix-cloud-app-state', { detail: appState }))
        }
        const { gateways, shelly } = splitCloudDevices(cloudDevices)
        if (shelly.length) mergeShellyGeraete(shelly, { replaceAll: true })
        if (gateways.length) setThermostatGateways(applyPendingThermostatTargets(gateways, pendingThermostatTargetsRef.current))
        cloudHydratedRef.current = true
      })
      .catch(() => {
        window.__aixCloudStorageHydrating = false
      })

    const unsubscribe = subscribeCloudDevices(
      (updatedDevices) => {
        const { gateways, shelly } = splitCloudDevices(updatedDevices)
        if (shelly.length) mergeShellyGeraete(shelly)
        if (gateways.length) {
          setThermostatGateways((current) => mergeCloudThermostatGateways(
            current,
            applyPendingThermostatTargets(gateways, pendingThermostatTargetsRef.current),
          ))
        }
      },
      (key, value) => {
        if (!cloudSyncedStorageKeys.has(key)) return
        window.__aixCloudStorageHydrating = true
        try {
          window.localStorage?.setItem(key, JSON.stringify(value))
        } catch {
          // Local storage can be unavailable in embedded browsers.
        }
        window.__aixCloudStorageHydrating = false
        if (key === deviceNamesStorageKey) setDeviceNames(readStoredDeviceNames())
        if (key === deviceBindingsStorageKey) setDeviceBindings(readStoredDeviceBindings())
        if (key === deviceImagesStorageKey) setDeviceImages(readStoredObject(deviceImagesStorageKey))
        if (key === devicePlacementsStorageKey) setDevicePlacements(readStoredDevicePlacements())
        if (key === deviceLocksStorageKey) setDeviceLocks(readStoredObject(deviceLocksStorageKey))
        if (key === deletedGeraeteStorageKey) setDeletedDeviceIds(readStoredDeletedGeraete())
        window.dispatchEvent(new CustomEvent('aix-cloud-app-state', { detail: { [key]: value } }))
      },
    )
    return () => {
      ignore = true
      window.__aixCloudStorageHydrating = false
      unsubscribe()
    }
  }, [authProfile?.homeId, cloudClient])

  useEffect(() => {
    if (weather?.status === 'ready' || weather?.status === 'stale') {
      writeStoredObject(weatherCacheStorageKey, weather)
    }
  }, [weather])

  useEffect(() => {
    if (energyOverview) writeStoredObject(energyOverviewCacheStorageKey, energyOverview)
  }, [energyOverview])

  useEffect(() => {
    if (statsData) writeStoredObject(statsDataCacheStorageKey, statsData)
  }, [statsData])

  useEffect(() => {
    writeStoredObject(appPreferencesStorageKey, {
      autoRotate,
      grid,
      panelOpen,
      statsDeviceId,
      statsMetric,
      statsRange,
      view,
      wireframe,
    })
  }, [autoRotate, grid, panelOpen, statsDeviceId, statsMetric, statsRange, view, wireframe])

  useEffect(() => {
    if (!devices.length) {
      if (selectedDeviceId) setSelectedDeviceId('')
      return
    }
    if (!devices.some((device) => device.id === selectedDeviceId)) {
      setSelectedDeviceId(devices[0].id)
    }
  }, [devices, selectedDeviceId])

  const refreshShellyGeraete = useCallback(async () => {
    if (cloudClient) {
      setShellyLoaded(true)
      setShellyStatus(lastShellyGeraete.length ? `Cloud devices: ${lastShellyGeraete.length}` : 'Waiting for cloud devices')
      return lastShellyGeraete
    }
    const response = await fetch(apiUrl('/api/shelly/devices'))
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Shelly API error')
    mergeShellyGeraete(data.devices || [], { replaceAll: true })
    const onlineCount = (data.devices || []).filter((device) => device.online).length
    setShellyStatus(onlineCount ? `Shelly online: ${onlineCount}` : 'Shelly offline')
    return data.devices || []
  }, [cloudClient, lastShellyGeraete])

  useEffect(() => {
    let ignore = false
    const refresh = async () => {
      try {
        await refreshShellyGeraete()
      } catch {
        if (!ignore) setShellyStatus('Shelly nicht erreichbar')
      } finally {
        if (!ignore) setShellyLoaded(true)
      }
    }
    refresh()
    const timer = window.setInterval(refresh, shellyPollMs)
    return () => {
      ignore = true
      window.clearInterval(timer)
    }
  }, [refreshShellyGeraete])

  const fetchEnergieOverview = useCallback(async () => {
    if (cloudClient) return
    try {
      const response = await fetch(apiUrl('/api/energy/history?range=day&deviceId=all&metric=watts'))
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Energie history API error')
      setEnergieOverview(data)
    } catch {
      setEnergieOverview((current) => current)
    }
  }, [cloudClient])

  useEffect(() => {
    fetchEnergieOverview()
    const timer = window.setInterval(fetchEnergieOverview, 10000)
    return () => window.clearInterval(timer)
  }, [fetchEnergieOverview])

  const refreshThermostatGateways = useCallback(async () => {
    if (cloudClient) {
      setThermostatLoaded(true)
      setThermostatStatus('Waiting for cloud thermostats')
      return
    }
    try {
      const response = await fetch(apiUrl('/api/thermostats/gateways'))
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Thermostat gateway API error')
      const gateways = applyPendingThermostatTargets(data.gateways || [], pendingThermostatTargetsRef.current)
      const trvCount = gateways.reduce((sum, gateway) => sum + (gateway.thermostats || []).length, 0)
      setThermostatGateways(gateways)
      setThermostatLoaded(true)
      setThermostatStatus(trvCount ? `Thermostate gefunden: ${trvCount}` : 'Gateway online, Thermostat nicht gefunden')
    } catch {
      setThermostatGateways((current) => current.map((gateway) => ({ ...gateway, online: false })))
      setThermostatLoaded(true)
      setThermostatStatus('Gateway antwortet nicht')
    }
  }, [cloudClient])

  useEffect(() => {
    refreshThermostatGateways()
    const timer = window.setInterval(refreshThermostatGateways, 5000)
    return () => window.clearInterval(timer)
  }, [refreshThermostatGateways])

  useEffect(() => {
    let ignore = false

    function loadWetter(lat, lon) {
      const request = cloudClient
        ? fetchDirectWeather(lat, lon)
        : fetch(apiUrl(`/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`))
          .then((response) => response.json().then((data) => {
            if (!response.ok) throw new Error(data.error || 'Wetter API error')
            return data
          }))
      request
        .then((data) => {
          if (ignore) return
          setWetter({ status: 'ready', ...data })
        })
        .catch(() => {
          if (!ignore) {
            setWetter((current) => (
              current?.city || current?.temperature != null
                ? { ...current, status: 'stale' }
                : { status: 'error' }
            ))
          }
        })
    }

    if (!navigator.geolocation) {
      setWetter((current) => (
        current?.city || current?.temperature != null
          ? { ...current, status: 'stale' }
          : { status: 'error' }
      ))
      return undefined
    }

    navigator.geolocation.getCurrentPosition(
      (position) => loadWetter(position.coords.latitude, position.coords.longitude),
      () => loadWetter(51.4556, 7.0116),
      { enableHighAccuracy: false, maximumAge: 15 * 60 * 1000, timeout: 8000 },
    )

    return () => {
      ignore = true
    }
  }, [])

  useEffect(() => {
    if (!statsModalOpen) return undefined
    if (cloudClient) {
      setStatsLoading(false)
      return undefined
    }
    let ignore = false

    async function fetchStats() {
      setStatsLoading(true)
      try {
        const params = new URLSearchParams({
          range: statsRange,
          deviceId: statsDeviceId,
          metric: statsMetric,
        })
        const response = await fetch(apiUrl(`/api/energy/history?${params.toString()}`))
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Energie history API error')
        if (!ignore) setStatsData(data)
      } catch {
        if (!ignore) setStatsData((current) => current)
      } finally {
        if (!ignore) setStatsLoading(false)
      }
    }

    fetchStats()
    const timer = window.setInterval(fetchStats, 10000)
    return () => {
      ignore = true
      window.clearInterval(timer)
    }
  }, [cloudClient, statsDeviceId, statsMetric, statsModalOpen, statsRange])

  const handleGeraeteDetected = useCallback((detectedGeraete) => {
    setGeraete((previous) => {
      if (cloudClient) {
        const previousLive = previous.filter((device) => device.live || device.shellyId || device.kind === 'thermostat')
        const previousIds = new Set(previousLive.map((device) => device.id))
        const detectedOnly = detectedGeraete
          .filter((device) => !previousIds.has(device.id))
          .map((device) => ({
            ...device,
            enabled: false,
          }))
        return [...previousLive, ...detectedOnly]
      }
      const nextGeraete = detectedGeraete.filter((device) => (
        !deletedDeviceIds.includes(device.id) || pinnedModelSocketIds.includes(device.id)
      )).map((device, index) => {
        const existing = previous.find((item) => item.id === device.id || item.sourceName === device.sourceName)
        const savedName = deviceNames[device.id] || deviceNames[device.sourceName]
        return {
          ...device,
          title: existing?.title || savedName || device.title,
          shellyBinding: lockedDeviceBindingIds.includes(device.id)
            ? (defaultDeviceBindings[device.id] || '')
            : (existing?.shellyBinding || deviceBindings[device.id] || ''),
          placementKey: devicePlacements[device.id] || existing?.placementKey || '',
          enabled: existing?.enabled ?? false,
        }
      })
      return applyShellyGeraete(nextGeraete, lastShellyGeraete, { ...defaultDeviceBindings, ...deviceBindings })
    })
  }, [cloudClient, deletedDeviceIds, deviceBindings, deviceNames, devicePlacements, lastShellyGeraete])

  function handleDrop(event) {
    event.preventDefault()
    const file = event.dataTransfer.files?.[0]
    if (file && isSupported(file.name)) {
      setModelFile(file)
    } else {
      setLoadingState('Nur GLB, GLTF, FBX und OBJ werden unterstuetzt')
    }
  }

  function isDeviceLocked(id) {
    return Boolean(deviceLocks[id]?.locked)
  }

  function toggleDeviceLock(id, title = 'device') {
    if (!id) return
    const currentLock = deviceLocks[id]
    if (currentLock?.locked) {
      const pin = window.prompt(`PIN for ${title}`)
      if (pin == null) return
      if (encodeDevicePin(pin) !== currentLock.pin) {
        window.alert('Wrong PIN')
        return
      }
      setDeviceLocks((current) => {
        const next = { ...current }
        delete next[id]
        return next
      })
      return
    }

    const firstPin = window.prompt(`Create PIN for ${title}`)
    if (firstPin == null) return
    const cleanPin = String(firstPin).trim()
    if (!cleanPin) {
      window.alert('PIN cannot be empty')
      return
    }
    const secondPin = window.prompt('Repeat PIN')
    if (secondPin == null) return
    if (cleanPin !== String(secondPin).trim()) {
      window.alert('PINs do not match')
      return
    }
    setDeviceLocks((current) => ({
      ...current,
      [id]: {
        locked: true,
        pin: encodeDevicePin(cleanPin),
      },
    }))
  }

  function alertLockedDevice() {
    window.alert('Device is locked. Unlock it with PIN first.')
  }

  function toggleDevice(id) {
    const device = devices.find((item) => item.id === id)
    setDeviceEnabled(id, !device?.enabled)
  }

  function setDeviceEnabled(id, enabled) {
    if (isDeviceLocked(id)) {
      alertLockedDevice()
      return
    }
    const device = devices.find((item) => item.id === id)
    if (device?.shellyId) {
      setShellyDevicePower(device, Boolean(enabled))
      return
    }

    setGeraete((current) => current.map((item) => (
      item.id === id ? { ...item, enabled: Boolean(enabled) } : item
    )))
  }

  function selectDevice(id) {
    setSelectedThermostatId('')
    setSelectedPlugId('')
    setSelectedDeviceId(id)
    setPanelOpen(true)
    setDetailMode(true)
  }

  function selectThermostat(id) {
    setSelectedPlugId('')
    setSelectedThermostatId(id)
    setPanelOpen(true)
    setDetailMode(false)
  }

  function selectPlugModal(id) {
    setSelectedThermostatId('')
    setSelectedPlugId(id)
  }

  function closeDeviceModal() {
    setSelectedThermostatId('')
    setSelectedPlugId('')
  }

  function showDeviceList() {
    setSelectedThermostatId('')
    setSelectedPlugId('')
    setDetailMode(false)
    setPanelOpen(true)
  }

  function closePanel() {
    setSelectedThermostatId('')
    setDetailMode(false)
    setPanelOpen(false)
  }

  function renameDevice(id, nextTitle) {
    if (isDeviceLocked(id)) {
      alertLockedDevice()
      return
    }
    const cleanTitle = String(nextTitle || '').trim()
    setGeraete((current) => current.map((device) => (
      device.id === id ? { ...device, title: cleanTitle || device.title } : device
    )))
    setDeviceNames((current) => ({
      ...current,
      [id]: cleanTitle,
    }))
  }

  function setDeviceImage(id, image) {
    if (!id || !image) return
    setDeviceImages((current) => ({
      ...current,
      [id]: image,
    }))
  }

  function bindShellyDevice(id, nextIp) {
    const cleanBinding = nextIp.trim()
    setDeviceBindings((current) => ({
      ...current,
      [id]: cleanBinding,
    }))
    setGeraete((current) => {
      const nextGeraete = current.map((device) => {
        if (device.id !== id) return device
        const cleared = {
          ...device,
          shellyBinding: cleanBinding,
          live: false,
          online: undefined,
          shellyId: '',
          shellyName: '',
          ip: '',
          voltage: 0,
          current: 0,
          totalWh: 0,
          temperature: 0,
          raw: undefined,
          updatedAt: undefined,
        }
        return cleared
      })
      return applyShellyGeraete(nextGeraete, lastShellyGeraete, { ...defaultDeviceBindings, [id]: cleanBinding })
    })
  }

  function startDevicePlacement(id) {
    setPlacementDeviceId(id)
    setAppScreen('home')
  }

  function placeDeviceOnObject(deviceId, placement) {
    if (placement?.mode === 'surface') {
      const point = placement.point || {}
      setDevicePlacements((current) => ({
        ...current,
        [deviceId]: {
          mode: 'surface',
          point: {
            x: Number(point.x) || 0,
            y: Number(point.y) || 0,
            z: Number(point.z) || 0,
          },
        },
      }))
      setGeraete((current) => current.map((item) => (
        item.id === deviceId
          ? {
              ...item,
              placementKey: '',
              placementPoint: {
                x: Number(point.x) || 0,
                y: Number(point.y) || 0,
                z: Number(point.z) || 0,
              },
            }
          : item
      )))
      setPlacementDeviceId('')
      return true
    }

    if (placement?.mode === 'point') {
      setDevicePlacements((current) => ({
        ...current,
        [deviceId]: {
          mode: 'point',
          x: clamp(Number(placement.x), 0, 1),
          y: clamp(Number(placement.y), 0, 1),
        },
      }))
      setGeraete((current) => current.map((item) => (
        item.id === deviceId
          ? {
              ...item,
              placementKey: '',
              placementPoint: {
                x: clamp(Number(placement.x), 0, 1),
                y: clamp(Number(placement.y), 0, 1),
              },
            }
          : item
      )))
      setPlacementDeviceId('')
      return true
    }

    const device = devices.find((item) => item.id === deviceId)
    const title = device?.title || 'device'
    const target = placement?.label || placement?.key || '3D object'
    const confirmed = window.confirm(`Marker hinzufuegen "${title}" ueber Objekt "${target}"?`)
    if (!confirmed) return false

    const placementKey = placement?.key || ''
    setDevicePlacements((current) => ({
      ...current,
      [deviceId]: placementKey,
    }))
    setGeraete((current) => current.map((item) => (
      item.id === deviceId ? { ...item, placementKey } : item
    )))
    setDeletedDeviceIds((current) => current.filter((id) => id !== deviceId))
    setPlacementDeviceId('')
    return true
  }

  function updateSurfacePlacementHeight(deviceId, y, bounds = {}) {
    const minY = Number.isFinite(Number(bounds.minY)) ? Number(bounds.minY) : -Infinity
    const maxY = Number.isFinite(Number(bounds.maxY)) ? Number(bounds.maxY) : Infinity
    const nextY = clamp(Number(y), minY, maxY)
    setDevicePlacements((current) => {
      const placement = current[deviceId]
      if (placement?.mode !== 'surface' || !placement.point) return current
      return {
        ...current,
        [deviceId]: {
          ...placement,
          point: {
            ...placement.point,
            y: nextY,
          },
        },
      }
    })
    setGeraete((current) => current.map((item) => (
      item.id === deviceId && item.placementPoint
        ? {
            ...item,
            placementPoint: {
              ...item.placementPoint,
              y: nextY,
            },
          }
        : item
    )))
  }

  function updateSurfacePlacementLabelScale(deviceId, scale) {
    const nextScale = clamp(Number(scale), 0.7, 2.2)
    setDevicePlacements((current) => {
      const placement = current[deviceId]
      if (placement?.mode !== 'surface') return current
      return {
        ...current,
        [deviceId]: {
          ...placement,
          labelScale: nextScale,
        },
      }
    })
  }

  async function deleteDevice(id) {
    if (isDeviceLocked(id)) {
      alertLockedDevice()
      return
    }
    const device = devices.find((item) => item.id === id)
    setGeraete((current) => current.filter((device) => device.id !== id))
    setDeletedDeviceIds((current) => (current.includes(id) ? current : [...current, id]))
    setDevicePlacements((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    if (selectedDeviceId === id) setSelectedDeviceId('')
    if (placementDeviceId === id) setPlacementDeviceId('')
    if (!cloudClient && device?.shellyId) {
      await fetch(apiUrl(`/api/shelly/devices/${encodeURIComponent(device.shellyId)}`), { method: 'DELETE' }).catch(() => null)
    }
  }

  function removeDeviceFromRoom(id) {
    if (isDeviceLocked(id)) {
      alertLockedDevice()
      return
    }
    const assignments = readStoredDeviceRoomAssignments()
    writeStoredObject(deviceRoomAssignmentsStorageKey, {
      ...assignments,
      [id]: neutralDeviceRoomId,
    })
  }

  function mergeShellyGeraete(shellyGeraete, options = {}) {
    setLastShellyGeraete((current) => {
      const pendingAppliedShellyGeraete = applyPendingShellyCommands(shellyGeraete, pendingShellyCommandsRef.current)
      const merged = mergeShellySnapshots(
        current,
        pendingAppliedShellyGeraete,
        Boolean(options.replaceAll),
      )
      setGeraete((devicesCurrent) => applyShellyGeraete(
        devicesCurrent,
        merged,
        { ...defaultDeviceBindings, ...deviceBindings },
        pendingShellyCommandsRef.current,
      ))
      return merged
    })
  }

  function clearShellyCommandPending(shellyId, deviceId) {
    if (!shellyId) return
    delete pendingShellyCommandsRef.current[shellyId]
    if (pendingShellyTimersRef.current[shellyId]) {
      window.clearTimeout(pendingShellyTimersRef.current[shellyId])
      delete pendingShellyTimersRef.current[shellyId]
    }
    if (deviceId) {
      setGeraete((current) => current.map((item) => (
        item.id === deviceId ? { ...item, commandPending: false, commandTarget: undefined } : item
      )))
    }
  }

  function markShellyCommandPending(device, enabled) {
    pendingShellyCommandsRef.current[device.shellyId] = {
      enabled: Boolean(enabled),
      expiresAt: Date.now() + shellyCommandTimeoutMs,
    }
    if (pendingShellyTimersRef.current[device.shellyId]) {
      window.clearTimeout(pendingShellyTimersRef.current[device.shellyId])
    }
    pendingShellyTimersRef.current[device.shellyId] = window.setTimeout(() => {
      if (pendingShellyCommandsRef.current[device.shellyId]?.expiresAt <= Date.now()) {
        clearShellyCommandPending(device.shellyId, device.id)
      }
    }, shellyCommandTimeoutMs + 250)
    setGeraete((current) => current.map((item) => (
      item.id === device.id
        ? {
            ...item,
            commandPending: false,
            commandTarget: Boolean(enabled),
            enabled: Boolean(enabled),
            watts: enabled ? item.watts : 0,
          }
        : item
    )))
  }

  async function setShellyDevicePower(device, enabled) {
    if (!device?.shellyId) return
    const previousEnabled = Boolean(device.enabled)
    const previousWatts = Number(device.watts || 0)
    if (!cloudClient && device.online === false) {
      setShellyStatus(`${device.title || device.shellyName || device.name || 'Device'} offline`)
      setGeraete((current) => current.map((item) => (
        item.id === device.id ? { ...item, online: false, watts: 0 } : item
      )))
      return
    }
    const pending = pendingShellyCommandsRef.current[device.shellyId]
    if (pending) clearShellyCommandPending(device.shellyId, device.id)
    markShellyCommandPending(device, enabled)
    if (cloudClient) {
      queueShellyPowerCommand(device, enabled).catch(() => {
        clearShellyCommandPending(device.shellyId, device.id)
        setShellyStatus('Cloud command failed')
      })
      setShellyStatus('Cloud command queued')
      return
    }

    try {
      const response = await fetch(apiUrl(`/api/shelly/devices/${encodeURIComponent(device.shellyId)}/switch`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: enabled }),
      })
      const next = await response.json()
      if (!response.ok) throw new Error(next.error || 'Shelly command failed')
      mergeShellyGeraete([next])
      clearShellyCommandPending(device.shellyId, device.id)
      setShellyStatus(next.online ? 'Shelly-Befehl ausgefuehrt' : 'Shelly offline')
    } catch {
      clearShellyCommandPending(device.shellyId, device.id)
      setGeraete((current) => current.map((item) => (
        item.id === device.id
          ? { ...item, enabled: previousEnabled, watts: previousEnabled ? previousWatts : 0 }
          : item
      )))
      setShellyStatus('Shelly-Befehl konnte nicht gesendet werden')
    }
  }

  async function addShellyDevice(device) {
    if (cloudClient) {
      throw new Error('Add devices from the home hub or local network.')
    }
    const response = await fetch(apiUrl('/api/shelly/devices'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(device),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Shelly device could not be added')
    mergeShellyGeraete(data.device ? [data.device] : [])
    const refreshedDevices = await refreshShellyGeraete().catch(() => [])
    const familyId = shellyDeviceFamilyId(data.device)
    const addedChannelIds = refreshedDevices
      .filter((item) => shellyDeviceFamilyId(item) === familyId)
      .map((item) => item.id)
    return {
      ...data.device,
      addedChannelIds: addedChannelIds.length ? addedChannelIds : [data.device?.id].filter(Boolean),
    }
  }

  async function discoverThermostats(gatewayId) {
    setThermostatStatus('Suche Thermostat ueber Gateway')
    if (cloudClient) {
      setThermostatStatus('Thermostat pairing is available on the home hub')
      return
    }
    try {
      const response = await fetch(apiUrl(`/api/thermostats/gateways/${encodeURIComponent(gatewayId)}/discover`), {
        method: 'POST',
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Gateway discovery failed')
      setThermostatGateways((current) => current.map((gateway) => (
        gateway.id === gatewayId ? data.gateway : gateway
      )))
      window.setTimeout(refreshThermostatGateways, 1400)
      setThermostatStatus('Suche gestartet. Thermostat in den Kopplungsmodus versetzen')
    } catch {
      setThermostatStatus('Thermostat-Suche konnte nicht gestartet werden')
    }
  }

  async function setThermostatTarget(gatewayId, thermostatId, targetC) {
    if (isDeviceLocked(`thermostat-${gatewayId}-${thermostatId}`)) {
      alertLockedDevice()
      return false
    }
    rememberPendingThermostatTarget(pendingThermostatTargetsRef.current, gatewayId, thermostatId, targetC)
    setThermostatGateways((current) => updateThermostatInGateways(current, gatewayId, thermostatId, { targetC }))
    setThermostatStatus('Sende Temperatur an Thermostat')
    if (cloudClient) {
      queueThermostatTargetCommand(gatewayId, thermostatId, targetC).catch(() => {
        delete pendingThermostatTargetsRef.current[thermostatTargetKey(gatewayId, thermostatId)]
        setThermostatStatus('Cloud command failed')
      })
      setThermostatStatus('Cloud command queued')
      return true
    }
    try {
      const response = await fetch(
        apiUrl(`/api/thermostats/gateways/${encodeURIComponent(gatewayId)}/trv/${encodeURIComponent(thermostatId)}/target`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetC }),
        },
      )
      const thermostat = await response.json()
      if (!response.ok) throw new Error(thermostat.error || 'Thermostat command failed')
      setThermostatGateways((current) => updateThermostatInGateways(current, gatewayId, thermostatId, { ...thermostat, targetC }))
      window.setTimeout(refreshThermostatGateways, 3000)
      setThermostatStatus('Temperatur aktualisiert')
      return true
    } catch {
      refreshThermostatGateways()
      setThermostatStatus('Temperatur konnte nicht geaendert werden')
      return false
    }
  }

  async function setRoomThermostatTargets(thermostats, targetC) {
    const roomThermostats = (Array.isArray(thermostats) ? thermostats : []).filter((device) => (
      device?.gatewayId && device?.thermostatId && !isDeviceLocked(device.id)
    ))
    if (!roomThermostats.length) return { failed: 0, total: 0 }
    const results = await Promise.all(roomThermostats.map((device) => (
      setThermostatTarget(device.gatewayId, device.thermostatId, targetC)
    )))
    const failed = results.filter((result) => !result).length
    return { failed, total: roomThermostats.length }
  }

  const finishAuthFlow = (profile) => {
    clearGooglePairingIntent()
    clearAuthFlowUrlParams()
    setPairingCodeFromUrl('')
    setGoogleConnectFromUrl(false)
    setPendingGooglePairing(null)
    setAuthProfile(profile)
    setAppScreen('home')
  }

  const handleKioskShortcut = useCallback((shortcut) => {
    if (shortcut === 'lights') {
      setAppScreen('lights')
      setPendingKioskShortcut('')
      return
    }
    if (shortcut === 'climate') {
      setAppScreen('climate')
      setPendingKioskShortcut('')
      return
    }
    if (shortcut === 'rooms') {
      setPendingKioskShortcut('')
      setAppScreen('rooms')
      return
    }
    setAppScreen('home')
    setPendingKioskShortcut(shortcut === 'home' ? '' : shortcut)
  }, [])

  const isGoogleDeviceConnectFlow = googleConnectFromUrl || pendingGooglePairing || authBootstrapping

  if (pairingCodeFromUrl && !isGoogleDeviceConnectFlow) {
    return <PairingPhoneScreen code={pairingCodeFromUrl} existingProfile={authProfile} onLogin={finishAuthFlow} />
  }

  if (!authProfile?.homeId) {
    if (isGoogleDeviceConnectFlow || pairingCodeFromUrl) {
      return (
        <PostGooglePairingScreen
          authError={authFlowError}
          initialCode={pairingCodeFromUrl || pendingGooglePairing?.code || ''}
          onDone={finishAuthFlow}
        />
      )
    }
    if (authBootstrapping) {
      return <AuthLoadingScreen />
    }
    if (kioskScreensaverEnabled) {
      return <KioskPairingScreen onPaired={finishAuthFlow} />
    }
    return <LoginScreen onLogin={setAuthProfile} />
  }

  if (pendingGooglePairing) {
    return (
      <PostGooglePairingScreen
        authError={authFlowError}
        initialCode={pendingGooglePairing.code}
        profile={authProfile}
        onDone={(profile) => {
          finishAuthFlow(profile)
        }}
      />
    )
  }

  const handleLogout = () => {
    logoutProfile()
    setAuthProfile(null)
  }

  if (appScreen === 'home' || appScreen === 'sockets' || appScreen === 'lights' || appScreen === 'climate' || appScreen === 'rooms') {
    return (
      <>
        <div className={`screen-keepalive${appScreen === 'home' ? ' active' : ''}`} aria-hidden={appScreen !== 'home'}>
          <ModularHomeScreen
            devices={sceneGeraete}
            deviceLocks={deviceLocks}
            devicePlacements={devicePlacements}
            energyOverview={energyOverview}
            modelFile={modelFile}
            modelUrl={modelUrl}
            kioskShortcut={pendingKioskShortcut}
            onGeraeteDetected={handleGeraeteDetected}
            onKioskShortcutHandled={() => setPendingKioskShortcut('')}
            onOpenDevices={() => setAppScreen('sockets')}
            onOpenLights={() => setAppScreen('lights')}
            onOpenClimate={() => setAppScreen('climate')}
            onOpenRooms={() => setAppScreen('rooms')}
            onPlaceDevice={placeDeviceOnObject}
            onSetPlacementHeight={updateSurfacePlacementHeight}
            onSetPlacementLabelScale={updateSurfacePlacementLabelScale}
            onSetThermostatTarget={setThermostatTarget}
            onOpenDevice={(id) => {
              if (isThermostatDeviceId(id)) {
                selectThermostat(id)
              } else {
                selectPlugModal(id)
              }
            }}
            onRenameDevice={renameDevice}
            onRemoveDeviceFromRoom={removeDeviceFromRoom}
            onSelectDevice={(id) => (isThermostatDeviceId(id) ? selectThermostat(id) : selectDevice(id))}
            onSetDeviceImage={setDeviceImage}
            onSetDeviceEnabled={setDeviceEnabled}
            onSetRoomThermostatTargets={setRoomThermostatTargets}
            onToggleDevice={toggleDevice}
            onToggleDeviceLock={toggleDeviceLock}
            kioskMode={kioskScreensaverEnabled}
            thermostatGateways={thermostatGateways}
            weather={weather}
          />
          {appScreen === 'home' && selectedThermostat && (
            <ThermostatModalPanel
              device={selectedThermostat}
              locked={isDeviceLocked(selectedThermostat.id)}
              onClose={() => setSelectedThermostatId('')}
              onTargetChange={setThermostatTarget}
              weather={weather}
            />
          )}
          {appScreen === 'home' && selectedPlug && (
            <SmartPlugModal
              device={selectedPlug}
              energyOverview={energyOverview}
              locked={isDeviceLocked(selectedPlug.id)}
              onClose={() => setSelectedPlugId('')}
              onOpenStats={() => setStatsModalOpen(true)}
              onToggle={() => toggleDevice(selectedPlug.id)}
            />
          )}
          {appScreen === 'home' && statsModalOpen && (
            <EnergieStatsModal
              data={statsData}
              devices={devices}
              deviceId={statsDeviceId}
              loading={statsLoading}
              metric={statsMetric}
              onClose={() => setStatsModalOpen(false)}
              onDeviceIdChange={setStatsDeviceId}
              onMetricChange={setStatsMetric}
              onRangeChange={setStatsRange}
              range={statsRange}
            />
          )}
          {!kioskScreensaverEnabled && <ProfileStatusChip profile={authProfile} onLogout={handleLogout} />}
        </div>
        {appScreen === 'sockets' && (
          <div className="screen-overlay">
            <SocketDashboard
              cloudClient={cloudClient}
              devices={socketScreenDevices}
              deviceImages={deviceImages}
              deviceLocks={deviceLocks}
              devicesLoading={!shellyLoaded || !thermostatLoaded}
              modelGeraete={devices}
              modelFile={modelFile}
              modelUrl={modelUrl}
              devicePlacements={devicePlacements}
              placementDeviceId={placementDeviceId}
              onBack={() => setAppScreen('home')}
              onAddShellyDevice={addShellyDevice}
              onDeleteDevice={deleteDevice}
              onGeraeteDetected={handleGeraeteDetected}
              onOpenDevice={(id) => {
                if (isThermostatDeviceId(id)) {
                  selectThermostat(id)
                } else {
                  selectPlugModal(id)
                }
              }}
              onOpenModel={() => setAppScreen('home')}
              onPlaceDevice={placeDeviceOnObject}
              onRenameDevice={renameDevice}
              onSetDeviceEnabled={setDeviceEnabled}
              onSetDeviceImage={setDeviceImage}
              onStartPlacement={startDevicePlacement}
              onToggleDevice={toggleDevice}
              onToggleDeviceLock={toggleDeviceLock}
              onToggleThermostat={(device) => {
                const currentTarget = Number(device.targetC)
                const nextTarget = Number.isFinite(currentTarget) && currentTarget > 4.5 ? 4 : 23
                setThermostatTarget(device.gatewayId, device.thermostatId, nextTarget)
              }}
            />
            {selectedThermostat && (
              <ThermostatModalPanel
                device={selectedThermostat}
                locked={isDeviceLocked(selectedThermostat.id)}
                onClose={closeDeviceModal}
                onTargetChange={setThermostatTarget}
                weather={weather}
              />
            )}
            {selectedPlug && (
              <SmartPlugModal
                device={selectedPlug}
                energyOverview={energyOverview}
                locked={isDeviceLocked(selectedPlug.id)}
                onClose={closeDeviceModal}
                onOpenStats={() => setStatsModalOpen(true)}
                onToggle={() => toggleDevice(selectedPlug.id)}
              />
            )}
            {statsModalOpen && (
              <EnergieStatsModal
                data={statsData}
                devices={devices}
                deviceId={statsDeviceId}
                loading={statsLoading}
                metric={statsMetric}
                onClose={() => setStatsModalOpen(false)}
                onDeviceIdChange={setStatsDeviceId}
                onMetricChange={setStatsMetric}
                onRangeChange={setStatsRange}
                range={statsRange}
              />
            )}
          </div>
        )}
        {appScreen === 'lights' && (
          <div className="screen-overlay kiosk-interface-overlay">
            <KioskLightsScreen
              devices={sceneGeraete}
              onOpenClimate={() => setAppScreen('climate')}
              onOpenHome={() => setAppScreen('home')}
              onOpenRooms={() => setAppScreen('rooms')}
              onSetDeviceEnabled={setDeviceEnabled}
            />
          </div>
        )}
        {appScreen === 'climate' && (
          <div className="screen-overlay kiosk-interface-overlay">
            <KioskClimateScreen
              devices={sceneGeraete}
              onOpenHome={() => setAppScreen('home')}
              onOpenLights={() => setAppScreen('lights')}
              onOpenRooms={() => setAppScreen('rooms')}
              onSetRoomThermostatTargets={setRoomThermostatTargets}
              roomTemp={kioskRoomTemp}
            />
          </div>
        )}
        {appScreen === 'rooms' && (
          <div className="screen-overlay kiosk-interface-overlay">
            <KioskRoomsScreen
              devices={sceneGeraete}
              deviceLocks={deviceLocks}
              energyOverview={energyOverview}
              onOpenClimate={() => setAppScreen('climate')}
              onOpenDevice={(id) => {
                setAppScreen('home')
                if (isThermostatDeviceId(id)) {
                  selectThermostat(id)
                } else {
                  selectPlugModal(id)
                }
              }}
              onOpenHome={() => setAppScreen('home')}
              onOpenLights={() => setAppScreen('lights')}
              onRenameDevice={renameDevice}
              onRemoveDeviceFromRoom={removeDeviceFromRoom}
              onSetDeviceImage={setDeviceImage}
              onSetDeviceEnabled={setDeviceEnabled}
              onSetRoomThermostatTargets={setRoomThermostatTargets}
              onToggleDevice={toggleDevice}
              onToggleDeviceLock={toggleDeviceLock}
              roomTemp={kioskRoomTemp}
              weather={weather}
            />
          </div>
        )}
        {kioskScreensaverEnabled && <KioskScreensaver connectedDeviceCount={kioskConnectedDeviceCount} onShortcut={handleKioskShortcut} weather={weather} />}
      </>
    )
  }

  return (
    <>
      <main className={`energy-app ${panelOpen ? 'panel-open' : 'panel-closed'}`}>
        <section className="viewer-section">
          <header className="topbar">
            <div className="brand-lockup">
              <img src="/assets/aix-home-logo.png" alt="AIX Home" />
            </div>
            <div className="top-actions">
              <button className="drawer-toggle screen-switch" type="button" onClick={() => setAppScreen('home')}>
              Home
            </button>
            <button className="drawer-toggle screen-switch" type="button" onClick={() => setAppScreen('sockets')}>
              Steckdosen
            </button>
            <button className="drawer-toggle" type="button" onClick={() => setPanelOpen((value) => !value)}>
              {panelOpen ? 'Panel ausblenden' : 'Panel anzeigen'}
            </button>
          </div>
        </header>

        <div
          className="viewer-shell"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          <ThreeViewer
            autoRotate={autoRotate}
            devices={sceneGeraete}
            devicePlacements={devicePlacements}
            grid={grid}
            modelFile={modelFile}
            modelUrl={modelUrl}
            onGeraeteDetected={handleGeraeteDetected}
            onSelectDevice={(id) => (isThermostatDeviceId(id) ? selectThermostat(id) : selectDevice(id))}
            onToggleDevice={(id) => {
              if (!isThermostatDeviceId(id)) toggleDevice(id)
            }}
            onPlaceDevice={placeDeviceOnObject}
            resetToken={resetToken}
            selectedDeviceId={selectedThermostat?.id || selectedDevice?.id}
            selectedView={view}
            setLoadingState={setLoadingState}
            wireframe={wireframe}
          />
          <div className="drop-hint">
            <strong>{loadingState}</strong>
          </div>
        </div>
      </section>

      <aside className="control-panel" aria-hidden={!panelOpen}>
        {!selectedThermostat && detailMode && (
          <section className="panel-section selected-card device-control-card">
            <div className="thermostat-panel-actions">
              <button className="back-button" type="button" onClick={showDeviceList}>
                Alle Geraete
              </button>
              <button className="panel-close-button" type="button" onClick={closePanel} aria-label="Schliessen">Р вЂњРІР‚вЂќ</button>
            </div>

          <WetterWidget weather={weather} />

          <div className="thermostat-control-head socket-control-head">
            <span className={`thermostat-big-icon socket-big-icon ${selectedDevice?.enabled ? 'on' : 'off'}`} aria-hidden="true">
              {deviceIcon(selectedDevice)}
            </span>
            <div className="device-heading">
              <p className="eyebrow">STECKDOSE</p>
              <input
                className="device-name-input"
                disabled={!selectedDevice}
                maxLength={42}
                value={selectedDevice?.title || ''}
                onChange={(event) => selectedDevice && renameDevice(selectedDevice.id, event.target.value)}
                aria-label="Geraetename"
              />
            </div>
          </div>

          <div className={`temperature-dial socket-power-dial ${selectedDevice?.enabled ? 'on' : 'off'}`}>
            <svg viewBox="0 0 200 200" aria-label={selectedDevice?.enabled ? 'Steckdose eingeschaltet' : 'Steckdose ausgeschaltet'}>
              <circle className="dial-track" cx="100" cy="100" r="80" />
              <circle
                className="dial-progress socket-power-progress"
                cx="100"
                cy="100"
                r="80"
                strokeDasharray={`${Math.PI * 160 * 0.78} ${Math.PI * 160 * 0.22}`}
              />
            </svg>
            <button
              aria-label={selectedDevice?.enabled ? 'Geraet ausschalten' : 'Geraet einschalten'}
              className="dial-value socket-power-button"
              disabled={!selectedDevice}
              type="button"
              onClick={() => selectedDevice && toggleDevice(selectedDevice.id)}
            >
              <span className="socket-power-icon" aria-hidden="true" />
              <strong>{selectedDevice?.enabled ? 'ON' : 'OFF'}</strong>
              <small>{selectedDevice?.enabled ? `${formatNumber(selectedDevice.watts)} W` : '0 W'}</small>
            </button>
          </div>

          <div className="thermostat-action-row">
            <button className={selectedDevice?.enabled ? 'active' : ''} type="button" onClick={() => selectedDevice && toggleDevice(selectedDevice.id)}>
              {selectedDevice?.enabled ? 'Ausschalten' : 'Einschalten'}
            </button>
            <button type="button" onClick={() => setStatsModalOpen(true)}>
              Statistik
            </button>
          </div>

          <div className="selected-metrics">
            <MetricCard icon="V" label="Spannung" value={`${formatNumber(selectedDevice?.voltage)} V`} />
            <MetricCard icon="A" label="Strom" value={`${formatNumber(selectedDevice?.current)} A`} />
            <MetricCard icon="kWh" label="Energie gesamt" value={formatEnergieWithCost(selectedDevice?.totalWh)} />
            <MetricCard icon="C" label="Temperatur" value={`${formatNumber(selectedDevice?.temperature)} Р’В°C`} />
          </div>

          {detailMode && <DeviceTelemetry device={selectedDevice} />}

          <label className="shelly-binding-field">
            <span>Shelly-Steckdosen-IP</span>
            <input
              disabled={!selectedDevice}
              list="shelly-device-options"
              inputMode="decimal"
              pattern="^(\\d{1,3}\\.){3}\\d{1,3}$"
              placeholder="Zum Beispiel: 192.168.212.64"
              value={selectedDevice?.shellyBinding || selectedDevice?.ip || ''}
              onChange={(event) => selectedDevice && bindShellyDevice(selectedDevice.id, event.target.value)}
            />
          </label>
          <datalist id="shelly-device-options">
            {lastShellyGeraete.map((device) => (
              <option key={device.ip} value={device.ip}>{device.name || device.id}</option>
            ))}
          </datalist>
          </section>
        )}

        {!selectedThermostat && !detailMode && (
          <section className="panel-section">
            <div className="section-title">
              <h2>Geraete</h2>
              <span>{devices.length}</span>
            </div>
            <div className="device-list">
              {devices.map((device) => (
                <button
                  className={`device-row ${selectedDevice?.id === device.id ? 'selected' : ''}`}
                  key={device.id}
                  type="button"
                  onClick={() => selectDevice(device.id)}
                >
                  <i className={device.enabled ? 'on' : 'off'} />
                  <span>
                    <strong>{device.title}</strong>
                    <small>{device.sourceName}</small>
                  </span>
                  <b>{device.enabled ? `${device.watts} W` : 'OFF'}</b>
                </button>
              ))}
            </div>
          </section>
        )}

        {!selectedThermostat && !detailMode && (
          <>
            <section className="panel-section chart-card">
              <div className="section-title">
                <h2>Verbrauch heute</h2>
                <div className="chart-actions">
                  <span>{formatEnergieWithCost(energyOverview?.summary?.totalWh || 0)}</span>
                  <button type="button" onClick={() => setStatsModalOpen(true)}>Details</button>
                </div>
              </div>
              {overviewSeries.length ? (
                <LineChart data={overviewSeries} />
              ) : (
                <ChartEmptyState text="Der Verlauf fuellt sich nach dem Verbinden von Shelly" />
              )}
            </section>

            <section className="panel-section chart-card">
              <div className="section-title">
                <h2>Top-Geraete nach Verbrauch</h2>
                <span>{formatEnergieWithCost(overviewTopConsumers[0]?.value || 0)}</span>
              </div>
              {overviewTopConsumers.length ? (
                <BarChart data={overviewTopConsumers} />
              ) : (
                <ChartEmptyState text="Top-Liste erscheint nach dem Sammeln realer Daten" />
              )}
            </section>

            <section className="panel-section scene-card">
              <div className="section-title">
                <h2>Ansicht</h2>
                <button type="button" onClick={() => setResetToken((value) => value + 1)}>Zentrieren</button>
              </div>
              <div className="segmented">
                {Object.entries(viewPresets).map(([id, preset]) => (
                  <button
                    className={view === id ? 'active' : ''}
                    key={id}
                    type="button"
                    onClick={() => setView(id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="toggle-row">
                <span>Automatische Drehung</span>
                <input type="checkbox" checked={autoRotate} onChange={(event) => setAutoRotate(event.target.checked)} />
              </label>
              <label className="toggle-row">
                <span>Drahtmodell</span>
                <input type="checkbox" checked={wireframe} onChange={(event) => setWireframe(event.target.checked)} />
              </label>
            </section>

            <section className="panel-section thermostat-card">
              <div className="section-title">
                <h2>Thermostate</h2>
                <span>{thermostatGateways.reduce((sum, gateway) => sum + (gateway.thermostats || []).length, 0)}</span>
              </div>
              <p className="thermostat-status">{thermostatStatus}</p>
              {thermostatGateways.map((gateway) => (
                <div className="gateway-card" key={gateway.id}>
                  <div>
                    <strong>{gateway.name}</strong>
                    <small>{gateway.online ? `online Р’В· ${gateway.ip}` : 'Gateway offline'}</small>
                  </div>
                  <button type="button" onClick={() => discoverThermostats(gateway.id)}>
                    Thermostat suchen
                  </button>
                  {(gateway.thermostats || []).map((thermostat) => (
                    <div className="thermostat-row" key={thermostat.id}>
                      <span>
                        <strong>{thermostat.name}</strong>
                        <small>
                          {thermostat.currentC == null ? 'Temperatur unbekannt' : `${formatNumber(thermostat.currentC)} Р’В°C aktuell`}
                          {thermostat.battery == null ? '' : ` Р’В· Batterie ${formatNumber(thermostat.battery)}%`}
                        </small>
                      </span>
                      <div className="thermostat-target">
                        <button
                          disabled={thermostat.targetC == null}
                          type="button"
                          onClick={() => setThermostatTarget(gateway.id, thermostat.id, Math.max(4, thermostat.targetC - 0.5))}
                        >
                          -
                        </button>
                        <b>{thermostat.targetC == null ? '-' : `${formatNumber(thermostat.targetC)} Р’В°C`}</b>
                        <button
                          disabled={thermostat.targetC == null}
                          type="button"
                          onClick={() => setThermostatTarget(gateway.id, thermostat.id, Math.min(30, thermostat.targetC + 0.5))}
                        >
                          +
                        </button>
                      </div>
                      {thermostat.errors?.length ? (
                        <small className="thermostat-warning">{thermostat.errors.join(', ')}</small>
                      ) : null}
                    </div>
                  ))}
                </div>
              ))}
            </section>
          </>
        )}

      </aside>
      <BottomNav
        active="model"
        onOpenDevices={() => setAppScreen('sockets')}
        onOpenHome={() => setAppScreen('home')}
        onOpenModel={() => {}}
      />
      {selectedThermostat && (
        <ThermostatModalPanel
          device={selectedThermostat}
          onClose={() => setSelectedThermostatId('')}
          onTargetChange={setThermostatTarget}
          weather={weather}
        />
      )}
      {statsModalOpen && (
        <EnergieStatsModal
          data={statsData}
          devices={devices}
          deviceId={statsDeviceId}
          loading={statsLoading}
          metric={statsMetric}
          onClose={() => setStatsModalOpen(false)}
          onDeviceIdChange={setStatsDeviceId}
          onMetricChange={setStatsMetric}
          onRangeChange={setStatsRange}
          range={statsRange}
        />
      )}
      </main>
      {kioskScreensaverEnabled && <KioskScreensaver connectedDeviceCount={kioskConnectedDeviceCount} onShortcut={handleKioskShortcut} weather={weather} />}
    </>
  )
}

function clearAuthFlowUrlParams() {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.delete('connect')
  url.searchParams.delete('pair')
  url.hash = ''
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
}

function AuthLoadingScreen() {
  return (
    <main className="profile-login-screen">
      <section className="profile-login-card auth-loading-card">
        <div className="profile-login-logo">AIX<span>HOME</span></div>
        <h1>Signing in</h1>
        <p>Connecting your Google account to AIX Home...</p>
        <div className="auth-loading-pulse" aria-hidden="true" />
      </section>
    </main>
  )
}

function KioskPairingScreen({ onPaired }) {
  const [pairing, setPairing] = useState(null)
  const [status, setStatus] = useState('Creating secure pairing code...')
  const [error, setError] = useState('')
  const [paired, setPaired] = useState(false)

  const createPairing = useCallback(async () => {
    setError('')
    setStatus('Creating secure pairing code...')
    try {
      const next = await createKioskPairingCode(getKioskDeviceId())
      setPairing(next)
      setStatus(next.cloud ? 'Waiting for phone approval...' : 'Local test mode. Cloud pairing is not configured.')
    } catch (reason) {
      setPairing(null)
      setStatus('')
      setError(reason.message || 'Could not create pairing code.')
    }
  }, [])

  useEffect(() => {
    createPairing()
  }, [createPairing])

  useEffect(() => {
    if (!pairing?.code) return undefined
    let ignore = false
    const checkPairing = async () => {
      try {
        const profile = await checkKioskPairingCode(pairing.code)
        if (!ignore && profile?.homeId) {
          setPaired(true)
          setPairing(null)
          setError('')
          setStatus('Account connected. Opening panel...')
          onPaired(profile)
        }
      } catch (reason) {
        if (!ignore) setError(reason.message || 'Could not check pairing status.')
      }
    }
    checkPairing()
    const poll = window.setInterval(checkPairing, 1200)
    return () => {
      ignore = true
      window.clearInterval(poll)
    }
  }, [onPaired, pairing?.code])

  return (
    <main className="kiosk-pairing-screen">
      <section className="kiosk-pairing-card">
        <div className="kiosk-pairing-copy">
          <img src="/assets/aix-logo-dark.png" alt="AIX Home" />
          <span>Smart Home Panel</span>
          <h1>Connect this device</h1>
          <p>Open AIX Home on your phone, sign in to your account, and enter this code to connect the wall panel.</p>
        </div>
        <div className="kiosk-pairing-code-panel">
          <small>{paired ? 'Connected' : 'Device code'}</small>
          <strong>{paired ? 'Ready' : (pairing?.code || '------')}</strong>
          <span>{status}</span>
          {error && <strong>{error}</strong>}
          {!paired && <button type="button" onClick={createPairing}>New code</button>}
        </div>
      </section>
    </main>
  )
}

function PairingPhoneScreen({ code, existingProfile, onLogin }) {
  const [username, setUsername] = useState('2143')
  const [password, setPassword] = useState('2143')
  const [status, setStatus] = useState(existingProfile?.homeId ? 'Ready to connect this panel.' : '')
  const [loading, setLoading] = useState(false)
  const cleanCode = String(code || '').replace(/\D/g, '').slice(0, 6)

  const approve = async (profile) => {
    setLoading(true)
    setStatus('Connecting panel...')
    try {
      await approveKioskPairingCode(cleanCode, profile)
      setStatus('Panel connected. You can return to the wall screen.')
      onLogin(profile)
    } catch (reason) {
      setStatus(reason.message || 'Could not connect panel.')
    } finally {
      setLoading(false)
    }
  }

  const submitLogin = async (event) => {
    event.preventDefault()
    setLoading(true)
    setStatus('')
    try {
      const profile = await loginProfile(username, password)
      await approve(profile)
    } catch (reason) {
      setStatus(reason.message || 'Wrong login or password.')
      setLoading(false)
    }
  }

  const submitGoogle = async () => {
    setLoading(true)
    setStatus('Opening Google sign-in...')
    try {
      await startGoogleLogin(cleanCode)
    } catch (reason) {
      setStatus(reason.message || 'Google sign-in failed.')
      setLoading(false)
    }
  }

  return (
    <main className="pairing-phone-screen">
      <section className="pairing-phone-card">
        <img src="/assets/aix-logo-dark.png" alt="AIX Home" />
        <span>Pairing code {cleanCode || '------'}</span>
        <h1>Connect AIX panel</h1>
        <p>Sign in on your phone to attach the wall panel to your smart home profile.</p>
        {existingProfile?.homeId ? (
          <button type="button" disabled={loading} onClick={() => approve(existingProfile)}>
            {loading ? 'Connecting...' : `Connect as ${existingProfile.displayName || existingProfile.username}`}
          </button>
        ) : (
          <>
            <button className="google-auth-button" type="button" disabled={loading} onClick={submitGoogle}>
              <span aria-hidden="true">G</span>
              Continue with Google
            </button>
            <div className="login-divider"><span>or</span></div>
            <form onSubmit={submitLogin}>
              <label>
                <span>Login</span>
                <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
              </label>
              <label>
                <span>Password</span>
                <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" />
              </label>
              <button type="submit" disabled={loading}>{loading ? 'Connecting...' : 'Connect panel'}</button>
            </form>
          </>
        )}
        {status && <strong className="pairing-phone-status">{status}</strong>}
      </section>
    </main>
  )
}

function PostGooglePairingScreen({ authError = '', initialCode = '', profile, onDone }) {
  const [pairingCode, setPairingCode] = useState(String(initialCode || '').replace(/\D/g, '').slice(0, 6))
  const [status, setStatus] = useState(authError || 'Enter the code shown on the AIX panel.')
  const [loading, setLoading] = useState(false)
  const [googleAccount, setGoogleAccount] = useState(null)
  const cleanCode = pairingCode.replace(/\D/g, '').slice(0, 6)
  const accountReady = (Boolean(profile?.homeId) || Boolean(googleAccount?.email)) && !authError

  useEffect(() => {
    if (authError) setStatus(authError)
  }, [authError])

  useEffect(() => {
    let cancelled = false
    readGoogleAccount()
      .then((account) => {
        if (!cancelled) setGoogleAccount(account)
      })
      .catch(() => null)
    return () => {
      cancelled = true
    }
  }, [])

  const continueGoogle = async () => {
    setLoading(true)
    setStatus('Opening Google sign-in...')
    try {
      await startGoogleLogin(cleanCode)
    } catch (reason) {
      setStatus(reason.message || 'Google sign-in could not be opened.')
      setLoading(false)
    }
  }

  const connectPanel = async (event) => {
    event.preventDefault()
    if (cleanCode.length !== 6) {
      setStatus('Enter all 6 digits from the panel.')
      return
    }
    if (!profile?.homeId && !googleAccount?.email) {
      await continueGoogle()
      return
    }
    setLoading(true)
    setStatus(profile?.homeId ? 'Connecting device...' : 'Finishing Google sign-in...')
    try {
      const activeProfile = profile?.homeId ? profile : await completeGoogleLogin()
      if (!activeProfile?.homeId) {
        throw new Error('Google sign-in is not ready. Please press Continue with Google again.')
      }
      setStatus('Connecting device...')
      await approveKioskPairingCode(cleanCode, activeProfile)
      setStatus('Device connected. Opening control panel...')
      window.setTimeout(() => onDone(activeProfile), 650)
    } catch (reason) {
      setStatus(reason.message || 'Could not connect this device.')
      setLoading(false)
    }
  }

  return (
    <main className="pairing-phone-screen device-connect-screen">
      <section className="device-connect-card">
        <header className="device-connect-header">
          <img src="/assets/aix-logo-dark.png" alt="AIX Home" />
          <div>
            <span>{accountReady ? 'Google account connected' : 'Google sign-in required'}</span>
            <h1>Connect your AIX panel</h1>
            <p>{accountReady
              ? 'Enter the 6-digit code displayed on the Linux smart home panel. After this, the panel will be linked to your account.'
              : 'First connect your Google account. The code will be kept and used after sign-in.'}</p>
          </div>
        </header>

        <section className={`device-account-card${accountReady ? '' : ' pending'}`} aria-label="Signed in account">
          <div className="device-account-avatar" aria-hidden="true">
            {googleAccount?.avatarUrl ? <img src={googleAccount.avatarUrl} alt="" /> : (googleAccount?.name || profile?.displayName || 'G').slice(0, 1)}
          </div>
          <div>
            <span>{accountReady ? 'Signed in as' : 'Google account required'}</span>
            <strong>{accountReady ? (googleAccount?.name || profile?.displayName || 'Google account') : 'Not connected yet'}</strong>
            <small>{accountReady ? (googleAccount?.email || profile?.username || 'Account verified') : 'Press Continue with Google to finish sign-in.'}</small>
          </div>
        </section>

        <div className="device-connect-steps" aria-label="Connection progress">
          <span className="done">1. Google sign-in</span>
          <span className={cleanCode.length === 6 ? 'done' : ''}>2. Device code</span>
          <span>3. Control panel</span>
        </div>

        <form className="device-code-form" onSubmit={connectPanel}>
          <label>
            <span>Device code</span>
            <input
              value={pairingCode}
              onChange={(event) => setPairingCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              placeholder="------"
            />
          </label>
          {!accountReady && (
            <button className="google-connect-inline" type="button" disabled={loading} onClick={continueGoogle}>
              <span aria-hidden="true">G</span>
              Continue with Google
            </button>
          )}
          <button type="submit" disabled={loading}>{loading ? 'Connecting...' : (accountReady ? 'Connect device' : 'Continue and connect')}</button>
        </form>

        {status && <strong className={`pairing-phone-status${authError ? ' error' : ''}`}>{status}</strong>}
      </section>
    </main>
  )
}

function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState('2143')
  const [password, setPassword] = useState('2143')
  const [pairingCode, setPairingCode] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)

  const submitLogin = async (event) => {
    event.preventDefault()
    setLoading(true)
    setStatus('')
    try {
      const profile = await loginProfile(username, password)
      const cleanPairingCode = pairingCode.replace(/\D/g, '').slice(0, 6)
      if (cleanPairingCode) {
        await approveKioskPairingCode(cleanPairingCode, profile)
      }
      onLogin(profile)
    } catch (error) {
      setStatus(error.message || 'Login failed.')
    } finally {
      setLoading(false)
    }
  }

  const submitGoogle = async () => {
    setLoading(true)
    setStatus('Opening Google sign-in...')
    try {
      await startGoogleLogin(pairingCode)
    } catch (error) {
      setStatus(error.message || 'Google sign-in failed.')
      setLoading(false)
    }
  }

  return (
    <main className="profile-login-screen">
      <form className="profile-login-card" onSubmit={submitLogin}>
        <div className="profile-login-logo">AIX<span>HOME</span></div>
        <h1>Smart Home Login</h1>
        <p>Sign in to your home profile to sync rooms, devices, commands and sensor data.</p>
        <button className="google-auth-button" type="button" disabled={loading} onClick={submitGoogle}>
          <span aria-hidden="true">G</span>
          Continue with Google
        </button>
        <div className="login-divider"><span>or</span></div>
        <label>
          <span>Login</span>
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
        </label>
        <label>
          <span>Password</span>
          <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" />
        </label>
        <label>
          <span>Device code</span>
          <input
            inputMode="numeric"
            maxLength={6}
            placeholder="Optional 6-digit panel code"
            value={pairingCode}
            onChange={(event) => setPairingCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
        <button type="submit" disabled={loading}>{loading ? 'Signing in...' : 'Sign in'}</button>
        {status && <strong className="profile-login-error">{status}</strong>}
      </form>
    </main>
  )
}

function ProfileStatusChip({ profile, onLogout }) {
  if (!profile) return null
  return (
    <div className="profile-status-chip">
      <span>{profile.displayName || profile.username}</span>
      <small>{profile.homeId}</small>
      <button type="button" onClick={onLogout}>Logout</button>
    </div>
  )
}

function ThermostatModalPanel({ device, locked = false, onClose, onTargetChange, presentation = 'modal', weather }) {
  const target = Number.isFinite(Number(device.targetC)) ? Number(device.targetC) : 22
  const current = Number.isFinite(Number(device.currentC)) ? Number(device.currentC) : null
  const valve = Number.isFinite(Number(device.valvePosition)) ? Number(device.valvePosition) : null
  const humidity = Number.isFinite(Number(weather?.humidity)) ? Number(weather.humidity) : 45
  const targetMin = 4
  const targetMax = 30
  const [draftTarget, setDraftTarget] = useState(clamp(Math.round(target * 2) / 2, targetMin, targetMax))
  const [targetPulse, setTargetPulse] = useState(0)
  const thermostatModes = [
    ['ai', 'AI', 22],
    ['comfort', 'Comfort', 22],
    ['eco', 'Eco', 18],
    ['manual', 'Manual', null],
    ['off', 'Off', 4],
  ]
  const thermostatKey = `${device.gatewayId}:${device.thermostatId}`
  const [activeMode, setActiveMode] = useState(() => readStoredThermostatMode(thermostatKey))
  const aiRecommendation = useMemo(() => calculateAiHeatingTarget({
    currentTemp: current,
    weather,
  }), [current, weather])
  const [heatingEnabled, setHeatingEnabled] = useState(true)
  const [temperatureHistory, setTemperatureHistory] = useState(() => buildThermostatTemperatureHistory(device, current))
  const scheduleActive = heatingEnabled
  const setScheduleActive = setHeatingEnabled
  const commandTimerRef = useRef(0)
  const lastAppliedAiTargetRef = useRef(null)
  const localTargetHoldUntilRef = useRef(0)
  const lastThermostatKeyRef = useRef(thermostatKey)

  useEffect(() => {
    const normalizedTarget = clamp(Math.round(target * 2) / 2, targetMin, targetMax)
    if (lastThermostatKeyRef.current !== thermostatKey) {
      lastThermostatKeyRef.current = thermostatKey
      localTargetHoldUntilRef.current = 0
      lastAppliedAiTargetRef.current = null
      setActiveMode(readStoredThermostatMode(thermostatKey))
      setDraftTarget(normalizedTarget)
      setTargetPulse((value) => value + 1)
      return
    }
    if (localTargetHoldUntilRef.current > Date.now()) {
      if (Math.abs(normalizedTarget - draftTarget) < 0.05) localTargetHoldUntilRef.current = 0
      return
    }
    if (Math.abs(normalizedTarget - draftTarget) >= 0.05) {
      setDraftTarget(normalizedTarget)
      setActiveMode(normalizedTarget <= targetMin + 0.5 ? 'off' : 'manual')
      setTargetPulse((value) => value + 1)
    }
  }, [draftTarget, target, thermostatKey])

  useEffect(() => {
    writeStoredThermostatMode(thermostatKey, activeMode)
  }, [activeMode, thermostatKey])

  useEffect(() => () => window.clearTimeout(commandTimerRef.current), [])

  useEffect(() => {
    const point = buildThermostatTemperaturePoint(device, current)
    if (!point) return
    saveThermostatTemperaturePoint(device, point)
    setTemperatureHistory(buildThermostatTemperatureHistory(device, current))
  }, [current, device.gatewayId, device.lastUpdatedTs, device.thermostatId, device.updatedAt])

  const updateDraftTarget = useCallback((nextTarget, sendDelay = 420) => {
    if (locked) return
    const rounded = clamp(Math.round(Number(nextTarget) * 2) / 2, targetMin, targetMax)
    localTargetHoldUntilRef.current = Date.now() + 12000
    setDraftTarget(rounded)
    setTargetPulse((value) => value + 1)
    window.clearTimeout(commandTimerRef.current)
    commandTimerRef.current = window.setTimeout(() => {
      onTargetChange(device.gatewayId, device.thermostatId, rounded)
    }, sendDelay)
  }, [device.gatewayId, device.thermostatId, locked, onTargetChange])

  const nudgeTarget = useCallback((direction) => {
    if (activeMode !== 'manual') setActiveMode('manual')
    updateDraftTarget(draftTarget + direction * 0.5, 260)
  }, [activeMode, draftTarget, updateDraftTarget])

  useEffect(() => {
    if (activeMode !== 'ai') {
      lastAppliedAiTargetRef.current = null
      return
    }
    if (lastAppliedAiTargetRef.current === aiRecommendation.target) return
    if (Math.abs(Number(draftTarget) - Number(aiRecommendation.target)) < 0.05) {
      lastAppliedAiTargetRef.current = aiRecommendation.target
      return
    }
    lastAppliedAiTargetRef.current = aiRecommendation.target
    updateDraftTarget(aiRecommendation.target, 900)
  }, [activeMode, aiRecommendation.target, draftTarget])

  const sliderPercent = ((draftTarget - targetMin) / (targetMax - targetMin)) * 100
  const modeLabel = activeMode === 'ai' ? 'AI' : activeMode === 'comfort' ? 'Comfort' : activeMode === 'eco' ? 'Eco' : activeMode === 'manual' ? 'Manual' : 'Off'

  const modalContent = (
      <section className={`thermostat-modal${locked ? ' locked' : ''}${presentation === 'compact' ? ' anchored-device-modal' : ''}`} role="dialog" aria-modal={presentation === 'modal'} aria-label="Thermostat">
        <header className="thermostat-modal-header">
          <button className="thermostat-icon-button" type="button" onClick={onClose} aria-label="Zurueck">
            &lt;
          </button>
          <h2>Thermostat</h2>
          <button className="thermostat-icon-button" type="button" onClick={onClose} aria-label="Schliessen">
            x
          </button>
        </header>

        <div className="thermostat-modal-body">
          <div className="thermostat-visual-column">
            <div className="thermostat-mode-title">
              <strong>Heizung</strong>
              <small>Wohnzimmer</small>
            </div>

            <div className="thermostat-product-visual" aria-hidden="true">
              <img src={normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage('thermostat'), 'thermostat')} alt="" />
            </div>

            <button className={`schedule-pill ${scheduleActive ? 'active' : ''}`} type="button" disabled={locked} onClick={() => setScheduleActive((value) => !value)}>
              <span aria-hidden="true">P</span>
              <b>Zeitplan</b>
              <small>{scheduleActive ? 'Aktiv' : 'Aus'}</small>
            </button>
            <button
              className={`thermostat-power-pill ${heatingEnabled ? 'on' : 'off'}`}
              type="button"
              disabled={locked}
              onClick={() => {
                setHeatingEnabled((value) => !value)
                setActiveMode(heatingEnabled ? 'off' : 'comfort')
              }}
              aria-label={heatingEnabled ? 'Heizung ausschalten' : 'Heizung einschalten'}
            >
              <span aria-hidden="true">I/O</span>
              <b>{heatingEnabled ? 'Heizung an' : 'Heizung aus'}</b>
              <small>{heatingEnabled ? 'Aktiv' : 'Aus'}</small>
            </button>
          </div>

          <div className="thermostat-control-column">
            <div className="thermostat-current-grid">
              <div>
                <small>Aktuelle Temperatur</small>
                <strong>{current == null ? '--' : `${formatNumber(current)}°C`}</strong>
              </div>
              <div>
                <small>Luftfeuchtigkeit</small>
                <strong>{formatNumber(humidity)}%</strong>
              </div>
            </div>

            <div className="thermostat-set-block">
              <div className="thermostat-set-row">
                <button type="button" disabled={locked} onClick={() => nudgeTarget(-1)} aria-label="Temperatur senken">-</button>
                <strong>
                  <small>Zieltemperatur</small>
                  <span key={targetPulse}>{formatNumber(draftTarget)}°C</span>
                </strong>
                <button type="button" disabled={locked} onClick={() => nudgeTarget(1)} aria-label="Temperatur erhoehen">+</button>
              </div>
              <input
                aria-label="Zieltemperatur"
                className="thermostat-range"
                max={targetMax}
                min={targetMin}
                step="0.5"
                style={{ '--range-progress': `${sliderPercent}%` }}
                type="range"
                value={draftTarget}
                disabled={locked}
                onChange={(event) => {
                  if (activeMode !== 'manual') setActiveMode('manual')
                  updateDraftTarget(event.target.value, 520)
                }}
                onPointerUp={(event) => {
                  if (activeMode !== 'manual') setActiveMode('manual')
                  updateDraftTarget(event.currentTarget.value, 120)
                }}
                onKeyUp={(event) => {
                  if (activeMode !== 'manual') setActiveMode('manual')
                  updateDraftTarget(event.currentTarget.value, 120)
                }}
              />
              <div className="thermostat-range-labels">
                <span>{targetMin}°C</span>
                <span>{targetMax}°C</span>
              </div>
            </div>

            <div className="thermostat-mode-grid" role="group" aria-label="Modus">
              {[
                ...thermostatModes,
              ].map(([id, label, modeTarget]) => (
                <button
                  className={activeMode === id ? 'active' : ''}
                  disabled={locked}
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveMode(id)
                    setHeatingEnabled(id !== 'off')
                    lastAppliedAiTargetRef.current = id === 'ai' ? aiRecommendation.target : null
                    if (id !== 'manual') updateDraftTarget(id === 'ai' ? aiRecommendation.target : modeTarget, 260)
                  }}
                >
                  <b>{label}</b>
                </button>
              ))}
            </div>
            {activeMode === 'ai' && <p className="ai-heating-reason thermostat-ai-reason">{aiRecommendation.reason}</p>}

            <div className="thermostat-history">
              <header>
                <small>Temperaturverlauf</small>
                <strong>24 Stunden</strong>
              </header>
              <div className="thermostat-history-chart" aria-hidden="true">
                {temperatureHistory.map((point) => (
                  <div className={`thermostat-history-point ${point.value == null ? 'empty' : ''}`} key={point.key}>
                    <span style={{ '--bar-height': `${thermostatHistoryBarHeight(point.value, temperatureHistory)}%` }}>
                      <b>{point.value == null ? '--' : `${formatNumber(point.value)}°C`}</b>
                    </span>
                    <time>{point.showTime ? point.timeLabel : ''}</time>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
  )

  if (presentation !== 'modal') return modalContent

  return (
    <div className="thermostat-modal-overlay" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      {modalContent}
    </div>
  )
}

function buildThermostatTemperatureHistory(device, current) {
  const stored = readStoredObject(thermostatHistoryStorageKey)
  const key = thermostatHistoryDeviceKey(device)
  const saved = Array.isArray(stored[key]) ? stored[key] : []
  const point = buildThermostatTemperaturePoint(device, current)
  const samples = point ? [...saved, point] : saved
  return buildThermostatTemperatureSlots(samples)
}

function buildThermostatTemperaturePoint(device, current) {
  const value = Number(current)
  if (!Number.isFinite(value)) return null
  const ts = Number(device.lastUpdatedTs || 0) > 0
    ? Number(device.lastUpdatedTs) * 1000
    : Date.parse(device.updatedAt || '') || Date.now()
  const date = new Date(ts)
  return {
    key: `${device.gatewayId || ''}:${device.thermostatId || device.id || ''}:${Math.round(ts / 1000)}`,
    ts,
    timeLabel: formatThermostatHistoryTime(date),
    value,
  }
}

function saveThermostatTemperaturePoint(device, point) {
  if (!point) return
  const all = readStoredObject(thermostatHistoryStorageKey)
  const key = thermostatHistoryDeviceKey(device)
  const cutoff = Date.now() - 30 * 60 * 60 * 1000
  const current = Array.isArray(all[key]) ? all[key] : []
  const withoutDuplicate = current.filter((item) => item?.key !== point.key && Number(item?.ts) >= cutoff)
  const last = withoutDuplicate[withoutDuplicate.length - 1]
  if (last && Math.abs(Number(last.value) - point.value) < 0.05 && Math.abs(Number(last.ts) - point.ts) < 10 * 60 * 1000) return
  writeStoredObject(thermostatHistoryStorageKey, {
    ...all,
    [key]: [...withoutDuplicate, point].slice(-96),
  })
}

function buildThermostatTemperatureSlots(samples) {
  const now = Date.now()
  const intervalMs = 2 * 60 * 60 * 1000
  const start = now - 11 * intervalMs
  return Array.from({ length: 12 }, (_, index) => {
    const slotStart = start + index * intervalMs
    const slotEnd = index === 11 ? now + 1 : slotStart + intervalMs
    const slotSample = samples
      .filter((sample) => Number(sample?.ts) >= slotStart && Number(sample?.ts) < slotEnd && Number.isFinite(Number(sample?.value)))
      .sort((left, right) => Number(right.ts) - Number(left.ts))[0]
    return {
      key: `slot-${index}-${Math.round(slotStart / intervalMs)}`,
      ts: slotStart,
      timeLabel: formatThermostatHistoryTime(new Date(slotStart)),
      showTime: index % 2 === 0 || index === 11,
      value: slotSample ? Number(slotSample.value) : null,
    }
  })
}

function thermostatHistoryBarHeight(value, history) {
  if (!Number.isFinite(Number(value))) return 18
  const values = history.map((point) => point.value).filter(Number.isFinite)
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (!Number.isFinite(min) || !Number.isFinite(max) || Math.abs(max - min) < 0.1) return 58
  return 24 + ((value - min) / (max - min)) * 64
}

function thermostatHistoryDeviceKey(device) {
  return [device.gatewayId, device.thermostatId, device.id].filter(Boolean).join(':') || 'default'
}

function formatThermostatHistoryTime(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function SmartPlugModal({ device, energyOverview, locked = false, onClose, onOpenStats, onToggle, presentation = 'modal' }) {
  const [protectionEnabled, setProtectionEnabled] = useState(true)
  const [childLockEnabled, setChildLockEnabled] = useState(false)
  const powerDisabled = locked
  const todayWh = energyOverview?.deviceRows?.find((row) => (
    row.deviceId === device.shellyId || row.modelName === device.sourceName || row.modelName === device.id
  ))?.totalWh || 0
  const series = energyOverview?.series || []
  const bars = series.length ? series.slice(-24).map((point) => Number(point.value) || 0) : []
  const maxBar = Math.max(...bars, 1)

  const modalContent = (
      <section className={`smart-plug-modal${locked ? ' locked' : ''}${presentation === 'compact' ? ' anchored-device-modal' : ''}`} role="dialog" aria-modal={presentation === 'modal'} aria-label="Smart Plug">
        <header className="thermostat-modal-header smart-plug-header">
          <button className="thermostat-icon-button" type="button" onClick={onClose} aria-label="Zurueck">
            &lt;
          </button>
          <h2>Smart Plug</h2>
          <button className="thermostat-icon-button" type="button" onClick={onClose} aria-label="Schliessen">
            x
          </button>
        </header>

        <div className="smart-plug-body">
          <section className="smart-plug-hero">
            <div className="smart-plug-device-art" aria-hidden="true">
              <img src={normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage(getDeviceCardKind(device)), getDeviceCardKind(device))} alt="" />
            </div>
            <strong className={device.enabled ? 'plug-state on' : 'plug-state off'}>{device.enabled ? 'On' : 'Off'}</strong>
            <small>{device.online === false ? 'Keine Verbindung' : (device.enabled ? 'Das Geraet ist aktiv' : 'Das Geraet ist ausgeschaltet')}</small>
            <button className={`smart-plug-power ${device.enabled ? 'on' : 'off'}`} type="button" disabled={powerDisabled} onClick={onToggle} aria-label={device.online === false ? 'Offline' : (device.enabled ? 'Ausschalten' : 'Einschalten')}>
              <span aria-hidden="true">I/O</span>
            </button>
          </section>

          <section className="smart-plug-info-stack">
            <article className="plug-energy-card">
              <div>
                <h3>Energieverbrauch</h3>
                <small>Heute</small>
                <strong>{formatKwh(todayWh)} kWh</strong>
                <span className="plug-energy-cost">/ {formatEnergieCost(todayWh)}</span>
              </div>
              <button type="button" onClick={onOpenStats}>8% vs gestern</button>
              <div className="plug-energy-bars" aria-label="Energieverlauf">
                {bars.length ? bars.map((value, index) => (
                  <i key={`${value}-${index}`} style={{ height: `${Math.max(8, (value / maxBar) * 58)}px` }} />
                )) : Array.from({ length: 24 }, (_, index) => <i key={index} style={{ height: '8px' }} />)}
              </div>
              <div className="plug-bar-labels"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
            </article>

            <article className="plug-settings-card">
              <PlugSetting label="Zeitplan" value="2 aktiv" />
              <PlugSetting label="Timer" value="Aus" />
              <PlugSetting disabled={locked} label="Leistungsschutz" value={protectionEnabled ? 'Ein' : 'Aus'} toggle checked={protectionEnabled} onChange={setProtectionEnabled} />
              <PlugSetting disabled={locked} label="Kindersicherung" value={childLockEnabled ? 'Ein' : 'Aus'} toggle checked={childLockEnabled} onChange={setChildLockEnabled} />
            </article>
          </section>
        </div>
      </section>
  )

  if (presentation !== 'modal') return modalContent

  return (
    <div className="thermostat-modal-overlay smart-plug-overlay" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      {modalContent}
    </div>
  )
}

function PlugSetting({ disabled = false, label, value, toggle = false, checked = false, onChange }) {
  return (
    <div className="plug-setting-row">
      <strong>{label}</strong>
      <div className="plug-setting-state">
        <small>{value}</small>
        {toggle ? (
          <button className={`mini-toggle-button ${checked ? 'on' : ''}`} type="button" disabled={disabled} onClick={() => onChange(!checked)} aria-label={label}>
            <i />
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ThermostatControlPanel({ device, onBack, onClose, onTargetChange, status, weather }) {
  const target = Number.isFinite(Number(device.targetC)) ? Number(device.targetC) : 20
  const current = Number.isFinite(Number(device.currentC)) ? Number(device.currentC) : null
  const battery = Number.isFinite(Number(device.battery)) ? Number(device.battery) : null
  const valve = Number.isFinite(Number(device.valvePosition)) ? Number(device.valvePosition) : null
  const [autoMode, setAutoMode] = useState(false)
  const [showThermostatStats, setShowThermostatStats] = useState(false)
  const targetMin = 4
  const targetMax = 30
  const dialRef = useRef(null)
  const [dialTarget, setDialTarget] = useState(target)
  const [dialDragging, setDialDragging] = useState(false)
  const displayTarget = dialDragging ? dialTarget : target
  const progress = clamp((displayTarget - targetMin) / (targetMax - targetMin), 0, 1)
  const radius = 78
  const circumference = 2 * Math.PI * radius
  const dash = circumference * progress
  const knobAngle = progress * Math.PI * 2 - Math.PI / 2
  const knobX = 50 + Math.cos(knobAngle) * 39
  const knobY = 50 + Math.sin(knobAngle) * 39
  const displayTargetLabel = formatNumber(displayTarget)

  useEffect(() => {
    if (!dialDragging) setDialTarget(target)
  }, [target, dialDragging])

  const readDialTarget = useCallback((event) => {
    const rect = dialRef.current?.getBoundingClientRect()
    if (!rect) return target
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    let angle = Math.atan2(event.clientY - centerY, event.clientX - centerX) + Math.PI / 2
    if (angle < 0) angle += Math.PI * 2
    const nextProgress = clamp(angle / (Math.PI * 2), 0, 1)
    return Math.round((targetMin + nextProgress * (targetMax - targetMin)) * 2) / 2
  }, [target])

  const beginDialDrag = useCallback((event) => {
    if (!event.target.closest('.dial-knob')) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDialDragging(true)
    setDialTarget(readDialTarget(event))
  }, [readDialTarget])

  const moveDialDrag = useCallback((event) => {
    if (!dialDragging) return
    setDialTarget(readDialTarget(event))
  }, [dialDragging, readDialTarget])

  const finishDialDrag = useCallback((event) => {
    if (!dialDragging) return
    const nextTarget = readDialTarget(event)
    setDialTarget(nextTarget)
    setDialDragging(false)
    onTargetChange(device.gatewayId, device.thermostatId, nextTarget)
  }, [device.gatewayId, device.thermostatId, dialDragging, onTargetChange, readDialTarget])

  const handleDialKeyDown = useCallback((event) => {
    const step = event.shiftKey ? 1 : 0.5
    const keys = ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1
    const nextTarget = clamp(Math.round((displayTarget + direction * step) * 2) / 2, targetMin, targetMax)
    setDialTarget(nextTarget)
    onTargetChange(device.gatewayId, device.thermostatId, nextTarget)
  }, [device.gatewayId, device.thermostatId, displayTarget, onTargetChange])

  const enableAutoMode = useCallback(() => {
    const autoTarget = current == null || current > 21.5 ? 21.5 : 22
    setAutoMode(true)
    setDialTarget(autoTarget)
    onTargetChange(device.gatewayId, device.thermostatId, autoTarget)
  }, [current, device.gatewayId, device.thermostatId, onTargetChange])

  return (
    <section className="panel-section selected-card thermostat-control-card">
      <div className="thermostat-panel-actions">
      <button className="back-button" type="button" onClick={onBack}>
        Alle Geraete
      </button>
      <button className="panel-close-button" type="button" onClick={onClose} aria-label="Schliessen">Р вЂњРІР‚вЂќ</button>
      </div>

      <WetterWidget weather={weather} />

      <div className="thermostat-control-head">
        <span className="thermostat-big-icon" aria-hidden="true">
          <ApplianceGlyph device={device} />
        </span>
        <div>
          <p className="eyebrow">Thermostat</p>
          <h2>{device.title}</h2>
          <small>{device.online ? 'Ueber Gateway verbunden' : 'Keine Verbindung'}</small>
        </div>
      </div>

      <div
        className={`temperature-dial${dialDragging ? ' dragging' : ''}`}
        onPointerCancel={finishDialDrag}
        onPointerDown={beginDialDrag}
        onPointerMove={moveDialDrag}
        onPointerUp={finishDialDrag}
        ref={dialRef}
        style={{
          '--temp-progress': progress,
          '--knob-x': `${knobX}%`,
          '--knob-y': `${knobY}%`,
        }}
      >
        <svg viewBox="0 0 200 200" aria-label="Temperaturregler">
          <circle className="dial-track" cx="100" cy="100" r={radius} />
          <circle
            className="dial-progress"
            cx="100"
            cy="100"
            r={radius}
            strokeDasharray={`${dash} ${circumference - dash}`}
          />
        </svg>
        <div className="dial-value">
          <strong>
            <span className="temperature-number" key={displayTargetLabel}>{displayTargetLabel}Р’В°</span>
          </strong>
          <small>Ziel</small>
          <span>{current == null ? 'aktuell keine Daten' : `aktuell ${formatNumber(current)}Р’В°`}</span>
        </div>
        <button
          aria-label="Zum Aendern der Temperatur ziehen"
          aria-valuemax={targetMax}
          aria-valuemin={targetMin}
          aria-valuenow={displayTarget}
          className="dial-knob"
          onKeyDown={handleDialKeyDown}
          role="slider"
          type="button"
        />
      </div>

      <div className="thermostat-action-row">
        <button className={autoMode ? 'active' : ''} type="button" onClick={enableAutoMode}>
          Auto
        </button>
        <button type="button" onClick={() => setShowThermostatStats((value) => !value)}>
          Statistik
        </button>
      </div>

      {showThermostatStats && (
        <div className="thermostat-mini-stats">
          <span>
            <small>Ziel</small>
            <strong>{displayTargetLabel}Р’В°</strong>
          </span>
          <span>
            <small>Aktuell</small>
            <strong>{current == null ? '...' : `${formatNumber(current)}Р’В°`}</strong>
          </span>
          <span>
            <small>Ventil</small>
            <strong>{valve == null ? '...' : `${formatNumber(valve)}%`}</strong>
          </span>
        </div>
      )}

      <div className="selected-metrics thermostat-metrics">
        <MetricCard icon="C" label="Aktuell" value={current == null ? '...' : `${formatNumber(current)} Р’В°C`} />
        <MetricCard icon="%" label="Ventil" value={valve == null ? '...' : `${formatNumber(valve)}%`} />
        <MetricCard icon="BAT" label="Batterie" value={battery == null ? '...' : `${formatNumber(battery)}%`} />
        <MetricCard icon="RSSI" label="Verbindung" value={device.online ? 'Online' : 'Offline'} />
      </div>

      <div className={`thermostat-calibration ${device.errors?.length ? 'warn' : 'ok'}`}>
        <strong>{device.errors?.includes('not_calibrated') ? 'Kalibrierung erforderlich' : 'Betriebsbereit'}</strong>
        <span>
          {device.errors?.includes('not_calibrated')
            ? 'Thermostat nimmt Befehle an, das Ventil muss aber am Heizkoerper kalibriert werden.'
            : 'Die Zieltemperatur wird ueber das Shelly BLU Gateway gesendet.'}
        </span>
      </div>

      <p className="thermostat-status">{status}</p>
    </section>
  )
}

function WetterWidget({ weather }) {
  if (!weather || weather.status === 'loading') {
    return (
      <div className="weather-widget loading">
        <span aria-hidden="true">W</span>
        <div>
          <strong>Wetter</strong>
          <small>Standort wird ermittelt...</small>
        </div>
      </div>
    )
  }

  if (weather.status === 'error') {
    return (
      <div className="weather-widget">
        <span aria-hidden="true">РІВРѓ</span>
        <div>
          <strong>Wetter nicht verfuegbar</strong>
          <small>Geolokalisierung im Browser erlauben</small>
        </div>
      </div>
    )
  }

  return (
    <div className="weather-widget">
      <span aria-hidden="true">{weatherIcon(weather.code)}</span>
      <div>
        <strong>{weather.city}</strong>
        <small>{weather.description}</small>
      </div>
      <b>{formatNumber(weather.temperature)}Р’В°</b>
    </div>
  )
}

function weatherIcon(code) {
  if (code === 0) return 'РІВР‚'
  if ([1, 2].includes(code)) return 'РІвЂ”С’'
  if (code === 3) return 'РІВРѓ'
  if ([45, 48].includes(code)) return 'РІвЂ°вЂ№'
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'РІВвЂљ'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '*'
  if ([95, 96, 99].includes(code)) return '!'
  return 'РІвЂ”вЂ№'
}

const statsRangeOptions = [
  { id: 'hour', label: 'Stunde' },
  { id: 'day', label: 'Tag' },
  { id: 'week', label: 'Woche' },
  { id: 'month', label: 'Monat' },
]

const statsMetricOptions = [
  { id: 'watts', label: 'Leistung W' },
  { id: 'energy', label: 'Energie Wh' },
  { id: 'voltage', label: 'Spannung' },
  { id: 'temperature', label: 'Temperatur' },
]

function EnergieStatsModal({
  data,
  devices,
  deviceId,
  loading,
  metric,
  onClose,
  onDeviceIdChange,
  onMetricChange,
  onRangeChange,
  range,
}) {
  const summary = data?.summary || {}
  const shellyRows = (data?.deviceRows || []).map((row) => ({
    ...row,
    name: findDeviceTitleForEnergieRow(row, devices) || row.name,
  }))
  const noDataRows = devices
    .filter((device) => !shellyRows.some((row) => row.deviceId === (device.shellyId || device.id)))
    .map((device) => ({
      deviceId: device.id,
      name: device.title,
      hasData: false,
      online: false,
      enabled: Boolean(device.enabled),
      currentWatts: 0,
      totalWh: 0,
      averageWatts: 0,
      maxWatts: 0,
      lastUpdated: null,
    }))
  const rows = [...shellyRows, ...noDataRows]
  const comparison = rows.filter((row) => row.hasData).sort((a, b) => b.totalWh - a.totalWh)
  const maxComparison = Math.max(...comparison.map((row) => row.totalWh), 1)

  return (
    <div className="stats-modal-backdrop" role="presentation">
      <section className="stats-modal" role="dialog" aria-modal="true" aria-label="Energiestatistik">
        <header className="stats-modal-header">
          <div>
            <p className="eyebrow">Shelly Energie</p>
            <h2>Verbrauchsstatistik</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Schliessen">Р вЂњРІР‚вЂќ</button>
        </header>

        <div className="stats-toolbar">
          <SegmentedControl options={statsMetricOptions} value={metric} onChange={onMetricChange} />
        </div>

        <div className="stats-device-picker">
          <button className={deviceId === 'all' ? 'active' : ''} type="button" onClick={() => onDeviceIdChange('all')}>
            Alle Geraete
          </button>
          {(data?.devices || []).map((device) => {
            const label = findDeviceTitleForEnergieRow(device, devices) || device.name || device.modelName || device.id
            return (
              <button
                className={deviceId === device.id ? 'active' : ''}
                key={device.id}
                type="button"
                onClick={() => onDeviceIdChange(device.id)}
              >
                {label}
              </button>
            )
          })}
        </div>

        <div className="stats-kpi-grid">
          <StatsKpi label="Verbrauch" value={formatEnergieWithCost(summary.totalWh)} />
          <StatsKpi label="Durchschnittsleistung" value={`${formatNumber(summary.averageWatts)} W`} />
          <StatsKpi label="Lastspitze" value={`${formatNumber(summary.maxWatts)} W`} />
          <StatsKpi label="Online" value={summary.hasData ? `${summary.onlinePercent}%` : 'Keine Daten'} />
        </div>

        <div className="stats-content-grid">
          <section className="stats-chart-panel">
          <div className="section-title">
            <h2>{metricTitle(metric)}</h2>
            <div className="chart-period-controls">
              <SegmentedControl options={statsRangeOptions} value={range} onChange={onRangeChange} />
              <span>{summary.peakAt ? `Spitze: ${formatDateTime(summary.peakAt)}` : 'Warte auf Daten'}</span>
            </div>
          </div>
          {loading ? (
            <ChartEmptyState text="Shelly-Verlauf wird aktualisiert" />
          ) : data?.series?.length ? (
            <StatsLineChart data={data.series} metric={metric} />
          ) : (
            <ChartEmptyState text="Nicht genug Daten. Der Verlauf fuellt sich nach dem Verbinden von Shelly" />
          )}
          </section>

          <div className="stats-side-stack">
            <div className="stats-detail-grid">
          <section className="stats-table-card">
            <div className="section-title">
              <h2>Geraete</h2>
              <span>{rows.filter((row) => row.hasData).length} mit Daten</span>
            </div>
            <div className="stats-table">
              {rows.map((row) => (
                <div className="stats-row" key={row.deviceId}>
                  <i className={row.online ? 'on' : 'off'} />
                  <strong>{row.name}</strong>
                  <span>{row.hasData ? `${formatNumber(row.currentWatts)} W` : 'Keine Daten'}</span>
                  <span>{row.hasData ? formatEnergieWithCost(row.totalWh) : 'Keine Daten'}</span>
                </div>
              ))}
            </div>
          </section>

            </div>
          </div>
        </div>

        <section className="stats-comparison-card">
          <div className="section-title">
            <h2>Wer hat am meisten verbraucht</h2>
            <span>{formatEnergieWithCost(comparison.reduce((sum, row) => sum + row.totalWh, 0))}</span>
          </div>
          <div className="stats-comparison">
            {comparison.length ? comparison.map((row) => (
              <div key={row.deviceId}>
                <span>{row.name}</span>
                <i><b style={{ width: `${Math.max(4, (row.totalWh / maxComparison) * 100)}%` }} /></i>
                <strong>{formatEnergieWithCost(row.totalWh)}</strong>
              </div>
            )) : (
              <p>Noch kein realer Verbrauch fuer den gewaehlten Zeitraum.</p>
            )}
          </div>
        </section>
      </section>
    </div>
  )
}

function SegmentedControl({ options, value, onChange }) {
  return (
    <div className="stats-segmented">
      {options.map((option) => (
        <button
          className={value === option.id ? 'active' : ''}
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function StatsKpi({ label, value }) {
  return (
    <div className="stats-kpi-card">
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  )
}

function ChartEmptyState({ text }) {
  return <div className="chart-empty">{text}</div>
}

const socketDashboardRaeume = [
  { id: 'living-tv', modelId: 'TV', room: 'Wohnzimmer', label: 'TV-Bereich', watts: 220, state: 'active', x: 50, y: 17, icon: 'TV' },
  { id: 'kitchen-fridge', modelId: 'fridge', room: 'KР вЂњРЎВche', label: 'KР вЂњРЎВhlschrank', watts: 1200, state: 'high', x: 82, y: 18, icon: 'FR' },
  { id: 'bed-charger', modelId: 'fridge-demo', room: 'Schlafzimmer', label: 'Ladegeraet', watts: 0, state: 'inactive', x: 8, y: 66, icon: 'LD' },
  { id: 'hall-router', modelId: 'socket', room: 'Flur', label: 'Router', watts: 18, state: 'active', x: 48, y: 82, icon: 'RT' },
  { id: 'bath-washer', modelId: 'microwave', room: 'Bad', label: 'Waschmaschine', watts: 55, state: 'active', x: 74, y: 82, icon: 'WM' },
]

const widgetLayoutStorageKey = 'aix-home-widget-layout-v32'
const hiddenWidgetsStorageKey = 'aix-home-hidden-widgets'
const widgetSlotGap = 24
const widgetSlotPadding = 22
const widgetSlotWidth = 340
const widgetSizes = {
  high: { width: 340, height: 430 },
  low: { width: 340, height: 236 },
  large: { width: 704, height: 430 },
}
const widgetTypes = {
  climate: 'high',
  energy: 'low',
  rooms: 'large',
  weather: 'low',
  model: 'large',
}
const verticalColumnExclusiveWidgetIds = new Set(['climate', 'model', 'rooms'])
const defaultWidgetLayout = {
  climate: { x: 22, y: 286 },
  energy: { x: 410, y: 286 },
  rooms: { x: 22, y: 454 },
  weather: { x: 22, y: 22 },
  model: { x: 410, y: 22 },
}

function ModularHomeScreen({
  devices,
  deviceLocks,
  devicePlacements,
  energyOverview,
  kioskShortcut,
  kioskMode = false,
  modelFile,
  modelUrl,
  onGeraeteDetected,
  onKioskShortcutHandled,
  onOpenClimate,
  onOpenDevices,
  onOpenLights,
  onOpenRooms,
  onPlaceDevice,
  onSetPlacementHeight,
  onSetPlacementLabelScale,
  onSetThermostatTarget,
  onRenameDevice,
  onRemoveDeviceFromRoom,
  onOpenDevice,
  onSelectDevice,
  onSetDeviceImage,
  onSetDeviceEnabled,
  onSetRoomThermostatTargets,
  onToggleDevice,
  onToggleDeviceLock,
  thermostatGateways,
  weather,
}) {
  const [modelExpanded, setModelExpanded] = useState(false)
  const [modelWidgetStatus, setModelWidgetStatus] = useState('')
  const [modelPlacementDeviceId, setModelPlacementDeviceId] = useState('')
  const [modelDetailDeviceId, setModelDetailDeviceId] = useState('')
  const [modelBounds, setModelBounds] = useState({ minY: 0, maxY: 1 })
  const [widgetsEditing, setWidgetsEditing] = useState(false)
  const [roomsFullscreen, setRoomsFullscreen] = useState(false)
  const thermostat = thermostatGateways.flatMap((gateway) => gateway.thermostats || []).find((item) => (
    item.currentC != null || item.targetC != null
  ))
  const currentTemp = Number.isFinite(Number(thermostat?.currentC)) ? Number(thermostat.currentC) : 22
  const targetTemp = 22
  const humidity = 45
  const hasWeatherData = isWeatherReady(weather)
  const weatherTemp = hasWeatherData && Number.isFinite(Number(weather.temperature)) ? Number(weather.temperature) : 18
  const weatherDescription = hasWeatherData && weather.description ? weather.description : 'Partly cloudy'
  const weatherCity = hasWeatherData && weather.city ? weather.city : 'Detecting location'
  const modelMarkerDevices = useMemo(() => [
    ...devices,
    ...buildRoomTemperatureMarkers(devices, currentTemp),
  ], [currentTemp, devices])
  const modelDetailDevice = useMemo(() => (
    modelMarkerDevices.find((device) => device.id === modelDetailDeviceId && device.markerType !== 'roomTemperature') || null
  ), [modelDetailDeviceId, modelMarkerDevices])
  const openModelMarkerDevice = useCallback((id) => {
    if (modelPlacementDeviceId) return
    const device = modelMarkerDevices.find((item) => item.id === id)
    if (!device || device.markerType === 'roomTemperature') {
      setModelPlacementDeviceId(id)
      return
    }
    setModelDetailDeviceId(id)
    setModelPlacementDeviceId('')
  }, [modelMarkerDevices, modelPlacementDeviceId])
  const selectModelPlacementDevice = useCallback((id) => {
    setModelDetailDeviceId('')
    setModelPlacementDeviceId(id)
  }, [])
  const homeWidgets = useMemo(() => [
    {
      id: 'climate',
      type: 'high',
      content: <ClimateWidget currentTemp={currentTemp} humidity={humidity} roomName="Living room" targetTemp={targetTemp} />,
    },
    {
      id: 'weather',
      type: 'low',
      content: (
        <WeatherWidget
          city={weatherCity}
          code={weather?.code}
          description={weatherDescription}
          status={weather?.status}
          temperature={weatherTemp}
          windSpeed={weather?.windSpeed}
        />
      ),
    },
    {
      id: 'energy',
      type: 'low',
      content: <EnergyWidget energyOverview={energyOverview} />,
    },
    {
      id: 'model',
      type: 'large',
      content: (
        <ModelWidgetPlaceholder
          devices={modelMarkerDevices}
          deviceLocks={deviceLocks}
          devicePlacements={devicePlacements}
          energyOverview={energyOverview}
          modelFile={modelFile}
          modelUrl={modelUrl}
          onExpand={() => setModelExpanded(true)}
          onGeraeteDetected={onGeraeteDetected}
          onSetThermostatTarget={onSetThermostatTarget}
          onToggleDevice={onToggleDevice}
          setLoadingState={setModelWidgetStatus}
          weather={weather}
        />
      ),
    },
    {
      id: 'rooms',
      type: 'large',
      content: (
        <RoomsWidget
          devices={devices}
          deviceLocks={deviceLocks}
          energyOverview={energyOverview}
          onOpenDevice={onOpenDevice}
          onRenameDevice={onRenameDevice}
          onRemoveDeviceFromRoom={onRemoveDeviceFromRoom}
          onSetDeviceImage={onSetDeviceImage}
          onSetDeviceEnabled={onSetDeviceEnabled}
          onSetRoomThermostatTargets={onSetRoomThermostatTargets}
          onToggleDevice={onToggleDevice}
          onToggleDeviceLock={onToggleDeviceLock}
          roomTemp={currentTemp}
          weather={weather}
        />
      ),
    },
  ], [currentTemp, deviceLocks, devices, devicePlacements, energyOverview, humidity, modelFile, modelMarkerDevices, modelUrl, onGeraeteDetected, onOpenDevice, onRenameDevice, onRemoveDeviceFromRoom, onSetDeviceEnabled, onSetDeviceImage, onSetRoomThermostatTargets, onToggleDevice, onToggleDeviceLock, targetTemp, weather, weatherCity, weatherDescription, weatherTemp])

  const handleShortcutFocus = useCallback((shortcut) => {
    const shortcutTargets = {
      climate: 'climate',
      lights: 'rooms',
    }
    if (shortcut === 'rooms') {
      if (kioskMode && onOpenRooms) {
        onOpenRooms()
        return true
      }
      setRoomsFullscreen(true)
      return true
    }
    const widgetId = shortcutTargets[shortcut]
    if (!widgetId) return false
    window.requestAnimationFrame(() => {
      const widget = document.querySelector(`[data-widget-id="${widgetId}"]`)
      if (!widget) return
      widget.classList.add('kiosk-shortcut-focus')
      widget.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
      window.setTimeout(() => widget.classList.remove('kiosk-shortcut-focus'), 1600)
    })
    return true
  }, [kioskMode, onOpenRooms])

  useEffect(() => {
    if (!kioskShortcut) return
    const handled = handleShortcutFocus(kioskShortcut)
    if (handled) onKioskShortcutHandled?.()
  }, [handleShortcutFocus, kioskShortcut, onKioskShortcutHandled])

  useEffect(() => {
    const handleShortcutEvent = (event) => {
      if (event.detail === 'rooms') {
        setRoomsFullscreen(true)
        return
      }
      handleShortcutFocus(event.detail)
    }
    window.addEventListener('aix-kiosk-shortcut', handleShortcutEvent)
    return () => window.removeEventListener('aix-kiosk-shortcut', handleShortcutEvent)
  }, [handleShortcutFocus])

  return (
    <main className="modular-home-screen">
      <header className="modular-home-header">
        <div className="modular-home-brand">
          <img src="/assets/aix-home-logo.png" alt="AIX Home" />
        </div>
        <div className="modular-home-actions">
          <button className={widgetsEditing ? 'active' : ''} type="button" onClick={() => setWidgetsEditing((value) => !value)}>
            {widgetsEditing ? 'Done' : 'Edit'}
          </button>
        </div>
      </header>

      <WidgetCanvas editing={widgetsEditing} onEditingChange={setWidgetsEditing} widgets={homeWidgets} />

      <BottomNav
        active={roomsFullscreen ? 'rooms' : 'home'}
        onOpenAutomation={() => handleShortcutFocus('automation')}
        onOpenClimate={kioskMode && onOpenClimate ? onOpenClimate : () => handleShortcutFocus('climate')}
        onOpenDevices={onOpenDevices}
        onOpenLights={onOpenLights}
        onOpenHome={() => setRoomsFullscreen(false)}
        onOpenRooms={kioskMode && onOpenRooms ? onOpenRooms : () => setRoomsFullscreen(true)}
        onOpenSettings={() => handleShortcutFocus('settings')}
        variant={kioskMode ? 'kiosk' : 'default'}
      />

      {roomsFullscreen && (
        <div className="kiosk-rooms-fullscreen" role="dialog" aria-modal="true" aria-label="Rooms">
          <section className="kiosk-rooms-fullscreen-panel">
            <button className="kiosk-rooms-fullscreen-close" type="button" onClick={() => setRoomsFullscreen(false)} aria-label="Close rooms">
              x
            </button>
            <RoomsWidget
              devices={devices}
              deviceLocks={deviceLocks}
              energyOverview={energyOverview}
              onOpenDevice={onOpenDevice}
              onRenameDevice={onRenameDevice}
              onRemoveDeviceFromRoom={onRemoveDeviceFromRoom}
              onSetDeviceImage={onSetDeviceImage}
              onSetDeviceEnabled={onSetDeviceEnabled}
              onSetRoomThermostatTargets={onSetRoomThermostatTargets}
              onToggleDevice={onToggleDevice}
              onToggleDeviceLock={onToggleDeviceLock}
              roomTemp={currentTemp}
              weather={weather}
            />
          </section>
        </div>
      )}

      {modelExpanded && (
        <div className="model-expanded-backdrop" role="dialog" aria-modal="true" aria-label="3D model preview">
          <section className={`model-expanded-panel${modelDetailDevice ? ' device-detail-open' : ''}`}>
            <button className="model-expanded-close" type="button" onClick={() => setModelExpanded(false)} aria-label="Close 3D model">
              <span />
              <span />
            </button>
            <ThreeViewer
              autoRotate={!modelPlacementDeviceId}
              devices={modelMarkerDevices}
              devicePlacements={devicePlacements}
              grid={false}
              labelVariant="none"
              modelFile={modelFile}
              modelUrl={modelUrl}
              onGeraeteDetected={onGeraeteDetected}
              onModelBoundsChange={setModelBounds}
              onOpenSurfaceDevice={openModelMarkerDevice}
              onPlaceDevice={onPlaceDevice}
              onSelectDevice={openModelMarkerDevice}
              onToggleDevice={onToggleDevice}
              placementDeviceId={modelPlacementDeviceId}
              placementMode="surface"
              sceneBackground="#fbfbfa"
              selectedView="angle"
              setLoadingState={setModelWidgetStatus}
              softScene
              surfaceMarkersInteractive={false}
              wireframe={false}
            />
            {modelDetailDevice && (
              <aside className="model-device-detail-panel" aria-label={`${modelDetailDevice.title} details`}>
                {modelDetailDevice.kind === 'thermostat' ? (
                  <ThermostatModalPanel
                    device={modelDetailDevice}
                    locked={deviceLocks?.[modelDetailDevice.id]?.locked}
                    onClose={() => setModelDetailDeviceId('')}
                    onTargetChange={onSetThermostatTarget}
                    presentation="anchored"
                    weather={weather}
                  />
                ) : (
                  <SmartPlugModal
                    device={modelDetailDevice}
                    energyOverview={energyOverview}
                    locked={deviceLocks?.[modelDetailDevice.id]?.locked}
                    onClose={() => setModelDetailDeviceId('')}
                    onOpenStats={() => {}}
                    onToggle={() => onToggleDevice(modelDetailDevice.id)}
                    presentation="anchored"
                  />
                )}
              </aside>
            )}
            <ModelPlacementLayer
              devices={modelMarkerDevices}
              devicePlacements={devicePlacements}
              onOpenDevice={onOpenDevice}
              onPlaceDevice={onPlaceDevice}
              onSetPlacementHeight={onSetPlacementHeight}
              onSetPlacementLabelScale={onSetPlacementLabelScale}
              modelBounds={modelBounds}
              selectedDeviceId={modelPlacementDeviceId}
              setSelectedDeviceId={selectModelPlacementDevice}
            />
            {modelWidgetStatus && <div className="model-expanded-status">{modelWidgetStatus}</div>}
          </section>
        </div>
      )}
    </main>
  )
}

function ModelPlacementLayer({
  devices,
  devicePlacements,
  modelBounds,
  onOpenDevice,
  onPlaceDevice,
  onSetPlacementHeight,
  onSetPlacementLabelScale,
  selectedDeviceId,
  setSelectedDeviceId,
}) {
  const [activeRoomId, setActiveRoomId] = useState(() => readStoredDeviceRooms().filter((room) => room.id !== neutralDeviceRoomId)[0]?.id || neutralDeviceRoomId)
  const rooms = useMemo(() => {
    const storedRooms = readStoredDeviceRooms().filter((room) => room.id !== neutralDeviceRoomId)
    return [
      { id: neutralDeviceRoomId, image: '/assets/rooms/all.png', name: 'Neutral' },
      ...storedRooms,
    ]
  }, [])
  const roomAssignments = useMemo(() => readStoredDeviceRoomAssignments(), [])
  const roomDevices = useMemo(() => rooms.map((room) => ({
    ...room,
    devices: [
      ...(room.id === neutralDeviceRoomId
        ? []
        : devices.filter((device) => device.markerType === 'roomTemperature' && device.roomId === room.id)
      ),
      ...devices.filter((device) => {
        if (!device?.id || device.markerType === 'roomTemperature') return false
      if (device.kind !== 'thermostat' && !device.live) return false
      const assigned = roomAssignments[device.id] || neutralDeviceRoomId
      return assigned === room.id
      }),
    ],
  })), [devices, roomAssignments, rooms])
  const activeRoom = roomDevices.find((room) => room.id === activeRoomId) || roomDevices[0]
  const selectedDevice = devices.find((device) => device.id === selectedDeviceId)
  const selectedPlacement = selectedDeviceId ? devicePlacements[selectedDeviceId] : null
  const selectedPoint = selectedPlacement?.mode === 'surface' ? selectedPlacement.point : null
  const selectedLabelScale = clamp(Number(selectedPlacement?.labelScale) || 1, 0.7, 2.2)
  const minY = Number.isFinite(Number(modelBounds?.minY)) ? Number(modelBounds.minY) : 0
  const maxY = Number.isFinite(Number(modelBounds?.maxY)) ? Number(modelBounds.maxY) : Math.max(minY + 1, 1)
  const heightRange = Math.max(maxY - minY, 0.1)
  const heightMaxY = selectedDevice?.markerType === 'roomTemperature' ? maxY + heightRange : maxY
  const heightPercent = selectedPoint
    ? Math.round(((clamp(Number(selectedPoint.y), minY, heightMaxY) - minY) / Math.max(heightMaxY - minY, 0.1)) * 100)
    : 0

  return (
    <>
      <div className="model-device-dock">
        <header>
          <strong>Devices</strong>
          <small>Select or drag onto the model</small>
        </header>
        <div className="model-room-tabs">
          {roomDevices.map((room) => (
            <button
              className={room.id === activeRoom?.id ? 'active' : ''}
              key={room.id}
              type="button"
              onClick={() => setActiveRoomId(room.id)}
            >
              <img src={room.image} alt="" />
              <span>{room.name}</span>
            </button>
          ))}
        </div>
        <div className="model-room-devices">
          {activeRoom?.devices.length ? activeRoom.devices.map((device) => (
            <button
              className={`${selectedDeviceId === device.id ? 'active' : ''}${devicePlacements[device.id]?.mode === 'surface' ? ' placed' : ''}`}
              draggable
              key={device.id}
              type="button"
              onClick={() => setSelectedDeviceId(selectedDeviceId === device.id ? '' : device.id)}
              onDragStart={(event) => {
                event.dataTransfer.setData('text/device-id', device.id)
                setSelectedDeviceId(device.id)
              }}
            >
              {device.markerType === 'roomTemperature' ? (
                <b className="model-room-temp-icon">{formatNumber(device.temperature)}°</b>
              ) : (
                <img src={normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage(getDeviceCardKind(device)), getDeviceCardKind(device))} alt="" />
              )}
              <span>{device.title}</span>
            </button>
          )) : (
            <p>No devices in this room</p>
          )}
        </div>
      </div>
      {selectedDevice && selectedPoint && (
        <aside className="model-height-panel" aria-label="Marker height">
          <header>
            <small>Marker height</small>
            <strong>{selectedDevice.title}</strong>
          </header>
          <div className="model-height-slider">
            <span>Top</span>
            <input
              aria-label="Marker height"
              max={heightMaxY}
              min={minY}
              onChange={(event) => onSetPlacementHeight?.(selectedDevice.id, event.target.value, { minY, maxY: heightMaxY })}
              step={Math.max(heightMaxY - minY, 0.1) / 120}
              type="range"
              value={clamp(Number(selectedPoint.y), minY, heightMaxY)}
            />
            <span>Floor</span>
          </div>
          <p>{heightPercent}%</p>
          {selectedDevice?.markerType === 'roomTemperature' && (
            <div className="model-label-size-control">
              <small>Text size</small>
              <input
                aria-label="Room label size"
                max="2.2"
                min="0.7"
                onChange={(event) => onSetPlacementLabelScale?.(selectedDevice.id, event.target.value)}
                step="0.05"
                type="range"
                value={selectedLabelScale}
              />
              <p>{Math.round(selectedLabelScale * 100)}%</p>
            </div>
          )}
        </aside>
      )}
    </>
  )
}

function KioskRoomsScreen({
  devices = [],
  deviceLocks = {},
  onOpenClimate,
  onOpenDevice,
  onOpenHome,
  onOpenLights,
  onSetDeviceEnabled,
}) {
  const visibleDevices = useMemo(() => devices
    .filter((device) => device.live && (device.shellyId || device.kind === 'thermostat'))
    .map((device) => {
      const fallbackKind = getDeviceCardKind(device)
      const isThermostat = device.kind === 'thermostat'
      const thermostatTarget = Number(device.targetC)
      return {
        id: device.id,
        title: device.title || device.shellyName || device.name || device.id,
        kindLabel: device.deviceTypeLabel || (isThermostat ? 'Thermostat' : (device.type || 'Device')),
        image: normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage(fallbackKind), fallbackKind),
        enabled: isThermostat ? !(Number.isFinite(thermostatTarget) && thermostatTarget <= 4.5) : Boolean(device.enabled),
        locked: Boolean(deviceLocks[device.id]?.locked),
        online: device.online !== false,
        commandPending: Boolean(device.commandPending),
        value: isThermostat && device.currentC != null
          ? `${formatNumber(device.currentC)}°C`
          : Number.isFinite(Number(device.watts))
            ? `${formatNumber(device.watts)} W`
            : '',
      }
    }), [devices, deviceLocks])

  const toggleDevice = (event, device) => {
    event.stopPropagation()
    if (device.locked || !device.online) return
    onSetDeviceEnabled?.(device.id, !device.enabled)
  }

  return (
    <main className="kiosk-rooms-screen kiosk-devices-screen kiosk-room-cards-screen">
      <section className="kiosk-device-panel" aria-label="Devices">
        <header className="kiosk-interface-header">
          <div>
            <h1>Devices</h1>
          </div>
          <p>{visibleDevices.length} devices</p>
        </header>

        <div className="kiosk-device-grid">
          {visibleDevices.map((device) => (
            <button
              className={`kiosk-device-card${device.enabled ? ' active' : ''}${device.online ? '' : ' offline'}${device.locked ? ' locked' : ''}${device.commandPending ? ' pending' : ''}`}
              key={device.id}
              type="button"
              onClick={() => onOpenDevice?.(device.id)}
            >
              <span className={`kiosk-device-status${device.online ? '' : ' off'}`} />
              {device.locked && <span className="kiosk-device-lock">Lock</span>}
              <span className="kiosk-device-image">
                <img src={device.image} alt="" />
              </span>
              <strong>{device.title}</strong>
              <small>{device.kindLabel}</small>
              {device.value && <em>{device.value}</em>}
              <span
                className={`kiosk-device-switch${device.enabled ? ' on' : ''}`}
                role="switch"
                aria-checked={device.enabled}
                aria-label={`${device.title} power`}
                onClick={(event) => toggleDevice(event, device)}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <b>{device.enabled ? 'On' : 'Off'}</b>
                <i />
              </span>
            </button>
          ))}
          {!visibleDevices.length && (
            <div className="kiosk-device-empty">
              <strong>No devices</strong>
              <span>Add Shelly devices from the main app.</span>
            </div>
          )}
        </div>
      </section>

      <BottomNav
        active="rooms"
        onOpenClimate={onOpenClimate}
        onOpenHome={onOpenHome}
        onOpenLights={onOpenLights}
        onOpenRooms={() => {}}
        variant="kiosk"
      />
    </main>
  )
}

function KioskClimateScreen({ devices = [], onOpenHome, onOpenLights, onOpenRooms, onSetRoomThermostatTargets, roomTemp }) {
  const modeOptions = [
    { id: 'ai', label: 'AI', target: 21.5 },
    { id: 'comfort', label: 'Comfort', target: 22 },
    { id: 'eco', label: 'Eco', target: 18 },
    { id: 'manual', label: 'Manual', target: null },
    { id: 'off', label: 'Off', target: 4 },
  ]
  const rooms = useMemo(() => readStoredDeviceRooms()
    .filter((room) => room.id !== neutralDeviceRoomId)
    .map((room) => {
      const thermostats = getThermostatsForRoom(room, devices)
      const temps = thermostats.map((device) => Number(device.currentC)).filter(Number.isFinite)
      const targets = thermostats.map((device) => Number(device.targetC)).filter(Number.isFinite)
      const controlState = readStoredRoomControlState(room.id)
      return {
        ...room,
        currentTemp: temps.length ? temps.reduce((sum, value) => sum + value, 0) / temps.length : null,
        mode: controlState.climateMode,
        modeTargets: controlState.modeTargets,
        targetTemp: targets.length ? targets.reduce((sum, value) => sum + value, 0) / targets.length : controlState.targetTemp,
        thermostats,
      }
    }), [devices, roomTemp])
  const [selectedRoomId, setSelectedRoomId] = useState('')
  const selectedRoom = rooms.find((room) => room.id === selectedRoomId)
  const [draftTarget, setDraftTarget] = useState(22)
  const [draftMode, setDraftMode] = useState('comfort')

  useEffect(() => {
    if (!selectedRoom) return
    setDraftTarget(Math.round((Number(selectedRoom.targetTemp) || 22) * 2) / 2)
    setDraftMode(selectedRoom.mode || 'comfort')
  }, [selectedRoom?.id, selectedRoom?.mode, selectedRoom?.targetTemp])

  const persistRoomClimate = (room, mode, target) => {
    if (!room?.id) return
    const previous = readStoredRoomControlState(room.id)
    writeStoredRoomControlState(room.id, {
      ...previous,
      climateMode: mode,
      targetTemp: target,
      modeTargets: {
        ...previous.modeTargets,
        ...(mode && ['ai', 'comfort', 'eco'].includes(mode) ? { [mode]: target } : {}),
      },
    })
  }

  const applyTarget = (value) => {
    const next = Math.round(clamp(Number(value), 4, 30) * 2) / 2
    setDraftTarget(next)
    setDraftMode('manual')
    persistRoomClimate(selectedRoom, 'manual', next)
    if (selectedRoom?.thermostats?.length) {
      onSetRoomThermostatTargets?.(selectedRoom.thermostats, next)
    }
  }

  const applyMode = (mode) => {
    if (!selectedRoom) return
    const previousTargets = selectedRoom.modeTargets || normalizeRoomModeTargets()
    const nextTarget = mode.id === 'manual'
      ? draftTarget
      : mode.id === 'ai'
        ? Number(previousTargets.ai) || mode.target
        : mode.id === 'comfort'
          ? Number(previousTargets.comfort) || mode.target
          : mode.id === 'eco'
            ? Number(previousTargets.eco) || mode.target
            : mode.target
    const roundedTarget = Math.round(clamp(Number(nextTarget), 4, 30) * 2) / 2
    setDraftMode(mode.id)
    setDraftTarget(roundedTarget)
    persistRoomClimate(selectedRoom, mode.id, roundedTarget)
    if (selectedRoom.thermostats?.length) {
      onSetRoomThermostatTargets?.(selectedRoom.thermostats, roundedTarget)
    }
  }

  return (
    <main className="kiosk-climate-screen kiosk-room-cards-screen">
      <KioskRoomCards
        rooms={rooms}
        eyebrow="Climate"
        title="Room climate"
        countLabel={`${rooms.length} rooms`}
        variant="climate"
        onRoomClick={(room) => setSelectedRoomId(room.id)}
      />

      {selectedRoom && (
        <section className="kiosk-climate-slider-overlay" role="dialog" aria-modal="true" aria-label={`${selectedRoom.name} temperature`}>
          <button className="kiosk-climate-close" type="button" onClick={() => setSelectedRoomId('')} aria-label="Close">x</button>
          <div className="kiosk-climate-slider-card">
            <header>
              <small>{selectedRoom.name}</small>
              <strong>{formatNumber(draftTarget)}&deg;C</strong>
              <span>Target temperature</span>
            </header>
            <input
              aria-label={`${selectedRoom.name} target temperature`}
              max="30"
              min="4"
              step="0.5"
              style={{ '--kiosk-temp-progress': `${((draftTarget - 4) / 26) * 100}%` }}
              type="range"
              value={draftTarget}
              onChange={(event) => applyTarget(event.target.value)}
            />
            <p><span>4&deg;</span><span>30&deg;</span></p>
            <div className="kiosk-climate-mode-row" role="group" aria-label="Climate mode">
              {modeOptions.map((mode) => (
                <button
                  className={draftMode === mode.id ? 'active' : ''}
                  key={mode.id}
                  type="button"
                  onClick={() => applyMode(mode)}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <footer>
              {selectedRoom.thermostats?.length
                ? `${selectedRoom.thermostats.length} thermostat${selectedRoom.thermostats.length === 1 ? '' : 's'} synced`
                : 'No thermostat in this room'}
            </footer>
          </div>
        </section>
      )}

      <BottomNav
        active="climate"
        onOpenClimate={() => {}}
        onOpenHome={onOpenHome}
        onOpenLights={onOpenLights}
        onOpenRooms={onOpenRooms}
        variant="kiosk"
      />
    </main>
  )
}

function KioskLightsScreen({ devices = [], onOpenClimate, onOpenHome, onOpenRooms, onSetDeviceEnabled }) {
  const [lightOverrides, setLightOverrides] = useState({})
  const rooms = useMemo(() => readStoredDeviceRooms()
    .filter((room) => room.id !== neutralDeviceRoomId)
    .map((room) => {
      const roomDevices = getRealDevicesForRoom(room, devices, readStoredDeviceRoomAssignments())
      const lights = roomDevices.filter(isLightRoomDevice).map((device) => (
        Object.prototype.hasOwnProperty.call(lightOverrides, device.id)
          ? { ...device, enabled: typeof lightOverrides[device.id] === 'object' ? lightOverrides[device.id].enabled : lightOverrides[device.id] }
          : device
      ))
      return {
        ...room,
        lights,
        lightCount: lights.length,
        hasActiveLight: lights.some((device) => device.enabled),
        allLightsOn: lights.length > 0 && lights.every((device) => device.enabled),
      }
    }), [devices, lightOverrides])

  useEffect(() => {
    setLightOverrides((current) => {
      const next = { ...current }
      let changed = false
      const now = Date.now()
      devices.forEach((device) => {
        const override = next[device.id]
        if (!override) return
        const enabled = typeof override === 'object' ? override.enabled : override
        const expiresAt = typeof override === 'object' ? override.expiresAt : 0
        if (device.enabled === enabled || (expiresAt && expiresAt < now)) {
          delete next[device.id]
          changed = true
        }
      })
      return changed ? next : current
    })
  }, [devices])

  const toggleRoomLights = (room) => {
    const nextEnabled = !room.allLightsOn
    setLightOverrides((current) => ({
      ...current,
      ...Object.fromEntries(room.lights.map((device) => [
        device.id,
        { enabled: nextEnabled, expiresAt: Date.now() + shellyCommandTimeoutMs },
      ])),
    }))
    room.lights
      .filter((device) => device.online !== false)
      .forEach((device) => onSetDeviceEnabled?.(device.id, nextEnabled))
  }

  return (
    <main className="kiosk-lights-screen kiosk-room-cards-screen">
      <KioskRoomCards
        rooms={rooms}
        eyebrow="Lighting"
        title="Room lights"
        countLabel={`${rooms.reduce((sum, room) => sum + room.lightCount, 0)} lights connected`}
        variant="lights"
        onRoomClick={toggleRoomLights}
      />

      <BottomNav
        active="lights"
        onOpenClimate={onOpenClimate}
        onOpenHome={onOpenHome}
        onOpenLights={() => {}}
        onOpenRooms={onOpenRooms}
        variant="kiosk"
      />
    </main>
  )
}

function KioskRoomCards({ countLabel, eyebrow, onRoomClick, rooms = [], title, variant = 'rooms' }) {
  const tapRef = useRef({ id: '', at: 0 })
  const triggerRoom = useCallback((event, room) => {
    event.preventDefault()
    event.stopPropagation()
    const now = Date.now()
    if (tapRef.current.id === room.id && now - tapRef.current.at < 320) return
    tapRef.current = { id: room.id, at: now }
    onRoomClick?.(room)
  }, [onRoomClick])

  return (
    <section className={`kiosk-room-card-panel ${variant}`} aria-label={title}>
      <header className="kiosk-interface-header">
        <div>
          <span>{eyebrow}</span>
          <h1>{title}</h1>
        </div>
        <p>{countLabel}</p>
      </header>
      <div className="kiosk-room-card-grid" aria-label={title}>
        {rooms.map((room) => {
          const isLights = variant === 'lights'
          const isClimate = variant === 'climate'
          const isActive = isLights && room.hasActiveLight
          const temperature = Number.isFinite(Number(room.currentTemp)) ? formatNumber(room.currentTemp) : ''
          const lightLabel = room.lightCount === 1 ? '1 Light' : `${room.lightCount || 0} Lights`
          return (
            <button
              className={`room-control-card kiosk-room-card${isActive ? ' active light-active' : ''}${isClimate ? ' climate' : ''}`}
              key={room.id}
              type="button"
              onClick={(event) => triggerRoom(event, room)}
              onMouseDown={(event) => triggerRoom(event, room)}
              onPointerDown={(event) => triggerRoom(event, room)}
              onTouchStart={(event) => triggerRoom(event, room)}
            >
              <img src={room.image} alt="" />
              <span className="room-control-shade" />
              {isActive && <span className="kiosk-room-light-glow" />}
              <span className="room-control-title">{room.name}</span>
              {isClimate ? (
                <span className="room-control-temp">{temperature ? `${temperature}°C` : 'No thermostat'}</span>
              ) : isLights ? (
                <span className="room-control-temp">{lightLabel}</span>
              ) : null}
            </button>
          )
        })}
      </div>
    </section>
  )
}

function kioskRoomIcon(index) {
  return ['⌂', '▤', '▱', '◴', '✦', '□'][index % 6]
}

function BottomNav({ active = 'home', onOpenAutomation, onOpenClimate, onOpenDevices, onOpenHome, onOpenLights, onOpenRooms, onOpenSettings, variant = 'default' }) {
  const kioskNavTapRef = useRef({ id: '', at: 0 })
  const navItems = variant === 'kiosk'
    ? [
      { id: 'home', label: 'Home', action: onOpenHome },
      { id: 'lights', label: 'Lights', action: onOpenLights },
      { id: 'climate', label: 'Climate', action: onOpenClimate },
      { id: 'rooms', label: 'Devices', action: onOpenRooms },
    ]
    : [
      { id: 'home', label: 'Home', action: onOpenHome },
      { id: 'rooms', label: 'Rooms', action: onOpenRooms },
      { id: 'automation', label: 'Automation', action: onOpenAutomation },
      { id: 'devices', label: 'Devices', action: onOpenDevices },
      { id: 'settings', label: 'Settings', action: onOpenSettings },
    ]

  if (variant === 'kiosk') {
    return (
      <KioskBottomNav
        active={active}
        items={navItems}
      />
    )
  }

  const handleNavAction = (event, item) => {
    event.preventDefault()
    event.stopPropagation()
    item.action?.()
  }

  return (
    <nav className={`modular-bottom-nav${variant === 'kiosk' ? ' kiosk-bottom-nav' : ''}`} aria-label="Main navigation">
      {navItems.map((item) => (
        <button
          aria-current={active === item.id ? 'page' : undefined}
          className={active === item.id ? 'active' : ''}
          data-screen-target={item.id}
          key={item.id}
          type="button"
          onClick={(event) => handleNavAction(event, item)}
        >
          <NavIcon id={item.id} />
          {item.label}
        </button>
      ))}
    </nav>
  )
}

function KioskBottomNav({ active, items }) {
  const tapRef = useRef({ id: '', at: 0 })
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const trigger = useCallback((event, item) => {
    event.preventDefault()
    event.stopPropagation()
    const now = Date.now()
    if (tapRef.current.id === item.id && now - tapRef.current.at < 320) return
    tapRef.current = { id: item.id, at: now }
    item.action?.()
  }, [])

  const nav = (
    <div
      className="kiosk-portal-bottom-nav"
      aria-label="Main navigation"
      role="navigation"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDownCapture={(event) => event.stopPropagation()}
      onTouchStartCapture={(event) => event.stopPropagation()}
    >
      {items.map((item) => (
        <div
          aria-current={active === item.id ? 'page' : undefined}
          className={`kiosk-portal-nav-item${active === item.id ? ' active' : ''}`}
          data-screen-target={item.id}
          key={item.id}
          role="button"
          tabIndex={0}
          onClick={(event) => trigger(event, item)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') trigger(event, item)
          }}
          onMouseDown={(event) => trigger(event, item)}
          onPointerDown={(event) => trigger(event, item)}
          onTouchStart={(event) => trigger(event, item)}
        >
          {item.label}
        </div>
      ))}
    </div>
  )

  if (!mounted || typeof document === 'undefined') return nav
  return createPortal(nav, document.body)
}

function NavIcon({ id }) {
  const common = {
    'aria-hidden': 'true',
    className: 'bottom-nav-icon',
    fill: 'none',
    viewBox: '0 0 24 24',
  }
  if (id === 'home') {
    return (
      <svg {...common}>
        <path d="M4 11.5 12 4l8 7.5" />
        <path d="M6.5 10.5V20h11v-9.5" />
        <path d="M10 20v-5h4v5" />
      </svg>
    )
  }
  if (id === 'rooms') {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="14" rx="3" />
        <path d="M12 5v14" />
        <path d="M4 12h16" />
      </svg>
    )
  }
  if (id === 'automation') {
    return (
      <svg {...common}>
        <path d="M12 3v3" />
        <path d="M12 18v3" />
        <path d="M3 12h3" />
        <path d="M18 12h3" />
        <circle cx="12" cy="12" r="4" />
        <path d="m16.5 7.5 1.8-1.8" />
        <path d="m5.7 18.3 1.8-1.8" />
        <path d="m16.5 16.5 1.8 1.8" />
        <path d="M5.7 5.7 7.5 7.5" />
      </svg>
    )
  }
  if (id === 'devices') {
    return (
      <svg {...common}>
        <rect x="7" y="3.5" width="10" height="17" rx="2.4" />
        <path d="M10 7h4" />
        <path d="M11 17h2" />
      </svg>
    )
  }
  if (id === 'lights') {
    return (
      <svg {...common}>
        <path d="M9 15h6" />
        <path d="M10 19h4" />
        <path d="M8 10a4 4 0 1 1 8 0c0 1.7-1 2.7-1.8 3.6-.5.5-.8 1-.8 1.4h-2.8c0-.5-.3-.9-.8-1.4C9 12.7 8 11.7 8 10Z" />
      </svg>
    )
  }
  if (id === 'climate') {
    return (
      <svg {...common}>
        <path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z" />
        <path d="M12 7v8" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3" />
      <path d="M12 18v3" />
      <path d="M3 12h3" />
      <path d="M18 12h3" />
      <path d="m5.6 5.6 2.1 2.1" />
      <path d="m16.3 16.3 2.1 2.1" />
      <path d="m18.4 5.6-2.1 2.1" />
      <path d="m7.7 16.3-2.1 2.1" />
    </svg>
  )
}

function WeatherWidget({ city, code, description, status, temperature, windSpeed }) {
  const state = getWeatherState({ code, description, windSpeed })
  const weatherIcon = `/assets/weather/${state.icon}.png`
  const cityLabel = status === 'error' ? 'Location unavailable' : city
  const descriptionLabel = status === 'loading' ? 'Loading weather' : state.label
  const tempLabel = status === 'loading' || status === 'error' ? '--' : formatNumber(Math.round(temperature))

  return (
    <article className="weather-widget-card">
      <header className="weather-widget-head">
        <h2>Weather</h2>
        <button type="button" aria-label="Weather menu">
          <span />
          <span />
          <span />
        </button>
      </header>

      <section className="weather-widget-current">
        <div className="weather-widget-copy">
          <span>{cityLabel}</span>
          <strong>{tempLabel}<sup>&deg;C</sup></strong>
          <p>{descriptionLabel}</p>
        </div>
        <img src={weatherIcon} alt="" />
      </section>
    </article>
  )
}

function EnergyWidget({ energyOverview }) {
  const totalWh = energyOverview?.summary?.totalWh ?? energyOverview?.totalWh ?? 12400
  const totalKwh = Math.max(0, totalWh / 1000)
  const todayCost = totalKwh * energyPriceEurPerKwh
  const rawSeries = energyOverview?.series || []
  const fallbackSeries = [4, 6, 10, 5, 8, 6, 4, 5, 9, 13, 7, 6, 11, 16, 8, 7, 10, 6, 14, 18, 8, 6]
  const bars = rawSeries.length
    ? rawSeries.slice(-24).map((point) => Number(point.watts ?? point.value ?? point.wh ?? 0))
    : fallbackSeries
  const maxValue = Math.max(...bars, 1)

  return (
    <article className="energy-widget-card">
      <header className="energy-widget-head">
        <h2>Energy</h2>
        <div className="energy-widget-trend">
          <span className="energy-widget-arrow" aria-hidden="true" />
          <strong>8%</strong>
          <small>vs yesterday</small>
        </div>
        <button type="button" aria-label="Energy menu">
          <span />
          <span />
          <span />
        </button>
      </header>

      <section className="energy-widget-body">
        <span className="energy-widget-label">Today usage</span>
        <div className="energy-widget-chart" aria-hidden="true">
          {bars.map((value, index) => (
            <i key={`${index}-${value}`} style={{ '--bar-height': `${Math.max(14, (value / maxValue) * 74)}%` }} />
          ))}
        </div>
        <div className="energy-widget-axis" aria-hidden="true">
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>24</span>
        </div>
      </section>
      <footer className="energy-widget-usage">
        <strong>{formatNumber(totalKwh)}</strong>
        <span>kWh / {new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(todayCost)} €</span>
      </footer>
    </article>
  )
}

function RoomsWidget({ deviceLocks = {}, devices, energyOverview, onOpenDevice, onRenameDevice, onRemoveDeviceFromRoom, onSetDeviceEnabled, onSetDeviceImage, onSetRoomThermostatTargets, onToggleDevice, onToggleDeviceLock, roomTemp, weather }) {
  const [storedRooms] = useState(() => readStoredDeviceRooms().filter((room) => room.id !== neutralDeviceRoomId))
  const [roomAssignments, setRoomAssignments] = useState(() => readStoredDeviceRoomAssignments())
  const [selectedRoomId, setSelectedRoomId] = useState(() => storedRooms[0]?.id || '')
  const [openedRoomId, setOpenedRoomId] = useState('')
  const [editingDevice, setEditingDevice] = useState(null)
  const [deviceEditDraft, setDeviceEditDraft] = useState({ image: '', name: '', roomId: neutralDeviceRoomId })
  const rooms = useMemo(() => storedRooms.map((room) => {
    const roomDevices = getRealDevicesForRoom(room, devices, roomAssignments)
    const thermostats = roomDevices.filter((device) => device.kind === 'thermostat')
    const thermostatTemps = thermostats
      .map((device) => Number(device.currentC))
      .filter(Number.isFinite)
    const currentTemp = thermostatTemps.length
      ? thermostatTemps.reduce((sum, value) => sum + value, 0) / thermostatTemps.length
      : null
    return {
      ...room,
      aliases: buildRoomAliases(room),
      devices: roomDevices,
      roomTemp: currentTemp,
      title: room.name,
    }
  }), [devices, roomAssignments, storedRooms])

  const connectedTotal = rooms.reduce((sum, room) => sum + room.devices.length, 0)
  const openedRoom = rooms.find((room) => room.id === openedRoomId)

  function removeRoomDevice(deviceId) {
    const nextAssignments = {
      ...roomAssignments,
      [deviceId]: neutralDeviceRoomId,
    }
    setRoomAssignments(nextAssignments)
    writeStoredObject(deviceRoomAssignmentsStorageKey, nextAssignments)
    onRemoveDeviceFromRoom?.(deviceId)
  }

  function openDeviceEdit(device) {
    if (!device || device.locked) return
    setEditingDevice(device)
    setDeviceEditDraft({
      image: normalizeDeviceImageForKind(device.image || deviceCardImage(getDeviceCardKind(device)), getDeviceCardKind(device)),
      name: device.title || '',
      roomId: roomAssignments[device.id] || neutralDeviceRoomId,
    })
  }

  function closeDeviceEdit() {
    setEditingDevice(null)
    setDeviceEditDraft({ image: '', name: '', roomId: neutralDeviceRoomId })
  }

  function saveRoomDeviceEdit() {
    if (!editingDevice) return
    const cleanName = deviceEditDraft.name.trim()
    if (cleanName && cleanName !== editingDevice.title) onRenameDevice?.(editingDevice.id, cleanName)
    if (deviceEditDraft.image) onSetDeviceImage?.(editingDevice.id, deviceEditDraft.image)
    const nextRoomId = deviceEditDraft.roomId || neutralDeviceRoomId
    const nextAssignments = {
      ...roomAssignments,
      [editingDevice.id]: nextRoomId,
    }
    setRoomAssignments(nextAssignments)
    writeStoredObject(deviceRoomAssignmentsStorageKey, nextAssignments)
    closeDeviceEdit()
  }

  useEffect(() => {
    if (rooms.length && !rooms.some((room) => room.id === selectedRoomId)) {
      setSelectedRoomId(rooms[0].id)
    }
  }, [rooms, selectedRoomId])

  return (
    <article className="rooms-widget-card">
      <header className="rooms-widget-head">
        <h2>Rooms</h2>
      </header>
      <section className="rooms-widget-grid" aria-label="Room controls">
        {rooms.length ? rooms.map((room) => {
          const temperature = Number.isFinite(Number(room.roomTemp)) ? Math.round(Number(room.roomTemp)) : null
          return (
            <button
              key={room.id}
              className={`room-control-card${selectedRoomId === room.id ? ' active' : ''}`}
              type="button"
              onClick={() => {
                setSelectedRoomId(room.id)
                setOpenedRoomId(room.id)
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <img src={room.image} alt="" />
              <span className="room-control-shade" />
              <span className="room-control-title">{room.title}</span>
              <span className="room-control-temp">{temperature == null ? '--' : temperature}&deg;C</span>
            </button>
          )
        }) : (
          <div className="rooms-widget-empty">
            <strong>No rooms yet</strong>
            <small>Create rooms on the Devices screen.</small>
          </div>
        )}
        <button
          className="room-control-card room-add-card"
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          aria-label="Add room"
        >
          <span className="room-add-plus" aria-hidden="true" />
          <span className="room-add-label">Add</span>
        </button>
      </section>
      <footer className="rooms-widget-status">
        <span />
        All systems normal
        <small>{rooms.length} rooms В· {connectedTotal} devices</small>
      </footer>
      {openedRoom && typeof document !== 'undefined' && createPortal((
        <RoomControlModal
          devices={devices}
          deviceLocks={deviceLocks}
          devicesCount={openedRoom.devices.length}
          energyOverview={energyOverview}
          onClose={() => setOpenedRoomId('')}
          onEditDevice={openDeviceEdit}
          onOpenDevice={onOpenDevice}
          onRemoveDeviceFromRoom={removeRoomDevice}
          onSetDeviceEnabled={onSetDeviceEnabled}
          onSetRoomThermostatTargets={onSetRoomThermostatTargets}
          onToggleDevice={onToggleDevice}
          onToggleDeviceLock={onToggleDeviceLock}
          room={openedRoom}
          roomTemp={Number.isFinite(Number(openedRoom.roomTemp)) ? openedRoom.roomTemp : (Number(roomTemp) || 22)}
          weather={weather}
        />
      ), document.body)}
      {editingDevice && typeof document !== 'undefined' && createPortal((
        <div className="device-delete-backdrop" role="presentation" onClick={closeDeviceEdit}>
          <section
            className="edit-device-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="room-edit-device-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <h2 id="room-edit-device-title">Edit device</h2>
                <p>{editingDevice.type || editingDevice.deviceTypeLabel || editingDevice.kind || 'Device'}</p>
              </div>
              <button type="button" onClick={closeDeviceEdit} aria-label="Close">x</button>
            </header>
            <div className="edit-device-preview">
              <img src={deviceEditDraft.image || editingDevice.image} alt="" />
              <strong>{deviceEditDraft.name || editingDevice.title}</strong>
            </div>
            <label className="edit-device-field">
              <span>Device name</span>
              <input
                autoFocus
                type="text"
                value={deviceEditDraft.name}
                onChange={(event) => setDeviceEditDraft((draft) => ({ ...draft, name: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && deviceEditDraft.name.trim()) saveRoomDeviceEdit()
                }}
              />
            </label>
            <label className="edit-device-field">
              <span>Room</span>
              <select
                value={deviceEditDraft.roomId}
                onChange={(event) => setDeviceEditDraft((draft) => ({ ...draft, roomId: event.target.value }))}
              >
                <option value={neutralDeviceRoomId}>Neutral devices</option>
                {storedRooms.map((room) => (
                  <option key={room.id} value={room.id}>{room.name}</option>
                ))}
              </select>
            </label>
            <div className="edit-device-images" aria-label="Device image">
              {editableDeviceImageOptions(editingDevice).map((option) => (
                <button
                  className={deviceEditDraft.image === option.image ? 'active' : ''}
                  key={option.id}
                  type="button"
                  onClick={() => setDeviceEditDraft((draft) => ({ ...draft, image: option.image }))}
                  aria-label={option.label}
                >
                  <img src={option.image} alt="" />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
            <button className="create-room-submit" type="button" disabled={!deviceEditDraft.name.trim()} onClick={saveRoomDeviceEdit}>
              Save device
            </button>
          </section>
        </div>
      ), document.body)}
    </article>
  )
}

function RoomControlModal({ deviceLocks = {}, devices, devicesCount, energyOverview, onClose, onEditDevice, onOpenDevice, onRemoveDeviceFromRoom, onSetDeviceEnabled, onSetRoomThermostatTargets, onToggleDevice, onToggleDeviceLock, room, roomTemp, weather }) {
  const roomClimateModes = [
    { id: 'ai', label: 'AI', target: 21.5, configurable: true, heating: true },
    { id: 'comfort', label: 'Comfort', target: 22, configurable: true, heating: true },
    { id: 'eco', label: 'Eco', target: 18, configurable: true, heating: true },
    { id: 'manual', label: 'Manual', target: null, heating: true },
    { id: 'off', label: 'Off', target: 4, heating: false },
  ]
  const storedRoomControl = useMemo(() => readStoredRoomControlState(room.id), [room.id])
  const [climateMode, setClimateMode] = useState(() => storedRoomControl.climateMode)
  const [modeTargets, setModeTargets] = useState(() => storedRoomControl.modeTargets)
  const [modeTargetPopover, setModeTargetPopover] = useState('')
  const [modeTemperatureDraft, setModeTemperatureDraft] = useState(() => String(storedRoomControl.targetTemp))
  const [aiDataOpen, setAiDataOpen] = useState(false)
  const activeClimateMode = roomClimateModes.find((mode) => mode.id === climateMode) || roomClimateModes[1]
  const aiRecommendation = useMemo(() => calculateAiHeatingTarget({
    currentTemp: roomTemp,
    preferredTarget: modeTargets.ai,
    weather,
  }), [modeTargets.ai, roomTemp, weather])
  const [targetTemp, setTargetTemp] = useState(() => storedRoomControl.targetTemp)
  const [airingState, setAiringState] = useState(() => storedRoomControl.airingState)
  const [roomSyncStatus, setRoomSyncStatus] = useState('')
  const displayTargetTemp = modeTargetPopover
    ? Math.round(clamp(Number(modeTemperatureDraft) || targetTemp, 4, 30) * 2) / 2
    : targetTemp
  const targetProgress = clamp((displayTargetTemp - 4) / 26, 0, 1)
  const [roomTemperatureSamples, setRoomTemperatureSamples] = useState(() => readRoomTemperatureSamples(room.id))
  const tempStats = useMemo(() => buildRoomTemperatureStats(roomTemperatureSamples, roomTemp), [roomTemperatureSamples, roomTemp])
  const tempMin = tempStats.min
  const tempMax = tempStats.max
  const tempAvg = tempStats.avg
  const tempRange = Math.max(1, tempMax - tempMin)
  const tempSlots = tempStats.slots
  const energyStats = useMemo(() => buildRoomEnergyStats(energyOverview), [energyOverview])
  const energyRange = Math.max(1, energyStats.max)
  const [roomChartMode, setRoomChartMode] = useState('temperature')
  const chartSwipeStartRef = useRef(null)
  const [lightMode, setLightMode] = useState(() => storedRoomControl.lightMode)
  const realRoomDevices = useMemo(() => getRealDevicesForRoom(room, devices, readStoredDeviceRoomAssignments()), [devices, room])
  const [roomDevices, setRoomDevices] = useState(() => mergeRoomControlDevices(realRoomDevices, storedRoomControl.devices))
  const displayedRoomDevices = useMemo(() => roomDevices.map((device) => (
    {
      ...(device.kind === 'thermostat' && (climateMode === 'off' || Number(targetTemp) <= 4.5)
        ? { ...device, enabled: false, targetC: 4 }
        : device),
      locked: Boolean(deviceLocks[device.id]?.locked),
    }
  )), [climateMode, deviceLocks, roomDevices, targetTemp])
  const lightDevices = useMemo(() => displayedRoomDevices.filter((device) => isLightRoomDevice(device) && !device.locked), [displayedRoomDevices])
  const actualLightMode = lightDevices.length && lightDevices.every((device) => device.enabled)
    ? 'on'
    : lightDevices.length && lightDevices.every((device) => !device.enabled)
      ? 'off'
      : 'mixed'
  const lightSummary = lightMode === 'auto'
    ? autoLightSummary(weather)
    : actualLightMode === 'mixed'
      ? 'Some lights on'
      : actualLightMode === 'on' ? 'All lights on' : 'All lights off'
  const [learningSamples, setLearningSamples] = useState(() => readRoomLearningSamples(room.id))
  const roomThermostats = useMemo(() => getThermostatsForRoom(room, devices), [devices, room])
  const roomThermostatTarget = useMemo(() => {
    const targets = roomThermostats
      .map((device) => Number(device.targetC))
      .filter(Number.isFinite)
    if (!targets.length) return null
    return Math.round((targets.reduce((sum, value) => sum + value, 0) / targets.length) * 2) / 2
  }, [roomThermostats])
  const roomThermostatMode = useMemo(() => getSyncedRoomThermostatMode(roomThermostats), [roomThermostats])
  const lastAppliedRoomTargetRef = useRef(null)
  const roomTargetHoldUntilRef = useRef(0)
  const effectiveDevicesCount = Math.max(devicesCount, roomThermostats.length)
  const aiLearning = useMemo(() => calculateRoomLearningModel({
    aiRecommendation,
    currentTemp: roomTemp,
    forecast: weather?.forecast,
    samples: learningSamples,
    targetTemp,
  }), [aiRecommendation, learningSamples, roomTemp, targetTemp, weather?.forecast])

  const handleChartPointerDown = useCallback((event) => {
    chartSwipeStartRef.current = {
      x: event.clientX,
      y: event.clientY,
    }
  }, [])

  const handleChartPointerUp = useCallback((event) => {
    const start = chartSwipeStartRef.current
    chartSwipeStartRef.current = null
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) < 34 || Math.abs(dx) < Math.abs(dy) * 1.25) return
    setRoomChartMode((current) => (
      dx < 0
        ? 'energy'
        : 'temperature'
    ))
  }, [])

  const toggleRoomDevice = (id) => {
    const targetDevice = roomDevices.find((device) => device.id === id)
    if (deviceLocks[id]?.locked) return
    if (targetDevice?.online === false) return
    const nextEnabled = !targetDevice?.enabled
    setRoomDevices((current) => current.map((device) => (
      device.id === id ? { ...device, enabled: nextEnabled } : device
    )))
    if (targetDevice?.kind === 'thermostat') {
      onSetRoomThermostatTargets?.([targetDevice], nextEnabled ? Math.max(21, Number(targetDevice.targetC) || 22) : 4)
    } else {
      onSetDeviceEnabled?.(id, nextEnabled)
      if (!onSetDeviceEnabled) onToggleDevice?.(id)
    }
  }

  const applyLightMode = (mode) => {
    setLightMode(mode)
    if (mode === 'auto') {
      const shouldEnable = shouldAutoLightsBeOn(weather)
      lightDevices
        .filter((device) => Boolean(device.enabled) !== shouldEnable)
        .filter((device) => device.online !== false)
        .forEach((device) => {
          setRoomDevices((current) => current.map((item) => (
            item.id === device.id ? { ...item, enabled: shouldEnable } : item
          )))
          onSetDeviceEnabled?.(device.id, shouldEnable)
          if (!onSetDeviceEnabled) onToggleDevice?.(device.id)
        })
      return
    }
    const shouldEnable = mode === 'on'
    lightDevices
      .filter((device) => Boolean(device.enabled) !== shouldEnable)
      .filter((device) => device.online !== false)
      .forEach((device) => {
        setRoomDevices((current) => current.map((item) => (
          item.id === device.id ? { ...item, enabled: shouldEnable } : item
        )))
        onSetDeviceEnabled?.(device.id, shouldEnable)
        if (!onSetDeviceEnabled) onToggleDevice?.(device.id)
      })
  }

  const removeDevice = (id) => {
    if (deviceLocks[id]?.locked) return
    setRoomDevices((current) => current.filter((device) => device.id !== id))
    onRemoveDeviceFromRoom?.(id)
  }

  const applyRoomTarget = useCallback(async (nextTarget) => {
    const roundedTarget = Math.round(clamp(Number(nextTarget), 4, 30) * 2) / 2
    const unlockedRoomThermostats = roomThermostats.filter((device) => !deviceLocks[device.id]?.locked)
    if (!onSetRoomThermostatTargets || !unlockedRoomThermostats.length) {
      setRoomSyncStatus(roomThermostats.length ? 'Thermostats locked' : 'No thermostats in this room')
      return
    }
    if (lastAppliedRoomTargetRef.current != null && Math.abs(lastAppliedRoomTargetRef.current - roundedTarget) < 0.05) {
      return
    }
    lastAppliedRoomTargetRef.current = roundedTarget
    setRoomSyncStatus(`${unlockedRoomThermostats.length} thermostats linked · sending command...`)
    const result = await onSetRoomThermostatTargets(unlockedRoomThermostats, roundedTarget)
    if (!result?.total) {
      setRoomSyncStatus('No thermostats in this room')
    } else if (result.failed) {
      setRoomSyncStatus(`${result.total} thermostats linked · waiting for device confirmation`)
    } else {
      setRoomSyncStatus(`${result.total} thermostats synced`)
    }
  }, [deviceLocks, onSetRoomThermostatTargets, roomThermostats])

  const setRoomTarget = useCallback((nextTarget, options = {}) => {
    const cleanTarget = Math.round(clamp(Number(nextTarget), 4, 30) * 2) / 2
    roomTargetHoldUntilRef.current = Date.now() + 12000
    setTargetTemp(cleanTarget)
    setRoomDevices((current) => current.map((device) => (
      device.kind === 'thermostat' && !deviceLocks[device.id]?.locked
        ? { ...device, enabled: cleanTarget > 4.5, targetC: cleanTarget }
        : device
    )))
    if (!options.keepAiring) setAiringState(createInactiveAiringState())
    if (options.apply !== false) applyRoomTarget(cleanTarget)
  }, [applyRoomTarget, deviceLocks])

  const adjustTargetTemp = useCallback((direction) => {
    if (climateMode !== 'manual') setClimateMode('manual')
    setRoomTarget(targetTemp + direction * 0.5)
  }, [climateMode, setRoomTarget, targetTemp])

  const changeTargetManually = useCallback((nextTarget) => {
    if (climateMode !== 'manual') setClimateMode('manual')
    setModeTargetPopover('')
    setRoomTarget(nextTarget)
  }, [climateMode, setRoomTarget])

  const getModeTarget = useCallback((mode) => {
    if (!mode) return targetTemp
    if (mode.id === 'ai') return Number.isFinite(Number(modeTargets.ai)) ? modeTargets.ai : aiRecommendation.target
    if (Number.isFinite(Number(modeTargets[mode.id]))) return modeTargets[mode.id]
    return Number.isFinite(Number(mode.target)) ? mode.target : targetTemp
  }, [aiRecommendation.target, modeTargets, targetTemp])

  const selectClimateMode = (mode) => {
    setClimateMode(mode.id)
    if (!mode.configurable) {
      setModeTargetPopover('')
      if (mode.id !== 'manual') setRoomTarget(mode.target)
      return
    }
    const nextTarget = getModeTarget(mode)
    setModeTemperatureDraft(String(nextTarget))
    setModeTargetPopover(mode.id)
  }

  const adjustModeTemperatureDraft = useCallback((direction) => {
    setModeTemperatureDraft((current) => {
      const value = Number.isFinite(Number(current)) ? Number(current) : targetTemp
      return String(Math.round(clamp(value + direction * 0.5, 4, 30) * 2) / 2)
    })
  }, [targetTemp])

  const saveModeTemperature = useCallback((modeId) => {
    const mode = roomClimateModes.find((item) => item.id === modeId)
    if (!mode?.configurable) return
    const cleanTarget = Math.round(clamp(Number(modeTemperatureDraft), 4, 30) * 2) / 2
    setModeTargets((current) => ({ ...current, [modeId]: cleanTarget }))
    setClimateMode(modeId)
    setModeTargetPopover('')
    if (modeId === 'ai') {
      const nextAi = calculateAiHeatingTarget({
        currentTemp: roomTemp,
        preferredTarget: cleanTarget,
        weather,
      })
      setRoomTarget(nextAi.target)
      return
    }
    setRoomTarget(cleanTarget)
  }, [modeTemperatureDraft, roomClimateModes, roomTemp, setRoomTarget, weather])

  const closeModeTemperature = useCallback(() => {
    setModeTargetPopover('')
  }, [])

  useEffect(() => {
    const nextState = readStoredRoomControlState(room.id)
    const nextRoomDevices = getRealDevicesForRoom(room, devices, readStoredDeviceRoomAssignments())
    setClimateMode(nextState.climateMode)
    setModeTargets(nextState.modeTargets)
    setModeTargetPopover('')
    setModeTemperatureDraft(String(nextState.targetTemp))
    setTargetTemp(nextState.targetTemp)
    setAiringState(nextState.airingState)
    setLightMode(nextState.lightMode)
    setRoomDevices(mergeRoomControlDevices(nextRoomDevices, nextState.devices))
    setRoomTemperatureSamples(readRoomTemperatureSamples(room.id))
    lastAppliedRoomTargetRef.current = null
    roomTargetHoldUntilRef.current = 0
  }, [room.id])

  useEffect(() => {
    setRoomDevices((current) => mergeRoomControlDevices(realRoomDevices, current))
  }, [realRoomDevices])

  useEffect(() => {
    writeStoredRoomControlState(room.id, {
      climateMode,
      airingState,
      devices: roomDevices,
      lightMode,
      modeTargets,
      targetTemp,
    })
  }, [airingState, climateMode, lightMode, modeTargets, room.id, roomDevices, targetTemp])

  useEffect(() => {
    if (lightMode !== 'auto') return undefined
    const applyAuto = () => {
      const shouldEnable = shouldAutoLightsBeOn(weather)
      const currentLights = roomDevices.filter(isLightRoomDevice)
      currentLights
        .filter((device) => Boolean(device.enabled) !== shouldEnable)
        .filter((device) => device.online !== false)
        .forEach((device) => {
          setRoomDevices((current) => current.map((item) => (
            item.id === device.id ? { ...item, enabled: shouldEnable } : item
          )))
          onSetDeviceEnabled?.(device.id, shouldEnable)
          if (!onSetDeviceEnabled) onToggleDevice?.(device.id)
        })
    }
    applyAuto()
    const timer = window.setInterval(applyAuto, 60 * 1000)
    return () => window.clearInterval(timer)
  }, [lightMode, onSetDeviceEnabled, onToggleDevice, roomDevices, weather])

  useEffect(() => {
    if (climateMode === 'ai' && !airingState.active && !modeTargetPopover) {
      if (
        roomThermostatTarget != null &&
        roomTargetHoldUntilRef.current <= Date.now() &&
        Math.abs(Number(roomThermostatTarget) - Number(targetTemp)) >= 0.05
      ) {
        return
      }
      setRoomTarget(aiRecommendation.target)
    }
  }, [aiRecommendation.target, airingState.active, climateMode, modeTargetPopover, roomThermostatTarget, setRoomTarget, targetTemp])

  useEffect(() => {
    if (airingState.active || roomThermostatTarget == null) return
    if (roomTargetHoldUntilRef.current > Date.now()) {
      if (Math.abs(Number(targetTemp) - Number(roomThermostatTarget)) < 0.05) roomTargetHoldUntilRef.current = 0
      return
    }
    if (roomThermostatMode && roomThermostatMode !== climateMode) {
      setClimateMode(roomThermostatMode)
    }
    if (roomThermostatTarget <= 4.5) {
      if (climateMode !== 'off') setClimateMode('off')
      if (Math.abs(Number(targetTemp) - 4) >= 0.05) setTargetTemp(4)
      lastAppliedRoomTargetRef.current = 4
      return
    }
    if (Math.abs(Number(targetTemp) - Number(roomThermostatTarget)) >= 0.05) {
      if (!roomThermostatMode && climateMode !== 'manual') setClimateMode('manual')
      setTargetTemp(roomThermostatTarget)
      lastAppliedRoomTargetRef.current = roomThermostatTarget
    }
  }, [airingState.active, climateMode, roomThermostatMode, roomThermostatTarget, targetTemp])

  useEffect(() => {
    const samples = appendRoomTemperatureSample(room.id, roomTemp, weather?.humidity)
    setRoomTemperatureSamples(samples)
    const airing = detectRoomAiring({
      currentState: airingState,
      mode: climateMode,
      roomTemp,
      samples,
      targetTemp,
      weatherHumidity: weather?.humidity,
    })
    if (!airing.changed) return
    setAiringState(airing.state)
    if (airing.action === 'start') {
      applyRoomTarget(4)
    } else if (airing.action === 'stop') {
      if (airing.restoreMode) setClimateMode(airing.restoreMode)
      if (Number.isFinite(Number(airing.restoreTarget))) {
        setRoomTarget(airing.restoreTarget, { keepAiring: true })
      }
    }
  }, [airingState, applyRoomTarget, climateMode, room.id, roomTemp, setRoomTarget, targetTemp, weather?.humidity])

  useEffect(() => {
    setLearningSamples(readRoomLearningSamples(room.id))
  }, [room.id])

  useEffect(() => {
    setLearningSamples(appendRoomLearningSample(room.id, {
      mode: climateMode,
      outsideTemp: weather?.temperature,
      roomTemp,
      targetTemp,
    }))
  }, [climateMode, room.id, roomTemp, targetTemp, weather?.temperature])

  return (
    <div className="room-modal-backdrop" role="dialog" aria-modal="true" aria-label={`${room.title} controls`}>
      <section className="room-modal-panel" onPointerDown={(event) => event.stopPropagation()}>
        <header className="room-modal-header">
          <button className="room-modal-back" type="button" onClick={onClose} aria-label="Back">
            <span />
          </button>
          <div>
            <h2>{room.title}</h2>
            <p>{effectiveDevicesCount} devices · {roomThermostats.length} thermostat{roomThermostats.length === 1 ? '' : 's'}</p>
          </div>
          <div className="room-modal-header-actions">
            <p className="room-modal-status"><span />All systems normal</p>
            <button className={`room-modal-secondary ${aiDataOpen ? 'active' : ''}`} type="button" onClick={() => setAiDataOpen((value) => !value)}>AI Daten</button>
            <button className="room-modal-primary" type="button">Room settings</button>
          </div>
        </header>

        {aiDataOpen && (
          <RoomAiDataPanel
            learning={aiLearning}
            onClose={() => setAiDataOpen(false)}
          />
        )}

        <div className="room-modal-content">
          <section className="room-modal-hero">
            <div className="room-modal-photo">
              <img src={room.image} alt="" />
              <div className="room-photo-actions">
                <button className={`room-modal-secondary ${aiDataOpen ? 'active' : ''}`} type="button" onClick={() => setAiDataOpen((value) => !value)}>AI Daten</button>
                <button className="room-modal-primary" type="button">Room settings</button>
              </div>
              <span>Climate comfort</span>
            </div>
          </section>

          <section className="room-modal-climate">
            <div className="room-panel-title">
              <h3>Heating</h3>
            </div>
            <div className="room-heating-control" style={{ '--target-progress': targetProgress }}>
              <div className="room-heating-metrics">
                <div>
                  <small>Aktuelle Temperatur</small>
                  <strong>{formatNumber(roomTemp)}°C</strong>
                </div>
                <div>
                  <small>Luftfeuchtigkeit</small>
                  <strong>39%</strong>
                </div>
              </div>
              <div className="room-heating-target">
                <div className="room-heating-target-row">
                  <button type="button" onClick={() => adjustTargetTemp(-1)}>-</button>
                  <strong>
                    <small>Zieltemperatur</small>
                    <span>{formatNumber(displayTargetTemp)}°C</span>
                  </strong>
                  <button type="button" onClick={() => adjustTargetTemp(1)}>+</button>
                </div>
                <div className="room-heating-slider">
                  <span />
                  <input
                    aria-label="Zieltemperatur manuell einstellen"
                    max="30"
                    min="4"
                    step="0.5"
                    type="range"
                    value={displayTargetTemp}
                    onChange={(event) => changeTargetManually(event.target.value)}
                  />
                </div>
                <div className="room-heating-range">
                  <span>4°C</span>
                  <span>30°C</span>
                </div>
                {airingState.active && <p className="ai-heating-reason">Airing: window open · heating paused</p>}
                {!airingState.active && climateMode === 'ai' && <p className="ai-heating-reason">{aiRecommendation.reason}</p>}
                {roomSyncStatus && <p className="ai-heating-reason">{roomSyncStatus}</p>}
              </div>
              <div className="room-heating-modes" role="group" aria-label="Heating mode">
                {roomClimateModes.map((mode) => (
                  <span className="room-heating-mode-wrap" key={mode.id}>
                    <button
                      className={mode.id === activeClimateMode.id ? 'active' : ''}
                      type="button"
                      onClick={() => selectClimateMode(mode)}
                    >
                      {mode.label}
                    </button>
                    {modeTargetPopover === mode.id && mode.configurable && (
                      <div className="room-mode-temperature-popover" role="dialog" aria-label={`${mode.label} target temperature`}>
                        <button className="room-mode-popover-close" type="button" onClick={closeModeTemperature} aria-label="Close">x</button>
                        <strong>{mode.label} temperature</strong>
                        <small>Choose the target for this mode</small>
                        <div className="room-mode-temperature-stepper">
                          <button type="button" onClick={() => adjustModeTemperatureDraft(-1)}>-</button>
                          <input
                            aria-label={`${mode.label} temperature`}
                            max="30"
                            min="4"
                            step="0.5"
                            type="number"
                            value={modeTemperatureDraft}
                            onChange={(event) => setModeTemperatureDraft(event.target.value)}
                          />
                          <button type="button" onClick={() => adjustModeTemperatureDraft(1)}>+</button>
                        </div>
                        <button className="room-mode-temperature-save" type="button" onClick={() => saveModeTemperature(mode.id)}>
                          Save
                        </button>
                      </div>
                    )}
                  </span>
                ))}
              </div>
            </div>
          </section>

          <section
            className={`room-temperature-stats room-swipe-stats ${roomChartMode === 'energy' ? 'energy-mode' : 'temperature-mode'}`}
            aria-label={roomChartMode === 'energy' ? '24 hour room energy statistics' : '24 hour room temperature statistics'}
            onPointerDown={handleChartPointerDown}
            onPointerUp={handleChartPointerUp}
          >
            <div className="room-chart-tabs" role="group" aria-label="Room chart">
              <button className={roomChartMode === 'temperature' ? 'active' : ''} type="button" onClick={() => setRoomChartMode('temperature')}>Temperature</button>
              <button className={roomChartMode === 'energy' ? 'active' : ''} type="button" onClick={() => setRoomChartMode('energy')}>Energy</button>
            </div>
            {roomChartMode === 'energy' ? (
              <>
                <div className="room-temperature-summary">
                  <small>24h energy</small>
                  <strong>{formatEnergie(energyStats.totalWh)}</strong>
                  <span>{formatEnergieCost(energyStats.totalWh)} today</span>
                </div>
                <div className="room-temperature-chart energy-chart" aria-hidden="true">
                  {energyStats.slots.map((slot, index) => (
                    <span
                      className={`room-temp-bar${slot.value <= 0 ? ' empty' : ''}`}
                      key={`${slot.hour}-${slot.value}-${index}`}
                      style={{ '--temp-height': `${slot.value <= 0 ? 12 : 26 + (slot.value / energyRange) * 74}%` }}
                    >
                      <span className="room-temp-stack">
                        <b>{slot.value > 0 && (index % 3 === 0 || slot.value >= energyStats.max * 0.95) ? formatEnergie(slot.value) : ''}</b>
                        <i aria-hidden="true" />
                      </span>
                      <em>{String(slot.hour).padStart(2, '0')}</em>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="room-temperature-summary">
                  <small>24h temperature</small>
                  <strong>{formatNumber(tempAvg)}<sup>&deg;C</sup></strong>
                  <span>{formatNumber(tempMin)}&deg; min / {formatNumber(tempMax)}&deg; max</span>
                </div>
                <div className="room-temperature-chart" aria-hidden="true">
                  {tempSlots.map((slot, index) => (
                    <span
                      className={`room-temp-bar${slot.value == null ? ' empty' : ''}`}
                      key={`${slot.hour}-${slot.value ?? 'empty'}`}
                      style={{ '--temp-height': `${slot.value == null ? 12 : 34 + ((slot.value - tempMin) / tempRange) * 66}%` }}
                    >
                      <span className="room-temp-stack">
                        <b>{slot.value != null && (index % 3 === 0 || slot.value >= tempMax - 0.2) ? `${formatNumber(slot.value)}°` : ''}</b>
                        <i aria-hidden="true" />
                      </span>
                      <em>{String(slot.hour).padStart(2, '0')}</em>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="room-modal-lighting">
            <div className="room-panel-title">
              <h3>Lighting</h3>
            </div>
            <div className="room-light-mode-card">
              <div>
                <strong>Room lights</strong>
                <small>{lightSummary}</small>
              </div>
              <div className="room-light-actions" role="group" aria-label="Lighting mode">
                <button className={lightMode !== 'auto' && actualLightMode === 'on' ? 'active' : ''} type="button" onClick={() => applyLightMode('on')}>On</button>
                <button className={lightMode !== 'auto' && actualLightMode === 'off' ? 'active' : ''} type="button" onClick={() => applyLightMode('off')}>Off</button>
                <button className={lightMode === 'auto' ? 'active' : ''} type="button" onClick={() => applyLightMode('auto')}>Auto</button>
              </div>
            </div>
          </section>

          <section className="room-modal-devices">
            <div className="room-panel-title">
              <h3>Devices</h3>
            </div>
            <div className="room-device-row">
              {displayedRoomDevices.map((device) => (
                <RoomDeviceCard
                  key={device.id}
                  device={device}
                  onEdit={() => onEditDevice?.(device)}
                  onLockToggle={() => onToggleDeviceLock?.(device.id, device.title)}
                  onOpen={() => onOpenDevice?.(device.id)}
                  onRemove={() => removeDevice(device.id)}
                  onToggle={() => toggleRoomDevice(device.id)}
                />
              ))}
            </div>
          </section>
        </div>

      </section>
    </div>
  )
}

function RoomStat({ accent, good, icon, label, value }) {
  return (
    <div className="room-stat">
      <span className={`room-stat-icon ${icon}`} />
      <small>{label}</small>
      <strong className={accent ? 'accent' : good ? 'good' : ''}>{value}</strong>
    </div>
  )
}

function RoomAiDataPanel({ learning, onClose }) {
  const trendItems = [
    { label: 'Now', value: learning.forecastNow },
    { label: '+3h', value: learning.forecast3h },
    { label: '+6h', value: learning.forecast6h },
  ]

  return (
    <section className="room-ai-data-panel" aria-label="AI heating learning data">
      <header>
        <div>
          <small>AI Heating Learning</small>
          <h3>{learning.decision}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label="Close AI data">x</button>
      </header>

      <div className="room-ai-kpi-grid">
        <RoomAiKpi label="AI target" value={`${formatNumber(learning.aiTarget)}°C`} tone="accent" />
        <RoomAiKpi label="Preheat time" value={learning.preheatMinutes ? `${learning.preheatMinutes} min` : 'ready'} />
        <RoomAiKpi label="Confidence" value={`${learning.confidence}%`} />
        <RoomAiKpi label="Samples" value={learning.sampleCount} />
      </div>

      <div className="room-ai-learning-grid">
        <article>
          <span>Heating rate</span>
          <strong>+{formatNumber(learning.heatingRate)}°C/h</strong>
          <i style={{ '--ai-bar': `${Math.min(100, learning.heatingRate * 70)}%` }} />
        </article>
        <article>
          <span>Cooling rate</span>
          <strong>-{formatNumber(learning.coolingRate)}°C/h</strong>
          <i style={{ '--ai-bar': `${Math.min(100, learning.coolingRate * 90)}%` }} />
        </article>
        <article>
          <span>Thermal memory</span>
          <strong>{learning.thermalMemory}</strong>
          <i style={{ '--ai-bar': `${learning.confidence}%` }} />
        </article>
      </div>

      <div className="room-ai-forecast-strip">
        {trendItems.map((item) => (
          <span key={item.label}>
            <small>{item.label}</small>
            <strong>{Number.isFinite(item.value) ? `${formatNumber(item.value)}°C` : '--'}</strong>
          </span>
        ))}
      </div>

      <p>{learning.reason}</p>
    </section>
  )
}

function RoomAiKpi({ label, tone, value }) {
  return (
    <article className={`room-ai-kpi ${tone || ''}`}>
      <small>{label}</small>
      <strong>{value}</strong>
    </article>
  )
}

function RoomOption({ enabled, icon, label, onToggle, toggle, value }) {
  return (
    <div className="room-option">
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
      </div>
      {toggle ? (
        <button className={`room-switch${enabled ? ' on' : ''}`} type="button" onClick={onToggle} aria-label={`${label} toggle`}>
          <span />
        </button>
      ) : (
        <span className="room-chevron" />
      )}
    </div>
  )
}

function RoomModeSelector({ activeMode, modes, onSelect }) {
  return (
    <div className="room-mode-selector">
      <div className="room-mode-header">
        <small>Mode</small>
        <strong>{activeMode.label}</strong>
      </div>
      <div className="room-mode-buttons" role="group" aria-label="Climate mode">
        {modes.map((mode) => (
          <button
            className={mode.id === activeMode.id ? 'active' : ''}
            key={mode.id}
            type="button"
            onClick={() => onSelect(mode)}
            title={mode.hint}
          >
            {mode.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function RoomDeviceCard({ device, onEdit, onLockToggle, onOpen, onRemove, onToggle }) {
  const disabled = device.locked

  return (
    <article className={`room-device-card${device.locked ? ' locked' : ''}${device.online === false ? ' offline' : ''}${device.commandPending ? ' pending' : ''}`} onClick={onOpen}>
      <button
        className="room-device-remove"
        type="button"
        disabled={device.locked}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
        aria-label={`Remove ${device.title} from room`}
      >
        x
      </button>
      <button
        className="room-device-rename"
        type="button"
        disabled={device.locked}
        onClick={(event) => {
          event.stopPropagation()
          onEdit()
        }}
        aria-label={`Edit ${device.title}`}
      >
        Edit
      </button>
      <button
        className={`device-lock-button room-device-lock${device.locked ? ' locked' : ''}`}
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onLockToggle()
        }}
        aria-label={device.locked ? `Unlock ${device.title}` : `Lock ${device.title}`}
      >
        {device.locked ? 'Locked' : 'Lock'}
      </button>
      <span className={`room-device-icon ${device.icon} ${device.imageKind || device.icon}`}>
        {device.image && <img src={device.image} alt="" />}
      </span>
      <div>
        <strong>{device.title}</strong>
      </div>
      <span className={`room-device-online${device.online === false ? ' off' : ''}`} />
      <button
        className={`room-switch small${device.enabled ? ' on' : ''}`}
        type="button"
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation()
          if (disabled) return
          onToggle()
        }}
        aria-label={device.online === false ? `${device.title} offline` : `${device.title} toggle`}
      >
        <em>{device.online === false ? 'Offline' : (device.enabled ? 'On' : 'Off')}</em>
        <span />
      </button>
    </article>
  )
}

function ModelWidgetPlaceholder({
  devices,
  deviceLocks = {},
  devicePlacements,
  energyOverview,
  modelFile,
  modelUrl,
  onExpand,
  onGeraeteDetected,
  onSetThermostatTarget,
  onToggleDevice,
  setLoadingState,
  weather,
}) {
  const cardRef = useRef(null)
  const [detailDeviceId, setDetailDeviceId] = useState('')
  const [detailPosition, setDetailPosition] = useState({ left: 0, top: 0, side: 'right' })
  const detailDevice = useMemo(() => (
    devices.find((device) => device.id === detailDeviceId && device.markerType !== 'roomTemperature') || null
  ), [detailDeviceId, devices])

  const openMarkerDevice = useCallback((id) => {
    const device = devices.find((item) => item.id === id)
    if (!device || device.markerType === 'roomTemperature') return
    const rect = cardRef.current?.getBoundingClientRect()
    if (rect) {
      const panelWidth = Math.min(860, window.innerWidth - 36)
      const gap = 18
      const canOpenRight = rect.right + gap + panelWidth <= window.innerWidth - 18
      const left = canOpenRight
        ? rect.right + gap
        : Math.max(18, rect.left - gap - panelWidth)
      const top = clamp(rect.top, 18, Math.max(18, window.innerHeight - 740))
      setDetailPosition({ left, top, side: canOpenRight ? 'right' : 'left' })
    }
    setDetailDeviceId(id)
  }, [devices])

  return (
    <article className="model-widget-card" ref={cardRef} onClick={onExpand}>
      <div
        className="model-widget-viewer"
        onClick={(event) => event.stopPropagation()}
      >
        <ThreeViewer
          autoRotate
          devices={devices}
          devicePlacements={devicePlacements}
          grid={false}
          labelVariant="icon"
          modelFile={modelFile}
          modelUrl={modelUrl}
          onGeraeteDetected={onGeraeteDetected}
          onOpenSurfaceDevice={openMarkerDevice}
          onSelectDevice={() => {}}
          onToggleDevice={() => {}}
          sceneBackground="#fbfbfa"
          selectedView="angle"
          setLoadingState={setLoadingState}
          softScene
          viewZoom={2}
          wireframe={false}
        />
      </div>
      <button
        className="model-widget-menu"
        type="button"
        aria-label="Open 3D model"
        onClick={(event) => {
          event.stopPropagation()
          onExpand()
        }}
      >
        <span />
        <span />
        <span />
      </button>
      {detailDevice && typeof document !== 'undefined' && createPortal((
        <aside
          className={`home-model-device-popover ${detailPosition.side}`}
          style={{ left: detailPosition.left, top: detailPosition.top }}
          aria-label={`${detailDevice.title} details`}
          onClick={(event) => event.stopPropagation()}
        >
          {detailDevice.kind === 'thermostat' ? (
            <ThermostatModalPanel
              device={detailDevice}
              locked={deviceLocks?.[detailDevice.id]?.locked}
              onClose={() => setDetailDeviceId('')}
              onTargetChange={onSetThermostatTarget}
              presentation="side"
              weather={weather}
            />
          ) : (
            <SmartPlugModal
              device={detailDevice}
              energyOverview={energyOverview}
              locked={deviceLocks?.[detailDevice.id]?.locked}
              onClose={() => setDetailDeviceId('')}
              onOpenStats={() => {}}
              onToggle={() => onToggleDevice?.(detailDevice.id)}
              presentation="side"
            />
          )}
        </aside>
      ), document.body)}
    </article>
  )
}

function getWeatherState({ code, description = '', windSpeed } = {}) {
  const weatherCode = Number(code)
  if (Number.isFinite(Number(windSpeed)) && Number(windSpeed) >= 35) return { icon: 'wind', label: 'Windy' }
  if (weatherCode === 0) return { icon: 'sunny', label: 'Sunny' }
  if ([1, 2].includes(weatherCode)) return { icon: 'partly-cloudy', label: 'Partly cloudy' }
  if (weatherCode === 3) return { icon: 'cloudy', label: 'Cloudy' }
  if ([45, 48].includes(weatherCode)) return { icon: 'fog', label: 'Fog' }
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(weatherCode)) return { icon: 'rain', label: 'Rain' }
  if ([71, 73, 75, 77, 85, 86].includes(weatherCode)) return { icon: 'snow', label: 'Snow' }
  if ([95, 96, 99].includes(weatherCode)) return { icon: 'thunderstorm', label: 'Thunderstorm' }

  const value = String(description).toLowerCase()
  if (value.includes('thunder') || value.includes('storm') || value.includes('gewitter')) return { icon: 'thunderstorm', label: 'Thunderstorm' }
  if (value.includes('snow') || value.includes('schnee')) return { icon: 'snow', label: 'Snow' }
  if (value.includes('rain') || value.includes('drizzle') || value.includes('regen')) return { icon: 'rain', label: 'Rain' }
  if (value.includes('fog') || value.includes('mist') || value.includes('nebel')) return { icon: 'fog', label: 'Fog' }
  if (value.includes('wind')) return { icon: 'wind', label: 'Windy' }
  if (value.includes('night')) return { icon: 'night-partly-cloudy', label: 'Partly cloudy' }
  if (value.includes('cloud') || value.includes('bewoelkt') || value.includes('bewölkt')) return { icon: 'partly-cloudy', label: 'Partly cloudy' }
  if (value.includes('clear') || value.includes('sun') || value.includes('sonnig')) return { icon: 'sunny', label: 'Sunny' }
  return { icon: 'partly-cloudy', label: 'Partly cloudy' }
}

function KioskScreensaver({ connectedDeviceCount = 0, weather, onShortcut }) {
  const [visible, setVisible] = useState(true)
  const [unlockHintVisible, setUnlockHintVisible] = useState(false)
  const [unlockProgress, setUnlockProgress] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const idleTimerRef = useRef(null)
  const unlockHintTimerRef = useRef(null)
  const unlockDragRef = useRef(null)
  const weatherState = getWeatherState({
    code: weather?.code,
    description: weather?.description,
    windSpeed: weather?.windSpeed,
  })
  const weatherIcon = `/assets/weather/${weatherState.icon}.png`
  const temperature = isWeatherReady(weather) && Number.isFinite(Number(weather.temperature))
    ? Math.round(Number(weather.temperature))
    : 22
  const weatherLabel = localizeWeatherLabel(weatherState.label)
  const timeLabel = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now)
  const dateLabel = formatKioskDate(now)

  const scheduleIdle = useCallback(() => {
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = window.setTimeout(() => setVisible(true), 60 * 1000)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15 * 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    document.body.classList.toggle('kiosk-screensaver-active', visible)
    if (visible) {
      setUnlockHintVisible(true)
      setUnlockProgress(0)
    }
    return () => {
      document.body.classList.remove('kiosk-screensaver-active')
    }
  }, [visible])

  const showUnlockHint = useCallback(() => {
    setUnlockHintVisible(true)
    if (unlockHintTimerRef.current) window.clearTimeout(unlockHintTimerRef.current)
    unlockHintTimerRef.current = window.setTimeout(() => {
      if (!unlockDragRef.current) {
        setUnlockHintVisible(false)
        setUnlockProgress(0)
      }
    }, 7000)
  }, [])

  useEffect(() => {
    scheduleIdle()
    const wake = (event) => {
      if (event.target?.closest?.('.kiosk-unlock-control, .kiosk-status-strip')) return
      showUnlockHint()
      scheduleIdle()
    }
    const events = ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'scroll']
    events.forEach((eventName) => window.addEventListener(eventName, wake, { passive: true, capture: true }))
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
      if (unlockHintTimerRef.current) window.clearTimeout(unlockHintTimerRef.current)
      events.forEach((eventName) => window.removeEventListener(eventName, wake, { capture: true }))
    }
  }, [scheduleIdle, showUnlockHint])

  const unlockToHome = useCallback(() => {
    setVisible(false)
    setUnlockHintVisible(false)
    setUnlockProgress(0)
    scheduleIdle()
    onShortcut?.('home')
  }, [onShortcut, scheduleIdle])

  const startUnlockDrag = useCallback((event) => {
    event.preventDefault()
    event.stopPropagation()
    showUnlockHint()
    unlockDragRef.current = {
      startX: event.clientX,
      width: event.currentTarget.getBoundingClientRect().width,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }, [showUnlockHint])

  const startUnlockTouch = useCallback((event) => {
    const touch = event.touches?.[0]
    if (!touch) return
    event.preventDefault()
    event.stopPropagation()
    showUnlockHint()
    unlockDragRef.current = {
      startX: touch.clientX,
      width: event.currentTarget.getBoundingClientRect().width,
    }
  }, [showUnlockHint])

  const moveUnlockDrag = useCallback((event) => {
    const drag = unlockDragRef.current
    if (!drag) return
    event.preventDefault()
    const progress = clamp((event.clientX - drag.startX) / Math.max(1, drag.width - 156), 0, 1)
    setUnlockProgress(progress)
  }, [])

  const moveUnlockTouch = useCallback((event) => {
    const drag = unlockDragRef.current
    const touch = event.touches?.[0]
    if (!drag || !touch) return
    event.preventDefault()
    const progress = clamp((touch.clientX - drag.startX) / Math.max(1, drag.width - 156), 0, 1)
    setUnlockProgress(progress)
  }, [])

  const endUnlockDrag = useCallback((event) => {
    const drag = unlockDragRef.current
    unlockDragRef.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (!drag) return
    const progress = clamp((event.clientX - drag.startX) / Math.max(1, drag.width - 156), 0, 1)
    if (progress >= 0.72) {
      unlockToHome()
      return
    }
    setUnlockProgress(0)
  }, [unlockToHome])

  const endUnlockTouch = useCallback((event) => {
    const drag = unlockDragRef.current
    const touch = event.changedTouches?.[0]
    unlockDragRef.current = null
    if (!drag || !touch) return
    const progress = clamp((touch.clientX - drag.startX) / Math.max(1, drag.width - 156), 0, 1)
    if (progress >= 0.72) {
      unlockToHome()
      return
    }
    setUnlockProgress(0)
  }, [unlockToHome])

  return (
    <section className={`kiosk-screensaver${visible ? ' visible' : ''}`} aria-hidden={!visible}>
      <div className="kiosk-screensaver-panel" onPointerDown={showUnlockHint}>
        <img className="kiosk-screensaver-logo" src="/assets/aix-logo-dark.png" alt="" />

        <div className="kiosk-status-strip" aria-label="Home hub status">
          <div className="kiosk-status-pill" aria-label={`${connectedDeviceCount} connected devices`}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 6.5h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3Z" />
              <path d="M9 10h.01M12 10h.01M15 10h.01M9 14h6" />
            </svg>
            <span>{connectedDeviceCount}</span>
          </div>
          <div className="kiosk-status-pill" aria-label="Wi-Fi connected">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4.8 9.2a10.5 10.5 0 0 1 14.4 0" />
              <path d="M8 12.5a5.8 5.8 0 0 1 8 0" />
              <path d="M10.9 15.8a1.8 1.8 0 0 1 2.2 0" />
              <path d="M12 18.3h.01" />
            </svg>
            <span>Wi-Fi</span>
          </div>
        </div>

        <div className="kiosk-clock-block">
          <strong>{timeLabel}</strong>
          <span>{dateLabel}</span>
        </div>

        <div className="kiosk-weather-block">
          <img src={weatherIcon} alt="" />
          <div>
            <strong>{temperature}&deg;</strong>
            <span>{weatherLabel}</span>
          </div>
        </div>

        <div className="kiosk-house-stage" aria-hidden="true">
          <span className="kiosk-orbit one" />
          <span className="kiosk-orbit two" />
          <img src="/assets/screensaver-house.png" alt="" />
        </div>

        <div className={`kiosk-unlock-control${unlockHintVisible ? ' visible' : ''}`} style={{ '--unlock-progress': unlockProgress }}>
          <div
            className="kiosk-unlock-track"
            role="slider"
            aria-label="Slide to unlock"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={Math.round(unlockProgress * 100)}
            tabIndex="0"
            onDoubleClick={unlockToHome}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') unlockToHome()
            }}
            onPointerDown={startUnlockDrag}
            onPointerMove={moveUnlockDrag}
            onPointerUp={endUnlockDrag}
            onPointerCancel={() => {
              unlockDragRef.current = null
              setUnlockProgress(0)
            }}
            onTouchStart={startUnlockTouch}
            onTouchMove={moveUnlockTouch}
            onTouchEnd={endUnlockTouch}
          >
            <span className="kiosk-unlock-thumb" />
            <strong>slide to unlock</strong>
          </div>
        </div>
      </div>
    </section>
  )
}

function formatKioskDate(date) {
  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    weekday: 'short',
    month: 'short',
  }).format(date)
}

function localizeWeatherLabel(label = '') {
  const normalized = label.toLowerCase()
  if (normalized.includes('clear') || normalized.includes('sun')) return 'Sunny'
  if (normalized.includes('partly')) return 'Partly cloudy'
  if (normalized.includes('cloud')) return 'Cloudy'
  if (normalized.includes('rain') || normalized.includes('drizzle')) return 'Rain'
  if (normalized.includes('snow')) return 'Snow'
  if (normalized.includes('storm') || normalized.includes('thunder')) return 'Thunderstorm'
  if (normalized.includes('fog')) return 'Fog'
  if (normalized.includes('wind')) return 'Windy'
  return 'Cloudy'
}

function isCloudClientOrigin() {
  if (forceCloudClient) return true
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  if (params.get('cloud') === '1') return true
  return false
}

function apiUrl(path) {
  if (!shouldUseDirectHubApi()) return path
  return `${directHubUrl}${path.startsWith('/') ? path : `/${path}`}`
}

function hubApiUrl(path) {
  if (typeof window === 'undefined') return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  const currentHost = window.location.hostname
  const hubHost = (() => {
    try {
      return new URL(directHubUrl).hostname
    } catch {
      return ''
    }
  })()
  if (hubHost && currentHost === hubHost) return normalized
  return `${directHubUrl}${normalized}`
}

function shouldUseDirectHubApi() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  if (params.get('hub') === '1') return false
  const host = window.location.hostname
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1'
  const isLinux = navigator.userAgent.toLowerCase().includes('linux')
  const wantsDirect = params.get('local') === '1' || params.get('direct') === '1' || params.get('kiosk') === '1'
  return isLocalHost && !isLinux && (wantsDirect || Boolean(directHubUrl))
}

function isLinuxKioskScreen() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  if (params.get('kiosk') === '1') return true
  if (params.get('kiosk') === '0') return false
  const forced = window.localStorage?.getItem('aix-kiosk-screensaver')
  if (forced === 'true') return true
  if (forced === 'false') return false
  const host = window.location.hostname
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1'
  const isMintHost = host === 'mint.local' || host === 'mint-device'
  const isPrivateHost = /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  return navigator.userAgent.toLowerCase().includes('linux') && (isLocalHost || isMintHost || isPrivateHost)
}

async function fetchDirectWeather(lat, lon) {
  const weatherUrl = new URL('https://api.open-meteo.com/v1/forecast')
  weatherUrl.searchParams.set('latitude', String(lat))
  weatherUrl.searchParams.set('longitude', String(lon))
  weatherUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m')
  weatherUrl.searchParams.set('hourly', 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m')
  weatherUrl.searchParams.set('daily', 'sunrise,sunset')
  weatherUrl.searchParams.set('forecast_days', '2')
  weatherUrl.searchParams.set('timezone', 'auto')
  const response = await fetch(weatherUrl.toString())
  const data = await response.json()
  if (!response.ok) throw new Error(data.reason || 'Weather API error')
  const current = data.current || {}
  const visual = getWeatherState({
    code: current.weather_code,
    windSpeed: current.wind_speed_10m,
  })
  return {
    city: 'Current location',
    description: visual.label,
    forecast: data,
    humidity: current.relative_humidity_2m,
    icon: visual.icon,
    temperature: Math.round(Number(current.temperature_2m) || 0),
    updatedAt: new Date().toISOString(),
    wind: current.wind_speed_10m,
  }
}

function WidgetCanvas({ editing: controlledEditing, onEditingChange, widgets }) {
  const [internalEditing, setInternalEditing] = useState(false)
  const [hiddenWidgetIds, setHiddenWidgetIds] = useState(() => readStoredArray(hiddenWidgetsStorageKey))
  const [positions, setPositions] = useState(() => {
    const stored = readStoredObject(widgetLayoutStorageKey)
    const initialCanvasRect = getInitialWidgetCanvasRect()
    const initial = widgets.reduce((layout, widget, index) => ({
      ...layout,
      [widget.id]: stored[widget.id] || getDefaultWidgetPosition(widget.id, index, initialCanvasRect),
    }), {})
    return normalizeWidgetLayout(initial, widgets.map((widget) => widget.id), initialCanvasRect)
  })
  const [activeId, setActiveId] = useState(null)
  const [layoutReady, setLayoutReady] = useState(false)
  const canvasRef = useRef(null)
  const hasMeasuredLayoutRef = useRef(false)
  const widgetIds = useMemo(() => widgets.map((widget) => widget.id), [widgets])
  const widgetIdSignature = widgetIds.join('|')
  const visibleWidgets = useMemo(() => widgets.filter((widget) => !hiddenWidgetIds.includes(widget.id)), [hiddenWidgetIds, widgets])
  const hiddenWidgets = useMemo(() => widgets.filter((widget) => hiddenWidgetIds.includes(widget.id)), [hiddenWidgetIds, widgets])
  const visibleWidgetIds = useMemo(() => widgetIds.filter((id) => !hiddenWidgetIds.includes(id)), [hiddenWidgetIds, widgetIdSignature])
  const visibleWidgetIdSignature = visibleWidgetIds.join('|')
  const editing = typeof controlledEditing === 'boolean' ? controlledEditing : internalEditing
  const setEditing = onEditingChange || setInternalEditing

  useEffect(() => {
    writeStoredArray(hiddenWidgetsStorageKey, hiddenWidgetIds)
  }, [hiddenWidgetIds])

  useLayoutEffect(() => {
    setPositions((current) => {
      const stored = readStoredObject(widgetLayoutStorageKey)
      const preferStored = !hasMeasuredLayoutRef.current
      const canvasRect = canvasRef.current?.getBoundingClientRect() || getInitialWidgetCanvasRect()
      const next = { ...current }
      visibleWidgetIds.forEach((id, index) => {
        next[id] = (
          preferStored
            ? (stored[id] || current[id])
            : (current[id] || stored[id])
        ) || getDefaultWidgetPosition(id, index, canvasRect)
      })
      const normalized = normalizeWidgetLayout(next, visibleWidgetIds, canvasRect)
      if (areWidgetLayoutsEqual(current, normalized, visibleWidgetIds)) {
        writeStoredObject(widgetLayoutStorageKey, current)
        return current
      }
      writeStoredObject(widgetLayoutStorageKey, normalized)
      return normalized
    })
    hasMeasuredLayoutRef.current = true
    setLayoutReady(true)
  }, [visibleWidgetIdSignature])

  const beginWidgetDrag = useCallback((id) => {
    setActiveId(id)
  }, [])

  const updateWidgetPosition = useCallback((id, position) => {
    const canvasRect = canvasRef.current?.getBoundingClientRect()
    const nextPosition = clampWidgetPosition(position, id, { canvasRect })
    setPositions((current) => ({ ...current, [id]: nextPosition }))
  }, [])

  const snapWidgetPosition = useCallback((id) => {
    const canvasRect = canvasRef.current?.getBoundingClientRect()
    setPositions((current) => {
      const next = arrangeWidgetLayout(id, current[id], current, visibleWidgetIds, canvasRect)
      writeStoredObject(widgetLayoutStorageKey, next)
      return next
    })
    setActiveId(null)
  }, [visibleWidgetIdSignature])

  const removeWidget = useCallback((id) => {
    setHiddenWidgetIds((current) => current.includes(id) ? current : [...current, id])
    setActiveId(null)
  }, [])

  const addWidget = useCallback((id) => {
    setHiddenWidgetIds((current) => current.filter((widgetId) => widgetId !== id))
  }, [])

  return (
    <section ref={canvasRef} className={`widget-canvas ${layoutReady ? 'layout-ready' : ''} ${editing ? 'editing' : ''}`} aria-label="Smart home widgets">
      <div className={`widget-edit-toolbar${onEditingChange ? ' external-control' : ''}`}>
        {!onEditingChange && (
          <button className={editing ? 'active' : ''} type="button" onClick={() => setEditing((value) => !value)}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
        {editing && hiddenWidgets.length > 0 && (
          <div className="widget-add-menu">
            {hiddenWidgets.map((widget) => (
              <button key={widget.id} type="button" onClick={() => addWidget(widget.id)}>
                Add {widget.id}
              </button>
            ))}
          </div>
        )}
      </div>
      {visibleWidgets.map((widget) => (
        <DraggableWidget
          key={widget.id}
          id={widget.id}
          beginWidgetDrag={beginWidgetDrag}
          editing={editing}
          onRemove={removeWidget}
          position={positions[widget.id] || getDefaultWidgetPosition(widget.id) || { x: 0, y: 0 }}
          snapWidgetPosition={snapWidgetPosition}
          updateWidgetPosition={updateWidgetPosition}
        >
          {widget.content}
        </DraggableWidget>
      ))}
    </section>
  )
}

function DraggableWidget({ beginWidgetDrag, children, editing, id, onRemove, position, snapWidgetPosition, updateWidgetPosition }) {
  const dragStateRef = useRef(null)

  const handlePointerDown = useCallback((event) => {
    if (!editing) return
    if (event.target.closest('button, a, input, select, textarea')) return
    if (event.button !== undefined && event.button !== 0) return
    const widget = event.currentTarget
    const canvas = widget.closest('.widget-canvas')
    if (!canvas) return

    const widgetRect = widget.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    dragStateRef.current = {
      canvasRect,
      offsetX: event.clientX - widgetRect.left,
      offsetY: event.clientY - widgetRect.top,
      widgetHeight: widgetRect.height,
      widgetWidth: widgetRect.width,
    }
    widget.setPointerCapture?.(event.pointerId)
    widget.classList.add('dragging')
    beginWidgetDrag(id)
  }, [beginWidgetDrag, editing, id])

  const handlePointerMove = useCallback((event) => {
    const dragState = dragStateRef.current
    if (!dragState) return
    const canvas = event.currentTarget.closest('.widget-canvas')
    const canvasRect = canvas?.getBoundingClientRect() || dragState.canvasRect
    updateWidgetPosition(id, {
      x: event.clientX - canvasRect.left - dragState.offsetX,
      y: event.clientY - canvasRect.top - dragState.offsetY,
    })
  }, [id, updateWidgetPosition])

  const handlePointerUp = useCallback((event) => {
    const dragState = dragStateRef.current
    if (!dragState) return
    dragStateRef.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    event.currentTarget.classList.remove('dragging')
    snapWidgetPosition(id)
  }, [id, snapWidgetPosition])

  return (
    <div
      className={`draggable-widget widget-${id}${editing ? ' edit-mode' : ''}`}
      data-widget-id={id}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
    >
      {editing && (
        <button
          className="widget-remove-button"
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRemove(id)
          }}
          aria-label={`Remove ${id} widget`}
        >
          x
        </button>
      )}
      {editing && <span className="widget-drag-handle">Move</span>}
      {children}
      {editing && <span className="widget-edit-shield" aria-hidden="true" />}
    </div>
  )
}

function ClimateWidget({ currentTemp, targetTemp }) {
  const [draftTemp, setDraftTemp] = useState(targetTemp)
  const [roomIndex, setRoomIndex] = useState(0)
  const swipeRef = useRef(null)
  const rooms = [
    { name: 'All', image: '/assets/rooms/all.png' },
    { name: 'Bedroom', image: '/assets/rooms/bedroom.png' },
    { name: 'Kids room', image: '/assets/rooms/kids-room.png' },
    { name: 'Bathroom', image: '/assets/rooms/bathroom.png' },
    { name: 'Kitchen', image: '/assets/rooms/kitchen.png' },
    { name: 'Toilet', image: '/assets/rooms/toilet.png' },
  ]
  const selectedRoom = rooms[roomIndex] || rooms[0]
  const roomName = selectedRoom.name

  useEffect(() => {
    setDraftTemp(targetTemp)
  }, [targetTemp])

  const displayTemp = clamp(draftTemp, 16, 28)
  const progress = clamp((displayTemp - 16) / 12, 0.08, 0.92)
  const thumbAngle = Math.PI - progress * Math.PI
  const thumbX = 130 + Math.cos(thumbAngle) * 106
  const thumbY = 144 - Math.sin(thumbAngle) * 106
  const roundedTemp = Math.round(displayTemp * 2) / 2
  const changeRoom = (direction) => {
    setRoomIndex((index) => (index + direction + rooms.length) % rooms.length)
  }
  const startRoomSwipe = (event) => {
    event.stopPropagation()
    swipeRef.current = { x: event.clientX, y: event.clientY }
  }
  const finishRoomSwipe = (event) => {
    event.stopPropagation()
    const start = swipeRef.current
    swipeRef.current = null
    if (!start) return
    const deltaX = event.clientX - start.x
    const deltaY = event.clientY - start.y
    if (Math.abs(deltaX) < 34 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return
    changeRoom(deltaX < 0 ? 1 : -1)
  }

  return (
    <article className="climate-widget-card" style={{ '--temperature-progress': progress }}>
      <header className="climate-widget-head">
        <h2>Climate</h2>
        <button type="button" aria-label="Climate menu">
          <span />
          <span />
          <span />
        </button>
      </header>

      <section className="climate-widget-dial" aria-label={`Target temperature ${formatNumber(roundedTemp)} degrees Celsius`}>
        <svg className="climate-widget-gauge" viewBox="0 0 260 168" aria-hidden="true">
          <path className="gauge-track" pathLength="1" d="M 24 144 A 106 106 0 0 1 236 144" />
          <path className="gauge-progress" pathLength="1" d="M 24 144 A 106 106 0 0 1 236 144" style={{ '--gauge-progress': progress }} />
          <circle className="gauge-thumb" cx={thumbX} cy={thumbY} r="9.5" />
        </svg>
        <div className="climate-widget-value">
          <strong>{formatNumber(roundedTemp)}<sup>&deg;C</sup></strong>
          <span>{roomName}</span>
        </div>
      </section>

      <div className="climate-widget-controls">
        <button type="button" onClick={() => setDraftTemp((value) => clamp(value - 0.5, 16, 28))} aria-label="Decrease temperature">
          <span className="climate-control-minus" />
        </button>
        <button type="button" onClick={() => setDraftTemp((value) => clamp(value + 0.5, 16, 28))} aria-label="Increase temperature">
          <span className="climate-control-plus" />
        </button>
      </div>

      <footer
        className="climate-widget-footer climate-room-footer"
        onPointerDown={startRoomSwipe}
        onPointerUp={finishRoomSwipe}
        onPointerCancel={() => {
          swipeRef.current = null
        }}
        aria-label="Swipe to change room"
      >
        <div className="room-preview-frame">
          <img src={selectedRoom.image} alt="" />
          <div className="room-preview-overlay">
            <span>{roomName}</span>
          </div>
        </div>
        <div className="room-carousel-dots" aria-hidden="true">
          {rooms.map((room, index) => (
            <i key={room.name} className={index === roomIndex ? 'active' : ''} />
          ))}
        </div>
      </footer>
    </article>
  )
}

function getInitialWidgetCanvasRect() {
  if (typeof window === 'undefined') {
    return { width: 1180, height: 760 }
  }
  return {
    width: Math.max(0, window.innerWidth),
    height: Math.max(0, window.innerHeight - 88 - 78),
  }
}

function areWidgetLayoutsEqual(currentLayout, nextLayout, widgetIds) {
  return getWidgetIds(widgetIds).every((id) => {
    const current = currentLayout[id]
    const next = nextLayout[id]
    return current && next
      && Math.round(Number(current.x) || 0) === Math.round(Number(next.x) || 0)
      && Math.round(Number(current.y) || 0) === Math.round(Number(next.y) || 0)
  })
}

function clampWidgetPosition(position, id, dragState) {
  const defaultPosition = defaultWidgetLayout[id] || { x: 24, y: 24 }
  const canvasRect = dragState?.canvasRect
  const size = getWidgetSize(id, canvasRect)
  const width = dragState?.widgetWidth || size.width
  const height = dragState?.widgetHeight || size.height
  const maxX = canvasRect ? Math.max(0, canvasRect.width - widgetSlotPadding - width) : Math.max(defaultPosition.x, Number(position?.x) || 0)
  const maxY = canvasRect ? Math.max(0, canvasRect.height - widgetSlotPadding - height) : Math.max(defaultPosition.y, Number(position?.y) || 0)
  return {
    x: clamp(Number(position?.x) || defaultPosition.x, widgetSlotPadding, maxX),
    y: clamp(Number(position?.y) || defaultPosition.y, widgetSlotPadding, maxY),
  }
}

function getFallbackWidgetPosition(index) {
  return {
    x: widgetSlotPadding + index * (widgetSlotWidth + widgetSlotGap),
    y: widgetSlotPadding,
  }
}

function getDefaultWidgetPosition(id, index = 0, canvasRect) {
  const metrics = getWidgetLayoutMetrics(canvasRect)
  const canUseDoubleLargeLayout = metrics.canUseDoubleLargeLayout
  const canUseTwinLargeLayout = metrics.canUseTwinLargeLayout
  const canUseWideRowLayout = metrics.canUseWideRowLayout
  const canUseTwoRowLayout = metrics.canUseTwoRowLayout
  const canUseSideLayout = metrics.canUseSideLayout
  if (canUseDoubleLargeLayout) {
    if (id === 'model') return { x: metrics.groupX, y: widgetSlotPadding }
    if (id === 'rooms') return { x: metrics.secondLargeColumnX, y: widgetSlotPadding }
    if (id === 'climate') return { x: metrics.afterDoubleLargeColumnX, y: widgetSlotPadding }
    if (id === 'weather') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
    if (id === 'energy') return { x: metrics.groupX + widgetSizes.low.width + metrics.gap, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
  }
  if (canUseTwinLargeLayout) {
    if (id === 'model') return { x: metrics.groupX, y: widgetSlotPadding }
    if (id === 'rooms') return { x: metrics.secondLargeColumnX, y: widgetSlotPadding }
    if (id === 'weather') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
    if (id === 'energy') return { x: metrics.groupX + widgetSizes.low.width + metrics.gap, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
    if (id === 'climate') return { x: metrics.secondLargeColumnX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
  }
  if (canUseWideRowLayout) {
    if (id === 'model') return { x: metrics.groupX, y: widgetSlotPadding }
    if (id === 'rooms') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
    if (id === 'energy') return { x: metrics.firstSideColumnX, y: widgetSlotPadding }
    if (id === 'weather') return { x: metrics.secondSideColumnX, y: widgetSlotPadding }
    if (id === 'climate') return { x: metrics.thirdSideColumnX, y: widgetSlotPadding }
  }
  if (canUseTwoRowLayout) {
    if (id === 'weather') return { x: metrics.groupX, y: widgetSlotPadding }
    if (id === 'climate') return { x: metrics.groupX + widgetSlotWidth + metrics.gap, y: widgetSlotPadding }
    if (id === 'model') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.high.height + metrics.gap }
    if (id === 'rooms') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.high.height + metrics.gap }
    if (id === 'energy') return { x: metrics.groupX + widgetSizes.large.width + metrics.gap, y: widgetSlotPadding + widgetSizes.high.height + metrics.gap }
  }
  if (canUseSideLayout) {
    if (id === 'model') return { x: metrics.groupX, y: widgetSlotPadding }
    if (id === 'rooms') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
    if (id === 'weather') return { x: metrics.sideColumnX, y: widgetSlotPadding }
    if (id === 'climate') return { x: metrics.sideColumnX, y: widgetSlotPadding + widgetSizes.low.height + metrics.gap }
    if (id === 'energy') return { x: metrics.groupX, y: widgetSlotPadding + widgetSizes.large.height + metrics.gap }
  }
  return defaultWidgetLayout[id] || getFallbackWidgetPosition(index)
}

function getWidgetLayoutMetrics(canvasRect) {
  const width = canvasRect?.width || 1180
  const height = canvasRect?.height || 760
  const gap = widgetSlotGap
  const twoWidgetWidth = widgetSizes.high.width * 2 + gap
  const sideGroupWidth = widgetSizes.large.width + gap + widgetSizes.high.width
  const wideGroupWidth = widgetSizes.large.width + gap + widgetSizes.high.width + gap + widgetSizes.high.width + gap + widgetSizes.high.width
  const twinLargeGroupWidth = widgetSizes.large.width + gap + widgetSizes.large.width
  const doubleLargeGroupWidth = twinLargeGroupWidth + gap + widgetSizes.high.width
  const twoRowHeight = widgetSlotPadding * 2 + widgetSizes.high.height + gap + widgetSizes.large.height
  const doubleLargeHeight = widgetSlotPadding * 2 + widgetSizes.large.height + gap + widgetSizes.low.height
  const canUseDoubleLargeLayout = width >= widgetSlotPadding * 2 + doubleLargeGroupWidth && height >= doubleLargeHeight
  const canUseTwinLargeLayout = width >= widgetSlotPadding * 2 + twinLargeGroupWidth
  const canUseWideRowLayout = width >= widgetSlotPadding * 2 + wideGroupWidth
  const canUseTwoRowLayout = width >= widgetSlotPadding * 2 + twoWidgetWidth && height >= twoRowHeight
  const canUseSideLayout = width >= widgetSlotPadding * 2 + sideGroupWidth
  const groupWidth = canUseDoubleLargeLayout
    ? doubleLargeGroupWidth
    : (canUseTwinLargeLayout ? twinLargeGroupWidth : (canUseWideRowLayout ? wideGroupWidth : (canUseSideLayout ? sideGroupWidth : widgetSizes.large.width)))
  const groupX = clamp(Math.round((width - groupWidth) / 2), widgetSlotPadding, Math.max(widgetSlotPadding, width - widgetSlotPadding - groupWidth))
  return {
    canUseWideRowLayout,
    canUseDoubleLargeLayout,
    canUseTwinLargeLayout,
    canUseSideLayout,
    canUseTwoRowLayout,
    gap,
    groupX,
    firstSideColumnX: groupX + widgetSizes.large.width + gap,
    sideColumnX: groupX + widgetSizes.large.width + gap,
    secondSideColumnX: groupX + widgetSizes.large.width + gap + widgetSizes.high.width + gap,
    thirdSideColumnX: groupX + widgetSizes.large.width + gap + widgetSizes.high.width + gap + widgetSizes.high.width + gap,
    secondLargeColumnX: groupX + widgetSizes.large.width + gap,
    afterDoubleLargeColumnX: groupX + widgetSizes.large.width + gap + widgetSizes.large.width + gap,
  }
}

function getWidgetIds(widgetIds) {
  return Array.isArray(widgetIds) && widgetIds.length ? widgetIds : Object.keys(widgetTypes)
}

function getWidgetSize(id) {
  return widgetSizes[widgetTypes[id] || 'high'] || widgetSizes.high
}

function getWidgetRect(position, id, canvasRect) {
  const size = getWidgetSize(id, canvasRect)
  return {
    left: position.x,
    top: position.y,
    right: position.x + size.width,
    bottom: position.y + size.height,
  }
}

function rectsOverlap(a, b, gap = widgetSlotGap) {
  return !(
    a.right + gap <= b.left
    || b.right + gap <= a.left
    || a.bottom + gap <= b.top
    || b.bottom + gap <= a.top
  )
}

function tallWidgetsShareColumn(position, id, otherPosition, otherId, canvasRect) {
  if (!verticalColumnExclusiveWidgetIds.has(id) || !verticalColumnExclusiveWidgetIds.has(otherId)) return false
  const rect = getWidgetRect(position, id, canvasRect)
  const otherRect = getWidgetRect(otherPosition, otherId, canvasRect)
  return !(rect.right <= otherRect.left || otherRect.right <= rect.left)
}

function widgetConflictsWithOccupied(position, id, occupied, canvasRect) {
  return Object.entries(occupied).some(([placedId, placedPosition]) => (
    rectsOverlap(getWidgetRect(position, id, canvasRect), getWidgetRect(placedPosition, placedId, canvasRect))
    || tallWidgetsShareColumn(position, id, placedPosition, placedId, canvasRect)
  ))
}

function getWidgetColumns(canvasRect) {
  const width = canvasRect?.width || 1180
  const columns = []
  for (let x = widgetSlotPadding; x <= width - widgetSlotWidth; x += widgetSlotWidth + widgetSlotGap) {
    columns.push(x)
  }
  return columns.length ? columns : [widgetSlotPadding]
}

function uniqueNumbers(values) {
  return [...new Set(values.map((value) => Math.round(value)).filter((value) => Number.isFinite(value)))]
}

function getWidgetXSlots(id, canvasRect) {
  const width = canvasRect?.width || 1180
  const size = getWidgetSize(id)
  const maxX = Math.max(widgetSlotPadding, width - widgetSlotPadding - size.width)
  const metrics = getWidgetLayoutMetrics(canvasRect)
  const rightEdgeColumn = maxX
  const rightPairLeftColumn = Math.max(widgetSlotPadding, rightEdgeColumn - metrics.gap - widgetSlotWidth)
  const twoWidgetSecondColumn = metrics.groupX + widgetSlotWidth + metrics.gap
  const values = [
    widgetSlotPadding,
    metrics.groupX,
    twoWidgetSecondColumn,
    metrics.firstSideColumnX,
    metrics.sideColumnX,
    metrics.secondLargeColumnX,
    metrics.afterDoubleLargeColumnX,
    metrics.secondSideColumnX,
    metrics.thirdSideColumnX,
    rightPairLeftColumn,
    rightEdgeColumn,
    ...getWidgetColumns(canvasRect),
    maxX,
  ]
  return uniqueNumbers(values)
    .map((x) => clamp(x, 0, maxX))
    .sort((a, b) => a - b)
}

function getWidgetYSlots(id, canvasRect) {
  const height = canvasRect?.height || 760
  const size = getWidgetSize(id)
  const maxY = Math.max(widgetSlotPadding, height - widgetSlotPadding - size.height)
  const values = [
    widgetSlotPadding,
    widgetSlotPadding + widgetSizes.low.height + widgetSlotGap,
    widgetSlotPadding + widgetSizes.high.height + widgetSlotGap,
    widgetSlotPadding + widgetSizes.large.height + widgetSlotGap,
    maxY,
  ]
  return uniqueNumbers(values)
    .map((y) => clamp(y, 0, maxY))
    .sort((a, b) => a - b)
}

function getWidgetSlots(id, canvasRect) {
  return getWidgetXSlots(id, canvasRect).flatMap((x) => (
    getWidgetYSlots(id, canvasRect).map((y) => ({ x, y }))
  ))
}

function getNearestWidgetSlot(position, id, canvasRect, occupied = {}, fallbackPosition = null) {
  const preferred = clampWidgetPosition(position, id, { canvasRect })
  const slots = getWidgetSlots(id, canvasRect)
  const available = slots.filter((slot) => !widgetConflictsWithOccupied(slot, id, occupied, canvasRect))
  const overflowSlots = available.length ? [] : getOverflowWidgetSlots(id, canvasRect, occupied)
  const pool = available.length
    ? available
    : (overflowSlots.length ? overflowSlots : (verticalColumnExclusiveWidgetIds.has(id) ? [] : slots))
  const best = pool.reduce((currentBest, slot) => {
    const distance = Math.hypot(slot.x - preferred.x, slot.y - preferred.y)
    return !currentBest || distance < currentBest.distance ? { ...slot, distance } : currentBest
  }, null)
  if (best) return { x: best.x, y: best.y }
  if (fallbackPosition) return clampWidgetPosition(fallbackPosition, id, { canvasRect })
  return preferred
}

function getOverflowWidgetSlots(id, canvasRect, occupied = {}) {
  const xs = getWidgetXSlots(id, canvasRect)
  const size = getWidgetSize(id, canvasRect)
  const ys = new Set([widgetSlotPadding])
  Object.entries(occupied).forEach(([placedId, placedPosition]) => {
    const placedSize = getWidgetSize(placedId, canvasRect)
    ys.add(placedPosition.y)
    ys.add(placedPosition.y + placedSize.height + widgetSlotGap)
    ys.add(Math.max(widgetSlotPadding, placedPosition.y - size.height - widgetSlotGap))
  })
  return xs.flatMap((x) => [...ys].map((y) => ({ x, y })))
    .filter((slot) => !widgetConflictsWithOccupied(slot, id, occupied, canvasRect))
}

function findNonOverlappingWidgetLayout(proposedLayout, widgetIds, canvasRect, priorityId = '', fallbackLayout = {}) {
  const ids = getWidgetIds(widgetIds)
  const next = {}

  ids
    .map((id, index) => ({ id, index, position: proposedLayout[id] || getDefaultWidgetPosition(id, index, canvasRect) }))
    .sort((a, b) => (
      (a.id === priorityId ? -1 : b.id === priorityId ? 1 : 0)
      || ((a.position.x || 0) - (b.position.x || 0))
      || ((a.position.y || 0) - (b.position.y || 0))
    ))
    .forEach(({ id, position }) => {
      next[id] = getNearestWidgetSlot(position, id, canvasRect, next, fallbackLayout[id])
    })

  return next
}

function normalizeWidgetLayout(positions, widgetIds, canvasRect) {
  const ids = getWidgetIds(widgetIds)
  const layout = ids.reduce((currentLayout, id, index) => ({
    ...currentLayout,
    [id]: positions[id] || getDefaultWidgetPosition(id, index, canvasRect),
  }), {})
  return findNonOverlappingWidgetLayout(layout, ids, canvasRect, '', positions)
}

function arrangeWidgetLayout(activeId, desiredPosition, positions, widgetIds, canvasRect) {
  const ids = getWidgetIds(widgetIds)
  const layout = ids.reduce((currentLayout, id, index) => ({
    ...currentLayout,
    [id]: id === activeId
      ? desiredPosition
      : (positions[id] || getDefaultWidgetPosition(id, index, canvasRect)),
  }), {})
  return findNonOverlappingWidgetLayout(layout, ids, canvasRect, activeId, positions)
}

function getWidgetCandidatePositions(id, positions, canvasRect) {
  const height = canvasRect?.height || 760
  const size = getWidgetSize(id, canvasRect)
  const xs = getWidgetColumns(canvasRect)
  const ys = new Set([widgetSlotPadding])
  Object.entries(positions).forEach(([widgetId, position]) => {
    if (widgetId === id) return
    const otherSize = getWidgetSize(widgetId, canvasRect)
    ys.add(position.y + otherSize.height + widgetSlotGap)
    ys.add(position.y - size.height - widgetSlotGap)
    ys.add(position.y)
  })
  for (let y = widgetSlotPadding; y <= height - size.height; y += widgetSizes.low.height + widgetSlotGap) {
    ys.add(y)
  }
  return xs.flatMap((x) => [...ys]
    .filter((y) => y >= widgetSlotPadding && y <= height - size.height)
    .map((y) => ({ x, y })))
}

function findNearestFreeWidgetPosition(position, id, positions, canvasRect) {
  const candidates = getWidgetCandidatePositions(id, positions, canvasRect)
  const available = candidates.filter((candidate) => (
    !Object.entries(positions).some(([widgetId, widgetPosition]) => (
      widgetId !== id && rectsOverlap(getWidgetRect(candidate, id), getWidgetRect(widgetPosition, widgetId))
    ))
  ))
  const pool = available.length ? available : candidates
  const bestPosition = pool.reduce((best, candidate) => {
    const distance = Math.hypot((position?.x || 0) - candidate.x, (position?.y || 0) - candidate.y)
    return !best || distance < best.distance ? { ...candidate, distance } : best
  }, null)
  return bestPosition
    ? { x: bestPosition.x, y: bestPosition.y }
    : clampWidgetPosition(position, id, { canvasRect })
}

function SmartHomeDashboard({
  devices,
  devicePlacements,
  energyOverview,
  modelFile,
  modelUrl,
  onGeraeteDetected,
  onOpenModel,
  onOpenSockets,
  onOpenStats,
  onSelectDevice,
  onToggleDevice,
  sceneGeraete,
  thermostatGateways,
  weather,
}) {
  const activeGeraete = devices.filter((device) => device.enabled).length
  const offlineGeraete = Math.max(0, devices.length - activeGeraete)
  const totalWatts = devices.reduce((sum, device) => sum + (device.enabled ? Number(device.watts) || 0 : 0), 0)
  const totalWh = energyOverview?.summary?.totalWh ?? energyOverview?.totalWh ?? 0
  const thermostat = thermostatGateways.flatMap((gateway) => gateway.thermostats || []).find((item) => item.currentC != null)
  const roomTemp = thermostat?.currentC ?? 22
  const [climateRoomIndex, setClimateRoomIndex] = useState(0)
  const [climateOverrides, setClimateOverrides] = useState({})
  const climateRooms = useMemo(() => ([
    { id: 'living', label: 'Wohnzimmer', temperature: roomTemp, status: 'Thermostat aktiv' },
    { id: 'kitchen', label: 'Kueche', temperature: Math.max(18, roomTemp - 1.5), status: 'Stabil' },
    { id: 'bedroom', label: 'Schlafzimmer', temperature: Math.max(17, roomTemp - 2.5), status: 'Nachtmodus bereit' },
    { id: 'bath', label: 'Bad', temperature: roomTemp + 1, status: 'Warm' },
  ]), [roomTemp])
  const selectedClimateRoom = climateRooms[climateRoomIndex] || climateRooms[0]
  const selectedClimateTemp = climateOverrides[selectedClimateRoom.id] ?? selectedClimateRoom.temperature
  const changeClimateRoom = useCallback((direction) => {
    setClimateRoomIndex((index) => (index + direction + climateRooms.length) % climateRooms.length)
  }, [climateRooms.length])
  const adjustClimateTemp = useCallback((direction) => {
    setClimateOverrides((current) => ({
      ...current,
      [selectedClimateRoom.id]: clamp((current[selectedClimateRoom.id] ?? selectedClimateRoom.temperature) + direction * 0.5, 16, 28),
    }))
  }, [selectedClimateRoom])
  const weatherTemp = isWeatherReady(weather) ? `${formatNumber(weather.temperature)}Р’В°C` : '...'
  const weatherText = isWeatherReady(weather) ? weather.description : 'Wetter wird geladen'

  return (
    <main className="smart-home-screen">
      <section className="smart-home-shell">
        <header className="smart-home-header">
          <div className="smart-home-title">
            <span className="smart-home-mark">AIX</span>
            <div>
              <h1>Smart Home</h1>
              <p>Live-Wohnungsansicht <i /> Alle Systeme normal</p>
            </div>
          </div>
          <div className="smart-home-actions">
            <button className="round-action" type="button" aria-label="Profil">P</button>
            <button className="soft-action" type="button">Bearbeiten</button>
            <button className="dark-action" type="button" onClick={onOpenSockets}>Geraet hinzufuegen</button>
          </div>
        </header>

        <section className="smart-home-layout">
          <aside className="smart-left-stack">
            <article className="smart-card climate-card">
              <SmartCardTitle icon="T" title="Klima" />
              <div className="climate-arc" style={{ '--climate-progress': Math.min(0.92, Math.max(0.18, selectedClimateTemp / 32)) }}>
                <strong>{formatNumber(selectedClimateTemp)}Р’В°C</strong>
                <span>{selectedClimateRoom.label}</span>
                <button type="button" onClick={() => adjustClimateTemp(-1)} aria-label="Temperatur senken">-</button>
                <button type="button" onClick={() => adjustClimateTemp(1)} aria-label="Temperatur erhoehen">+</button>
              </div>
              <div className="climate-room-switcher">
                <button type="button" onClick={() => changeClimateRoom(-1)} aria-label="Vorheriger Raum">РІР‚в„–</button>
                <div>
                  <small>Raum</small>
                  <strong>{selectedClimateRoom.label}</strong>
                  <span>{selectedClimateRoom.status}</span>
                </div>
                <button type="button" onClick={() => changeClimateRoom(1)} aria-label="Naechster Raum">РІР‚С”</button>
              </div>
              <div className="climate-room-dots" aria-label="Raeume">
                {climateRooms.map((room, index) => (
                  <button
                    key={room.id}
                    className={index === climateRoomIndex ? 'active' : ''}
                    type="button"
                    onClick={() => setClimateRoomIndex(index)}
                    aria-label={room.label}
                  />
                ))}
              </div>
            </article>

            <article className="smart-card weather-card">
              <SmartCardTitle icon="W" title="Wetter" />
              <p>Essen</p>
              <div className="weather-main">
                <strong>{weatherTemp}</strong>
                <span>РІВРѓ</span>
              </div>
              <small>{weatherText}</small>
              <div className="weather-days">
                <span>Mon <b>20Р’В°</b></span>
                <span>Tue <b>22Р’В°</b></span>
                <span>Wed <b>19Р’В°</b></span>
              </div>
            </article>

            <article className="smart-card small-lighting-card">
              <SmartCardTitle icon="L" title="Beleuchtung" />
              <div className="simple-row">
                <span>Lichter an</span>
                <strong>60%</strong>
              </div>
              <div className="smart-slider"><i /></div>
              <div className="split-actions">
                <button type="button">Alle aus</button>
                <button type="button">Alle an</button>
              </div>
            </article>
          </aside>

          <section className="smart-center-stage">
            <div className="air-quality-pill">
              <span>Luftqualitaet</span>
              <b>Gut</b>
              <span>{formatNumber(roomTemp)}Р’В°C</span>
              <span>45%</span>
              <span>Niedrig</span>
            </div>

            <button className="expand-model" type="button" onClick={onOpenModel} aria-label="3D-Modell oeffnen">РІвЂ вЂ”</button>
            <div className="visitor-card">
              <span />
              <div><b>Live</b><i /></div>
              <button type="button">РІв„ўР„</button>
            </div>

            <div className="viewer-shell smart-dashboard-scene">
              <ThreeViewer
                autoRotate={false}
                devices={sceneGeraete}
                devicePlacements={devicePlacements}
                grid
                modelFile={modelFile}
                modelUrl={modelUrl}
                onGeraeteDetected={onGeraeteDetected}
                onSelectDevice={onSelectDevice}
                onToggleDevice={onToggleDevice}
                planView={false}
                resetToken={0}
                selectedDeviceId=""
                selectedView="angle"
                setLoadingState={noopLoadingState}
                wireframe={false}
              />
            </div>

            <SmartPin className="pin-lock" icon="РІРЉвЂљ" />
            <SmartPin className="pin-wind" icon="РІвЂ°вЂ№" />
            <SmartPin className="pin-light" icon="РІВС" />
            <SmartPin className="pin-temp" icon="T" muted />
          </section>

          <aside className="smart-right-stack">
            <article className="smart-card lighting-hero-card">
              <div className="card-top-row">
                <SmartCardTitle icon="" title="Beleuchtung" />
                <span className="mini-toggle on" />
              </div>
              <p>Wohnzimmer</p>
              <div className="lamp-visual"><i /></div>
              <div className="light-control-row">
                <button type="button">РІР‚в„–</button>
                <div className="smart-slider"><i /></div>
                <strong>60%</strong>
                <button type="button">РІР‚С”</button>
              </div>
            </article>

            <article className="smart-card security-card">
              <SmartCardTitle icon="S" title="Sicherheit" />
              <p><i /> System aktiviert</p>
              <div className="security-actions">
                <button type="button">A<span>Abwesend sichern</span></button>
                <button type="button">H<span>Zuhause sichern</span></button>
                <button className="active" type="button">D<span>Deaktivieren</span></button>
              </div>
            </article>

            <article className="smart-card energy-card">
              <div className="energy-card-head">
                <SmartCardTitle icon="" title="Energie" />
                <button type="button" onClick={onOpenStats}>Statistik</button>
              </div>
              <div className="energy-summary">
                <span>Heutiger Verbrauch</span>
                <b>{formatEnergieKwh(totalWh)} / {formatEnergieCost(totalWh)}</b>
                <em>8% gegenueber gestern</em>
              </div>
              <MiniBarChart series={energyOverview?.series || []} />
            </article>

            <article className="smart-card devices-card">
              <SmartCardTitle icon="G" title="Geraete" />
              <div className="devices-summary">
                <span>{activeGeraete} Aktiv</span>
                <span>{offlineGeraete} Offline</span>
              </div>
            </article>
          </aside>
        </section>

        <nav className="smart-bottom-nav" aria-label="Smart home sections">
          <button className="active" type="button">Home</button>
          <button type="button">Raeume</button>
          <button type="button">Automatisierung</button>
          <button type="button" onClick={onOpenSockets}>Geraete</button>
          <button type="button">Szenen</button>
          <button type="button">Aktivitaet</button>
          <button type="button">Einstellungen</button>
        </nav>
      </section>
    </main>
  )
}

function SmartCardTitle({ icon, title }) {
  return (
    <div className="smart-card-title">
      {icon ? <span>{icon}</span> : null}
      <h2>{title}</h2>
    </div>
  )
}

function SmartPin({ className, icon, muted = false }) {
  return null
}

function MiniBarChart({ series }) {
  const values = series.length ? series.slice(-24).map((point) => Math.max(0, Number(point.watts || point.value) || 0)) : [2, 4, 3, 5, 4, 7, 5, 4, 8, 12, 10, 11, 9, 13, 10, 14, 8, 11, 15, 17, 23, 8, 6, 5]
  const max = Math.max(1, ...values)
  return (
    <div className="mini-bars">
      {values.map((value, index) => <i key={`${value}-${index}`} style={{ height: `${18 + (value / max) * 64}%` }} />)}
    </div>
  )
}

function formatEnergieKwh(wh) {
  return `${formatNumber((Number(wh) || 0) / 1000)} kWh`
}

function HomeDashboard({ devices, energyOverview, onOpenModel, onOpenSockets, thermostatGateways, weather }) {
  const activeGeraete = devices.filter((device) => device.enabled).length
  const liveGeraete = devices.filter((device) => device.live && device.online).length
  const thermostatCount = thermostatGateways.reduce((sum, gateway) => sum + (gateway.thermostats || []).length, 0)
  const totalWatts = devices.reduce((sum, device) => sum + (device.enabled ? Number(device.watts) || 0 : 0), 0)
  const totalWh = energyOverview?.summary?.totalWh ?? energyOverview?.totalWh ?? 0
  const outsideTemp = isWeatherReady(weather) ? `${formatNumber(weather.temperature)}Р’В°` : '...'
  const weatherText = isWeatherReady(weather) ? weather.description : 'Wetter wird geladen'

  return (
    <main className="home-screen">
      <aside className="home-sidebar">
        <button className="home-menu-button" type="button" aria-label="Menu">РІВВ°</button>
        <nav className="home-nav" aria-label="Navigation">
          <button className="active" type="button"><span>O</span>Objekte</button>
          <button type="button"><span>A</span>Aufgaben</button>
          <button type="button" onClick={onOpenSockets}><span>H</span>Smart Home</button>
          <button type="button"><span>Q</span>Anfragen<b>2</b></button>
          <button type="button"><span>K</span>Kontakte</button>
          <button type="button"><span>D</span>Dokumente</button>
        </nav>
        <button className="home-settings" type="button"><span>РІС™в„ў</span>Einstellungen</button>
      </aside>

      <section className="home-workspace">
        <header className="home-topbar">
          <div className="home-logo-frame">
            <img src="/assets/aix-home-logo.png" alt="AIX Home" />
          </div>
          <div className="home-top-actions">
            <label className="home-search">
              <span>S</span>
              <input placeholder="Suchen..." />
            </label>
            <button className="home-icon-action" type="button" aria-label="Benachrichtigungen">!</button>
            <button className="home-user" type="button">
              <span>AI</span>
              <strong>Andrii Ivanov</strong>
              <small>Hausmeister</small>
            </button>
          </div>
        </header>

        <div className="home-content">
          <section className="home-hero">
            <div>
              <p className="home-breadcrumb">Objekte / EcoConstruct</p>
              <h1>EcoConstruct</h1>
              <p className="home-address">Karl-Legien-Strasse 10, 45356 Essen</p>
            </div>
            <div className="home-hero-actions">
              <span className="home-status-pill">Aktiv</span>
              <button type="button">Teilen</button>
              <button type="button">Bearbeiten</button>
              <button type="button" onClick={onOpenSockets}>Smart Home</button>
              <button className="home-primary-action" type="button">+ Neue Anfrage</button>
            </div>
          </section>

          <section className="home-grid">
            <article className="home-card home-object-card">
              <div className="home-card-title">
                <h2>Objektinformationen</h2>
              </div>
              <div className="home-info-grid">
                <HomeInfo icon="B" label="Objekttyp" value="Buero" />
                <HomeInfo icon="M" label="Gesamtflaeche" value="7.0 x 3.7 x 7.0" />
                <HomeInfo icon="Y" label="Baujahr" value="2022" />
                <HomeInfo icon="E" label="Etagen" value="2" />
                <HomeInfo icon="U" label="Einheiten" value={`${Math.max(devices.length, 14)}`} />
                <HomeInfo icon="P" label="Verantwortlich" value="Andrii Ivanov" />
              </div>
              <button className="home-wide-button" type="button">Alle Details anzeigen РІвЂ вЂ™</button>
            </article>

            <article className="home-card home-model-card">
              <div className="home-model-tabs">
                <button className="active" type="button">3D-Modell</button>
                <button type="button">Grundriss</button>
                <button type="button">Lageplan</button>
              </div>
              <button className="home-model-preview" type="button" onClick={onOpenModel} aria-label="3D Modell oeffnen">
                <span className="home-map-pin" />
                <span className="home-building-shape" />
                <i />
                <b>3D Modell oeffnen</b>
              </button>
            </article>

            <article className="home-card home-plan-card">
              <div className="home-card-title">
                <h2>Grundriss - 2. Obergeschoss</h2>
                <button type="button" onClick={onOpenModel}>Plan oeffnen РІвЂ вЂ”</button>
              </div>
              <div className="home-floor-grid">
                {['WE 2.01', 'WE 2.02', 'WE 2.03', 'WE 2.06', 'WE 2.05', 'WE 2.04'].map((room, index) => (
                  <span key={room}>
                    <strong>{room}</strong>
                    <small>{[85.6, 62.3, 48.1, 74.2, 61.8, 56.7][index]} mР’Р†</small>
                  </span>
                ))}
              </div>
            </article>

            <article className="home-card home-photos-card">
              <div className="home-card-title">
                <h2>Fotos</h2>
                <button type="button">Alle anzeigen (3)</button>
              </div>
              <div className="home-photo-strip">
                <button type="button" onClick={() => adjustClimateTemp(1)} aria-label="Temperatur erhoehen">+</button>
                <button type="button" onClick={() => adjustClimateTemp(1)} aria-label="Temperatur erhoehen">+</button>
                <button type="button" onClick={() => adjustClimateTemp(1)} aria-label="Temperatur erhoehen">+</button>
              </div>
            </article>

            <article className="home-card home-kpi-card">
              <div className="home-card-title">
                <h2>Kennzahlen</h2>
              </div>
              <div className="home-kpi-grid">
                <HomeKpi label="Aktive Geraete" value={activeGeraete} hint={`${liveGeraete} Shelly online`} tone="green" />
                <HomeKpi label="Verbrauch jetzt" value={formatDashboardWatts(totalWatts)} hint={formatEnergieWithCost(totalWh)} tone="orange" />
                <HomeKpi label="Thermostate" value={thermostatCount} hint={weatherText} tone="blue" />
                <HomeKpi label="Aussen" value={outsideTemp} hint="Wetter" tone="gray" />
              </div>
            </article>

            <article className="home-card home-progress-card">
              <div className="home-card-title">
                <h2>Verlauf der Arbeiten</h2>
              </div>
              <HomeTask title="Gebaeudeaufnahme" status="Erledigt" date="12. Mai 2026" done />
              <HomeTask title="3D-Modell verknuepft" status="Erledigt" date="Heute" done />
              <HomeTask title="Smart-Home-Geraete" status="Offen" date={`${activeGeraete}/${Math.max(devices.length, 1)}`} />
              <button className="home-wide-button" type="button">Alle Aktivitaeten anzeigen РІвЂ вЂ™</button>
            </article>

            <article className="home-card home-docs-card">
              <div className="home-card-title">
                <h2>Dokumente</h2>
              </div>
              <HomeDoc title="Grundriss_OG2.pdf" meta="PDF Р’В· 2.4 MB" />
              <HomeDoc title="Technische_Dokumentation.pdf" meta="PDF Р’В· 8.7 MB" />
              <HomeDoc title="Energieausweis.pdf" meta="PDF Р’В· 1.2 MB" />
              <button className="home-wide-button" type="button">Alle Dokumente anzeigen РІвЂ вЂ™</button>
            </article>
          </section>
        </div>
      </section>
    </main>
  )
}

function HomeInfo({ icon, label, value }) {
  return (
    <span className="home-info-item">
      <i>{icon}</i>
      <small>{label}</small>
      <strong>{value}</strong>
    </span>
  )
}

function HomeKpi({ label, value, hint, tone }) {
  return (
    <span className={`home-kpi ${tone}`}>
      <small>{label}</small>
      <strong>{value}</strong>
      <em>{hint}</em>
    </span>
  )
}

function HomeTask({ title, status, date, done = false }) {
  return (
    <div className="home-task-row">
      <span className={done ? 'done' : ''}>{done ? 'РІСљвЂњ' : 'РІР‚Сћ'}</span>
      <strong>{title}<small>{done ? 'Kein Problem' : 'In Bearbeitung'}</small></strong>
      <b>{status}</b>
      <time>{date}</time>
    </div>
  )
}

function HomeDoc({ title, meta }) {
  return (
    <div className="home-doc-row">
      <span>D</span>
      <strong>{title}<small>{meta}</small></strong>
      <em>Andrii Ivanov</em>
      <button type="button" aria-label="Mehr">РІР‚СћРІР‚СћРІР‚Сћ</button>
    </div>
  )
}

function SocketDashboard({
  cloudClient = false,
  deviceImages = {},
  deviceLocks = {},
  devices,
  devicesLoading,
  onBack,
  onAddShellyDevice,
  onDeleteDevice,
  onOpenDevice,
  onOpenModel,
  onRenameDevice,
  onSetDeviceEnabled,
  onSetDeviceImage,
  onToggleDevice,
  onToggleDeviceLock,
  onToggleThermostat,
}) {
  const [menuDeviceId, setMenuDeviceId] = useState('')
  const [devicePendingDelete, setDevicePendingDelete] = useState(null)
  const [devicePendingRoomChange, setDevicePendingRoomChange] = useState(null)
  const [editingDevice, setEditingDevice] = useState(null)
  const [deviceEditDraft, setDeviceEditDraft] = useState({ image: '', name: '', roomId: neutralDeviceRoomId })
  const [hiddenDeviceIds, setHiddenDeviceIds] = useState(() => readStoredArray(hiddenDeviceIdsStorageKey))
  const [addDeviceOpen, setAddDeviceOpen] = useState(false)
  const [addDeviceMode, setAddDeviceMode] = useState('setup')
  const [advancedAddOpen, setAdvancedAddOpen] = useState(false)
  const [discoveredDevices, setDiscoveredDevices] = useState([])
  const [provisioningCandidates, setProvisioningCandidates] = useState([])
  const [configuredScanDevices, setConfiguredScanDevices] = useState([])
  const [provisioningHub, setProvisioningHub] = useState(null)
  const [selectedAddDevice, setSelectedAddDevice] = useState(null)
  const [wifiSetupDraft, setWifiSetupDraft] = useState({
    ssid: readStoredObject(shellyProvisionWifiStorageKey).ssid || defaultShellyHomeWifiSsid,
    password: readStoredObject(shellyProvisionWifiStorageKey).password || '',
  })
  const [addDeviceDraft, setAddDeviceDraft] = useState({ ip: '', name: '', roomId: neutralDeviceRoomId, type: 'plug' })
  const [addDeviceRoomId, setAddDeviceRoomId] = useState(neutralDeviceRoomId)
  const [addDeviceStatus, setAddDeviceStatus] = useState('')
  const [addDeviceBusy, setAddDeviceBusy] = useState(false)
  const [rooms, setRooms] = useState(() => readStoredDeviceRooms())
  const [roomAssignments, setRoomAssignments] = useState(() => readStoredDeviceRoomAssignments())
  const [createRoomOpen, setCreateRoomOpen] = useState(false)
  const [editingRoomId, setEditingRoomId] = useState('')
  const [roomDraft, setRoomDraft] = useState(() => ({
    image: deviceRoomImageOptions[0].image,
    name: '',
  }))
  const [expandedRoomIds, setExpandedRoomIds] = useState(() => {
    const storedExpanded = readStoredArray(deviceRoomExpandedStorageKey)
    if (storedExpanded.length) return storedExpanded
    const storedRooms = readStoredDeviceRooms()
    return storedRooms.map((room) => room.id)
  })
  const deviceCards = devices
    .filter((device) => (
      device.live &&
      (device.shellyId || device.kind === 'thermostat') &&
      !hiddenDeviceIds.includes(device.id)
    ))
    .map((device) => {
      const fallbackKind = getDeviceCardKind(device)
      const isThermostat = device.kind === 'thermostat'
      const thermostatTarget = Number(device.targetC)
      const thermostatEnabled = !(Number.isFinite(thermostatTarget) && thermostatTarget <= 4.5)
      return {
        id: device.id,
        title: device.title || device.shellyName || device.name || device.id,
        room: device.deviceTypeLabel || (isThermostat ? 'Thermostat' : (device.type || 'Connected device')),
        image: normalizeDeviceImageForKind(
          deviceImages[device.id] || device.customImage || device.image || deviceCardImage(fallbackKind),
          fallbackKind,
        ),
        fallbackKind,
        enabled: isThermostat ? thermostatEnabled : Boolean(device.enabled),
        linkedDevice: device,
        online: device.online !== false,
        commandPending: Boolean(device.commandPending),
        value: isThermostat && device.currentC != null ? `${formatNumber(device.currentC)}°C` : '',
        interactiveSwitch: true,
        isThermostat,
        locked: Boolean(deviceLocks[device.id]?.locked),
      }
    })
  const roomGroups = rooms.map((room) => {
    const roomDeviceCards = deviceCards.filter((device) => (
      roomAssignments[device.id] === room.id
    ))
    return {
      ...room,
      devices: roomDeviceCards,
      expanded: expandedRoomIds.includes(room.id),
    }
  })
  const neutralDevices = deviceCards.filter((device) => (
    (roomAssignments[device.id] || neutralDeviceRoomId) === neutralDeviceRoomId
  ))
  const allRoomGroups = [
    {
      id: neutralDeviceRoomId,
      image: '/assets/rooms/all.png',
      name: 'Neutral devices',
      devices: neutralDevices,
      expanded: expandedRoomIds.includes(neutralDeviceRoomId),
      neutral: true,
    },
    ...roomGroups,
  ]

  useEffect(() => {
    writeStoredObject(deviceRoomsStorageKey, rooms)
  }, [rooms])

  useEffect(() => {
    writeStoredObject(deviceRoomAssignmentsStorageKey, roomAssignments)
  }, [roomAssignments])

  useEffect(() => {
    writeStoredArray(deviceRoomExpandedStorageKey, expandedRoomIds)
  }, [expandedRoomIds])

  useEffect(() => {
    writeStoredArray(hiddenDeviceIdsStorageKey, hiddenDeviceIds)
  }, [hiddenDeviceIds])

  useEffect(() => {
    const handleCloudAppState = (event) => {
      const state = event.detail || {}
      if (Object.prototype.hasOwnProperty.call(state, deviceRoomsStorageKey)) {
        setRooms(readStoredDeviceRooms())
      }
      if (Object.prototype.hasOwnProperty.call(state, deviceRoomAssignmentsStorageKey)) {
        setRoomAssignments(readStoredDeviceRoomAssignments())
      }
      if (Object.prototype.hasOwnProperty.call(state, deviceRoomExpandedStorageKey)) {
        setExpandedRoomIds(readStoredArray(deviceRoomExpandedStorageKey))
      }
      if (Object.prototype.hasOwnProperty.call(state, hiddenDeviceIdsStorageKey)) {
        setHiddenDeviceIds(readStoredArray(hiddenDeviceIdsStorageKey))
      }
    }
    window.addEventListener('aix-cloud-app-state', handleCloudAppState)
    return () => window.removeEventListener('aix-cloud-app-state', handleCloudAppState)
  }, [])

  useEffect(() => {
    if (!rooms.length) return
    setExpandedRoomIds((current) => {
      if (!current.length) return [neutralDeviceRoomId, ...rooms.map((room) => room.id)]
      return current.includes(neutralDeviceRoomId) ? current : [neutralDeviceRoomId, ...current]
    })
  }, [rooms])

  useEffect(() => {
    if (!rooms.length || !deviceCards.length) return
    setRoomAssignments((current) => {
      const next = { ...current }
      let changed = false
      deviceCards.forEach((device) => {
        if (!next[device.id]) {
          next[device.id] = neutralDeviceRoomId
          changed = true
        }
      })
      return changed ? next : current
    })
  }, [deviceCards, rooms.length])

  function requestDeviceDelete(device) {
    if (device.locked) return
    setMenuDeviceId('')
    setDevicePendingDelete(device)
  }

  function requestRoomChange(device) {
    if (device.locked) return
    setMenuDeviceId('')
    setDevicePendingRoomChange(device)
  }

  function requestDeviceEdit(device) {
    if (device.locked) return
    setMenuDeviceId('')
    setEditingDevice(device)
    setDeviceEditDraft({
      image: normalizeDeviceImageForKind(device.image || deviceCardImage(device.fallbackKind), device.fallbackKind),
      name: device.title || '',
      roomId: roomAssignments[device.id] || neutralDeviceRoomId,
    })
  }

  function closeDeviceEditDialog() {
    setEditingDevice(null)
    setDeviceEditDraft({ image: '', name: '', roomId: neutralDeviceRoomId })
  }

  function saveDeviceEdit() {
    if (!editingDevice) return
    const cleanName = deviceEditDraft.name.trim()
    const targetId = editingDevice.linkedDevice?.id || editingDevice.id
    if (cleanName && cleanName !== editingDevice.title) onRenameDevice?.(targetId, cleanName)
    if (deviceEditDraft.image) onSetDeviceImage?.(targetId, deviceEditDraft.image)
    const targetRoomId = deviceEditDraft.roomId || neutralDeviceRoomId
    setRoomAssignments((current) => ({
      ...current,
      [editingDevice.id]: targetRoomId,
    }))
    setExpandedRoomIds((current) => (
      current.includes(targetRoomId) ? current : [...current, targetRoomId]
    ))
    closeDeviceEditDialog()
  }

  function confirmDeviceDelete() {
    if (!devicePendingDelete) return
    if (devicePendingDelete.linkedDevice) {
      onDeleteDevice(devicePendingDelete.linkedDevice.id)
    }
    setHiddenDeviceIds((current) => (
      current.includes(devicePendingDelete.id) ? current : [...current, devicePendingDelete.id]
    ))
    setDevicePendingDelete(null)
  }

  function assignDeviceToRoom(roomId) {
    if (!devicePendingRoomChange) return
    setRoomAssignments((current) => ({
      ...current,
      [devicePendingRoomChange.id]: roomId,
    }))
    setExpandedRoomIds((current) => current.includes(roomId) ? current : [...current, roomId])
    setDevicePendingRoomChange(null)
  }

  function resetAddDeviceFlow(roomId = neutralDeviceRoomId) {
    setAddDeviceMode('setup')
    setAdvancedAddOpen(false)
    setDiscoveredDevices([])
    setProvisioningCandidates([])
    setConfiguredScanDevices([])
    setProvisioningHub(null)
    setSelectedAddDevice(null)
    setAddDeviceStatus('')
    setAddDeviceBusy(false)
    setAddDeviceRoomId(roomId)
    setAddDeviceDraft({ ip: '', name: '', roomId, type: 'plug' })
    const storedWifi = readStoredObject(shellyProvisionWifiStorageKey)
    setWifiSetupDraft({
      ssid: storedWifi.ssid || defaultShellyHomeWifiSsid,
      password: storedWifi.password || '',
    })
  }

  function selectProvisioningDevice(device) {
    setSelectedAddDevice({ mode: 'setup', device })
    setAddDeviceDraft((draft) => ({
      ...draft,
      name: draft.name || device.name || device.ssid || '',
      type: draft.type,
    }))
    setAddDeviceStatus('Device selected. Choose type, name, and room.')
  }

  function selectDiscoveredDevice(device) {
    const deviceType = normalizeAddDeviceType(device.deviceType || device.kind || device.type || addDeviceDraft.type)
    setSelectedAddDevice({ mode: 'find', device })
    setAddDeviceDraft((draft) => ({
      ...draft,
      name: draft.name || device.name || device.shellyName || device.id || '',
      type: deviceType,
    }))
    setAddDeviceStatus('Device selected. Choose type, name, and room.')
  }

  async function scanShellyDevices() {
    setAddDeviceBusy(true)
    setAddDeviceStatus('Linux hub is scanning Shelly devices already on Wi-Fi...')
    try {
      const response = await fetch(hubApiUrl('/api/shelly/discover'))
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Scan failed')
      setDiscoveredDevices(data.devices || [])
      setAddDeviceStatus((data.devices || []).length ? 'Select a device to add.' : 'No new Shelly devices found yet.')
    } catch (error) {
      setAddDeviceStatus(error.message || 'Scan failed.')
    } finally {
      setAddDeviceBusy(false)
    }
  }

  async function scanProvisioningDevices() {
    setAddDeviceBusy(true)
    setAddDeviceStatus('Linux hub is scanning BLE and Shelly setup Wi-Fi...')
    try {
      const response = await fetch(hubApiUrl('/api/shelly/provisioning/scan'))
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Provisioning scan failed')
      setProvisioningHub(data.hub || null)
      setProvisioningCandidates(data.candidates || [])
      setDiscoveredDevices(data.devices || [])
      setConfiguredScanDevices(data.configuredDevices || [])
      setSelectedAddDevice(null)
      const candidateCount = (data.candidates || []).length
      const networkCount = (data.devices || []).length
      const configuredCount = (data.configuredDevices || []).length
      if (candidateCount) setAddDeviceStatus(`${candidateCount} setup device${candidateCount === 1 ? '' : 's'} found.`)
      else if (networkCount) setAddDeviceStatus(`${networkCount} Shelly device${networkCount === 1 ? '' : 's'} already on Wi-Fi.`)
      else if (configuredCount) setAddDeviceStatus(`${configuredCount} Shelly device${configuredCount === 1 ? ' is' : 's are'} already added.`)
      else setAddDeviceStatus('No new Shelly setup devices found yet.')
    } catch (error) {
      setAddDeviceStatus(error.message || 'Provisioning scan failed.')
    } finally {
      setAddDeviceBusy(false)
    }
  }

  async function provisionShellyDevice(candidate) {
    const targetCandidate = candidate || selectedAddDevice?.device
    if (!targetCandidate) {
      setAddDeviceStatus('Select a device first.')
      return
    }
    if (targetCandidate.kind !== 'blu') {
      if (!wifiSetupDraft.ssid.trim()) {
        setAddDeviceStatus('Enter the home Wi-Fi name for the Shelly device.')
        return
      }
      writeStoredObject(shellyProvisionWifiStorageKey, {
        ssid: wifiSetupDraft.ssid.trim(),
        password: wifiSetupDraft.password,
      })
    }
    setAddDeviceBusy(true)
    setAddDeviceStatus(targetCandidate.kind === 'blu' ? 'Adding BLE sensor...' : 'Configuring Shelly on the Linux hub...')
    try {
      const cleanName = addDeviceDraft.name.trim()
      const selectedType = normalizeAddDeviceType(addDeviceDraft.type)
      const targetRoomId = addDeviceDraft.roomId || addDeviceRoomId || neutralDeviceRoomId
      const response = await fetch(hubApiUrl('/api/shelly/provisioning/provision'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidate: targetCandidate,
          wifiSsid: wifiSetupDraft.ssid.trim(),
          wifiPassword: wifiSetupDraft.password,
          name: cleanName || targetCandidate.name || targetCandidate.ssid,
          deviceType: selectedType,
        }),
      })
      const data = await response.json()
      if (!response.ok || data.ok === false) throw new Error(data.error || 'Provisioning failed')

      if (data.device?.ip) {
        const addedDevice = await onAddShellyDevice({
          ...data.device,
          ip: data.device.ip,
          name: cleanName || data.device.name,
          deviceType: selectedType,
        })
        const addedIds = addedDevice?.addedChannelIds?.length ? addedDevice.addedChannelIds : [addedDevice?.id].filter(Boolean)
        if (targetRoomId && addedIds.length) {
          setRoomAssignments((current) => ({
            ...current,
            ...addedIds.reduce((next, id) => ({ ...next, [id]: targetRoomId }), {}),
          }))
        }
      }

      setHiddenDeviceIds([])
      setAddDeviceStatus(data.message || 'Device configured and added.')
      setAddDeviceDraft({ ip: '', name: '', roomId: neutralDeviceRoomId, type: 'plug' })
      setAddDeviceRoomId(neutralDeviceRoomId)
      setProvisioningCandidates([])
      setDiscoveredDevices([])
      setSelectedAddDevice(null)
      setAddDeviceOpen(false)
    } catch (error) {
      setAddDeviceStatus(error.message || 'Device could not be configured.')
    } finally {
      setAddDeviceBusy(false)
    }
  }

  async function saveShellyDevice(device) {
    const targetDevice = device || selectedAddDevice?.device || addDeviceDraft
    setAddDeviceBusy(true)
    setAddDeviceStatus('Adding device...')
    try {
      const cleanName = addDeviceDraft.name.trim()
      const selectedType = normalizeAddDeviceType(addDeviceDraft.type)
      const targetRoomId = addDeviceDraft.roomId || addDeviceRoomId || neutralDeviceRoomId
      const addedDevice = await onAddShellyDevice({
        ...targetDevice,
        deviceType: selectedType,
        name: cleanName || targetDevice.name,
      })
      const addedIds = addedDevice?.addedChannelIds?.length ? addedDevice.addedChannelIds : [addedDevice?.id].filter(Boolean)
      if (targetRoomId && addedIds.length) {
        setRoomAssignments((current) => ({
          ...current,
          ...addedIds.reduce((next, id) => ({ ...next, [id]: targetRoomId }), {}),
        }))
      }
      setHiddenDeviceIds([])
      setAddDeviceStatus('Device added.')
      setAddDeviceDraft({ ip: '', name: '', roomId: neutralDeviceRoomId, type: 'plug' })
      setAddDeviceRoomId(neutralDeviceRoomId)
      setDiscoveredDevices([])
      setSelectedAddDevice(null)
      setAddDeviceOpen(false)
    } catch (error) {
      setAddDeviceStatus(error.message || 'Device could not be added.')
    } finally {
      setAddDeviceBusy(false)
    }
  }

  function createRoom() {
    const cleanName = roomDraft.name.trim()
    if (!cleanName) return
    if (editingRoomId) {
      setRooms((current) => current.map((room) => (
        room.id === editingRoomId
          ? { ...room, image: roomDraft.image, name: cleanName }
          : room
      )))
      closeRoomDialog()
      return
    }
    const id = `room-${Date.now().toString(36)}`
    setRooms((current) => [
      ...current,
      {
        id,
        image: roomDraft.image,
        name: cleanName,
      },
    ])
    setExpandedRoomIds((current) => [...current, id])
    setRoomDraft({ image: deviceRoomImageOptions[0].image, name: '' })
    setCreateRoomOpen(false)
  }

  function openCreateRoomDialog() {
    setEditingRoomId('')
    setRoomDraft({ image: deviceRoomImageOptions[0].image, name: '' })
    setCreateRoomOpen(true)
  }

  function openEditRoomDialog(room) {
    setEditingRoomId(room.id)
    setRoomDraft({
      image: room.image || deviceRoomImageOptions[0].image,
      name: room.name || '',
    })
    setCreateRoomOpen(true)
  }

  function closeRoomDialog() {
    setCreateRoomOpen(false)
    setEditingRoomId('')
    setRoomDraft({ image: deviceRoomImageOptions[0].image, name: '' })
  }

  function toggleRoom(roomId) {
    setExpandedRoomIds((current) => (
      current.includes(roomId)
        ? current.filter((id) => id !== roomId)
        : [...current, roomId]
    ))
  }

  function renderDeviceTile(device) {
    const disabled = device.locked

    return (
      <article
        className={`device-tile${device.locked ? ' locked' : ''}${device.online === false ? ' offline' : ''}${device.commandPending ? ' pending' : ''}`}
        key={device.id}
        onClick={() => {
          if (!device.linkedDevice) return
          onOpenDevice(device.linkedDevice.id)
        }}
      >
        <div className="device-card-menu">
          <button
            className="device-card-menu-button"
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              setMenuDeviceId((current) => (current === device.id ? '' : device.id))
            }}
            aria-label={`Open menu for ${device.title}`}
          >
            <span />
            <span />
            <span />
          </button>
          {menuDeviceId === device.id && (
            <div className="device-card-menu-popover">
              <button
                type="button"
                disabled={device.locked}
                onClick={(event) => {
                  event.stopPropagation()
                  requestDeviceEdit(device)
                }}
              >
                Edit
              </button>
              <button
                type="button"
                disabled={device.locked}
                onClick={(event) => {
                  event.stopPropagation()
                  requestDeviceDelete(device)
                }}
              >
                Delete
              </button>
            </div>
          )}
        </div>
        <button
          className={`device-lock-button ${device.locked ? 'locked' : ''}`}
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onToggleDeviceLock?.(device.linkedDevice?.id || device.id, device.title)
          }}
          aria-label={device.locked ? `Unlock ${device.title}` : `Lock ${device.title}`}
        >
          {device.locked ? 'Locked' : 'Lock'}
        </button>
        <span className={`device-online-dot ${device.online === false ? 'offline' : (device.enabled ? 'on' : 'off')}`} aria-hidden="true" />
        <div className={`device-photo ${device.fallbackKind}`}>
          <img src={device.image} alt="" />
        </div>
        <h2>{device.title}</h2>
        <p>{device.room}</p>
        <button
          className={`device-switch ${device.enabled ? 'on' : 'off'}`}
          type="button"
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation()
            if (!device.linkedDevice) return
            if (disabled) return
            if (device.isThermostat) {
              onToggleThermostat?.(device.linkedDevice)
            } else {
              onSetDeviceEnabled?.(device.linkedDevice.id, !device.enabled)
              if (!onSetDeviceEnabled) onToggleDevice(device.linkedDevice.id)
            }
          }}
          aria-label={device.online === false ? `${device.title} offline` : (device.enabled ? `Turn off ${device.title}` : `Turn on ${device.title}`)}
        >
          <span>{device.online === false ? 'Offline' : (device.value || (device.enabled ? 'On' : 'Off'))}</span>
          <i />
        </button>
      </article>
    )
  }

  return (
    <main className="socket-screen devices-screen">
      <section className="devices-board" aria-labelledby="devices-title">
        <header className="devices-board-header">
          <button className="devices-back-button" type="button" onClick={onBack} aria-label="Back">
            <span className="devices-title-icon" aria-hidden="true" />
          </button>
          <div>
            <h1 id="devices-title">Devices</h1>
            <p>Connected devices in your home</p>
          </div>
          <button className="devices-menu-button" type="button" aria-label="Devices menu">
            <span />
            <span />
            <span />
          </button>
        </header>

        <div className="device-room-toolbar">
          <button type="button" onClick={openCreateRoomDialog}>
            <span aria-hidden="true">+</span>
            Create room
          </button>
          <small>{rooms.length} rooms · {deviceCards.length} devices</small>
        </div>

        <div className="device-room-list">
          {allRoomGroups.map((room) => (
            <section className={`device-room-section ${room.expanded ? 'expanded' : ''}`} key={room.id}>
              <div className="device-room-header">
                <button className="device-room-tab" type="button" onClick={() => toggleRoom(room.id)}>
                  <img src={room.image} alt="" />
                  <span>
                    <strong>{room.name}</strong>
                    <small>{room.devices.length} devices</small>
                  </span>
                  <i aria-hidden="true" />
                </button>
                {!room.neutral && (
                  <button
                    className="device-room-edit"
                    type="button"
                    onClick={() => openEditRoomDialog(room)}
                    aria-label={`Edit ${room.name}`}
                  >
                    Edit
                  </button>
                )}
              </div>

              {room.expanded && (
                <div className="devices-grid">
                  <button
                    className="device-tile add-device-tile"
                    type="button"
                    onClick={() => {
                      resetAddDeviceFlow(room.id)
                      setAddDeviceOpen(true)
                    }}
                  >
                    <span className="add-device-icon" aria-hidden="true" />
                    <strong>Add Device</strong>
                    <small>Set up or find Shelly</small>
                  </button>

                  {room.devices.map(renderDeviceTile)}

                  {!room.devices.length && !devicesLoading && (
                    <div className="devices-empty-state">
                      <strong>No devices in this room</strong>
                      <span>Add a Shelly device, then choose a room or keep it neutral.</span>
                    </div>
                  )}
                </div>
              )}
            </section>
          ))}

          {!deviceCards.length && devicesLoading && (
            <div className="devices-empty-state">
              <strong>Loading connected devices</strong>
              <span>Waiting for Shelly devices and thermostats to answer...</span>
            </div>
          )}
        </div>
      </section>

      <BottomNav active="devices" onOpenDevices={() => {}} onOpenHome={onBack} onOpenModel={onOpenModel} />

      {createRoomOpen && (
        <div className="device-delete-backdrop" role="presentation" onClick={closeRoomDialog}>
          <section
            className="create-room-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-room-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <h2 id="create-room-title">{editingRoomId ? 'Edit room' : 'Create room'}</h2>
              <button type="button" onClick={closeRoomDialog} aria-label="Close">x</button>
            </header>
            <label className="create-room-name">
              <span>Room name</span>
              <input
                autoFocus
                placeholder="Bedroom, Kitchen, Living room..."
                type="text"
                value={roomDraft.name}
                onChange={(event) => setRoomDraft((current) => ({ ...current, name: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') createRoom()
                }}
              />
            </label>
            <div className="create-room-images" aria-label="Room image">
              {deviceRoomImageOptions.map((option) => (
                <button
                  className={roomDraft.image === option.image ? 'active' : ''}
                  aria-label={option.label}
                  key={option.id}
                  type="button"
                  onClick={() => setRoomDraft((current) => ({ ...current, image: option.image }))}
                >
                  <img src={option.image} alt="" />
                </button>
              ))}
            </div>
            <button className="create-room-submit" type="button" disabled={!roomDraft.name.trim()} onClick={createRoom}>
              {editingRoomId ? 'Save room' : 'Create room'}
            </button>
          </section>
        </div>
      )}

      {editingDevice && (
        <div className="device-delete-backdrop" role="presentation" onClick={closeDeviceEditDialog}>
          <section
            className="edit-device-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-device-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <h2 id="edit-device-title">Edit device</h2>
                <p>{editingDevice.room}</p>
              </div>
              <button type="button" onClick={closeDeviceEditDialog} aria-label="Close">x</button>
            </header>
            <div className="edit-device-preview">
              <img src={deviceEditDraft.image || editingDevice.image} alt="" />
              <strong>{deviceEditDraft.name || editingDevice.title}</strong>
            </div>
            <label className="edit-device-field">
              <span>Device name</span>
              <input
                autoFocus
                type="text"
                value={deviceEditDraft.name}
                onChange={(event) => setDeviceEditDraft((draft) => ({ ...draft, name: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && deviceEditDraft.name.trim()) saveDeviceEdit()
                }}
              />
            </label>
            <label className="edit-device-field">
              <span>Room</span>
              <select
                value={deviceEditDraft.roomId}
                onChange={(event) => setDeviceEditDraft((draft) => ({ ...draft, roomId: event.target.value }))}
              >
                <option value={neutralDeviceRoomId}>Neutral devices</option>
                {rooms.map((room) => (
                  <option key={room.id} value={room.id}>{room.name}</option>
                ))}
              </select>
            </label>
            <div className="edit-device-images" aria-label="Device image">
              {editableDeviceImageOptions(editingDevice).map((option) => (
                <button
                  className={deviceEditDraft.image === option.image ? 'active' : ''}
                  key={option.id}
                  type="button"
                  onClick={() => setDeviceEditDraft((draft) => ({ ...draft, image: option.image }))}
                  aria-label={option.label}
                >
                  <img src={option.image} alt="" />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
            <button className="create-room-submit" type="button" disabled={!deviceEditDraft.name.trim()} onClick={saveDeviceEdit}>
              Save device
            </button>
          </section>
        </div>
      )}

      {devicePendingRoomChange && (
        <div className="device-delete-backdrop" role="presentation" onClick={() => setDevicePendingRoomChange(null)}>
          <section
            className="change-room-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Change device room"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <h2>Change room</h2>
                <p>{devicePendingRoomChange.title}</p>
              </div>
              <button type="button" onClick={() => setDevicePendingRoomChange(null)} aria-label="Close">x</button>
            </header>
            <div className="change-room-options">
              {allRoomGroups.map((room) => (
                <button
                  className={(roomAssignments[devicePendingRoomChange.id] || neutralDeviceRoomId) === room.id ? 'active' : ''}
                  key={room.id}
                  type="button"
                  onClick={() => assignDeviceToRoom(room.id)}
                >
                  <img src={room.image} alt="" />
                  <span>
                    <strong>{room.name}</strong>
                    <small>{allRoomGroups.find((group) => group.id === room.id)?.devices.length || 0} devices</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {addDeviceOpen && (
        <div className="device-delete-backdrop" role="presentation" onClick={() => setAddDeviceOpen(false)}>
          <section
            className="add-device-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-device-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <h2 id="add-device-title">Add Shelly device</h2>
              <button type="button" onClick={() => setAddDeviceOpen(false)} aria-label="Close">x</button>
            </header>
            <div className="add-device-flow-steps" aria-label="Add device steps">
              <span className={!selectedAddDevice ? 'active' : 'done'}>1. Scan</span>
              <span className={selectedAddDevice ? 'active' : ''}>2. Configure</span>
            </div>
            <div className="add-device-mode-tabs" role="tablist" aria-label="Add device mode">
              <button
                className={addDeviceMode === 'setup' ? 'active' : ''}
                type="button"
                onClick={() => {
                  setAddDeviceMode('setup')
                  setSelectedAddDevice(null)
                  setAddDeviceStatus('')
                }}
              >
                Set up new
              </button>
              <button
                className={addDeviceMode === 'find' ? 'active' : ''}
                type="button"
                onClick={() => {
                  setAddDeviceMode('find')
                  setSelectedAddDevice(null)
                  setAddDeviceStatus('')
                }}
              >
                Already on Wi-Fi
              </button>
            </div>
            {!selectedAddDevice ? (
              <>
                {addDeviceMode === 'setup' ? (
                  <div className="add-device-steps">
                    <p>Scan from the Linux hub. It will show new Shelly setup devices nearby, then you choose which one to add.</p>
                    <div className="add-device-actions">
                      <button
                        type="button"
                        disabled={addDeviceBusy}
                        onClick={scanProvisioningDevices}
                      >
                        {addDeviceBusy ? 'Scanning...' : 'Scan'}
                      </button>
                    </div>
                    {provisioningHub && (
                      <p className="add-device-hub-status">
                        {provisioningHub.linux ? `Linux hub ready · ${wifiSetupDraft.ssid}` : 'Open this on the Linux hub for AP provisioning'}
                      </p>
                    )}
                    {provisioningCandidates.length > 0 && (
                      <div className="add-device-results add-device-provisioning-results">
                        {provisioningCandidates.map((device) => (
                          <button
                            key={`${device.source}-${device.address || device.bssid || device.ssid || device.id}`}
                            type="button"
                            disabled={addDeviceBusy}
                            onClick={() => selectProvisioningDevice(device)}
                          >
                            <strong>{device.name || device.ssid || device.id}</strong>
                            <span>
                              {device.kind === 'blu'
                                ? 'Shelly BLU · BLE sensor'
                                : `${device.source === 'ble' ? 'BLE' : 'Shelly setup Wi-Fi'} · ${device.signal ? `${device.signal}%` : 'ready'}`}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {discoveredDevices.length > 0 && (
                      <div className="add-device-results">
                        {discoveredDevices.map((device) => (
                          <button
                            key={`setup-network-${device.ip}-${device.id}`}
                            type="button"
                            disabled={addDeviceBusy}
                            onClick={() => selectDiscoveredDevice(device)}
                          >
                            <strong>{device.name || device.id}</strong>
                            <span>{device.ip} · already on Wi-Fi</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {configuredScanDevices.length > 0 && (
                      <div className="add-device-results add-device-configured-results">
                        {configuredScanDevices.map((device) => (
                          <div
                            key={`configured-${device.ip}-${device.id}`}
                            className="add-device-configured-item"
                          >
                            <strong>{device.name || device.id}</strong>
                            <span>{device.ip} · already added</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <p>Scan for Shelly devices that are already connected to the same Wi-Fi network.</p>
                    <div className="add-device-actions">
                      <button type="button" disabled={addDeviceBusy} onClick={scanShellyDevices}>
                        {addDeviceBusy ? 'Scanning...' : 'Scan'}
                      </button>
                    </div>
                    {discoveredDevices.length > 0 && (
                      <div className="add-device-results">
                        {discoveredDevices.map((device) => (
                          <button
                            key={`${device.ip}-${device.id}`}
                            type="button"
                            disabled={addDeviceBusy}
                            onClick={() => selectDiscoveredDevice(device)}
                          >
                            <strong>{device.name || device.id}</strong>
                            <span>{device.ip}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <div className="add-device-configure">
                <button className="add-device-back-step" type="button" onClick={() => setSelectedAddDevice(null)}>
                  Back to scan
                </button>
                <div className="add-device-selected">
                  <strong>{selectedAddDevice.device.name || selectedAddDevice.device.ssid || selectedAddDevice.device.id}</strong>
                  <span>
                    {selectedAddDevice.mode === 'setup'
                      ? `${selectedAddDevice.device.source === 'ble' ? 'BLE' : 'Shelly setup Wi-Fi'}${selectedAddDevice.device.signal ? ` · ${selectedAddDevice.device.signal}%` : ''}`
                      : selectedAddDevice.device.ip}
                  </span>
                </div>
                <div className="add-device-form add-device-main-fields">
                  {selectedAddDevice.mode === 'setup' && selectedAddDevice.device.kind !== 'blu' && (
                    <div className="add-device-wifi-fields">
                      <label>
                        <span>Home Wi-Fi for Shelly</span>
                        <input
                          required
                          value={wifiSetupDraft.ssid}
                          onChange={(event) => setWifiSetupDraft((draft) => ({ ...draft, ssid: event.target.value }))}
                          placeholder="EcoConstruct GmbH"
                        />
                      </label>
                      <label>
                        <span>Wi-Fi password</span>
                        <input
                          type="password"
                          value={wifiSetupDraft.password}
                          onChange={(event) => setWifiSetupDraft((draft) => ({ ...draft, password: event.target.value }))}
                          placeholder="Password for this Wi-Fi"
                        />
                      </label>
                      <p className="add-device-wifi-note">
                        The Linux hub will send this Wi-Fi name and password to the Shelly device.
                      </p>
                    </div>
                  )}
                  <label>
                    <span>Device name</span>
                    <input
                      value={addDeviceDraft.name}
                      onChange={(event) => setAddDeviceDraft((draft) => ({ ...draft, name: event.target.value }))}
                      placeholder="Living room socket"
                    />
                  </label>
                  <label>
                    <span>Device type</span>
                    <select
                      value={addDeviceDraft.type}
                      onChange={(event) => setAddDeviceDraft((draft) => ({ ...draft, type: event.target.value }))}
                    >
                      {addDeviceTypeOptions.map((type) => (
                        <option key={type.id} value={type.id}>{type.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Room</span>
                    <select
                      value={addDeviceDraft.roomId}
                      onChange={(event) => {
                        setAddDeviceRoomId(event.target.value)
                        setAddDeviceDraft((draft) => ({ ...draft, roomId: event.target.value }))
                      }}
                    >
                      <option value={neutralDeviceRoomId}>Neutral devices</option>
                      {rooms.map((room) => (
                        <option key={room.id} value={room.id}>{room.name}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={addDeviceBusy}
                    onClick={() => (
                      selectedAddDevice.mode === 'setup'
                        ? provisionShellyDevice()
                        : saveShellyDevice()
                    )}
                  >
                    {addDeviceBusy ? 'Adding...' : 'Add device'}
                  </button>
                </div>
              </div>
            )}
            <button
              className="add-device-advanced-toggle"
              type="button"
              onClick={() => setAdvancedAddOpen((open) => !open)}
            >
              {advancedAddOpen ? 'Hide advanced' : 'Advanced: add by IP'}
            </button>
            {advancedAddOpen && (
              <form
                className="add-device-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  saveShellyDevice(addDeviceDraft)
                }}
              >
                <label>
                  <span>IP address</span>
                  <input
                    required
                    inputMode="decimal"
                    value={addDeviceDraft.ip}
                    onChange={(event) => setAddDeviceDraft((draft) => ({ ...draft, ip: event.target.value }))}
                    placeholder="192.168.212.64"
                  />
                </label>
                <button type="submit" disabled={addDeviceBusy}>Add by IP</button>
              </form>
            )}
            {addDeviceStatus && <p className="add-device-status">{addDeviceStatus}</p>}
          </section>
        </div>
      )}

      {devicePendingDelete && (
        <div className="device-delete-backdrop" role="presentation" onClick={() => setDevicePendingDelete(null)}>
          <section
            className="device-delete-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="device-delete-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="device-delete-title">Delete device?</h2>
            <p>Are you sure you want to delete {devicePendingDelete.title}?</p>
            <div>
              <button type="button" onClick={() => setDevicePendingDelete(null)}>Cancel</button>
              <button className="danger" type="button" onClick={confirmDeviceDelete}>Delete</button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

function getDeviceCardKind(device) {
  const source = [device.deviceType, device.kind, device.type, device.title, device.name, device.id].filter(Boolean).join(' ').toLowerCase()
  if (source.includes('thermostat') || source.includes('trv')) return 'thermostat'
  if (source.includes('lamp') || source.includes('light')) return 'lamp'
  if (source.includes('motion') || source.includes('sensor')) return 'sensor'
  if (source.includes('lock')) return 'lock'
  if (source.includes('socket') || source.includes('plug') || source.includes('steckdose')) return 'socket'
  return 'switch'
}

function normalizeAddDeviceType(type) {
  return addDeviceTypeOptions.some((option) => option.id === type) ? type : 'plug'
}

function addDeviceTypeLabel(type) {
  const normalized = normalizeAddDeviceType(type)
  return addDeviceTypeOptions.find((option) => option.id === normalized)?.label || 'Socket'
}

function shellyDeviceFamilyId(device = {}) {
  return String(device.baseId || device.id || '').replace(/-ch\d+$/i, '')
}

function isDeletedDevice(device, deletedIds = []) {
  if (!device?.id) return false
  const ids = new Set((Array.isArray(deletedIds) ? deletedIds : []).map(String))
  if (ids.has(String(device.id)) || ids.has(String(device.shellyId))) return true
  const familyId = shellyDeviceFamilyId(device)
  return Boolean(familyId && ids.has(familyId))
}

function deviceCardImage(kind) {
  if (kind === 'thermostat') return deviceImageOptions.thermostat[0].image
  if (kind === 'lamp') return deviceImageOptions.light[0].image
  if (kind === 'sensor') return '/assets/devices/motion-sensor.png'
  if (kind === 'lock') return '/assets/devices/smart-lock.png'
  if (kind === 'socket') return deviceImageOptions.plug[0].image
  return deviceImageOptions.plug[0].image
}

function deviceImageOptionsForKind(kind) {
  if (kind === 'thermostat') return deviceImageOptions.thermostat
  if (kind === 'lamp') return deviceImageOptions.light
  return deviceImageOptions.plug
}

function normalizeDeviceImageForKind(image, kind) {
  const options = deviceImageOptionsForKind(kind)
  if (options.some((option) => option.image === image)) return image
  if (typeof image === 'string' && image.includes('/assets/devices/photo/')) return image
  return options[0]?.image || image
}

function applyCustomDeviceImages(devices = [], imageMap = {}) {
  return (Array.isArray(devices) ? devices : []).map((device) => (
    imageMap?.[device.id]
      ? {
          ...device,
          customImage: normalizeDeviceImageForKind(imageMap[device.id], getDeviceCardKind(device)),
          image: normalizeDeviceImageForKind(imageMap[device.id], getDeviceCardKind(device)),
        }
      : device
  ))
}

function editableDeviceImageOptions(device = {}) {
  const kind = getDeviceCardKind(device.linkedDevice || device)
  return deviceImageOptionsForKind(kind)
}

function Room({ className, title }) {
  return <div className={`floor-room ${className}`}><span>{title}</span></div>
}

function KpiCard({ tone, icon, label, value }) {
  return (
    <div className={`socket-kpi ${tone}`}>
      <span>{icon}</span>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  )
}

function MetricCard({ icon, label, value }) {
  return (
    <span className="metric-card">
      <i aria-hidden="true">{icon}</i>
      <small>{label}</small>
      <strong>{value}</strong>
    </span>
  )
}

function mergeShellySnapshots(current = [], updates = [], replaceAll = false) {
  if (replaceAll) return updates
  const byId = new Map(current.map((device) => [device.id, device]))
  updates.forEach((device) => {
    if (device?.id) byId.set(device.id, device)
  })
  return Array.from(byId.values())
}

function applyPendingShellyCommands(shellyGeraete = [], pendingCommands = {}) {
  const now = Date.now()
  return shellyGeraete.map((device) => {
    const pending = pendingCommands[device.id]
    if (!pending) return device
    if (pending.expiresAt < now) {
      delete pendingCommands[device.id]
      return device
    }
    if (Boolean(device.enabled) === Boolean(pending.enabled)) {
      delete pendingCommands[device.id]
      return device
    }
    return {
      ...device,
      enabled: pending.enabled,
      watts: pending.enabled ? device.watts : 0,
    }
  })
}

function applyShellyGeraete(devices, shellyGeraete, bindings = {}, pendingCommands = {}) {
  const nextDevices = devices.map((device) => {
    const shelly = findMatchingShellyDevice(device, shellyGeraete, bindings)
    if (!shelly) {
      if (!device.live) return device
      return {
        ...device,
        enabled: false,
        ip: '',
        live: false,
        online: undefined,
        shellyId: '',
        shellyName: '',
        voltage: 0,
        current: 0,
        totalWh: 0,
        temperature: 0,
        raw: undefined,
        updatedAt: undefined,
        watts: 0,
        commandPending: false,
        commandTarget: undefined,
      }
    }
    const pending = pendingCommands[shelly.id]

    return {
      ...device,
      enabled: pending ? Boolean(pending.enabled) : shelly.enabled,
      ip: shelly.ip,
      live: true,
      online: shelly.online,
      shellyId: shelly.id,
      shellyName: shelly.name,
      voltage: shelly.voltage,
      current: shelly.current,
      deviceType: normalizeAddDeviceType(shelly.deviceType),
      deviceTypeLabel: addDeviceTypeLabel(shelly.deviceType),
      totalWh: shelly.totalWh,
      temperature: shelly.temperature,
      raw: shelly.raw,
      updatedAt: shelly.updatedAt,
      watts: pending
        ? (pending.enabled ? Math.max(1, Number(shelly.watts || device.watts || 1)) : 0)
        : (shelly.online ? shelly.watts : 0),
      commandPending: false,
      commandTarget: pending ? Boolean(pending.enabled) : undefined,
    }
  })
  shellyGeraete.forEach((shelly) => {
    if (!shelly.raw?.[`switch:${shelly.channelId || 0}`] && !shelly.raw?.['switch:0']) return
    if (!shelly?.id || nextDevices.some((device) => device.shellyId === shelly.id)) return
    const id = `shelly-${createDeviceId(shelly.id || shelly.ip)}`
    const existing = nextDevices.find((device) => device.id === id)
    const device = {
      ...(existing || {}),
      id,
      sourceName: shelly.modelName || shelly.id,
      title: existing?.title || shelly.name || shelly.id,
      type: 'Connected device',
      deviceType: normalizeAddDeviceType(shelly.deviceType),
      deviceTypeLabel: addDeviceTypeLabel(shelly.deviceType),
      enabled: Boolean(shelly.enabled),
      ip: shelly.ip,
      live: true,
      online: shelly.online,
      shellyId: shelly.id,
      shellyName: shelly.name,
      voltage: shelly.voltage,
      current: shelly.current,
      totalWh: shelly.totalWh,
      temperature: shelly.temperature,
      raw: shelly.raw,
      updatedAt: shelly.updatedAt,
      watts: shelly.online ? shelly.watts : 0,
      commandPending: false,
      commandTarget: pendingCommands[shelly.id] ? Boolean(pendingCommands[shelly.id].enabled) : undefined,
    }
    if (existing) {
      Object.assign(existing, device)
    } else {
      nextDevices.push(device)
    }
  })
  return nextDevices
}

function findMatchingShellyDevice(device, shellyGeraete, bindings = {}) {
  if (device?.shellyId) {
    return shellyGeraete.find((item) => normalizeKey(item.id) === normalizeKey(device.shellyId))
  }
  const binding = normalizeKey(getDeviceBinding(device, bindings))
  return shellyGeraete.find((item) => {
    const ip = normalizeKey(item.ip)

    if (binding) {
      return binding === ip
    }

    const modelName = normalizeKey(item.modelName)
    return modelName === normalizeKey(device.sourceName) || modelName === normalizeKey(device.id)
  })
}

function getDeviceBinding(device, bindings = {}) {
  if (!device) return ''
  if (lockedDeviceBindingIds.includes(device.id)) {
    return defaultDeviceBindings[device.id] || ''
  }
  const binding = device.shellyBinding || bindings[device.id] || ''
  const reservedOwner = reservedDeviceBindings[normalizeKey(binding)]
  if (reservedOwner && reservedOwner !== device.id) return ''
  return binding
}

function deviceIcon(device) {
  if (device?.kind === 'thermostat') return 'TH'
  const name = `${device?.title || ''} ${device?.sourceName || ''}`.toLowerCase()
  if (name.includes('tv')) return 'TV'
  if (name.includes('\u0447\u0430\u0439') || name.includes('kettle')) return 'KW'
  if (name.includes('\u043c\u0438\u043a\u0440\u043e') || name.includes('microwave')) return 'MW'
  if (name.includes('\u0445\u043e\u043b\u043e\u0434') || name.includes('fridge')) return 'FR'
  if (name.includes('\u043f\u043b\u0438\u0442') || name.includes('stove')) return 'ST'
  if (name.includes('\u0440\u043e\u0437\u0435\u0442') || name.includes('socket')) return 'PL'
  return 'ON'
}

function isThermostatDeviceId(id = '') {
  return String(id).startsWith('thermostat-')
}

function buildThermostatSceneGeraete(gateways = [], deviceNames = {}) {
  return gateways.flatMap((gateway) => (
    (gateway.thermostats || []).map((thermostat, index) => {
      const id = `thermostat-${gateway.id}-${thermostat.id}`
      return {
        id,
        kind: 'thermostat',
        title: deviceNames[id] || thermostat.name || `Thermostat ${thermostat.id}`,
        sourceName: gateway.name,
        enabled: thermostat.online !== false,
        live: true,
        online: gateway.online && thermostat.online !== false,
        watts: 0,
        currentC: thermostat.currentC,
        targetC: thermostat.targetC,
        battery: thermostat.battery,
        valvePosition: thermostat.valvePosition,
        errors: thermostat.errors || [],
        gatewayId: gateway.id,
        thermostatId: thermostat.id,
        sceneAnchor: {
          x: 0.34 + index * 0.035,
          y: -1.3,
          z: 0.76,
        },
        screenOffset: {
          x: 0,
          y: 30,
        },
      }
    })
  ))
}

function buildRoomTemperatureMarkers(devices = [], fallbackTemp = 22) {
  const rooms = readStoredDeviceRooms().filter((room) => room.id !== neutralDeviceRoomId)
  const assignments = readStoredDeviceRoomAssignments()
  return rooms.map((room) => {
    const thermostatTemps = devices
      .filter((device) => device?.kind === 'thermostat' && assignments[device.id] === room.id)
      .map((device) => Number(device.currentC))
      .filter(Number.isFinite)
    const hasTemperature = thermostatTemps.length > 0
    const temperature = hasTemperature
      ? thermostatTemps.reduce((sum, value) => sum + value, 0) / thermostatTemps.length
      : null
    return {
      id: roomTemperatureMarkerId(room.id),
      kind: 'roomTemperature',
      markerType: 'roomTemperature',
      roomId: room.id,
      title: `${room.name} temperature`,
      sourceName: room.name,
      enabled: true,
      live: true,
      online: true,
      hasTemperature,
      temperature,
      type: 'Room temperature',
      watts: 0,
    }
  })
}

function roomTemperatureMarkerId(roomId) {
  return `room-temp-${roomId}`
}

function updateThermostatInGateways(gateways, gatewayId, thermostatId, patch) {
  return gateways.map((gateway) => (
    gateway.id !== gatewayId
      ? gateway
      : {
          ...gateway,
          thermostats: (gateway.thermostats || []).map((item) => (
            String(item.id) === String(thermostatId) ? { ...item, ...patch } : item
          )),
        }
  ))
}

function mergeCloudThermostatGateways(current = [], updates = []) {
  const byId = new Map((Array.isArray(current) ? current : []).map((gateway) => [gateway.id, gateway]))
  ;(Array.isArray(updates) ? updates : []).forEach((gateway) => {
    if (!gateway?.id) return
    const existing = byId.get(gateway.id) || { ...gateway, thermostats: [] }
    const thermostatsById = new Map((existing.thermostats || []).map((thermostat) => [String(thermostat.id), thermostat]))
    ;(gateway.thermostats || []).forEach((thermostat) => {
      thermostatsById.set(String(thermostat.id), {
        ...(thermostatsById.get(String(thermostat.id)) || {}),
        ...thermostat,
      })
    })
    byId.set(gateway.id, {
      ...existing,
      ...gateway,
      thermostats: [...thermostatsById.values()],
    })
  })
  return [...byId.values()]
}

function thermostatTargetKey(gatewayId, thermostatId) {
  return `${gatewayId}:${thermostatId}`
}

function rememberPendingThermostatTarget(store, gatewayId, thermostatId, targetC) {
  store[thermostatTargetKey(gatewayId, thermostatId)] = {
    targetC,
    expiresAt: Date.now() + 15000,
  }
}

function applyPendingThermostatTargets(gateways, pendingTargets) {
  const now = Date.now()
  return gateways.map((gateway) => ({
    ...gateway,
    thermostats: (gateway.thermostats || []).map((thermostat) => {
      const key = thermostatTargetKey(gateway.id, thermostat.id)
      const pending = pendingTargets[key]
      if (!pending) return thermostat
      if (pending.expiresAt < now) {
        delete pendingTargets[key]
        return thermostat
      }
      if (Math.abs(Number(thermostat.targetC) - Number(pending.targetC)) < 0.05) {
        delete pendingTargets[key]
        return thermostat
      }
      return { ...thermostat, targetC: pending.targetC }
    }),
  }))
}

function DeviceTelemetry({ device }) {
  if (!device?.live) {
    return null
  }

  const rows = [
    ['Verbindung', device.online ? 'Verbunden' : 'Keine Verbindung'],
    ['Relais', device.enabled ? 'Strom eingeschaltet' : 'Strom ausgeschaltet'],
    ['Leistung', `${formatNumber(device.watts)} W`],
    ['Spannung', `${formatNumber(device.voltage)} V`],
    ['Strom', `${formatNumber(device.current)} A`],
    ['Energie gesamt', formatEnergieWithCost(device.totalWh)],
    ['Temperatur', `${formatNumber(device.temperature)} Р’В°C`],
    ['Geraet', device.shellyName || device.sourceName],
    ['Aktualisiert', formatTime(device.updatedAt)],
  ]

  return (
    <div className="device-telemetry">
      <strong>Shelly-Werte</strong>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || '...'}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ThreeViewer({
  autoRotate,
  devices,
  devicePlacements = {},
  grid,
  labelVariant = 'card',
  modelFile,
  modelUrl,
  onGeraeteDetected,
  onModelBoundsChange,
  onOpenSurfaceDevice,
  onPlaceDevice,
  onSelectDevice,
  onToggleDevice,
  planView = false,
  placementDeviceId = '',
  placementMode = 'object',
  resetToken,
  sceneBackground,
  softScene = false,
  surfaceMarkersInteractive = true,
  viewZoom = 1,
  selectedDeviceId,
  selectedView,
  setLoadingState,
  wireframe,
}) {
  const mountRef = useRef(null)
  const sceneRef = useRef(null)
  const cameraRef = useRef(null)
  const rendererRef = useRef(null)
  const controlsRef = useRef(null)
  const modelRef = useRef(null)
  const gridRef = useRef(null)
  const modelFrameRef = useRef({ center: new THREE.Vector3(), radius: 1 })
  const deviceMeshesRef = useRef(new Map())
  const devicesRef = useRef(devices)
  const devicePlacementsRef = useRef(devicePlacements)
  const placementDeviceIdRef = useRef(placementDeviceId)
  const onPlaceDeviceRef = useRef(onPlaceDevice)
  const onGeraeteDetectedRef = useRef(onGeraeteDetected)
  const onModelBoundsChangeRef = useRef(onModelBoundsChange)
  const labelsSignatureRef = useRef('')
  const placementLabelsSignatureRef = useRef('')
  const modelBoundsSignatureRef = useRef('')
  const loadVersionRef = useRef(0)
  const hoverCloseTimerRef = useRef(0)
  const autoRotateRef = useRef(autoRotate)
  const autoRotateResumeTimerRef = useRef(0)
  const placementLightsRef = useRef(new THREE.Group())
  const [labels, setLabels] = useState([])
  const [placementLabels, setPlacementLabels] = useState([])
  const [hoveredDeviceId, setHoveredDeviceId] = useState('')
  const [webglError, setWebglError] = useState('')

  useEffect(() => {
    devicesRef.current = devices
    updateDeviceMaterials(modelRef.current, devices)
    updatePlacementLights(sceneRef.current, placementLightsRef.current, devicePlacementsRef.current, devices, modelFrameRef.current)
  }, [devices])

  useEffect(() => {
    devicePlacementsRef.current = devicePlacements
    applyDevicePlacements(modelRef.current, devicesRef.current, devicePlacements)
    deviceMeshesRef.current = mapDeviceMeshes(modelRef.current)
    updatePlacementLights(sceneRef.current, placementLightsRef.current, devicePlacements, devicesRef.current, modelFrameRef.current)
  }, [devicePlacements])

  useEffect(() => {
    placementDeviceIdRef.current = placementDeviceId
  }, [placementDeviceId])

  useEffect(() => {
    onPlaceDeviceRef.current = onPlaceDevice
  }, [onPlaceDevice])

  useEffect(() => {
    onGeraeteDetectedRef.current = onGeraeteDetected
  }, [onGeraeteDetected])

  useEffect(() => {
    onModelBoundsChangeRef.current = onModelBoundsChange
  }, [onModelBoundsChange])

  useEffect(() => () => {
    window.clearTimeout(hoverCloseTimerRef.current)
    window.clearTimeout(autoRotateResumeTimerRef.current)
  }, [])

  function openDeviceHover(id) {
    window.clearTimeout(hoverCloseTimerRef.current)
    setHoveredDeviceId(id)
  }

  function closeDeviceHoverSoon() {
    window.clearTimeout(hoverCloseTimerRef.current)
    hoverCloseTimerRef.current = window.setTimeout(() => setHoveredDeviceId(''), 160)
  }

  const frameScene = useCallback((model, preset = 'angle') => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls || !model) return

    const box = new THREE.Box3().setFromObject(model)
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const radius = Math.max(size.x, size.y, size.z, 1)
    const frame = { center: center.clone(), radius, minY: box.min.y, maxY: box.max.y }
    modelFrameRef.current = frame
    const boundsSignature = `${box.min.y.toFixed(3)}:${box.max.y.toFixed(3)}`
    if (boundsSignature !== modelBoundsSignatureRef.current) {
      modelBoundsSignatureRef.current = boundsSignature
      onModelBoundsChangeRef.current?.({ minY: box.min.y, maxY: box.max.y, height: Math.max(box.max.y - box.min.y, 0) })
    }
    updatePlacementLights(sceneRef.current, placementLightsRef.current, devicePlacementsRef.current, devicesRef.current, frame)
    const distance = radius * (planView ? 1.22 : 1.45) / Math.max(0.35, viewZoom)
    const presetPosition = planView ? [0.08, 8.2, 0.08] : (viewPresets[preset]?.position || viewPresets.angle.position)

    controls.target.copy(center)
    camera.position.set(
      center.x + presetPosition[0] * (distance / 7),
      center.y + presetPosition[1] * (distance / 7),
      center.z + presetPosition[2] * (distance / 7),
    )
    camera.near = Math.max(radius / 100, 0.01)
    camera.far = Math.max(radius * 30, 100)
    camera.updateProjectionMatrix()
    controls.minDistance = radius * (planView ? 0.55 : 0.72)
    controls.maxDistance = radius * (planView ? 2.2 : 2.65)
    controls.target.copy(center)
    controls.update()
  }, [planView, viewZoom])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return undefined
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(sceneBackground || (planView ? '#f8fafb' : '#eef1f4'))

    const camera = new THREE.PerspectiveCamera(planView ? 34 : 45, mount.clientWidth / mount.clientHeight, 0.01, 1000)
    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    } catch (error) {
      setWebglError(error.message || 'WebGL nicht verfuegbar')
      setLoadingState('3D konnte nicht gestartet werden: WebGL nicht verfuegbar')
      return undefined
    }
    setWebglError('')
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(mount.clientWidth, mount.clientHeight)
    renderer.setClearColor(new THREE.Color(sceneBackground || (planView ? '#f8fafb' : '#eef1f4')), 1)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.shadowMap.enabled = true
    mount.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.enableRotate = true
    controls.enablePan = false
    controls.enableZoom = true
    controls.autoRotate = autoRotateRef.current
    controls.autoRotateSpeed = 0.55
    controls.minPolarAngle = planView ? 0.12 : 0
    controls.maxPolarAngle = planView ? Math.PI * 0.42 : Math.PI * 0.49

    const pauseAutoRotate = () => {
      window.clearTimeout(autoRotateResumeTimerRef.current)
      controls.autoRotate = false
    }
    const resumeAutoRotateLater = () => {
      window.clearTimeout(autoRotateResumeTimerRef.current)
      if (!autoRotateRef.current) return
      autoRotateResumeTimerRef.current = window.setTimeout(() => {
        if (controlsRef.current && autoRotateRef.current) {
          controlsRef.current.autoRotate = true
          controlsRef.current.autoRotateSpeed = 0.55
        }
      }, 5000)
    }
    controls.addEventListener('start', pauseAutoRotate)
    controls.addEventListener('end', resumeAutoRotateLater)

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let pointerDownForPlacement = null
    const getModelHit = (event) => {
      const model = modelRef.current
      if (!model) return null
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      raycaster.setFromCamera(pointer, camera)
      return raycaster.intersectObject(model, true).find((item) => (
        item.object?.isMesh && !item.object.userData?.isOutline
      )) || null
    }
    const handleModelClick = (event) => {
      const deviceId = placementDeviceIdRef.current
      const model = modelRef.current
      const place = onPlaceDeviceRef.current
      if (!deviceId || !model || !place) return
      if (pointerDownForPlacement) {
        const moved = Math.hypot(event.clientX - pointerDownForPlacement.x, event.clientY - pointerDownForPlacement.y)
        pointerDownForPlacement = null
        if (moved > 5) return
      }
      const hit = getModelHit(event)
      if (!hit?.object) return
      event.preventDefault()
      event.stopPropagation()
      if (placementMode === 'surface') {
        place(deviceId, {
          mode: 'surface',
          point: {
            x: hit.point.x,
            y: hit.point.y,
            z: hit.point.z,
          },
        })
        return
      }
      const target = getPlacementTarget(hit.object)
      const accepted = place(deviceId, target)
      if (accepted) {
        assignDeviceToObject(model, devicesRef.current.find((device) => device.id === deviceId), target.key)
        deviceMeshesRef.current = mapDeviceMeshes(model)
      }
    }
    const handleModelPointerDown = (event) => {
      if (!placementDeviceIdRef.current) return
      pointerDownForPlacement = { x: event.clientX, y: event.clientY }
    }
    const handleModelDragOver = (event) => {
      if (placementMode !== 'surface') return
      event.preventDefault()
    }
    const handleModelDrop = (event) => {
      if (placementMode !== 'surface') return
      const deviceId = event.dataTransfer.getData('text/device-id') || placementDeviceIdRef.current
      const place = onPlaceDeviceRef.current
      if (!deviceId || !place) return
      const hit = getModelHit(event)
      if (!hit?.point) return
      event.preventDefault()
      place(deviceId, {
        mode: 'surface',
        point: {
          x: hit.point.x,
          y: hit.point.y,
          z: hit.point.z,
        },
      })
    }
    renderer.domElement.addEventListener('click', handleModelClick)
    renderer.domElement.addEventListener('pointerdown', handleModelPointerDown)
    renderer.domElement.addEventListener('dragover', handleModelDragOver)
    renderer.domElement.addEventListener('drop', handleModelDrop)

    scene.add(new THREE.HemisphereLight('#ffffff', softScene ? '#d9dde0' : '#aeb7c0', softScene ? 2.3 : 2))
    const sun = new THREE.DirectionalLight('#ffffff', softScene ? 2.8 : 3)
    sun.position.set(6, 10, 6)
    sun.castShadow = true
    scene.add(sun)
    const fill = new THREE.DirectionalLight(softScene ? '#ffffff' : '#9fc8ff', softScene ? 0.92 : 1.2)
    fill.position.set(-8, 4, -5)
    scene.add(fill)
    placementLightsRef.current = new THREE.Group()
    placementLightsRef.current.name = 'AIX placement lights'
    scene.add(placementLightsRef.current)

    sceneRef.current = scene
    cameraRef.current = camera
    rendererRef.current = renderer
    controlsRef.current = controls
    gridRef.current = null

    let frameId = 0
    const animate = () => {
      controls.update()
      renderer.render(scene, camera)
      const nextPlacementLabels = projectSurfacePlacementLabels(
        devicePlacementsRef.current,
        devicesRef.current,
        camera,
        renderer,
        mount,
        modelRef.current,
      )
      const nextPlacementSignature = nextPlacementLabels.map((label) => (
        `${label.id}:${Math.round(Number.parseFloat(label.x))}:${Math.round(Number.parseFloat(label.y))}:${label.zIndex}:${label.enabled}:${label.watts}:${label.current ?? ''}:${label.customImage || label.image || ''}:${label.temperature ?? ''}:${label.currentC ?? ''}`
      )).join('|')
      if (nextPlacementSignature !== placementLabelsSignatureRef.current) {
        placementLabelsSignatureRef.current = nextPlacementSignature
        setPlacementLabels(nextPlacementLabels)
      }
      if (labelVariant === 'none') {
        if (labelsSignatureRef.current !== 'none') {
          labelsSignatureRef.current = 'none'
          setLabels([])
        }
        frameId = requestAnimationFrame(animate)
        return
      }
      const nextLabels = projectDeviceLabels(
        deviceMeshesRef.current,
        devicesRef.current,
        camera,
        renderer,
        mount,
        labelVariant === 'icon',
      )
      const nextSignature = nextLabels.map((label) => (
        `${label.id}:${Math.round(Number.parseFloat(label.x))}:${Math.round(Number.parseFloat(label.y))}:${Math.round(label.scale * 100)}:${label.enabled}:${label.watts}`
      )).join('|')
      if (nextSignature !== labelsSignatureRef.current) {
        labelsSignatureRef.current = nextSignature
        setLabels(nextLabels)
      }
      frameId = requestAnimationFrame(animate)
    }
    animate()

    const resize = () => {
      camera.aspect = mount.clientWidth / mount.clientHeight
      camera.updateProjectionMatrix()
      renderer.setSize(mount.clientWidth, mount.clientHeight)
    }

    window.addEventListener('resize', resize)

    return () => {
      cancelAnimationFrame(frameId)
      window.removeEventListener('resize', resize)
      renderer.domElement.removeEventListener('click', handleModelClick)
      renderer.domElement.removeEventListener('pointerdown', handleModelPointerDown)
      renderer.domElement.removeEventListener('dragover', handleModelDragOver)
      renderer.domElement.removeEventListener('drop', handleModelDrop)
      window.clearTimeout(autoRotateResumeTimerRef.current)
      controls.removeEventListener('start', pauseAutoRotate)
      controls.removeEventListener('end', resumeAutoRotateLater)
      controls.dispose()
      renderer.dispose()
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement)
      if (modelRef.current) disposeObject(modelRef.current)
      disposePlacementLights(placementLightsRef.current)
      if (scene.children.includes(placementLightsRef.current)) scene.remove(placementLightsRef.current)
      modelRef.current = null
      deviceMeshesRef.current = new Map()
    }
  }, [placementMode, planView, sceneBackground, softScene])

  useEffect(() => {
    if (!sceneRef.current || !modelUrl) return
    const loadId = loadVersionRef.current + 1
    loadVersionRef.current = loadId
    let ignore = false

    const extension = modelFile ? getExtension(modelFile.name) : getExtensionFromUrl(modelUrl)
    const fileName = modelFile?.name || defaultModelName

    setLoadingState('Modell wird geladen')
    loadThreeModel(
      modelUrl,
      extension,
      modelFile ? '' : defaultModelMtlUrl,
      (loaded) => {
        const root = loaded.scene || loaded
        if (ignore || loadVersionRef.current !== loadId) {
          disposeObject(root)
          return
        }
        root.name = fileName
        prepareModel(root)

        if (modelRef.current) {
          sceneRef.current.remove(modelRef.current)
          disposeObject(modelRef.current)
        }

        modelRef.current = root
        sceneRef.current.add(root)
        placeGridBelowModel(root, gridRef.current)
        const detected = collectAppliances(root)
        applyDevicePlacements(root, devicesRef.current.length ? devicesRef.current : detected, devicePlacementsRef.current)
        deviceMeshesRef.current = mapDeviceMeshes(root)
        onGeraeteDetectedRef.current?.(detected)
        frameScene(root, selectedView)
        setLoadingState(detected.length ? `Geraete gefunden: ${detected.length}` : 'Modell geladen, keine Geraete gefunden')
      },
      undefined,
      () => {
        if (ignore || loadVersionRef.current !== loadId) return
        const fallback = createDemoBuilding()
        prepareModel(fallback)
        if (modelRef.current) {
          sceneRef.current.remove(modelRef.current)
          disposeObject(modelRef.current)
        }
        modelRef.current = fallback
        sceneRef.current.add(fallback)
        placeGridBelowModel(fallback, gridRef.current)
        const detected = collectAppliances(fallback)
        applyDevicePlacements(fallback, devicesRef.current.length ? devicesRef.current : detected, devicePlacementsRef.current)
        deviceMeshesRef.current = mapDeviceMeshes(fallback)
        onGeraeteDetectedRef.current?.(detected)
        frameScene(fallback, selectedView)
        setLoadingState('Datei konnte nicht geoeffnet werden, Demo-Szene wird angezeigt')
      },
    )

    return () => {
      ignore = true
    }
  }, [frameScene, modelFile, modelUrl, setLoadingState])

  useEffect(() => {
    autoRotateRef.current = autoRotate
    if (!controlsRef.current) return
    window.clearTimeout(autoRotateResumeTimerRef.current)
    controlsRef.current.autoRotate = autoRotate
    controlsRef.current.autoRotateSpeed = 0.55
  }, [autoRotate])

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = grid
  }, [grid])

  useEffect(() => {
    if (!modelRef.current) return
    modelRef.current.traverse((child) => {
      if (child.isMesh && child.material) {
        const materials = Array.isArray(child.material) ? child.material : [child.material]
        materials.forEach((material) => {
          material.wireframe = wireframe
        })
      }
    })
  }, [wireframe, modelUrl])

  useEffect(() => {
    frameScene(modelRef.current, selectedView)
  }, [frameScene, resetToken, selectedView])

  const rotateModelView = useCallback((direction) => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const frame = modelFrameRef.current
    if (!camera || !controls || !frame) return

    const center = frame.center
    const offset = camera.position.clone().sub(center)
    const angle = direction * Math.PI * 0.18
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)
    camera.position.copy(center).add(offset)
    controls.target.copy(center)
    controls.update()
  }, [])

  return (
    <>
      <div className="viewer-mount" ref={mountRef} />
      {!planView && (
        <div className="model-rotate-control" aria-label="3D-Modell drehen">
          <button type="button" onClick={() => rotateModelView(-1)} aria-label="Nach links drehen">РІР‚в„–</button>
          <button type="button" onClick={() => rotateModelView(1)} aria-label="Nach rechts drehen">РІР‚С”</button>
        </div>
      )}
      {webglError && (
        <div className="webgl-fallback">
          <strong>3D-Szene nicht verfuegbar</strong>
          <span>Der Browser konnte keinen WebGL-Kontext erstellen. Seite neu laden oder andere 3D-Tabs schliessen.</span>
        </div>
      )}
      <div className={`device-placement-label-layer${surfaceMarkersInteractive ? '' : ' markers-readonly'}`}>
        {placementLabels.map((label) => (
          <button
            aria-label={`${label.title} marker`}
            className={`model-surface-marker ${label.enabled ? 'on' : 'off'} ${isActiveDeviceMarker(label) ? 'active' : ''} ${label.markerType === 'roomTemperature' ? 'temperature-marker' : ''}`}
            data-marker-device-id={label.id}
            key={label.id}
            style={{ left: label.x, top: label.y, zIndex: label.zIndex, '--marker-scale': label.scale, '--room-label-scale': label.labelScale || 1 }}
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              if (!surfaceMarkersInteractive) return
              ;(onOpenSurfaceDevice || onSelectDevice)(label.id)
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {label.markerType === 'roomTemperature' ? (
              <span className="room-temperature-marker-value">
                {label.hasTemperature && label.temperature != null && (
                  <strong>{formatNumber(label.temperature)}°</strong>
                )}
                <small>{label.sourceName || label.title}</small>
              </span>
            ) : (
              <>
                {label.kind === 'thermostat' && label.currentC != null && (
                  <span className="thermostat-marker-temp">{formatNumber(label.currentC)}°</span>
                )}
                {label.customImage || label.image ? (
                  <img className="model-marker-device-image" src={label.customImage || label.image} alt="" draggable="false" />
                ) : (
                  <ApplianceGlyph device={label} />
                )}
              </>
            )}
          </button>
        ))}
      </div>
      {labelVariant !== 'none' && <div className="device-label-layer">
        {labels.map((label) => (
          <button
            aria-label={`${label.title}: ${label.enabled ? 'on' : 'off'}`}
            className={`device-label ${labelVariant === 'icon' ? 'icon-label' : ''} ${label.id === selectedDeviceId ? 'selected' : ''} ${label.enabled ? 'on' : 'off'}`}
            data-device-id={label.id}
            data-source-name={label.sourceName || ''}
            key={label.id}
            style={{ left: label.x, top: label.y, '--marker-scale': label.scale }}
            type="button"
            onBlur={closeDeviceHoverSoon}
            onClick={() => {
              openDeviceHover(label.id)
              onSelectDevice(label.id)
            }}
            onDoubleClick={labelVariant === 'icon' ? undefined : () => onToggleDevice(label.id)}
            onFocus={() => openDeviceHover(label.id)}
            onMouseEnter={() => openDeviceHover(label.id)}
            onMouseLeave={closeDeviceHoverSoon}
            onPointerEnter={() => openDeviceHover(label.id)}
            onPointerLeave={closeDeviceHoverSoon}
          >
            <ApplianceGlyph device={label} />
          </button>
        ))}
        {labels.map((label) => (
          hoveredDeviceId === label.id ? (
            <DeviceHoverCard
              device={label}
              key={`hover-${label.id}`}
              onCloseSoon={closeDeviceHoverSoon}
              onKeepOpen={() => openDeviceHover(label.id)}
              onSelect={() => onSelectDevice(label.id)}
              onToggle={() => onToggleDevice(label.id)}
            />
          ) : null
        ))}
      </div>}
    </>
  )
}

function DeviceHoverCard({ device, onCloseSoon, onKeepOpen, onSelect, onToggle }) {
  const source = device.live ? (device.online ? 'Shelly online' : 'Shelly offline') : '3D-Modell'
  const status = device.enabled ? 'Ein' : 'Aus'

  return (
    <div
      className={`device-hover-card ${device.side === 'left' ? 'left' : 'right'} ${device.enabled ? 'on' : 'off'}`}
      style={{ left: device.x, top: device.y, '--marker-scale': device.scale }}
      onClick={(event) => event.stopPropagation()}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onCloseSoon}
    >
      <div className="device-hover-head">
        <span aria-hidden="true"><ApplianceGlyph device={device} /></span>
        <div>
          <strong>{device.title}</strong>
          <small>{source}</small>
        </div>
      </div>
      <dl>
        <div>
          <dt>Status</dt>
          <dd>{status}</dd>
        </div>
        <div>
          <dt>Aktuell</dt>
          <dd>{device.kind === 'thermostat' ? `${formatNumber(device.currentC)} Р’В°C` : device.enabled ? formatDashboardWatts(device.watts) : '0 W'}</dd>
        </div>
      </dl>
      <div className="device-hover-actions">
        <button type="button" onClick={onSelect}>Oeffnen</button>
        <button
          className={device.enabled ? 'danger' : 'success'}
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
        >
          {device.enabled ? 'Ausschalten' : 'Einschalten'}
        </button>
      </div>
    </div>
  )
}

function ApplianceGlyph({ device }) {
  const icon = deviceIcon(device)

  return (
    <svg className="appliance-glyph" viewBox="0 0 32 32" aria-hidden="true">
      {icon === 'TV' && (
        <>
          <rect x="6.2" y="8.4" width="19.6" height="13.2" rx="2.3" />
          <path d="M13 24.6h6M16 21.8v2.8" />
        </>
      )}
      {icon === 'KW' && (
        <>
          <path d="M9.4 13.4h10.8v7.2a5.4 5.4 0 0 1-10.8 0v-7.2Z" />
          <path d="M20.2 16h2.2a2.6 2.6 0 0 1 0 5.2h-2.2M12.4 10.4c1.6-1.2.1-2.1 1.7-3.3M16 10.4c1.6-1.2.1-2.1 1.7-3.3" />
        </>
      )}
      {icon === 'MW' && (
        <>
          <rect x="5.8" y="9.2" width="20.4" height="14" rx="2.4" />
          <path d="M18 9.2v14M21 13h2M21 16h2M21 19h2" />
        </>
      )}
      {icon === 'FR' && (
        <>
          <rect x="10" y="5.8" width="12" height="20.4" rx="2.2" />
          <path d="M10 14.4h12M13.2 10.2v1.8M13.2 18.2v1.8" />
        </>
      )}
      {icon === 'ST' && (
        <>
          <rect x="7.2" y="10.2" width="17.6" height="13.2" rx="2.2" />
          <path d="M11.2 14.4h3.6M17.2 14.4h3.6M11.2 18.8h3.6M17.2 18.8h3.6M10.8 7.4h10.4" />
        </>
      )}
      {icon === 'PL' && (
        <>
          <circle cx="16" cy="16" r="9.8" />
          <path d="M12.5 15.2v3.5M19.5 15.2v3.5M12.5 12.4h.1M19.5 12.4h.1" />
        </>
      )}
      {icon === 'TH' && (
        <>
          <path d="M16 6.5a4 4 0 0 0-4 4v7.1a6 6 0 1 0 8 0v-7.1a4 4 0 0 0-4-4Z" />
          <path d="M16 10.4v9.4M13.8 22.4h4.4M20.5 10.4h3M20.5 14.2h2.3" />
        </>
      )}
      {icon === 'ON' && (
        <>
          <circle cx="16" cy="16" r="9.4" />
          <path d="M16 9.6v6.8l4 3.2" />
        </>
      )}
    </svg>
  )
}

function isActiveDeviceMarker(device = {}) {
  if (device.markerType === 'roomTemperature' || !device.enabled) return false
  const watts = Number(device.watts)
  const current = Number(device.current)
  if (Number.isFinite(watts) && watts > 2) return true
  if (Number.isFinite(current) && current > 0.02) return true
  if (device.kind === 'thermostat') {
    const target = Number(device.targetC)
    const currentC = Number(device.currentC)
    return Number.isFinite(target) && Number.isFinite(currentC) && target > currentC + 0.25
  }
  return false
}

function LineChart({ data }) {
  const width = 340
  const height = 130
  const padLeft = 24
  const padRight = 18
  const axisY = height - 32
  const plotTop = 18
  const plotWidth = width - padLeft - padRight
  const max = Math.max(...data.map((point) => point.value), 1)
  const divisor = Math.max(data.length - 1, 1)
  const points = data.map((point, index) => {
    const x = padLeft + (index / divisor) * plotWidth
    const y = axisY - (point.value / max) * (axisY - plotTop)
    return `${x},${y}`
  }).join(' ')

  return (
    <svg className="line-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Verbrauchsdiagramm">
      <path d={`M${padLeft} ${axisY}H${width - padRight}`} />
      <polyline points={points} />
      {data.map((point, index) => (
        <circle
          key={`${point.label}-${index}`}
          cx={padLeft + (index / divisor) * plotWidth}
          cy={axisY - (point.value / max) * (axisY - plotTop)}
          r="3"
        />
      ))}
      <text x={padLeft} y="16">{Math.round(max)} W</text>
      <text x={width - padRight - 30} y={height - 16}>24h</text>
    </svg>
  )
}

function StatsLineChart({ data, metric }) {
  const width = 820
  const height = 250
  const axisY = 204
  const plotTop = 26
  const tickLabelY = 235
  const max = Math.max(...data.map((point) => point.value), 1)
  const divisor = Math.max(data.length - 1, 1)
  const tickStep = Math.max(1, Math.ceil(data.length / 8))
  const points = data.map((point, index) => {
    const x = (index / divisor) * width
    const y = axisY - (point.value / max) * (axisY - plotTop)
    return `${x},${y}`
  }).join(' ')

  return (
    <svg className="stats-line-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Detailliertes Verbrauchsdiagramm">
      <path d={`M0 ${axisY}H${width}`} />
      <polyline points={points} />
      {data.map((point, index) => {
        const x = (index / divisor) * width
        const y = axisY - (point.value / max) * (axisY - plotTop)
        const isPeak = point.value === max && max > 0
        const previous = data[index - 1]
        const next = data[index + 1]
        const sameAsPrevious = previous && Math.round(previous.value * 100) === Math.round(point.value * 100)
        const sameAsNext = next && Math.round(next.value * 100) === Math.round(point.value * 100)
        const shouldLabel = index === 0 || index === data.length - 1 || !sameAsPrevious || !sameAsNext || isPeak
        const anchor = x > width - 95 ? 'end' : x < 45 ? 'start' : 'middle'
        const labelY = Math.max(18, y - 12)
        return (
          <g className={`stats-point ${shouldLabel ? 'show-label' : ''}`} key={`${point.label}-${index}`}>
            <circle className={isPeak ? 'peak' : ''} cx={x} cy={y} r={isPeak ? 5 : 3} />
            <text className="point-value" x={x} y={labelY} textAnchor={anchor}>
              {formatMetricChartValue(point.value, metric)}
            </text>
          </g>
        )
      })}
      {data.map((point, index) => {
        const showTick = index === 0 || index === data.length - 1 || index % tickStep === 0
        if (!showTick) return null
        const x = (index / divisor) * width
        const anchor = x > width - 58 ? 'end' : x < 38 ? 'start' : 'middle'
        return (
          <g className="stats-time-tick" key={`tick-${point.label}-${index}`}>
            <line x1={x} x2={x} y1={axisY} y2={axisY + 6} />
            <text x={x} y={tickLabelY} textAnchor={anchor}>{point.label}</text>
          </g>
        )
      })}
    </svg>
  )
}

function BarChart({ data }) {
  const max = Math.max(...data.map((point) => point.value), 1)
  return (
    <div className="bar-chart">
      {data.map((point) => (
        <span key={point.label}>
          <i style={{ height: `${Math.max(8, (point.value / max) * 92)}%` }} />
          <small>{point.label}</small>
        </span>
      ))}
    </div>
  )
}

function createDemoBuilding() {
  const group = new THREE.Group()
  group.name = 'Demo-Gebaeude'

  const glass = new THREE.MeshStandardMaterial({ color: '#83b6cf', metalness: 0.1, roughness: 0.2 })
  const wall = new THREE.MeshStandardMaterial({ color: '#f5f1e9', roughness: 0.78 })
  const roof = new THREE.MeshStandardMaterial({ color: '#39424d', roughness: 0.5 })
  const accent = new THREE.MeshStandardMaterial({ color: '#e1592a', roughness: 0.54 })
  const ground = new THREE.MeshStandardMaterial({ color: '#c8d2c2', roughness: 0.85 })

  addBox(group, 'Sockel', [0, -0.11, 0], [7.8, 0.18, 5.2], ground)
  addBox(group, 'Gebaeudekoerper', [0, 1.8, 0], [5.4, 3.6, 3.6], wall)
  addBox(group, 'Dach', [0, 3.75, 0], [5.8, 0.32, 4.0], roof)
  addBox(group, 'Electric_stove', [-1.6, 0.55, 1.9], [0.72, 0.5, 0.56], accent)
  addBox(group, 'microwave', [-0.65, 1.18, 1.9], [0.62, 0.42, 0.38], accent)
  addBox(group, 'Electric_kettle', [0.35, 1, 1.9], [0.34, 0.5, 0.34], accent)
  addBox(group, 'fridge', [1.5, 1, 1.75], [0.65, 1.8, 0.58], wall)
  addBox(group, 'TV', [0, 1.55, -1.86], [1.2, 0.72, 0.08], roof)
  addBox(group, 'socket', [2.2, 0.8, 1.9], [0.24, 0.18, 0.06], glass)

  group.rotation.y = -0.35
  return group
}

function addBox(group, name, position, size, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material)
  mesh.name = name
  mesh.position.set(...position)
  mesh.castShadow = true
  mesh.receiveShadow = true
  group.add(mesh)
}

function prepareModel(root) {
  const box = new THREE.Box3().setFromObject(root)
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const maxSize = Math.max(size.x, size.y, size.z, 1)
  const scale = 7 / maxSize

  root.scale.multiplyScalar(scale)
  root.position.copy(center).multiplyScalar(-scale)
  root.traverse((child) => {
    if (!child.isMesh) return
    child.castShadow = true
    child.receiveShadow = true
    const applianceInfo = inferApplianceFromObject(child)
    child.userData.originalName = applianceInfo?.name || child.name
    child.userData.appliance = applianceInfo?.appliance || null
    if (child.userData.appliance) child.userData.deviceId = createDeviceId(child.userData.originalName)
    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material]
      child.material = materials.length > 1 ? materials.map((material) => material.clone()) : materials[0].clone()
      const clonedMaterials = Array.isArray(child.material) ? child.material : [child.material]
      clonedMaterials.forEach((material) => {
        material.side = THREE.DoubleSide
        material.transparent = false
        material.opacity = 1
        material.depthWrite = true
        smoothModelMaterial(child, material)
        material.needsUpdate = true
        if (!child.userData.appliance && material.color) {
          material.color.lerp(new THREE.Color('#8d9aa6'), 0.22)
          material.roughness = Math.min(material.roughness ?? 0.7, 0.86)
        }
      })
    }
    addMeshOutline(child)
  })
}

function smoothModelMaterial(mesh, material) {
  const name = `${mesh.name || ''} ${material.name || ''}`.toLowerCase()
  const isAppliance = Boolean(mesh.userData.appliance)
  const isWallLike = !isAppliance && /(wall|walls|wand|mauer|partition|divider|border|frame|trim|white|gray|grey|concrete|plaster)/i.test(name)
  const textureKeys = ['map', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'displacementMap']

  textureKeys.forEach((key) => {
    const texture = material[key]
    if (!texture) return
    texture.generateMipmaps = true
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.anisotropy = 8
    texture.needsUpdate = true
  })

  if (isWallLike) {
    material.normalMap = null
    material.bumpMap = null
    material.displacementMap = null
    material.roughnessMap = null
    material.aoMap = null
    material.roughness = Math.max(material.roughness ?? 0.72, 0.82)
    material.metalness = Math.min(material.metalness ?? 0, 0.04)
  }
}

function collectAppliances(root) {
  const seen = new Set()
  const titleCounts = new Map()
  const devices = []
  root.traverse((child) => {
    if (!child.isMesh || !child.userData.appliance || seen.has(child.userData.deviceId)) return
    seen.add(child.userData.deviceId)
    const appliance = child.userData.appliance
    const count = (titleCounts.get(appliance.title) || 0) + 1
    titleCounts.set(appliance.title, count)
    devices.push({
      id: child.userData.deviceId,
      sourceName: child.userData.originalName || child.name,
      title: count > 1 ? `${appliance.title} ${count}` : appliance.title,
      type: appliance.type,
      watts: appliance.watts,
      enabled: false,
    })
  })
  return devices
}

function mapDeviceMeshes(root) {
  const map = new Map()
  if (!root) return map
  map.set('__model', root)
  root.traverse((child) => {
    if (!child.isMesh || !child.userData.deviceId || map.has(child.userData.deviceId)) return
    map.set(child.userData.deviceId, child)
  })
  return map
}

function applyDevicePlacements(root, devices = [], placements = {}) {
  if (!root || !placements || !Object.keys(placements).length) return
  devices.forEach((device) => {
    const key = placements[device.id] || device.placementKey
    if (key) assignDeviceToObject(root, device, key)
  })
}

function assignDeviceToObject(root, device, placementKey) {
  if (!root || !device || !placementKey) return false
  let assigned = false
  root.traverse((child) => {
    if (assigned || !child.isMesh || child.userData.isOutline) return
    if (getObjectPlacementKey(child) !== placementKey) return
    child.userData.deviceId = device.id
    child.userData.appliance = child.userData.appliance || {
      title: device.title || device.label || device.id,
      type: device.type || 'Device',
      watts: device.watts || 0,
    }
    assigned = true
  })
  return assigned
}

function getPlacementTarget(object) {
  const target = object?.isMesh ? object : null
  const key = target ? getObjectPlacementKey(target) : ''
  const label = target?.userData?.originalName || target?.name || key || '3D object'
  return { key, label }
}

function getObjectPlacementKey(object) {
  const parts = []
  let current = object
  while (current && current.type !== 'Scene') {
    if (current.name) parts.unshift(current.name)
    current = current.parent
  }
  return parts.join('/') || object?.uuid || ''
}

function updateDeviceMaterials(root, devices) {
  if (!root) return
  const state = new Map(devices.map((device) => [device.id, device]))
  root.traverse((child) => {
    if (!child.isMesh || !child.userData.deviceId || !child.material) return
    const device = state.get(child.userData.deviceId)
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    materials.forEach((material) => {
      const activeColor = new THREE.Color('#22c875')
      const inactiveColor = new THREE.Color('#e4483f')
      material.color = device?.enabled ? activeColor.clone() : inactiveColor.clone()
      material.emissive = device?.enabled ? activeColor.clone() : inactiveColor.clone()
      material.emissiveIntensity = device?.enabled ? 0.34 : 0.18
      material.opacity = 1
      material.transparent = false
      material.depthWrite = true
      material.needsUpdate = true
    })
  })
}

function updatePlacementLights(scene, group, placements = {}, devices = [], frame = {}) {
  if (!scene || !group) return
  if (!group.parent) scene.add(group)
  disposePlacementLights(group)
  const minY = Number.isFinite(Number(frame?.minY)) ? Number(frame.minY) : 0
  const maxY = Number.isFinite(Number(frame?.maxY)) ? Number(frame.maxY) : minY + 1
  const height = Math.max(maxY - minY, 0.5)
  const lightDevices = (Array.isArray(devices) ? devices : []).filter((device) => (
    device?.enabled && isLightingDevice(device)
  ))

  lightDevices.forEach((device) => {
    const placement = placements?.[device.id]
    const point = placement?.mode === 'surface' ? placement.point : null
    if (!point) return
    const x = Number(point.x)
    const y = Number(point.y)
    const z = Number(point.z)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return

    const sourceY = clamp(y - height * 0.018, minY, maxY)
    const radius = clamp(height * 0.026, 0.035, 0.16)
    const distance = clamp(height * 0.82, 1.2, 7)
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 20, 16),
      new THREE.MeshBasicMaterial({
        color: '#ffd38a',
        transparent: true,
        opacity: 0.78,
      }),
    )
    bulb.position.set(x, sourceY, z)
    group.add(bulb)

    const pointLight = new THREE.PointLight('#ffd28a', 2.4, distance, 1.55)
    pointLight.position.set(x, sourceY, z)
    group.add(pointLight)

    const target = new THREE.Object3D()
    target.position.set(x, minY, z)
    group.add(target)

    const spot = new THREE.SpotLight('#ffc06d', 3.1, distance * 1.25, Math.PI / 4.8, 0.72, 1.35)
    spot.position.set(x, clamp(sourceY + height * 0.08, minY, maxY), z)
    spot.target = target
    spot.castShadow = false
    group.add(spot)
  })
}

function disposePlacementLights(group) {
  if (!group) return
  group.children.forEach((child) => {
    child.traverse?.((node) => {
      if (node.geometry) node.geometry.dispose()
      const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : []
      materials.forEach((material) => {
        if (material.map) material.map.dispose()
        material.dispose?.()
      })
    })
  })
  group.clear()
}

function isLightingDevice(device = {}) {
  const kind = getDeviceCardKind(device)
  if (kind === 'lamp') return true
  const value = [device.deviceType, device.deviceTypeLabel, device.kind, device.type, device.title, device.name, device.shellyName]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return value.includes('light') || value.includes('licht') || value.includes('lamp')
}

function addMeshOutline(mesh) {
  if (!mesh.geometry || mesh.userData.hasOutline) return
  const edges = new THREE.EdgesGeometry(mesh.geometry, 35)
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({
      color: mesh.userData.appliance ? '#0f1720' : '#5f6c78',
      transparent: true,
      opacity: mesh.userData.appliance ? 0.42 : 0.2,
      depthTest: true,
    }),
  )
  line.name = `${mesh.name || 'mesh'}_outline`
  line.userData.isOutline = true
  mesh.add(line)
  mesh.userData.hasOutline = true
}

function projectDeviceLabels(meshMap, devices, camera, renderer, mount, spreadLabels = false) {
  const width = renderer.domElement.clientWidth || mount.clientWidth
  const height = renderer.domElement.clientHeight || mount.clientHeight
  const box = new THREE.Box3()
  const target = new THREE.Vector3()
  const projected = new THREE.Vector3()
  const size = new THREE.Vector3()

  const labels = devices.map((device) => {
    const mesh = meshMap.get(device.id)
    if (!mesh && !device.sceneAnchor) return null
    if (mesh) {
      box.setFromObject(mesh)
      box.getCenter(target)
      box.getSize(size)
      target.y = box.max.y + Math.max(0.14, size.y * 0.18)
    } else {
      const model = meshMap.get('__model')
      if (!model) return null
      box.setFromObject(model)
      box.getSize(size)
      target.set(
        box.min.x + size.x * clamp(device.sceneAnchor.x, 0, 1),
        box.min.y + size.y * clamp(device.sceneAnchor.y, 0, 1),
        box.min.z + size.z * clamp(device.sceneAnchor.z, 0, 1),
      )
    }

    const distance = camera.position.distanceTo(target)
    const scale = clamp(1.22 - distance / 12, 0.46, 1)

    projected.copy(target).project(camera)
    if (projected.z > 1 || projected.z < -1) return null
    const seed = spreadLabels ? hashString(device.id) : 0
    const offsetX = spreadLabels ? ((seed % 5) - 2) * 18 * scale : 0
    const offsetY = spreadLabels ? ((Math.floor(seed / 5) % 5) - 2) * 16 * scale : 0
    const targetX = ((projected.x + 1) / 2) * width + offsetX + (Number(device.screenOffset?.x) || 0)
    const targetY = ((-projected.y + 1) / 2) * height + offsetY + (Number(device.screenOffset?.y) || 0)

    return {
      ...device,
      side: targetX > width - 250 ? 'left' : 'right',
      scale,
      x: `${targetX}px`,
      y: `${targetY}px`,
    }
  }).filter(Boolean)

  return spreadLabels ? spreadOverlappingLabels(labels, width, height) : labels
}

function projectSurfacePlacementLabels(placements, devices, camera, renderer, mount) {
  const width = renderer.domElement.clientWidth || mount.clientWidth
  const height = renderer.domElement.clientHeight || mount.clientHeight
  const projected = new THREE.Vector3()
  return (Array.isArray(devices) ? devices : []).map((device) => {
    const placement = placements?.[device.id]
    const point = placement?.point
    if (placement?.mode !== 'surface' || !point) return null
    const target = new THREE.Vector3(Number(point.x), Number(point.y), Number(point.z))
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || !Number.isFinite(target.z)) return null
    const distance = camera.position.distanceTo(target)
    const scale = clamp(1.24 - distance / 12, 0.48, 1)
    projected.copy(target).project(camera)
    if (projected.z > 1 || projected.z < -1) return null
    const screenX = ((projected.x + 1) / 2) * width
    const screenY = ((-projected.y + 1) / 2) * height
    if (screenX < -24 || screenX > width + 24 || screenY < -24 || screenY > height + 24) return null
    const fallbackKind = getDeviceCardKind(device)
    return {
      ...device,
      image: normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage(fallbackKind), fallbackKind),
      labelScale: clamp(Number(placement.labelScale) || 1, 0.7, 2.2),
      scale,
      x: `${screenX}px`,
      y: `${screenY}px`,
      zIndex: Math.round(clamp(12000 - distance * 700, 10, 12000)),
    }
  }).filter(Boolean).sort((a, b) => a.zIndex - b.zIndex)
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function calculateAiHeatingTarget({ currentTemp, preferredTarget = 21.5, weather }) {
  const current = Number.isFinite(Number(currentTemp)) ? Number(currentTemp) : 21
  const comfortTarget = Math.round(clamp(Number(preferredTarget) || 21.5, 4, 30) * 2) / 2
  const forecast = Array.isArray(weather?.forecast) ? weather.forecast : []
  const outsideNow = Number.isFinite(Number(weather?.temperature))
    ? Number(weather.temperature)
    : Number(forecast[0]?.temperature)
  const hour = new Date().getHours()
  const night = hour >= 22 || hour < 6
  const morningPreheat = hour >= 5 && hour < 8
  const next3h = averageForecastTemperature(forecast, 1, 3)
  const next6h = averageForecastTemperature(forecast, 4, 6)
  const currentOutside = Number.isFinite(outsideNow) ? outsideNow : next3h
  const dropSoon = Number.isFinite(currentOutside) && Number.isFinite(next6h) ? currentOutside - next6h : 0
  const warmSoon = Number.isFinite(currentOutside) && Number.isFinite(next3h) ? next3h - currentOutside : 0
  let target = comfortTarget
  let reason = `AI: target ${formatNumber(comfortTarget)}°C. Weather is stable, holding your chosen comfort level.`

  if (night && !morningPreheat) {
    target = comfortTarget
    reason = `AI: night mode active. Keeping your chosen ${formatNumber(comfortTarget)}°C and avoiding extra heating.`
  } else if (morningPreheat) {
    target = comfortTarget
    reason = `AI: morning comfort. Holding ${formatNumber(comfortTarget)}°C so the room is ready.`
  } else if (dropSoon >= 4) {
    target = comfortTarget + 1
    reason = `AI: colder weather is coming. Preheating to ${formatNumber(target)}°C to save energy later.`
  } else if (warmSoon >= 3) {
    target = comfortTarget
    reason = `AI: warmer weather is coming. Holding ${formatNumber(comfortTarget)}°C and not overheating.`
  } else if (Number.isFinite(currentOutside) && currentOutside <= 0 && current < comfortTarget - 1) {
    target = comfortTarget
    reason = `AI: cold outside. Keeping ${formatNumber(comfortTarget)}°C to protect comfort.`
  } else if (current >= comfortTarget + 0.5) {
    target = comfortTarget
    reason = `AI: room is already warm. Keeping target at ${formatNumber(comfortTarget)}°C and reducing heating power.`
  }

  target = Math.max(target, comfortTarget)

  return {
    reason,
    target: Math.round(clamp(target, 4, 30) * 2) / 2,
  }
}

function defaultRoomControlDevices() {
  return [
    { id: 'window-lamp', title: 'Lamp', type: 'Plug', value: '80 W', enabled: true, icon: 'lamp', image: deviceImageOptions.light[0].image },
    { id: 'humidifier', title: 'Socket', type: 'Plug', value: '25 W', enabled: true, icon: 'socket', image: deviceImageOptions.plug[0].image },
    { id: 'tv', title: 'Socket', type: 'Plug', value: '110 W', enabled: true, icon: 'socket', image: deviceImageOptions.plug[2].image },
    { id: 'floor', title: 'Switch', type: 'Relay', value: 'On', enabled: true, icon: 'switch', image: '/assets/devices/switch.png' },
    { id: 'bed-light', title: 'Switch', type: 'Relay', value: 'On', enabled: true, icon: 'switch', image: '/assets/devices/switch.png' },
  ]
}

function readStoredRoomControlState(roomId) {
  const key = roomId || 'default'
  const stored = readStoredObject(roomControlStateStorageKey)
  const state = stored[key] && typeof stored[key] === 'object' ? stored[key] : {}
  const climateMode = ['ai', 'comfort', 'eco', 'manual', 'off'].includes(state.climateMode) ? state.climateMode : 'comfort'
  const modeTargets = normalizeRoomModeTargets(state.modeTargets)
  const defaultTarget = climateMode === 'ai'
    ? modeTargets.ai
    : climateMode === 'eco' ? modeTargets.eco : climateMode === 'off' ? 4 : modeTargets.comfort
  const targetTemp = Number.isFinite(Number(state.targetTemp)) ? clamp(Number(state.targetTemp), 4, 30) : defaultTarget
  const lightMode = ['on', 'off', 'auto'].includes(state.lightMode) ? state.lightMode : 'on'
  const airingState = normalizeAiringState(state.airingState)
  const fallbackDevices = defaultRoomControlDevices()
  const savedDevices = Array.isArray(state.devices) ? state.devices : []
  const devices = fallbackDevices.map((device) => {
    const saved = savedDevices.find((item) => item?.id === device.id)
    return saved ? { ...device, enabled: saved.enabled !== false } : device
  })
  return { airingState, climateMode, devices, lightMode, modeTargets, targetTemp }
}

function writeStoredRoomControlState(roomId, state) {
  const key = roomId || 'default'
  const stored = readStoredObject(roomControlStateStorageKey)
  writeStoredObject(roomControlStateStorageKey, {
    ...stored,
    [key]: {
      airingState: normalizeAiringState(state.airingState),
      climateMode: ['ai', 'comfort', 'eco', 'manual', 'off'].includes(state.climateMode) ? state.climateMode : 'comfort',
      devices: Array.isArray(state.devices) ? state.devices.map((device) => ({
        enabled: device.enabled !== false,
        id: device.id,
      })) : [],
      lightMode: ['on', 'off', 'auto'].includes(state.lightMode) ? state.lightMode : 'on',
      modeTargets: normalizeRoomModeTargets(state.modeTargets),
      targetTemp: Number.isFinite(Number(state.targetTemp)) ? clamp(Number(state.targetTemp), 4, 30) : 22,
    },
  })
}

function normalizeRoomModeTargets(targets = {}) {
  return {
    ai: Number.isFinite(Number(targets.ai)) ? Math.round(clamp(Number(targets.ai), 4, 30) * 2) / 2 : 21.5,
    comfort: Number.isFinite(Number(targets.comfort)) ? Math.round(clamp(Number(targets.comfort), 4, 30) * 2) / 2 : 22,
    eco: Number.isFinite(Number(targets.eco)) ? Math.round(clamp(Number(targets.eco), 4, 30) * 2) / 2 : 18,
  }
}

function createInactiveAiringState() {
  return {
    active: false,
    startedAt: 0,
    restoreMode: '',
    restoreTarget: null,
  }
}

function normalizeAiringState(state) {
  if (!state?.active) return createInactiveAiringState()
  return {
    active: true,
    startedAt: Number(state.startedAt) || Date.now(),
    restoreMode: ['ai', 'comfort', 'eco', 'manual', 'off'].includes(state.restoreMode) ? state.restoreMode : 'comfort',
    restoreTarget: Number.isFinite(Number(state.restoreTarget)) ? clamp(Number(state.restoreTarget), 4, 30) : 22,
  }
}

function readRoomTemperatureSamples(roomId) {
  const key = roomId || 'default'
  const stored = readStoredObject(roomTemperatureHistoryStorageKey)
  const now = Date.now()
  return (Array.isArray(stored[key]) ? stored[key] : [])
    .map((sample) => ({
      humidity: numberOrNullLocal(sample.humidity),
      temp: Number(sample.temp),
      ts: Number(sample.ts),
    }))
    .filter((sample) => (
      Number.isFinite(sample.temp) &&
      Number.isFinite(sample.ts) &&
      now - sample.ts <= 24 * 60 * 60 * 1000
    ))
    .sort((a, b) => a.ts - b.ts)
}

function buildRoomTemperatureStats(samples, roomTemp) {
  const now = Date.now()
  const start = now - 24 * 60 * 60 * 1000
  const cleanSamples = (Array.isArray(samples) ? samples : [])
    .filter((sample) => (
      Number.isFinite(Number(sample.temp)) &&
      Number.isFinite(Number(sample.ts)) &&
      Number(sample.ts) >= start &&
      Number(sample.ts) <= now
    ))
    .map((sample) => ({ temp: Number(sample.temp), ts: Number(sample.ts) }))
  const current = Number(roomTemp)
  const values = cleanSamples.length
    ? cleanSamples.map((sample) => sample.temp)
    : Number.isFinite(current) ? [current] : [22]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length
  const slotMs = 2 * 60 * 60 * 1000
  const slots = Array.from({ length: 12 }, (_, index) => {
    const slotStart = start + index * slotMs
    const slotEnd = slotStart + slotMs
    const slotSamples = cleanSamples.filter((sample) => sample.ts >= slotStart && sample.ts < slotEnd)
    const value = slotSamples.length
      ? slotSamples.reduce((sum, sample) => sum + sample.temp, 0) / slotSamples.length
      : null
    return {
      hour: new Date(slotStart).getHours(),
      value,
    }
  })
  if (!cleanSamples.length && Number.isFinite(current)) {
    slots[slots.length - 1] = {
      ...slots[slots.length - 1],
      value: current,
    }
  }
  return { avg, max, min, slots }
}

function buildRoomEnergyStats(energyOverview) {
  const rawSeries = Array.isArray(energyOverview?.series) ? energyOverview.series.slice(-24) : []
  const generatedHours = Array.from({ length: 24 }, (_, index) => {
    const hour = new Date(Date.now() - (23 - index) * 60 * 60 * 1000).getHours()
    return { hour, value: 0 }
  })
  const hourly = rawSeries.length ? rawSeries.map((point, index) => {
    const ts = Number(point.ts || point.timestamp || point.time || point.date)
    const date = Number.isFinite(ts) ? new Date(ts) : null
    return {
      hour: Number.isFinite(Number(point.hour))
        ? Number(point.hour)
        : date && !Number.isNaN(date.getTime()) ? date.getHours() : generatedHours[Math.max(0, generatedHours.length - rawSeries.length + index)]?.hour ?? index,
      value: Math.max(0, Number(point.wh ?? point.totalWh ?? point.energyWh ?? point.value ?? point.watts) || 0),
    }
  }) : generatedHours

  const slots = Array.from({ length: 12 }, (_, index) => {
    const pair = hourly.slice(index * 2, index * 2 + 2)
    const value = pair.reduce((sum, point) => sum + point.value, 0)
    return {
      hour: pair[0]?.hour ?? generatedHours[index * 2]?.hour ?? index * 2,
      value,
    }
  })
  const totalWh = Number(energyOverview?.summary?.totalWh ?? energyOverview?.totalWh)
  const fallbackTotal = slots.reduce((sum, slot) => sum + slot.value, 0)
  const cleanTotalWh = Number.isFinite(totalWh) ? totalWh : fallbackTotal
  return {
    max: Math.max(1, ...slots.map((slot) => slot.value)),
    slots,
    totalWh: cleanTotalWh,
  }
}

function appendRoomTemperatureSample(roomId, roomTemp, humidity) {
  const key = roomId || 'default'
  const temp = Number(roomTemp)
  if (!Number.isFinite(temp)) return []
  const stored = readStoredObject(roomTemperatureHistoryStorageKey)
  const current = readRoomTemperatureSamples(key)
  const now = Date.now()
  const last = current[current.length - 1]
  const shouldAppend = !last || now - Number(last.ts) > 60 * 1000 || Math.abs(Number(last.temp) - temp) >= 0.15
  const next = shouldAppend
    ? [...current, {
        humidity: numberOrNullLocal(humidity),
        temp,
        ts: now,
      }].filter((sample) => now - Number(sample.ts) <= 24 * 60 * 60 * 1000).slice(-240)
    : current
  if (shouldAppend) {
    writeStoredObject(roomTemperatureHistoryStorageKey, {
      ...stored,
      [key]: next,
    })
  }
  return next
}

function detectRoomAiring({ currentState, mode, roomTemp, samples, targetTemp, weatherHumidity }) {
  const state = normalizeAiringState(currentState)
  const now = Date.now()
  const recent = (samples || []).filter((sample) => now - Number(sample.ts) <= 10 * 60 * 1000)
  const current = Number(roomTemp)
  if (!Number.isFinite(current)) return { changed: false, state }

  if (state.active) {
    const startedAt = Number(state.startedAt) || now
    const last5 = recent.filter((sample) => now - Number(sample.ts) <= 5 * 60 * 1000)
    const first = last5[0] || recent[0]
    const stabilized = first && current - Number(first.temp) >= -0.15
    const timedOut = now - startedAt >= 20 * 60 * 1000
    const warming = first && current - Number(first.temp) > 0.2
    if (stabilized || timedOut || warming) {
      return {
        action: 'stop',
        changed: true,
        restoreMode: state.restoreMode,
        restoreTarget: state.restoreTarget,
        state: createInactiveAiringState(),
      }
    }
    return { changed: false, state }
  }

  if (mode === 'off' || recent.length < 2) return { changed: false, state }
  const sample5 = findOldestSampleWithin(recent, now - 5 * 60 * 1000)
  const sample10 = findOldestSampleWithin(recent, now - 10 * 60 * 1000)
  const drop5 = sample5 ? current - Number(sample5.temp) : 0
  const drop10 = sample10 ? current - Number(sample10.temp) : 0
  const humidityNow = Number(weatherHumidity)
  const humidityStart = Number(sample10?.humidity ?? sample5?.humidity)
  const humidityChanged = Number.isFinite(humidityNow) && Number.isFinite(humidityStart)
    ? Math.abs(humidityNow - humidityStart) >= 5
    : false
  const heatingExpected = Number(targetTemp) > current + 0.4
  const fastDrop = drop5 <= -0.8 || drop10 <= -1.2

  if (fastDrop && (heatingExpected || humidityChanged || drop5 <= -1)) {
    return {
      action: 'start',
      changed: true,
      state: {
        active: true,
        restoreMode: mode,
        restoreTarget: Number.isFinite(Number(targetTemp)) ? clamp(Number(targetTemp), 4, 30) : 22,
        startedAt: now,
      },
    }
  }

  return { changed: false, state }
}

function findOldestSampleWithin(samples, thresholdTs) {
  return [...(samples || [])].find((sample) => Number(sample.ts) >= thresholdTs) || null
}

function getThermostatsForRoom(room, devices = []) {
  const roomAssignments = readStoredDeviceRoomAssignments()
  const storedRooms = readStoredDeviceRooms()
  return (Array.isArray(devices) ? devices : []).filter((device) => {
    if (device?.kind !== 'thermostat') return false
    const assignedRoomId = roomAssignments[device.id]
    if (assignedRoomId) {
      const assignedRoom = storedRooms.find((item) => item.id === assignedRoomId)
      return assignedRoom ? roomMatchesRoomDefinition(assignedRoom, room) : assignedRoomId === room.id
    }
    const source = [
      device.room,
      device.type,
      device.label,
      device.title,
      device.name,
      device.id,
      device.sourceName,
    ].filter(Boolean).join(' ')
    return roomMatchesText(room, source)
  })
}

function roomMatchesRoomDefinition(assignedRoom, room) {
  if (!assignedRoom || !room) return false
  if (assignedRoom.id === room.id) return true
  if (assignedRoom.image && assignedRoom.image === room.image) return true
  return roomMatchesText(room, assignedRoom.name)
}

function roomMatchesText(room, value) {
  const text = normalizeKey(value)
  if (!text) return false
  const candidates = [
    room?.id,
    room?.title,
    ...(Array.isArray(room?.aliases) ? room.aliases : []),
  ].filter(Boolean).map(normalizeKey)
  return candidates.some((candidate) => candidate && text.includes(candidate))
}

function getRealDevicesForRoom(room, devices = [], roomAssignments = readStoredDeviceRoomAssignments()) {
  return (Array.isArray(devices) ? devices : []).filter((device) => {
    if (!device?.id) return false
    if (device.kind !== 'thermostat' && !device.live) return false
    const assignedRoomId = roomAssignments[device.id]
    if (assignedRoomId) return assignedRoomId === room.id
    return roomMatchesText(room, [
      device.room,
      device.type,
      device.label,
      device.title,
      device.name,
      device.id,
      device.sourceName,
    ].filter(Boolean).join(' '))
  })
}

function buildRoomAliases(room) {
  return [
    room?.id,
    room?.name,
    room?.title,
  ].filter(Boolean)
}

function mergeRoomControlDevices(realDevices = [], savedDevices = []) {
  return (Array.isArray(realDevices) ? realDevices : []).map((device) => {
    const kind = getDeviceCardKind(device)
    const enabled = device.kind === 'thermostat'
      ? !(Number.isFinite(Number(device.targetC)) && Number(device.targetC) <= 4.5)
      : device.enabled !== false
    return {
      currentC: device.currentC,
      commandPending: Boolean(device.commandPending),
      commandTarget: device.commandTarget,
      deviceType: device.deviceType,
      deviceTypeLabel: device.deviceTypeLabel,
      enabled,
      gatewayId: device.gatewayId,
      icon: kind,
      id: device.id,
      image: normalizeDeviceImageForKind(device.customImage || device.image || deviceCardImage(kind), kind),
      imageKind: kind,
      kind: device.kind,
      online: device.online,
      shellyId: device.shellyId,
      targetC: device.targetC,
      thermostatId: device.thermostatId,
      title: device.title || device.shellyName || device.name || device.id,
      type: device.deviceTypeLabel || device.type || (device.kind === 'thermostat' ? 'Thermostat' : 'Device'),
      value: device.kind === 'thermostat' && device.currentC != null
        ? `${formatNumber(device.currentC)}°C`
        : device.watts != null ? `${formatNumber(device.watts)} W` : '',
    }
  })
}

function isLightRoomDevice(device = {}) {
  const source = [device.deviceType, device.deviceTypeLabel, device.icon, device.kind, device.type, device.title, device.name, device.id].filter(Boolean).join(' ').toLowerCase()
  return source.includes('light') || source.includes('lamp') || source.includes('licht')
}

function shouldAutoLightsBeOn(weather, now = new Date()) {
  const { morningEnd, morningStart, nightOff, sunsetStart } = autoLightSchedule(weather, now)
  const time = now.getTime()
  return (time >= morningStart.getTime() && time <= morningEnd.getTime()) ||
    (time >= sunsetStart.getTime() && time <= nightOff.getTime())
}

function autoLightSummary(weather, now = new Date()) {
  const schedule = autoLightSchedule(weather, now)
  const isOn = shouldAutoLightsBeOn(weather, now)
  return isOn
    ? `Auto on until ${formatShortClock(schedule.nightOff)}`
    : `Auto off · on ${formatShortClock(schedule.sunsetStart)}`
}

function autoLightSchedule(weather, now = new Date()) {
  const sunrise = parseWeatherDate(weather?.lighting?.sunrise, now)
  const sunset = parseWeatherDate(weather?.lighting?.sunset, now)
  const fallbackSunrise = setLocalTime(now, 7, 0)
  const fallbackSunset = setLocalTime(now, 18, 30)
  const todaySunrise = sunrise || fallbackSunrise
  const todaySunset = sunset || fallbackSunset
  return {
    morningStart: setLocalTime(now, 6, 0),
    morningEnd: addMinutes(todaySunrise, 30),
    nightOff: setLocalTime(now, 23, 30),
    sunsetStart: addMinutes(todaySunset, -30),
  }
}

function parseWeatherDate(value, now = new Date()) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  if (date.toDateString() === now.toDateString()) return date
  const shifted = new Date(date)
  shifted.setFullYear(now.getFullYear(), now.getMonth(), now.getDate())
  return shifted
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000)
}

function setLocalTime(base, hours, minutes) {
  const date = new Date(base)
  date.setHours(hours, minutes, 0, 0)
  return date
}

function formatShortClock(date) {
  return date.toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function readRoomLearningSamples(roomId) {
  const stored = readStoredObject(roomLearningStorageKey)
  const samples = stored[roomId || 'default']
  return Array.isArray(samples) ? samples : []
}

function appendRoomLearningSample(roomId, sample) {
  const key = roomId || 'default'
  const stored = readStoredObject(roomLearningStorageKey)
  const current = Array.isArray(stored[key]) ? stored[key] : []
  const point = {
    mode: sample.mode || 'comfort',
    outsideTemp: numberOrNullLocal(sample.outsideTemp),
    roomTemp: numberOrNullLocal(sample.roomTemp),
    targetTemp: numberOrNullLocal(sample.targetTemp),
    ts: Date.now(),
  }
  const last = current[current.length - 1]
  const shouldAppend = (
    point.roomTemp != null &&
    (!last || Date.now() - Number(last.ts) > 10 * 60 * 1000 || Math.abs(Number(last.roomTemp) - point.roomTemp) >= 0.2)
  )
  const next = shouldAppend
    ? [...current, point].slice(-96)
    : current
  if (shouldAppend) {
    writeStoredObject(roomLearningStorageKey, {
      ...stored,
      [key]: next,
    })
  }
  return next
}

function calculateRoomLearningModel({ aiRecommendation, currentTemp, forecast, samples, targetTemp }) {
  const cleanSamples = (samples || []).filter((sample) => (
    Number.isFinite(Number(sample.ts)) && Number.isFinite(Number(sample.roomTemp))
  ))
  const deltas = cleanSamples.slice(1).map((sample, index) => {
    const previous = cleanSamples[index]
    const hours = (Number(sample.ts) - Number(previous.ts)) / (60 * 60 * 1000)
    if (hours <= 0 || hours > 6) return null
    const delta = (Number(sample.roomTemp) - Number(previous.roomTemp)) / hours
    return {
      delta,
      heating: Number(previous.targetTemp) > Number(previous.roomTemp) + 0.3 && previous.mode !== 'off',
    }
  }).filter(Boolean)
  const heatingValues = deltas.filter((item) => item.heating && item.delta > 0).map((item) => item.delta)
  const coolingValues = deltas.filter((item) => !item.heating && item.delta < 0).map((item) => Math.abs(item.delta))
  const heatingRate = roundOne(averageOrFallback(heatingValues, 0.7))
  const coolingRate = roundOne(averageOrFallback(coolingValues, 0.35))
  const missingHeat = Math.max(0, Number(aiRecommendation.target) - Number(currentTemp))
  const preheatMinutes = missingHeat > 0.2 ? Math.ceil((missingHeat / Math.max(0.1, heatingRate)) * 60) : 0
  const confidence = clamp(Math.round(35 + Math.min(cleanSamples.length, 48) * 1.15 + Math.min(deltas.length, 24) * 0.45), 35, 92)
  const forecastNow = Number.isFinite(Number(forecast?.[0]?.temperature)) ? Number(forecast[0].temperature) : Number.NaN
  const forecast3h = forecastTemperatureAt(forecast, 3)
  const forecast6h = forecastTemperatureAt(forecast, 6)
  const thermalMemory = coolingRate < 0.25 ? 'high' : coolingRate < 0.55 ? 'medium' : 'low'

  return {
    aiTarget: aiRecommendation.target,
    confidence,
    coolingRate,
    decision: aiRecommendation.reason.replace(/^AI:\s*/, ''),
    forecast3h,
    forecast6h,
    forecastNow,
    heatingRate,
    preheatMinutes,
    reason: `Model uses ${cleanSamples.length} room samples, weather trend, and a ${formatNumber(targetTemp)}°C user target to avoid late heating spikes.`,
    sampleCount: cleanSamples.length,
    thermalMemory,
  }
}

function forecastTemperatureAt(forecast, hoursAhead) {
  if (!Array.isArray(forecast) || !forecast.length) return Number.NaN
  const targetTs = Date.now() + hoursAhead * 60 * 60 * 1000
  const closest = forecast.reduce((best, point) => {
    const ts = Number(point.ts) || Date.parse(point.time)
    if (!Number.isFinite(ts) || !Number.isFinite(Number(point.temperature))) return best
    if (!best || Math.abs(ts - targetTs) < Math.abs(best.ts - targetTs)) {
      return { ts, value: Number(point.temperature) }
    }
    return best
  }, null)
  return closest ? closest.value : Number.NaN
}

function averageForecastTemperature(forecast, startHour, endHour) {
  const now = Date.now()
  const values = forecast
    .filter((point) => {
      const ts = Number(point.ts) || Date.parse(point.time)
      const hoursAhead = (ts - now) / (60 * 60 * 1000)
      return hoursAhead >= startHour && hoursAhead <= endHour && Number.isFinite(Number(point.temperature))
    })
    .map((point) => Number(point.temperature))
  if (!values.length) return Number.NaN
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function averageOrFallback(values, fallback) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback
}

function roundOne(value) {
  return Math.round(Number(value) * 10) / 10
}

function numberOrNullLocal(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function spreadOverlappingLabels(labels, width, height) {
  const minDistance = 88
  const clampX = (value) => Math.min(width - 58, Math.max(58, value))
  const clampY = (value) => Math.min(height - 28, Math.max(28, value))
  const arranged = labels.map((label) => ({
    ...label,
    numericX: clampX(Number.parseFloat(label.x)),
    numericY: clampY(Number.parseFloat(label.y)),
  }))

  for (let pass = 0; pass < 8; pass += 1) {
    for (let i = 0; i < arranged.length; i += 1) {
      for (let j = i + 1; j < arranged.length; j += 1) {
        const first = arranged[i]
        const second = arranged[j]
        const dx = second.numericX - first.numericX
        const dy = second.numericY - first.numericY
        const distance = Math.hypot(dx, dy) || 1
        if (distance >= minDistance) continue
        const push = (minDistance - distance) / 2
        const nx = dx / distance
        const ny = dy / distance
        first.numericX -= nx * push
        first.numericY -= ny * push
        second.numericX += nx * push
        second.numericY += ny * push
        first.numericX = clampX(first.numericX)
        first.numericY = clampY(first.numericY)
        second.numericX = clampX(second.numericX)
        second.numericY = clampY(second.numericY)
      }
    }
  }

  return arranged.map(({ numericX, numericY, ...label }) => ({
    ...label,
    x: `${numericX}px`,
    y: `${numericY}px`,
  }))
}

function placeGridBelowModel(root, gridHelper) {
  if (!root || !gridHelper) return
  const box = new THREE.Box3().setFromObject(root)
  const size = box.getSize(new THREE.Vector3())
  gridHelper.position.y = box.min.y - Math.max(0.08, Math.max(size.x, size.y, size.z) * 0.012)
}

function inferAppliance(name = '') {
  return applianceProfiles.find((profile) => profile.match.test(name)) || null
}

function inferApplianceFromObject(object) {
  let current = object
  while (current) {
    const appliance = inferAppliance(current.name)
    if (appliance) {
      return { appliance, name: current.name || object.name }
    }
    current = current.parent
  }
  return null
}

function createDeviceId(name = '') {
  return name.toLowerCase().replace(/[^a-z\u0430-\u044f0-9]+/gi, '-').replace(/(^-|-$)/g, '')
}

function buildEnergieStats(devices) {
  const enabled = devices.filter((device) => device.enabled)
  const totalWatts = enabled.reduce((sum, device) => sum + device.watts, 0)
  const timeline = Array.from({ length: 24 }, (_, hour) => {
    const value = enabled.reduce((sum, device) => {
      const seed = hashString(device.id)
      const cycle = 0.72 + Math.abs(Math.sin((hour + seed) * 0.58)) * 0.3
      const peak = hour === ((seed % 16) + 6) ? device.watts * 0.45 : 0
      return sum + Math.round(device.watts * cycle + peak)
    }, 0)
    return { label: `${hour}:00`, value }
  })
  const spikes = enabled.map((device) => ({
    label: shortTitle(device.title),
    value: Math.round(device.watts * (0.18 + (hashString(device.id) % 9) / 20)),
  })).sort((a, b) => b.value - a.value).slice(0, 6)
  const dayKwh = timeline.reduce((sum, point) => sum + point.value, 0) / 1000

  return {
    dayKwh,
    enabledCount: enabled.length,
    maxSpike: spikes[0]?.value || 0,
    spikes: spikes.length ? spikes : [{ label: 'keine', value: 0 }],
    timeline,
    totalWatts,
  }
}

function buildSocketDashboardGeraete(devices) {
  return socketDashboardRaeume.map((room) => {
    const modelDevice = devices.find((device) => {
      const sourceName = device.sourceName?.toLowerCase() || ''
      const id = device.id?.toLowerCase() || ''
      const title = device.title?.toLowerCase() || ''
      const target = room.modelId.toLowerCase()
      return sourceName === target || id === target || title.includes(target)
    })
    const watts = modelDevice?.watts ?? room.watts
    const enabled = modelDevice?.enabled ?? room.state !== 'inactive'
    const state = enabled ? (watts >= 800 ? 'high' : 'active') : 'inactive'

    return {
      ...room,
      enabled,
      modelId: modelDevice?.id || room.modelId,
      state,
      watts: enabled ? watts : 0,
    }
  })
}

function formatDashboardWatts(value) {
  const watts = Number(value) || 0
  if (watts >= 1000) return `${formatNumber(watts / 1000)} kW`
  return `${Math.round(watts)} W`
}

function formatDashboardKw(value) {
  const kw = (Number(value) || 0) / 1000
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(kw)} kW`
}

function findDeviceTitleForEnergieRow(row, devices = []) {
  const matched = devices.find((device) => (
    (row.deviceId && device.shellyId === row.deviceId)
    || (row.deviceId && device.id === row.deviceId)
    || (row.modelName && device.sourceName?.toLowerCase() === row.modelName?.toLowerCase())
    || (row.modelName && device.id?.toLowerCase() === row.modelName?.toLowerCase())
  ))
  return matched?.title
}

function buildTopConsumerBars(energyOverview, devices = []) {
  return (energyOverview?.deviceRows || [])
    .filter((row) => row.hasData && row.totalWh > 0)
    .map((row) => ({
      label: shortTitle(findDeviceTitleForEnergieRow(row, devices) || row.modelName || row.name || row.deviceId),
      value: row.totalWh,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6)
}

function metricTitle(metric) {
  if (metric === 'energy') return 'Energieverbrauch im Zeitverlauf'
  if (metric === 'voltage') return 'Netzspannung'
  if (metric === 'temperature') return 'Steckdosentemperatur'
  return 'Leistung im Zeitverlauf'
}

function formatMetricChartValue(value, metric) {
  if (metric === 'energy') return formatEnergieWithCost(value)
  if (metric === 'voltage') return `${formatNumber(value)} V`
  if (metric === 'temperature') return `${formatNumber(value)} Р’В°C`
  return `${formatNumber(value)} W`
}

function formatEnergie(value) {
  const wh = Number(value) || 0
  if (wh >= 1000) return `${formatNumber(wh / 1000)} kWh`
  return `${formatNumber(wh)} Wh`
}

function formatEnergieWithCost(value) {
  return `${formatEnergie(value)} Р’В· ${formatEnergieCost(value)}`
}

function formatKwh(value) {
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number(value) || 0) / 1000)
}

function formatEnergieCost(value) {
  const wh = Number(value) || 0
  const cost = (wh / 1000) * energyPriceEurPerKwh
  const digits = cost > 0 && cost < 0.01 ? 3 : 2
  return `${new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cost)} €`
}

function disposeObject(root) {
  root.traverse((child) => {
    if (child.isMesh || child.isLineSegments) {
      child.geometry?.dispose()
      const materials = Array.isArray(child.material) ? child.material : [child.material]
      materials.forEach((material) => material?.dispose?.())
    }
  })
}

function loadThreeModel(url, extension, mtlUrl, onLoad, onProgress, onError) {
  const manager = createModelLoadingManager()
  if (extension === 'obj') {
    const objLoader = new OBJLoader(manager)
    if (!mtlUrl) {
      objLoader.load(url, onLoad, onProgress, onError)
      return
    }

    const mtlLoader = new MTLLoader(manager)
    const basePath = mtlUrl.slice(0, mtlUrl.lastIndexOf('/') + 1)
    mtlLoader.setPath(basePath)
    mtlLoader.setResourcePath(`${basePath}textures/`)
    mtlLoader.load(
      mtlUrl.slice(mtlUrl.lastIndexOf('/') + 1),
      (materials) => {
        materials.preload()
        objLoader.setMaterials(materials)
        objLoader.load(url, onLoad, onProgress, onError)
      },
      onProgress,
      onError,
    )
    return
  }

  const loader = extension === 'fbx' ? new FBXLoader(manager) : new GLTFLoader(manager)
  loader.load(url, onLoad, onProgress, onError)
}

function createModelLoadingManager() {
  const manager = new THREE.LoadingManager()
  const textureBase = '/models/full2-building/textures/'
  const knownTextureNames = new Set([
    'leather04_diffuse.jpg',
    'leather02_normal_opengl.jpg',
    'leather02_specular.jpg',
    'wood06_diffuse.jpg',
    'wood06_normal_opengl.jpg',
    'wood06_specular.jpg',
    'wood06_roughness.jpg',
    'wood-5-dark_diffuse.jpg',
    'wood-5_smooth.jpg',
    'wood01_diffuse.jpg',
    'wood01_opengl_normal.jpg',
    'wood01_roughness.jpg',
    'Wood_Diffuse(Oak).jpg',
    'Wood_Normal(LIght Oak).jpg',
    'tiles05_diffuse.jpg',
    'tiles05_normal_opengl.jpg',
    'tiles05_specular.jpg',
  ])

  manager.setURLModifier((assetUrl) => {
    const normalized = assetUrl.replace(/\\/g, '/')
    const fileName = decodeURIComponent(normalized.split('/').pop() || '')
    if (normalized.includes('FULL2 .fbm') || normalized.includes('FULL2%20.fbm') || knownTextureNames.has(fileName)) {
      return `${textureBase}${encodeURIComponent(fileName)}`
    }
    return assetUrl
  })

  return manager
}

function getExtension(fileName = '') {
  return fileName.split('.').pop()?.toLowerCase() || ''
}

function getExtensionFromUrl(url = '') {
  return getExtension(url.split('?')[0].split('/').pop() || '')
}

function isSupported(fileName) {
  return ['glb', 'gltf', 'fbx', 'obj'].includes(getExtension(fileName))
}

function readStoredDeviceNames() {
  return readStoredObject(deviceNamesStorageKey)
}

function readStoredDeviceBindings() {
  const stored = readStoredObject(deviceBindingsStorageKey)
  Object.entries(stored).forEach(([id, ip]) => {
    const reservedOwner = reservedDeviceBindings[normalizeKey(ip)]
    if (reservedOwner && reservedOwner !== id) delete stored[id]
  })
  return stored
}

function readStoredDevicePlacements() {
  return readStoredObject(devicePlacementsStorageKey)
}

function readStoredDeletedGeraete() {
  return readStoredArray(deletedGeraeteStorageKey)
}

function readStoredDeviceRooms() {
  const stored = readStoredObject(deviceRoomsStorageKey)
  const rooms = Array.isArray(stored) ? stored : (Array.isArray(stored.rooms) ? stored.rooms : [])
  const cleanRooms = rooms
    .filter((room) => room?.id && room?.name && room?.image)
    .map((room) => ({
      id: String(room.id),
      image: String(room.image),
      name: String(room.name),
    }))
  return cleanRooms.length ? cleanRooms : [{
    id: 'room-default',
    image: '/assets/rooms/all.png',
    name: 'Home',
  }]
}

function readStoredDeviceRoomAssignments() {
  return readStoredObject(deviceRoomAssignmentsStorageKey)
}

function readStoredWeather() {
  const stored = readStoredNullableObject(weatherCacheStorageKey)
  if (!stored) return { status: 'loading' }
  return {
    ...stored,
    status: stored.status === 'ready' || stored.status === 'stale' ? 'stale' : 'loading',
  }
}

function readStoredAppPreferences() {
  const stored = readStoredObject(appPreferencesStorageKey)
  return {
    autoRotate: Boolean(stored.autoRotate),
    grid: stored.grid !== false,
    panelOpen: stored.panelOpen !== false,
    statsDeviceId: stored.statsDeviceId ? String(stored.statsDeviceId) : 'all',
    statsMetric: ['watts', 'energy', 'voltage', 'current', 'temperature'].includes(stored.statsMetric) ? stored.statsMetric : 'watts',
    statsRange: ['hour', 'day', 'week', 'month'].includes(stored.statsRange) ? stored.statsRange : 'day',
    view: viewPresets[stored.view] ? stored.view : 'angle',
    wireframe: Boolean(stored.wireframe),
  }
}

function isWeatherReady(weather) {
  return weather?.status === 'ready' || weather?.status === 'stale'
}

function readStoredAppScreen() {
  const stored = readStoredObject(appScreenStorageKey)
  const allowedScreens = isLinuxKioskScreen() ? ['home', 'lights', 'climate', 'rooms'] : ['home', 'sockets', 'lights', 'climate', 'rooms']
  return allowedScreens.includes(stored.screen) ? stored.screen : 'home'
}

function readStoredOpenDeviceDialog() {
  const stored = readStoredObject(openDeviceDialogStorageKey)
  return ['plug', 'thermostat'].includes(stored.type) && stored.id
    ? { type: stored.type, id: stored.id }
    : { type: '', id: '' }
}

function writeStoredOpenDeviceDialog(dialog) {
  if (!dialog?.type || !dialog?.id) {
    writeStoredObject(openDeviceDialogStorageKey, {})
    return
  }
  writeStoredObject(openDeviceDialogStorageKey, {
    id: dialog.id,
    type: dialog.type,
  })
}

function readStoredThermostatMode(key) {
  const stored = readStoredObject(thermostatModesStorageKey)
  return ['ai', 'comfort', 'eco', 'manual', 'off'].includes(stored[key]) ? stored[key] : 'comfort'
}

function writeStoredThermostatMode(key, mode) {
  if (!key || !['ai', 'comfort', 'eco', 'manual', 'off'].includes(mode)) return
  writeStoredObject(thermostatModesStorageKey, {
    ...readStoredObject(thermostatModesStorageKey),
    [key]: mode,
  })
}

function getSyncedRoomThermostatMode(thermostats = []) {
  const modes = (Array.isArray(thermostats) ? thermostats : [])
    .map((device) => readStoredThermostatMode(`${device.gatewayId}:${device.thermostatId}`))
    .filter((mode) => ['ai', 'comfort', 'eco', 'manual', 'off'].includes(mode))
  if (!modes.length) return ''
  const uniqueModes = [...new Set(modes)]
  return uniqueModes.length === 1 ? uniqueModes[0] : 'manual'
}

function readStoredNullableObject(key) {
  const stored = readStoredObject(key)
  return Object.keys(stored).length ? stored : null
}

function readStoredObject(key) {
  try {
    const storage = getStorage()
    if (!storage) return {}
    const parsed = JSON.parse(storage.getItem(key) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function readStoredArray(key) {
  try {
    const storage = getStorage()
    if (!storage) return []
    const parsed = JSON.parse(storage.getItem(key) || '[]')
    return Array.isArray(parsed) ? parsed.filter(Boolean) : []
  } catch {
    return []
  }
}

function writeStoredObject(key, value) {
  try {
    const storage = getStorage()
    if (!storage) return
    storage.setItem(key, JSON.stringify(value))
    if (!window.__aixCloudStorageHydrating && cloudSyncedStorageKeys.has(key)) {
      syncCloudAppState(key, value).catch(() => null)
    }
  } catch {
    // Storage can be disabled in embedded browsers.
  }
}

function writeStoredArray(key, value) {
  try {
    const storage = getStorage()
    if (!storage) return
    const nextValue = Array.isArray(value) ? value : []
    storage.setItem(key, JSON.stringify(nextValue))
    if (!window.__aixCloudStorageHydrating && cloudSyncedStorageKeys.has(key)) {
      syncCloudAppState(key, nextValue).catch(() => null)
    }
  } catch {
    // Storage can be disabled in embedded browsers.
  }
}

function encodeDevicePin(pin) {
  try {
    return btoa(unescape(encodeURIComponent(String(pin))))
  } catch {
    return String(pin)
  }
}

function getStorage() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  return window.localStorage
}

function formatNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0'
  return new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: Math.abs(number) < 10 ? 3 : 1,
  }).format(number)
}

function formatTime(value) {
  if (!value) return '...'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '...'
  return date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatDateTime(value) {
  if (!value) return '...'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '...'
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function hashString(value) {
  return [...value].reduce((sum, char) => sum + char.charCodeAt(0), 0)
}

function shortTitle(value = '') {
  return value.replace('Elektro', '').replace('Mikro', 'M.')
}

function normalizeKey(value = '') {
  return String(value).trim().toLowerCase()
}

export default App


