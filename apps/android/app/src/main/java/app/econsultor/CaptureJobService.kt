package app.econsultor

import android.app.job.JobParameters
import android.app.job.JobService

/** Reintento del sistema: cuando hay red otra vez, vacía la cola de avisos que no pudieron enviarse. */
class CaptureJobService : JobService() {
    override fun onStartJob(params: JobParameters?): Boolean {
        if (!Capture.configured(this) || !Capture.hasQueue(this)) return false
        Capture.flush(this) { left -> jobFinished(params, left) }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean = true
}
