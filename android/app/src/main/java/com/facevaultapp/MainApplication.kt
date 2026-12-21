package com.facevaultapp

import com.hotupdater.HotUpdater

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList = PackageList(this).packages.apply {
        add(VoicePackage())
        add(NetworkSecurityPackage())
      },
      jsBundleFilePath = if (BuildConfig.DEBUG) {
        null
      } else {
        HotUpdater.getJSBundleFile(applicationContext)
      }
    )
  }

  override fun onCreate() {
    super.onCreate()
    createChatNotificationChannel()
    loadReactNative(this)
  }

  private fun createChatNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        "chat_messages",
        "Chat & Support Messages",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Notifications for messages between Admin and Users"
        enableVibration(true)
      }
      val manager = getSystemService(NotificationManager::class.java)
      manager?.createNotificationChannel(channel)
    }
  }
}
