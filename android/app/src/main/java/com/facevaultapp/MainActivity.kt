package com.facevaultapp

import android.app.Activity
import android.os.Bundle
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability

class MainActivity : ReactActivity() {

  private lateinit var appUpdateManager: AppUpdateManager
  private lateinit var updateLauncher: ActivityResultLauncher<IntentSenderRequest>

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
    updateLauncher = registerForActivityResult(
      ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
      if (result.resultCode != Activity.RESULT_OK) {
        // User declined mandatory Play Store update; JS ForceUpdateModal also enforces update
        finish()
      }
    }
    try {
      appUpdateManager = AppUpdateManagerFactory.create(this)
      checkImmediatePlayUpdate(resumeOnly = false)
    } catch (_: Exception) {
      // Fallback to JS ForceUpdateModal if Play Store in-app update service is unavailable
    }
  }

  override fun onResume() {
    super.onResume()
    checkImmediatePlayUpdate(resumeOnly = true)
  }

  private fun checkImmediatePlayUpdate(resumeOnly: Boolean) {
    if (!::appUpdateManager.isInitialized) return
    try {
      appUpdateManager.appUpdateInfo.addOnSuccessListener { appUpdateInfo ->
        val availability = appUpdateInfo.updateAvailability()
        val isImmediateAllowed = appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)
        val shouldStart = if (resumeOnly) {
          availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
        } else {
          (availability == UpdateAvailability.UPDATE_AVAILABLE ||
            availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) &&
            isImmediateAllowed
        }
        if (shouldStart && isImmediateAllowed) {
          try {
            appUpdateManager.startUpdateFlowForResult(
              appUpdateInfo,
              updateLauncher,
              AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build()
            )
          } catch (_: Exception) {}
        }
      }
    } catch (_: Exception) {}
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "FaceVaultApp"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
