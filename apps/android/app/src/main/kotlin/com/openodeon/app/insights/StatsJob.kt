package com.openodeon.app.insights

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import com.openodeon.app.BuildConfig
import com.openodeon.app.OpenodeonApplication

/**
 * The stats send that follows the app into the background. A job, so the system keeps
 * the process running while it posts, and starts it once there is a network: expedited from
 * Android 12 on, a plain job before or when the expedited quota is spent. The counts stay pending
 * in the store when it is stopped or fails, and go with the next send. openodeon Go has no such
 * job in its manifest.
 */
class StatsJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (BuildConfig.GO) return false
        val c = (application as OpenodeonApplication).container
        work = c.scope.launch {
            try {
                c.services.devices.sendStats()
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return false
    }

    companion object {
        private const val JOB_ID = 590

        /** Asks the system to run the send; a pending one is replaced. */
        fun schedule(context: Context, log: (String) -> Unit = {}) {
            val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
            fun info(expedited: Boolean) = JobInfo.Builder(JOB_ID, ComponentName(context, StatsJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .apply { if (expedited && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setExpedited(true) }
                .build()
            val result = runCatching { scheduler.schedule(info(expedited = true)) }.getOrDefault(JobScheduler.RESULT_FAILURE)
            if (result == JobScheduler.RESULT_SUCCESS) return
            val plain = runCatching { scheduler.schedule(info(expedited = false)) }.getOrDefault(JobScheduler.RESULT_FAILURE)
            if (plain != JobScheduler.RESULT_SUCCESS) log("insights: stats job not scheduled")
        }
    }
}
