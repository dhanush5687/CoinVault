package com.facevaultapp

import com.hotupdater.HotUpdater

import android.app.Activity
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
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
    registerAppAudioLifecycleObserver()
    loadReactNative(this)
  }

  private fun setAdMobMutedSafe(muted: Boolean) {
    try {
      val cls = Class.forName("com.google.android.gms.ads.MobileAds")
      val method = cls.getMethod("setAppMuted", Boolean::class.javaPrimitiveType)
      method.invoke(null, muted)
    } catch (_: Exception) {}
  }

  private fun registerAppAudioLifecycleObserver() {
    try {
      var startedActivities = 0
      registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
          startedActivities += 1
          if (startedActivities == 1) {
            setAdMobMutedSafe(false)
          }
        }

        override fun onActivityStopped(activity: Activity) {
          startedActivities = (startedActivities - 1).coerceAtLeast(0)
          if (startedActivities == 0) {
            // Entire app (MainActivity + any AdActivity) moved to background or closed
            setAdMobMutedSafe(true)
          }
        }

        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {
          if (activity is MainActivity && startedActivities == 0) {
            setAdMobMutedSafe(true)
          }
        }
      })
    } catch (_: Exception) {}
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
