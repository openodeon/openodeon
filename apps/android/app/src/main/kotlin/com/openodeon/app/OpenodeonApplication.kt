package com.openodeon.app

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import kotlinx.coroutines.launch
import com.openodeon.app.go.GoController

class OpenodeonApplication : Application() {
    /** Built on first use, so a Robolectric test that never asks for it never opens the store. */
    val container: AppContainer by lazy { AppContainer(this) }

    /** openodeon Go's process in place of [container], which Go never builds. */
    val go: GoController by lazy { GoController(this) }

    override fun onCreate() {
        super.onCreate()
        if (isRobolectric()) return
        if (BuildConfig.GO) {
            startGo()
            return
        }
        val c = container
        com.openodeon.app.ui.installImageLoader(this, c.http)
        // Opens the store off the main thread; the device services start once it is open.
        c.scope.launch { c.model.start() }
        c.watchNetwork()
        // The process, not an Activity: a configuration change is no trip to the background.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                c.insights.foreground()
                c.scope.launch {
                    c.model.onForeground()
                    if (c.model.start()) {
                        c.services.onForeground()
                        c.tickets.onForeground()
                    }
                }
            }

            override fun onStop(owner: LifecycleOwner) {
                c.model.onBackground()
                c.insights.background()
            }
        })
    }

    /** The last link reopened, and the foreground and the network passed on to its session. */
    private fun startGo() {
        val go = go
        com.openodeon.app.ui.installImageLoader(this, go.http)
        go.restore()
        go.watchNetwork()
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = go.onForeground()

            override fun onStop(owner: LifecycleOwner) = go.onBackground()
        })
    }

    private fun isRobolectric() = android.os.Build.FINGERPRINT == "robolectric"
}
