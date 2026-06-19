package com.aix.smarthome.shellytester

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult as BleScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.ScanResult
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Collections
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class ShellyCandidate(
    val id: String,
    val name: String,
    val ip: String,
    val source: String,
    val switchCapable: Boolean,
)

data class ShellyAccessPoint(
    val ssid: String,
    val bssid: String,
    val level: Int,
)

data class ShellyBleDevice(
    val name: String,
    val address: String,
    val rssi: Int,
)

private val shellyGattServiceUuid: UUID = UUID.fromString("5f6d4f53-5f52-5043-5f53-56435f49445f")
private val shellyRpcDataUuid: UUID = UUID.fromString("5f6d4f53-5f52-5043-5f64-6174615f5f5f")
private val shellyRpcTxCtlUuid: UUID = UUID.fromString("5f6d4f53-5f52-5043-5f74-785f63746c5f")
private val shellyRpcRxCtlUuid: UUID = UUID.fromString("5f6d4f53-5f52-5043-5f72-785f63746c5f")

class MainActivity : Activity() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newFixedThreadPool(32)
    private val foundDevices = Collections.synchronizedMap(LinkedHashMap<String, ShellyCandidate>())
    private val foundAccessPoints = mutableListOf<ShellyAccessPoint>()
    private val foundWifiNetworks = mutableListOf<ShellyAccessPoint>()
    private val foundBleDevices = Collections.synchronizedMap(LinkedHashMap<String, ShellyBleDevice>())
    private var bleSeenCount = 0

    private lateinit var statusText: TextView
    private lateinit var accessPointList: LinearLayout
    private lateinit var wifiNetworkList: LinearLayout
    private lateinit var bleDeviceList: LinearLayout
    private lateinit var foundList: LinearLayout
    private lateinit var addedList: LinearLayout
    private lateinit var scanButton: Button
    private lateinit var apScanButton: Button
    private lateinit var wifiScanButton: Button
    private lateinit var bleScanButton: Button
    private lateinit var homeSsidInput: EditText
    private lateinit var homePassInput: EditText
    private lateinit var wifiSaveButton: Button
    private lateinit var wifiManager: WifiManager
    private lateinit var connectivityManager: ConnectivityManager
    private lateinit var bluetoothManager: BluetoothManager
    private var multicastLock: WifiManager.MulticastLock? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var setupNetworkCallback: ConnectivityManager.NetworkCallback? = null
    private var bleScanCallback: ScanCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        bluetoothManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        setContentView(buildWelcomeContent())
    }

    override fun onDestroy() {
        super.onDestroy()
        stopMdnsDiscovery()
        stopBleScan()
        disconnectSetupNetwork()
        multicastLock?.release()
        executor.shutdownNow()
    }

    private fun buildContent(): View {
        val scroll = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(28))
            setBackgroundColor(Color.WHITE)
        }
        scroll.addView(root)

        root.addView(title("Shelly Tester"))
        root.addView(body("Test app for adding Shelly devices from this phone. It scans mDNS and the local Wi-Fi subnet, then lets you save or remove a device locally."))

        root.addView(section("1. Choose home Wi-Fi"))
        root.addView(body("Select the Wi-Fi network where the Shelly should be added, then enter its password once."))
        wifiScanButton = primaryButton("Choose home Wi-Fi") { scanHomeWifiNetworks() }
        root.addView(wifiScanButton)
        wifiNetworkList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(wifiNetworkList)
        homeSsidInput = input("Home Wi-Fi name", savedHomeSsid().ifBlank { currentWifiName() })
        homePassInput = input("Home Wi-Fi password", savedHomePassword(), password = true)
        root.addView(homeSsidInput)
        root.addView(homePassInput)
        wifiSaveButton = primaryButton("Save home Wi-Fi") { saveWifiCredentials() }
        root.addView(wifiSaveButton)

        root.addView(section("2. Find Shelly"))
        root.addView(body("Put Shelly in setup mode, keep it near the phone, then find it via Bluetooth."))
        bleScanButton = primaryButton("Find Shelly via Bluetooth") { scanShellyBleDevices() }
        root.addView(bleScanButton)
        bleDeviceList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(bleDeviceList)

        accessPointList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        root.addView(section("3. Add to app"))
        scanButton = primaryButton("Scan this Wi-Fi") { startScan() }
        root.addView(scanButton)
        statusText = body("Ready. Make sure the phone is on the same Wi-Fi as the Shelly device.")
        root.addView(statusText)

        foundList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(foundList)

        root.addView(section("Added in this test app"))
        addedList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(addedList)

        return scroll
    }

    private fun buildWelcomeContent(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(26), dp(24), dp(34))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(
                Color.rgb(255, 255, 255),
                Color.rgb(246, 247, 248),
            ))
        }

        root.addView(aixHomeLogo())

        val center = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }

        center.addView(TextView(this).apply {
            text = "Добро пожаловать\nв экосистему Aix"
            gravity = Gravity.CENTER
            textSize = 34f
            setTextColor(Color.rgb(7, 9, 12))
            setTypeface(typeface, Typeface.BOLD)
            setLineSpacing(0f, 0.95f)
            includeFontPadding = false
        })
        center.addView(TextView(this).apply {
            text = "AIX Home"
            gravity = Gravity.CENTER
            textSize = 15f
            setTextColor(Color.rgb(94, 103, 114))
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(18), 0, 0)
        })
        root.addView(center)

        root.addView(Button(this).apply {
            text = "Добавить устройства"
            isAllCaps = false
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedDrawable(Color.rgb(255, 90, 31), dp(28), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(58),
            )
            setOnClickListener { showAddDevicesFlow() }
        })

        return root
    }

    private fun showAddDevicesFlow() {
        setContentView(buildWifiStepContent())
        requestWifiPermissionsIfNeeded()
    }

    private fun buildWifiStepContent(): View {
        val scroll = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(26), dp(24), dp(34))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(
                Color.rgb(255, 255, 255),
                Color.rgb(246, 247, 248),
            ))
        }
        scroll.addView(root)

        root.addView(aixHomeLogo())

        root.addView(TextView(this).apply {
            text = "1 этап подключения"
            textSize = 30f
            setTextColor(Color.rgb(7, 9, 12))
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(46), 0, dp(10))
        })
        root.addView(TextView(this).apply {
            text = "Найдите свой Wi-Fi и введите пароль от домашней сети."
            textSize = 17f
            setTextColor(Color.rgb(94, 103, 114))
            setTypeface(typeface, Typeface.BOLD)
            setLineSpacing(0f, 1.12f)
            setPadding(0, 0, 0, dp(26))
        })

        wifiScanButton = primaryButton("Найти мой Wi-Fi") { scanHomeWifiNetworks() }
        root.addView(wifiScanButton)
        wifiNetworkList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(14), 0, dp(4))
        }
        root.addView(wifiNetworkList)

        homeSsidInput = input("Название Wi-Fi", "").apply {
            visibility = View.GONE
        }
        homePassInput = input("Пароль Wi-Fi", savedHomePassword(), password = true)
        root.addView(homePassInput)

        statusText = body("Выберите Wi-Fi из списка найденных сетей.")
        root.addView(statusText)

        wifiSaveButton = primaryButton("Сохранить и продолжить") { saveWifiAndContinue() }
        root.addView(wifiSaveButton)

        return scroll
    }

    private fun saveWifiAndContinue() {
        if (saveWifiCredentials()) showShellySearchStep()
    }

    private fun showShellyDiscoveryFlow() {
        setContentView(buildContent())
        requestWifiPermissionsIfNeeded()
        requestBlePermissionsIfNeeded()
        renderAddedDevices()
    }

    private fun showShellySearchStep() {
        setContentView(buildShellySearchStepContent())
        requestBlePermissionsIfNeeded()
    }

    private fun buildShellySearchStepContent(): View {
        val scroll = stepScroll()
        val root = stepRoot()
        scroll.addView(root)

        root.addView(aixHomeLogo())
        root.addView(stepTitle("2 этап подключения"))
        root.addView(stepBody("Включите Shelly рядом с телефоном и переведите устройство в режим добавления."))

        bleScanButton = primaryButton("Найти Shelly рядом") { scanShellyBleDevices() }
        root.addView(bleScanButton)
        bleDeviceList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(14), 0, dp(6))
        }
        root.addView(bleDeviceList)

        statusText = body("Сначала попробуем найти устройство через Bluetooth.")
        root.addView(statusText)

        root.addView(secondaryButton("Shelly создал свою Wi-Fi сеть") { showShellySetupWifiStep() })

        return scroll
    }

    private fun showShellySetupWifiStep() {
        setContentView(buildShellySetupWifiStepContent())
        requestWifiPermissionsIfNeeded()
    }

    private fun buildShellySetupWifiStepContent(): View {
        val scroll = stepScroll()
        val root = stepRoot()
        scroll.addView(root)

        root.addView(aixHomeLogo())
        root.addView(stepTitle("3 этап подключения"))
        root.addView(stepBody("Если Shelly не найден через Bluetooth, подключитесь к его временной Wi-Fi сети и отправьте домашний Wi-Fi."))

        apScanButton = primaryButton("Найти Wi-Fi Shelly") { scanShellyAccessPoints() }
        root.addView(apScanButton)
        accessPointList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(14), 0, dp(6))
        }
        root.addView(accessPointList)

        statusText = body("Ищем сети, которые начинаются с Shelly.")
        root.addView(statusText)
        root.addView(primaryButton("Отправить Wi-Fi в Shelly") { sendHomeWifiToShelly() })
        root.addView(secondaryButton("Я уже отправил Wi-Fi") { showHomeScanStep("Проверьте, что телефон снова подключен к домашнему Wi-Fi.") })

        return scroll
    }

    private fun showBleProvisionStep(device: ShellyBleDevice) {
        setContentView(buildProvisionStepContent(device.name))
        provisionShellyOverBle(device)
    }

    private fun buildProvisionStepContent(deviceName: String): View {
        val root = stepRoot().apply {
            gravity = Gravity.CENTER_HORIZONTAL
        }
        root.addView(aixHomeLogo())
        root.addView(stepTitle("3 этап подключения"))
        root.addView(stepBody("Передаю домашний Wi-Fi в Shelly: $deviceName. Держите телефон рядом с устройством."))
        statusText = body("Подключаюсь к Shelly через Bluetooth...")
        root.addView(statusText)
        root.addView(secondaryButton("Назад к поиску") { showShellySearchStep() })
        return root
    }

    private fun showHomeScanStep(message: String = "Shelly должен подключиться к домашней сети. Теперь найдём его в приложении.") {
        setContentView(buildHomeScanStepContent(message))
        requestWifiPermissionsIfNeeded()
    }

    private fun buildHomeScanStepContent(message: String): View {
        val scroll = stepScroll()
        val root = stepRoot()
        scroll.addView(root)

        root.addView(aixHomeLogo())
        root.addView(stepTitle("4 этап подключения"))
        root.addView(stepBody(message))

        scanButton = primaryButton("Найти Shelly в домашней сети") { startScan() }
        root.addView(scanButton)
        statusText = body("Телефон должен быть подключен к той же Wi-Fi сети, что и Shelly.")
        root.addView(statusText)
        foundList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(14), 0, dp(6))
        }
        root.addView(foundList)

        root.addView(section("Добавленные устройства"))
        addedList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(addedList)
        renderAddedDevices()

        return scroll
    }

    private fun showDoneStep(device: ShellyCandidate) {
        val root = stepRoot().apply {
            gravity = Gravity.CENTER_HORIZONTAL
        }
        root.addView(aixHomeLogo())
        root.addView(stepTitle("Устройство добавлено"))
        root.addView(stepBody("${device.name} подключен к AIX Home. Теперь устройство можно использовать в умном доме."))
        root.addView(primaryButton("Добавить ещё устройство") { showAddDevicesFlow() })
        root.addView(secondaryButton("Готово") { showHomeScanStep("Можно найти и добавить другие Shelly устройства в этой сети.") })
        setContentView(root)
    }

    private fun aixHomeLogo(): View {
        val logo = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(18), 0, dp(18), 0)
            background = roundedDrawable(Color.WHITE, dp(22), Color.rgb(232, 234, 237))
            elevation = dp(6).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                dp(154),
                dp(46),
            )
        }

        logo.addView(TextView(this).apply {
            text = "AI"
            textSize = 22f
            setTextColor(Color.rgb(65, 69, 74))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
        })
        logo.addView(TextView(this).apply {
            text = "X"
            textSize = 22f
            setTextColor(Color.rgb(255, 90, 31))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
        })
        logo.addView(TextView(this).apply {
            text = " HOME"
            textSize = 10f
            letterSpacing = 0.12f
            setTextColor(Color.rgb(65, 69, 74))
            setTypeface(typeface, Typeface.BOLD)
            includeFontPadding = false
            setPadding(dp(4), dp(2), 0, 0)
        })

        return logo
    }

    private fun startScan() {
        if (!hasWifiPermissions()) {
            requestWifiPermissionsIfNeeded()
            status("Allow nearby Wi-Fi devices permission, then scan again.")
            return
        }
        foundDevices.clear()
        foundList.removeAllViews()
        scanButton.isEnabled = false
        status("Scanning mDNS and local subnet...")
        acquireMulticast()
        discoverMdns()
        scanLocalSubnet()

        mainHandler.postDelayed({
            stopMdnsDiscovery()
            scanButton.isEnabled = true
            if (foundDevices.isEmpty()) {
                status("No Shelly devices found. Check that the phone and Shelly are on the same Wi-Fi and that mobile data/VPN is disabled.")
            } else {
                status("Found ${foundDevices.size} device(s). Tap Add to save one locally.")
            }
        }, 12000)
    }

    private fun scanShellyAccessPoints() {
        if (!hasWifiPermissions()) {
            requestWifiPermissionsIfNeeded()
            status("Allow Wi-Fi permissions, then scan access points again.")
            return
        }
        foundAccessPoints.clear()
        accessPointList.removeAllViews()
        apScanButton.isEnabled = false
        status("Scanning nearby Wi-Fi networks for Shelly setup access points...")
        val started = runCatching { wifiManager.startScan() }.getOrDefault(false)
        mainHandler.postDelayed({
            val results = runCatching { wifiManager.scanResults }.getOrDefault(emptyList())
            foundAccessPoints.addAll(results.mapNotNull { it.toShellyAccessPointOrNull() }.distinctBy { it.bssid })
            renderAccessPoints()
            apScanButton.isEnabled = true
            status(
                if (foundAccessPoints.isEmpty()) {
                    if (started) "No Shelly access points found. Keep the Shelly powered on and close to the phone, then scan again."
                    else "Android did not start Wi-Fi scan. Turn on Wi-Fi and location services, then try again."
                } else {
                    "Found ${foundAccessPoints.size} Shelly access point(s). Tap Connect, then open setup."
                }
            )
        }, 2500)
    }

    private fun scanHomeWifiNetworks() {
        if (!hasWifiPermissions()) {
            requestWifiPermissionsIfNeeded()
            status("Разрешите доступ к Wi-Fi и геолокации, затем повторите поиск.")
            return
        }
        foundWifiNetworks.clear()
        wifiNetworkList.removeAllViews()
        wifiScanButton.isEnabled = false
        status("Ищу доступные Wi-Fi сети...")
        val started = runCatching { wifiManager.startScan() }.getOrDefault(false)
        mainHandler.postDelayed({
            val results = runCatching { wifiManager.scanResults }.getOrDefault(emptyList())
            foundWifiNetworks.addAll(
                results.mapNotNull { it.toWifiNetworkOrNull() }
                    .filterNot { it.ssid.lowercase().startsWith("shelly") }
                    .distinctBy { it.ssid }
                    .sortedByDescending { it.level }
            )
            renderWifiNetworks()
            wifiScanButton.isEnabled = true
            status(
                if (foundWifiNetworks.isEmpty()) {
                    if (started) "Wi-Fi сети не найдены. Проверьте, что Wi-Fi и геолокация включены."
                    else "Android не запустил поиск Wi-Fi. Включите Wi-Fi и геолокацию, затем попробуйте снова."
                } else {
                    "Выберите домашний Wi-Fi и введите пароль."
                }
            )
        }, 2500)
    }

    private fun scanShellyBleDevices() {
        if (!hasBlePermissions()) {
            requestBlePermissionsIfNeeded()
            status("Allow Bluetooth permissions, then scan again.")
            return
        }
        val adapter = bluetoothManager.adapter
        if (adapter == null || !adapter.isEnabled) {
            status("Turn on Bluetooth, then scan again.")
            return
        }
        foundBleDevices.clear()
        bleSeenCount = 0
        bleDeviceList.removeAllViews()
        bleScanButton.isEnabled = false
        status("Scanning Bluetooth for Shelly setup devices...")
        val scanner = adapter.bluetoothLeScanner
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: BleScanResult) {
                addBleResult(result)
            }

            override fun onBatchScanResults(results: MutableList<BleScanResult>) {
                results.forEach { addBleResult(it) }
            }

            override fun onScanFailed(errorCode: Int) {
                status("Bluetooth scan failed: $errorCode")
            }
        }
        bleScanCallback = callback
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        runCatching { scanner.startScan(null, settings, callback) }
            .onFailure {
                bleScanButton.isEnabled = true
                status("Bluetooth scan could not start: ${it.message}")
                return
            }
        mainHandler.postDelayed({
            stopBleScan()
            bleScanButton.isEnabled = true
            status(
                if (foundBleDevices.isEmpty()) {
                    "No Shelly BLE candidates found. BLE packets seen: $bleSeenCount. Power-cycle/reset Shelly, keep it nearby, and make sure Bluetooth + Location are enabled."
                } else {
                    "Found ${foundBleDevices.size} BLE candidate(s). BLE packets seen: $bleSeenCount."
                }
            )
        }, 12000)
    }

    private fun discoverMdns() {
        val nsdManager = getSystemService(Context.NSD_SERVICE) as NsdManager
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {
                status("mDNS discovery started...")
            }

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (!serviceInfo.serviceType.contains("_shelly")) return
                nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit

                    override fun onServiceResolved(resolved: NsdServiceInfo) {
                        val ip = resolved.host?.hostAddress ?: return
                        probeShelly(ip, resolved.serviceName, "mDNS")
                    }
                })
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) = Unit
            override fun onDiscoveryStopped(serviceType: String) = Unit
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                status("mDNS failed: $errorCode. Subnet scan is still running.")
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
        }
        discoveryListener = listener
        try {
            nsdManager.discoverServices("_shelly._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (error: Exception) {
            status("mDNS could not start: ${error.message}")
        }
    }

    private fun stopMdnsDiscovery() {
        val listener = discoveryListener ?: return
        val nsdManager = getSystemService(Context.NSD_SERVICE) as NsdManager
        runCatching { nsdManager.stopServiceDiscovery(listener) }
        discoveryListener = null
    }

    private fun scanLocalSubnet() {
        val prefix = localIpv4Prefix()
        if (prefix == null) {
            status("Could not read phone Wi-Fi IP. mDNS scan is still running.")
            return
        }
        for (host in 1..254) {
            val ip = "$prefix.$host"
            executor.execute { probeShelly(ip, null, "subnet") }
        }
    }

    private fun probeShelly(ip: String, nameHint: String?, source: String) {
        if (foundDevices.containsKey(ip)) return
        val info = getJson("http://$ip/rpc/Shelly.GetDeviceInfo") ?: return
        val switchStatus = getJson("http://$ip/rpc/Switch.GetStatus?id=0")
        val id = info.optString("id", ip)
        val name = firstNonBlank(info.optString("name"), info.optString("model"), nameHint, id)
        val switchCapable = switchStatus != null || info.optString("model").contains("plug", ignoreCase = true)
        val candidate = ShellyCandidate(id, name, ip, source, switchCapable)
        foundDevices[ip] = candidate
        mainHandler.post { renderFoundDevices() }
    }

    private fun sendHomeWifiToShelly() {
        val ssid = homeSsidInput.text.toString().trim().ifBlank { savedHomeSsid() }
        val password = homePassInput.text.toString().ifBlank { savedHomePassword() }
        if (ssid.isBlank()) {
            status("Enter your home Wi-Fi name first.")
            return
        }
        status("Sending Wi-Fi config to Shelly...")
        executor.execute {
            val payload = JSONObject().apply {
                put("id", 1)
                put("method", "WiFi.SetConfig")
                put("params", JSONObject().apply {
                    put("config", JSONObject().apply {
                        put("sta", JSONObject().apply {
                            put("ssid", ssid)
                            put("pass", password)
                            put("enable", true)
                        })
                    })
                })
            }
            val response = postJson("http://192.168.33.1/rpc", payload)
            mainHandler.post {
                if (response == null) {
                    status("Could not send Wi-Fi config. Make sure the phone is connected to the Shelly access point.")
                } else {
                    showHomeScanStep("Wi-Fi отправлен в Shelly. Подождите 20-40 секунд и убедитесь, что телефон снова в домашней Wi-Fi сети.")
                }
            }
        }
    }

    private fun saveWifiCredentials(): Boolean {
        val ssid = homeSsidInput.text.toString().trim()
        val password = homePassInput.text.toString()
        if (ssid.isBlank()) {
            status("Сначала выберите Wi-Fi из списка найденных сетей.")
            return false
        }
        if (password.isBlank()) {
            status("Введите пароль Wi-Fi, затем продолжите.")
            return false
        }
        getPreferences(MODE_PRIVATE).edit()
            .putString("home_wifi_ssid", ssid)
            .putString("home_wifi_password", password)
            .apply()
        foundWifiNetworks.clear()
        wifiNetworkList.removeAllViews()
        status("Wi-Fi сохранён: $ssid.")
        return true
    }

    private fun getJson(url: String): JSONObject? {
        return try {
            val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 450
                readTimeout = 700
                requestMethod = "GET"
            }
            connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
        } catch (_: Exception) {
            null
        }
    }

    private fun postJson(url: String, payload: JSONObject): JSONObject? {
        return try {
            val bytes = payload.toString().toByteArray(Charsets.UTF_8)
            val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 1200
                readTimeout = 2500
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Content-Length", bytes.size.toString())
            }
            connection.outputStream.use { it.write(bytes) }
            connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
        } catch (_: Exception) {
            null
        }
    }

    private fun renderFoundDevices() {
        foundList.removeAllViews()
        foundDevices.values.sortedBy { it.ip }.forEach { device ->
            foundList.addView(card(
                title = device.name,
                subtitle = "${device.ip} • ${device.source}${if (device.switchCapable) " • switch" else ""}",
                actionText = "Добавить",
            ) { addDevice(device) })
        }
    }

    private fun renderAccessPoints() {
        accessPointList.removeAllViews()
        foundAccessPoints.sortedByDescending { it.level }.forEach { accessPoint ->
            accessPointList.addView(card(
                title = accessPoint.ssid,
                subtitle = "${accessPoint.bssid} • ${accessPoint.level} dBm",
                actionText = "Connect",
            ) { connectToShellyAccessPoint(accessPoint) })
        }
    }

    private fun renderWifiNetworks() {
        wifiNetworkList.removeAllViews()
        foundWifiNetworks.forEach { network ->
            wifiNetworkList.addView(card(
                title = network.ssid,
                subtitle = "${network.bssid} - ${network.level} dBm",
                actionText = "Выбрать",
            ) {
                homeSsidInput.setText(network.ssid)
                foundWifiNetworks.clear()
                wifiNetworkList.removeAllViews()
                wifiNetworkList.addView(TextView(this).apply {
                    text = "Выбран Wi-Fi: ${network.ssid}"
                    textSize = 16f
                    setTextColor(Color.rgb(7, 9, 12))
                    setTypeface(typeface, Typeface.BOLD)
                    setPadding(dp(2), dp(8), dp(2), dp(16))
                })
                status("Введите пароль и продолжите.")
            })
        }
    }

    private fun renderBleDevices() {
        bleDeviceList.removeAllViews()
        foundBleDevices.values.sortedByDescending { it.rssi }.forEach { device ->
            bleDeviceList.addView(card(
                title = device.name,
                subtitle = "${device.address} - ${device.rssi} dBm",
                actionText = "Provision",
            ) {
                showBleProvisionStep(device)
            })
        }
    }

    private fun connectToShellyAccessPoint(accessPoint: ShellyAccessPoint) {
        if (Build.VERSION.SDK_INT < 29) {
            status("Android ${Build.VERSION.SDK_INT} cannot connect from the app. Open Wi-Fi settings and choose ${accessPoint.ssid}.")
            startActivity(Intent(WifiManager.ACTION_PICK_WIFI_NETWORK))
            return
        }
        disconnectSetupNetwork()
        status("Connecting to ${accessPoint.ssid}...")
        try {
            val specifier = WifiNetworkSpecifier.Builder()
                .setSsid(accessPoint.ssid)
                .build()
            val request = NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .setNetworkSpecifier(specifier)
                .build()
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    runCatching { connectivityManager.bindProcessToNetwork(network) }
                    status("Connected to ${accessPoint.ssid}. Probing 192.168.33.1...")
                    executor.execute {
                        val info = getJson("http://192.168.33.1/rpc/Shelly.GetDeviceInfo")
                        mainHandler.post {
                            if (info == null) {
                                status("Connected, but Shelly setup page did not answer yet. Tap Open Shelly setup page.")
                            } else {
                                val name = firstNonBlank(info.optString("name"), info.optString("model"), info.optString("id"), accessPoint.ssid)
                                status("Shelly setup found: $name. Tap Open Shelly setup page to connect it to home Wi-Fi.")
                            }
                        }
                    }
                }

                override fun onUnavailable() {
                    status("Could not connect to ${accessPoint.ssid}. Open Android Wi-Fi settings and choose it manually.")
                    openWifiSettings()
                }

                override fun onLost(network: Network) {
                    status("${accessPoint.ssid} disconnected.")
                }
            }
            setupNetworkCallback = callback
            connectivityManager.requestNetwork(request, callback)
        } catch (error: Exception) {
            status("Android blocked direct connection: ${error.message ?: "open Wi-Fi settings and choose the Shelly network."}")
            openWifiSettings()
        }
    }

    private fun addBleResult(result: BleScanResult) {
        if (!hasBlePermissions()) return
        bleSeenCount += 1
        val name = runCatching { result.scanRecord?.deviceName ?: result.device.name ?: "" }.getOrDefault("")
        val manufacturerData = result.scanRecord?.manufacturerSpecificData
        val hasShellyManufacturer = manufacturerData?.get(0x0ba9) != null
        val hasAnyManufacturer = manufacturerData != null && manufacturerData.size() > 0
        val looksShelly = name.contains("shelly", ignoreCase = true) ||
            name.startsWith("plus", ignoreCase = true) ||
            name.startsWith("blu", ignoreCase = true) ||
            hasShellyManufacturer
        if (!looksShelly && name.isBlank()) return
        val address = runCatching { result.device.address }.getOrDefault(name)
        if (address.isBlank()) return
        foundBleDevices[address] = ShellyBleDevice(
            name = when {
                looksShelly -> name.ifBlank { "Possible Shelly BLE device" }
                hasAnyManufacturer -> name.ifBlank { "Named BLE device" }
                else -> name
            },
            address = address,
            rssi = result.rssi,
        )
        mainHandler.post { renderBleDevices() }
    }

    private fun provisionShellyOverBle(device: ShellyBleDevice) {
        val ssid = homeSsidInput.text.toString().trim().ifBlank { savedHomeSsid() }
        val password = homePassInput.text.toString().ifBlank { savedHomePassword() }
        if (ssid.isBlank() || password.isBlank()) {
            status("Choose home Wi-Fi, enter password, and tap Save home Wi-Fi first.")
            return
        }
        saveWifiCredentials()
        stopBleScan()
        status("Connecting to ${device.name} over Bluetooth...")
        executor.execute {
            val result = runCatching {
                val btDevice = bluetoothManager.adapter.getRemoteDevice(device.address)
                val rpc = JSONObject().apply {
                    put("id", 1)
                    put("src", "aix-shelly-tester")
                    put("method", "WiFi.SetConfig")
                    put("params", JSONObject().apply {
                        put("config", JSONObject().apply {
                            put("sta", JSONObject().apply {
                                put("ssid", ssid)
                                put("pass", password)
                                put("enable", true)
                            })
                        })
                    })
                }
                BleRpcSession(btDevice).call(rpc)
            }
            mainHandler.post {
                result
                    .onSuccess {
                        showHomeScanStep("Wi-Fi отправлен в ${device.name}. Подождите 20-40 секунд, затем найдите Shelly в домашней сети.")
                    }
                    .onFailure {
                        status("BLE provisioning failed: ${it.message ?: "unknown error"}")
                    }
            }
        }
    }

    private inner class BleRpcSession(private val device: BluetoothDevice) {
        @Volatile private var gatt: BluetoothGatt? = null
        @Volatile private var connected = false
        @Volatile private var servicesReady = false
        @Volatile private var lastReadValue: ByteArray = ByteArray(0)
        @Volatile private var lastOpOk = false
        @Volatile private var opLatch: CountDownLatch? = null
        private val connectLatch = CountDownLatch(1)
        private val servicesLatch = CountDownLatch(1)

        private val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
                    connected = true
                    runCatching { gatt.discoverServices() }
                    connectLatch.countDown()
                } else {
                    connected = false
                    connectLatch.countDown()
                    servicesLatch.countDown()
                    opLatch?.countDown()
                }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                servicesReady = status == BluetoothGatt.GATT_SUCCESS
                servicesLatch.countDown()
            }

            override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                lastOpOk = status == BluetoothGatt.GATT_SUCCESS
                opLatch?.countDown()
            }

            @Deprecated("Deprecated in Android API")
            override fun onCharacteristicRead(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                lastOpOk = status == BluetoothGatt.GATT_SUCCESS
                lastReadValue = characteristic.value ?: ByteArray(0)
                opLatch?.countDown()
            }

            override fun onCharacteristicRead(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray,
                status: Int,
            ) {
                lastOpOk = status == BluetoothGatt.GATT_SUCCESS
                lastReadValue = value
                opLatch?.countDown()
            }
        }

        fun call(request: JSONObject): JSONObject {
            if (!hasBlePermissions()) error("Bluetooth permission is missing")
            val localGatt = device.connectGatt(this@MainActivity, false, callback, BluetoothDevice.TRANSPORT_LE)
                ?: error("Could not create GATT connection")
            gatt = localGatt
            try {
                if (!connectLatch.await(12, TimeUnit.SECONDS) || !connected) error("Bluetooth connection timeout")
                if (!servicesLatch.await(12, TimeUnit.SECONDS) || !servicesReady) error("Shelly GATT services not ready")

                val service = localGatt.getService(shellyGattServiceUuid)
                    ?: error("Shelly RPC service not found")
                val dataChar = service.getCharacteristic(shellyRpcDataUuid)
                    ?: error("Shelly RPC data characteristic not found")
                val txCtlChar = service.getCharacteristic(shellyRpcTxCtlUuid)
                    ?: error("Shelly RPC TX control characteristic not found")
                val rxCtlChar = service.getCharacteristic(shellyRpcRxCtlUuid)
                    ?: error("Shelly RPC RX control characteristic not found")

                val payload = request.toString().toByteArray(Charsets.UTF_8)
                val lengthBytes = ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(payload.size).array()
                write(localGatt, txCtlChar, lengthBytes)
                Thread.sleep(250)
                payload.asIterable().chunked(20).forEach { chunk ->
                    write(localGatt, dataChar, chunk.map { it.toByte() }.toByteArray())
                    Thread.sleep(25)
                }
                Thread.sleep(600)

                val responseLengthBytes = read(localGatt, rxCtlChar)
                if (responseLengthBytes.size < 4) error("Invalid Shelly response length")
                val responseLength = ByteBuffer.wrap(responseLengthBytes.take(4).toByteArray()).order(ByteOrder.BIG_ENDIAN).int
                if (responseLength <= 0 || responseLength > 64_000) error("Unexpected Shelly response length: $responseLength")
                val response = ArrayList<Byte>(responseLength)
                while (response.size < responseLength) {
                    read(localGatt, dataChar).forEach { response.add(it) }
                    Thread.sleep(25)
                }
                val json = response.take(responseLength).toByteArray().toString(Charsets.UTF_8)
                val parsed = JSONObject(json)
                if (parsed.has("error")) error(parsed.getJSONObject("error").toString())
                return parsed
            } finally {
                runCatching { localGatt.disconnect() }
                runCatching { localGatt.close() }
            }
        }

        private fun write(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            if (!hasBlePermissions()) error("Bluetooth permission is missing")
            lastOpOk = false
            val latch = CountDownLatch(1)
            opLatch = latch
            val started = if (Build.VERSION.SDK_INT >= 33) {
                gatt.writeCharacteristic(characteristic, value, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                characteristic.value = value
                characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                @Suppress("DEPRECATION")
                gatt.writeCharacteristic(characteristic)
            }
            if (!started) error("Bluetooth write did not start")
            if (!latch.await(8, TimeUnit.SECONDS) || !lastOpOk) error("Bluetooth write failed")
        }

        private fun read(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic): ByteArray {
            if (!hasBlePermissions()) error("Bluetooth permission is missing")
            lastOpOk = false
            lastReadValue = ByteArray(0)
            val latch = CountDownLatch(1)
            opLatch = latch
            @Suppress("DEPRECATION")
            if (!gatt.readCharacteristic(characteristic)) error("Bluetooth read did not start")
            if (!latch.await(8, TimeUnit.SECONDS) || !lastOpOk) error("Bluetooth read failed")
            return lastReadValue
        }
    }

    private fun stopBleScan() {
        val callback = bleScanCallback ?: return
        val scanner = bluetoothManager.adapter?.bluetoothLeScanner
        if (hasBlePermissions()) runCatching { scanner?.stopScan(callback) }
        bleScanCallback = null
    }

    private fun renderAddedDevices() {
        addedList.removeAllViews()
        val devices = getAddedDevices()
        if (devices.isEmpty()) {
            addedList.addView(body("No devices added yet."))
            return
        }
        devices.forEach { device ->
            addedList.addView(card(
                title = device.name,
                subtitle = "${device.ip} • ${device.id}",
                actionText = "Remove",
            ) {
                removeDevice(device.id)
            })
        }
    }

    private fun addDevice(device: ShellyCandidate) {
        val all = getAddedDevices().filterNot { it.id == device.id }.toMutableList()
        all.add(device)
        saveAddedDevices(all)
        renderAddedDevices()
        status("Added ${device.name}. Remove it below to test adding it again.")
        showDoneStep(device)
    }

    private fun removeDevice(id: String) {
        saveAddedDevices(getAddedDevices().filterNot { it.id == id })
        renderAddedDevices()
        status("Device removed. You can scan and add it again.")
    }

    private fun getAddedDevices(): List<ShellyCandidate> {
        val raw = getPreferences(MODE_PRIVATE).getStringSet("added_devices", emptySet()) ?: emptySet()
        return raw.mapNotNull {
            val parts = it.split("|", limit = 5)
            if (parts.size < 5) null else ShellyCandidate(parts[0], parts[1], parts[2], parts[3], parts[4] == "1")
        }.sortedBy { it.name }
    }

    private fun saveAddedDevices(devices: List<ShellyCandidate>) {
        val raw = devices.map {
            listOf(it.id, it.name, it.ip, it.source, if (it.switchCapable) "1" else "0").joinToString("|")
        }.toSet()
        getPreferences(MODE_PRIVATE).edit().putStringSet("added_devices", raw).apply()
    }

    private fun localIpv4Prefix(): String? {
        val ip = wifiManager.connectionInfo?.ipAddress ?: return null
        if (ip == 0) return null
        val a = ip and 0xff
        val b = ip shr 8 and 0xff
        val c = ip shr 16 and 0xff
        return "$a.$b.$c"
    }

    private fun acquireMulticast() {
        if (multicastLock?.isHeld == true) return
        multicastLock = wifiManager.createMulticastLock("shelly-tester-mdns").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun disconnectSetupNetwork() {
        setupNetworkCallback?.let { runCatching { connectivityManager.unregisterNetworkCallback(it) } }
        setupNetworkCallback = null
        runCatching { connectivityManager.bindProcessToNetwork(null) }
    }

    private fun openWifiSettings() {
        runCatching { startActivity(Intent(WifiManager.ACTION_PICK_WIFI_NETWORK)) }
            .onFailure { startActivity(Intent(android.provider.Settings.ACTION_WIFI_SETTINGS)) }
    }

    private fun hasWifiPermissions(): Boolean {
        val nearbyOk = Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED
        val locationOk = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return nearbyOk && locationOk
    }

    private fun requestWifiPermissionsIfNeeded() {
        val permissions = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (permissions.isNotEmpty()) {
            requestPermissions(permissions.toTypedArray(), 7)
        }
    }

    private fun hasBlePermissions(): Boolean {
        return Build.VERSION.SDK_INT < 31 ||
            (
                checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                    checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
                )
    }

    private fun requestBlePermissionsIfNeeded() {
        if (Build.VERSION.SDK_INT >= 31) {
            val permissions = mutableListOf<String>()
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.BLUETOOTH_SCAN)
            }
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (permissions.isNotEmpty()) requestPermissions(permissions.toTypedArray(), 8)
        }
    }

    private fun status(text: String) {
        mainHandler.post { statusText.text = text }
    }

    private fun stepScroll(): ScrollView = ScrollView(this).apply {
        setBackgroundColor(Color.rgb(246, 247, 248))
    }

    private fun stepRoot(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(24), dp(26), dp(24), dp(34))
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(
            Color.rgb(255, 255, 255),
            Color.rgb(246, 247, 248),
        ))
    }

    private fun stepTitle(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 30f
        setTextColor(Color.rgb(7, 9, 12))
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(46), 0, dp(10))
    }

    private fun stepBody(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 17f
        setTextColor(Color.rgb(94, 103, 114))
        setTypeface(typeface, Typeface.BOLD)
        setLineSpacing(0f, 1.12f)
        setPadding(0, 0, 0, dp(26))
    }

    private fun title(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 28f
        setTextColor(Color.rgb(16, 19, 24))
        setTypeface(typeface, 1)
        setPadding(0, 0, 0, dp(10))
    }

    private fun section(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 18f
        setTextColor(Color.rgb(16, 19, 24))
        setTypeface(typeface, 1)
        setPadding(0, dp(18), 0, dp(8))
    }

    private fun body(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 15f
        setTextColor(Color.rgb(94, 103, 114))
        setLineSpacing(0f, 1.15f)
        setPadding(0, 0, 0, dp(10))
    }

    private fun input(hint: String, value: String, password: Boolean = false): EditText = EditText(this).apply {
        this.hint = hint
        setText(value)
        textSize = 15f
        setSingleLine(true)
        inputType = if (password) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        } else {
            InputType.TYPE_CLASS_TEXT
        }
        setPadding(dp(12), 0, dp(12), 0)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(48),
        ).apply { setMargins(0, 0, 0, dp(10)) }
    }

    private fun primaryButton(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(Color.WHITE)
        background = roundedDrawable(Color.rgb(255, 90, 31), dp(28), 0)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(56),
        ).apply { setMargins(0, 0, 0, dp(12)) }
        setOnClickListener { onClick() }
    }

    private fun secondaryButton(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        isAllCaps = false
        setTextColor(Color.rgb(64, 71, 80))
        background = roundedDrawable(Color.WHITE, dp(24), Color.rgb(232, 234, 237))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(50),
        ).apply { setMargins(0, dp(4), 0, dp(10)) }
        setOnClickListener { onClick() }
    }

    private fun roundedDrawable(color: Int, radius: Int, strokeColor: Int): GradientDrawable {
        return GradientDrawable().apply {
            setColor(color)
            cornerRadius = radius.toFloat()
            if (strokeColor != 0) setStroke(dp(1), strokeColor)
        }
    }

    private fun card(title: String, subtitle: String, actionText: String, action: () -> Unit): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            setBackgroundColor(Color.rgb(248, 249, 250))
        }
        val textBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        textBox.addView(TextView(this).apply {
            text = title
            textSize = 16f
            setTypeface(typeface, 1)
            setTextColor(Color.rgb(16, 19, 24))
            ellipsize = TextUtils.TruncateAt.END
            maxLines = 1
        })
        textBox.addView(TextView(this).apply {
            text = subtitle
            textSize = 13f
            setTextColor(Color.rgb(94, 103, 114))
        })
        row.addView(textBox)
        row.addView(Button(this).apply {
            text = actionText
            isAllCaps = false
            setOnClickListener { action() }
        })
        row.layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { setMargins(0, 0, 0, dp(10)) }
        return row
    }

    private fun firstNonBlank(vararg values: String?): String {
        return values.firstOrNull { !it.isNullOrBlank() } ?: "Shelly device"
    }

    private fun currentWifiName(): String {
        return runCatching {
            val ssid = wifiManager.connectionInfo?.ssid ?: ""
            ssid.trim('"').takeIf { it.isNotBlank() && it != "<unknown ssid>" } ?: ""
        }.getOrDefault("")
    }

    private fun savedHomeSsid(): String {
        return getPreferences(MODE_PRIVATE).getString("home_wifi_ssid", "") ?: ""
    }

    private fun savedHomePassword(): String {
        return getPreferences(MODE_PRIVATE).getString("home_wifi_password", "") ?: ""
    }

    private fun ScanResult.toWifiNetworkOrNull(): ShellyAccessPoint? {
        val networkName = if (Build.VERSION.SDK_INT >= 33) wifiSsid?.toString()?.trim('"') else SSID
        if (networkName.isNullOrBlank() || networkName == "<unknown ssid>") return null
        return ShellyAccessPoint(networkName, BSSID ?: "", level)
    }

    private fun ScanResult.toShellyAccessPointOrNull(): ShellyAccessPoint? {
        val networkName = if (Build.VERSION.SDK_INT >= 33) wifiSsid?.toString()?.trim('"') else SSID
        if (networkName.isNullOrBlank()) return null
        val compact = networkName.replace("-", "").replace("_", "").lowercase()
        if (!compact.startsWith("shelly")) return null
        return ShellyAccessPoint(networkName, BSSID ?: "", level)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
