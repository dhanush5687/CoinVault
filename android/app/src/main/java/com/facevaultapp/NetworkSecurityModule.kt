package com.facevaultapp

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings
import android.telephony.TelephonyManager
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.InetAddress
import java.net.NetworkInterface
import java.util.concurrent.Executors

class NetworkSecurityModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val executor = Executors.newSingleThreadExecutor()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun getName(): String = "NetworkSecurityModule"

    override fun getConstants(): Map<String, Any> =
        mapOf("isDebugBuild" to BuildConfig.DEBUG)

    private fun emitNetworkChanged() {
        try {
            if (reactApplicationContext.hasActiveReactInstance()) {
                reactApplicationContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("NetworkSecurityChanged", null)
            }
        } catch (_: Exception) {}
    }

    override fun initialize() {
        super.initialize()
        try {
            val cm = reactApplicationContext
                .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    emitNetworkChanged()
                }

                override fun onLost(network: Network) {
                    emitNetworkChanged()
                }

                override fun onCapabilitiesChanged(
                    network: Network,
                    networkCapabilities: NetworkCapabilities
                ) {
                    emitNetworkChanged()
                }

                override fun onLinkPropertiesChanged(
                    network: Network,
                    linkProperties: LinkProperties
                ) {
                    emitNetworkChanged()
                }
            }
            cm.registerDefaultNetworkCallback(callback)
            networkCallback = callback
        } catch (_: Exception) {}
    }

    override fun invalidate() {
        super.invalidate()
        try {
            val cb = networkCallback ?: return
            networkCallback = null
            val cm = reactApplicationContext
                .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            cm.unregisterNetworkCallback(cb)
        } catch (_: Exception) {}
    }

    companion object {
        private val ADBLOCK_DNS_KEYWORDS = listOf(
            "adguard",
            "nextdns",
            "controld",
            "control-d",
            "mullvad",
            "rethinkdns",
            "pihole",
            "pi-hole",
            "blokada",
            "ahadns",
            "libredns",
            "decloudus",
            "alternate-dns",
            "adblock",
            "dnsforge",
            "dnswarden",
            "tiar.app",
            "keweon",
            "bebasid",
            "nixnet"
        )

        private val KNOWN_ADBLOCK_DNS_IPS = setOf(
            "94.140.14.14",
            "94.140.15.15",
            "94.140.14.15",
            "94.140.15.16",
            "2a10:50c0::ad1:ff",
            "2a10:50c0::ad2:ff",
            "176.103.130.130",
            "176.103.130.131"
        )

        private val AD_HOSTS = listOf(
            "googleads.g.doubleclick.net",
            "pagead2.googlesyndication.com"
        )

        private const val CONTROL_HOST = "clients3.google.com"
    }

    private fun isVpnActive(cm: ConnectivityManager): Boolean {
        try {
            val active = cm.activeNetwork
            if (active != null) {
                val caps = cm.getNetworkCapabilities(active)
                if (caps != null && (
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
                            !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                        )
                ) {
                    return true
                }
            }

            @Suppress("DEPRECATION")
            val allNetworks = cm.allNetworks
            for (net in allNetworks) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
                    !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                ) {
                    return true
                }
            }
        } catch (_: Exception) {}

        try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            while (interfaces != null && interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val name = iface.name?.lowercase() ?: continue
                if (name.startsWith("tun") ||
                    name.startsWith("ppp") ||
                    name.startsWith("pptp") ||
                    name.startsWith("l2tp") ||
                    name.startsWith("wg") ||
                    name.startsWith("ipsec")
                ) {
                    return true
                }
            }
        } catch (_: Exception) {}

        return false
    }

    private fun isSinkholeAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress) return true
        val host = addr.hostAddress ?: return false
        return host == "0.0.0.0" || host == "127.0.0.1" || host == "::" || host == "::1"
    }

    private fun canResolveHost(host: String): Boolean {
        return try {
            val addresses = InetAddress.getAllByName(host)
            addresses.isNotEmpty() && addresses.none { isSinkholeAddress(it) }
        } catch (_: Exception) {
            false
        }
    }

    @ReactMethod
    fun checkStatus(promise: Promise) {
        executor.execute {
            try {
                val cm = reactApplicationContext
                    .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                if (cm == null) {
                    promise.resolve(Arguments.createMap().apply {
                        putBoolean("hasInternet", true)
                        putBoolean("vpnActive", false)
                        putBoolean("privateDnsActive", false)
                        putString("privateDnsServer", "")
                        putBoolean("adblockDnsMatch", false)
                        putBoolean("adHostsBlocked", false)
                    })
                    return@execute
                }

                val activeNetwork = cm.activeNetwork
                val caps = if (activeNetwork != null) cm.getNetworkCapabilities(activeNetwork) else null
                val hasInternet = caps != null &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)

                val vpnActive = isVpnActive(cm)

                var privateDnsActive = false
                var privateDnsServer = ""
                var adblockDnsMatch = false

                val linkProps = if (activeNetwork != null) cm.getLinkProperties(activeNetwork) else null
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && linkProps != null) {
                    privateDnsActive = linkProps.isPrivateDnsActive
                    privateDnsServer = linkProps.privateDnsServerName ?: ""
                    val normalizedDns = privateDnsServer.lowercase()
                    if (normalizedDns.isNotEmpty() &&
                        ADBLOCK_DNS_KEYWORDS.any { normalizedDns.contains(it) }
                    ) {
                        adblockDnsMatch = true
                    }
                }

                if (linkProps != null && !adblockDnsMatch) {
                    for (dnsAddr in linkProps.dnsServers) {
                        val ip = dnsAddr.hostAddress ?: continue
                        if (dnsAddr.isLoopbackAddress || KNOWN_ADBLOCK_DNS_IPS.contains(ip)) {
                            adblockDnsMatch = true
                            if (privateDnsServer.isEmpty()) {
                                privateDnsServer = ip
                            }
                            break
                        }
                    }
                }

                var adHostsBlocked = false
                if (hasInternet) {
                    val controlOk = canResolveHost(CONTROL_HOST)
                    if (controlOk) {
                        adHostsBlocked = AD_HOSTS.all { !canResolveHost(it) }
                    }
                }

                val result = Arguments.createMap().apply {
                    putBoolean("hasInternet", hasInternet)
                    putBoolean("vpnActive", vpnActive)
                    putBoolean("privateDnsActive", privateDnsActive)
                    putString("privateDnsServer", privateDnsServer)
                    putBoolean("adblockDnsMatch", adblockDnsMatch)
                    putBoolean("adHostsBlocked", adHostsBlocked)
                }
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("NETWORK_CHECK_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun openNetworkSettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_WIRELESS_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactApplicationContext.startActivity(fallback)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("SETTINGS_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun isPackageInstalled(packageName: String, promise: Promise) {
        try {
            val cleanPkg = packageName.trim()
            if (cleanPkg.isEmpty()) {
                val emptyMap = Arguments.createMap().apply {
                    putBoolean("installed", false)
                    putInt("androidApi", Build.VERSION.SDK_INT)
                    putDouble("firstInstallTime", 0.0)
                    putDouble("lastUpdateTime", 0.0)
                }
                promise.resolve(emptyMap)
                return
            }

            val pm = reactApplicationContext.packageManager
            var installed = false
            var firstInstallTime = 0.0
            var lastUpdateTime = 0.0
            try {
                val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(cleanPkg, PackageManager.PackageInfoFlags.of(0))
                } else {
                    @Suppress("DEPRECATION")
                    pm.getPackageInfo(cleanPkg, 0)
                }
                installed = true
                firstInstallTime = pkgInfo.firstInstallTime.toDouble()
                lastUpdateTime = pkgInfo.lastUpdateTime.toDouble()
            } catch (_: PackageManager.NameNotFoundException) {
                installed = pm.getLaunchIntentForPackage(cleanPkg) != null
            }

            val res = Arguments.createMap().apply {
                putBoolean("installed", installed)
                putInt("androidApi", Build.VERSION.SDK_INT)
                putDouble("firstInstallTime", firstInstallTime)
                putDouble("lastUpdateTime", lastUpdateTime)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            val errMap = Arguments.createMap().apply {
                putBoolean("installed", false)
                putInt("androidApi", Build.VERSION.SDK_INT)
                putDouble("firstInstallTime", 0.0)
                putDouble("lastUpdateTime", 0.0)
            }
            promise.resolve(errMap)
        }
    }

    @ReactMethod
    fun getNetworkTransportInfo(promise: Promise) {
        try {
            val cm = reactApplicationContext
                .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            var transport = "unknown"
            var hasInternet = false

            val active = cm?.activeNetwork
            val caps = if (active != null) cm?.getNetworkCapabilities(active) else null
            if (caps != null) {
                hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                transport = when {
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
                    else -> "other"
                }
            }

            var networkOperator = ""
            var simOperator = ""
            var networkCountryIso = ""
            var mccMnc = ""
            try {
                val tm = reactApplicationContext
                    .getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
                if (tm != null) {
                    networkOperator = tm.networkOperatorName?.trim() ?: ""
                    simOperator = tm.simOperatorName?.trim() ?: ""
                    networkCountryIso = tm.networkCountryIso?.trim() ?: ""
                    mccMnc = tm.networkOperator?.trim() ?: ""
                }
            } catch (_: Exception) {}

            val out = Arguments.createMap().apply {
                putString("transport", transport)
                putBoolean("hasInternet", hasInternet)
                putString("networkOperator", networkOperator)
                putString("simOperator", simOperator)
                putString("networkCountryIso", networkCountryIso)
                putString("mccMnc", mccMnc)
            }
            promise.resolve(out)
        } catch (_: Exception) {
            val out = Arguments.createMap().apply {
                putString("transport", "unknown")
                putBoolean("hasInternet", false)
                putString("networkOperator", "")
                putString("simOperator", "")
                putString("networkCountryIso", "")
                putString("mccMnc", "")
            }
            promise.resolve(out)
        }
    }
}
