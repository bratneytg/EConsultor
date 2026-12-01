package app.econsultor

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.time.Instant

/** Lee los avisos de las apps de banco o cartera elegidas y los pasa a [Capture]. Solo actúa si la persona dio el permiso. */
class NotificationCaptureService : NotificationListenerService() {
    /** Una cifra con aspecto de dinero: sirve para ofrecer apps nuevas en la lista (las elegidas pasan con cualquier cifra). */
    private val amountHint = Regex("""[€${'$'}£]|\b(eur|euro|euros|usd|gbp|chf)\b|\d[.,]\d{2}""", RegexOption.IGNORE_CASE)
    private val anyDigit = Regex("""\d""")

    override fun onListenerConnected() {
        Capture.noteConnected(this, true)
        // Cada vez que Android conecta el servicio (arranque, permiso recién dado) se vacía la cola pendiente.
        if (Capture.configured(this)) Capture.flush(this)
    }

    override fun onListenerDisconnected() {
        Capture.noteConnected(this, false)
        // Android desconecta el servicio al ahorrar batería o actualizar la app: se le pide que lo enlace otra vez.
        Capture.rebind(this)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        val notif = n.notification ?: return
        val extras = notif.extras ?: return
        val pkg = n.packageName
        // Los avisos de la propia app no se leen, salvo el de «Probar» (lleva una marca).
        val test = pkg == packageName && extras.getBoolean("ec_test", false)
        if (pkg == packageName && !test) return
        // Prueba de que Android nos entrega avisos (no se guarda nada de ellos).
        Capture.noteHeard(this)
        if (!Capture.configured(this)) {
            if (test) Capture.noteEvent(this, pkg, "not_configured")
            return
        }
        val chosen = test || Capture.selected(this).contains(pkg)
        // Reproductores, descargas, llamadas… y los resúmenes de grupo no son pagos.
        if (!test && notif.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_GROUP_SUMMARY) != 0) {
            if (chosen) Capture.noteEvent(this, pkg, "filtered")
            return
        }
        val title = (extras.getCharSequence(Notification.EXTRA_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE_BIG))?.toString().orEmpty()
        val big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf { it.isNotBlank() }
        var text = (big ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()).orEmpty()
        // Algunas apps ponen el contenido en líneas (InboxStyle) o en mensajes (MessagingStyle), no en el texto.
        if (text.isBlank()) text = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.joinToString(" ") { it.toString() }.orEmpty()
        if (text.isBlank()) {
            @Suppress("DEPRECATION")
            text = extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.mapNotNull { (it as? android.os.Bundle)?.getCharSequence("text")?.toString() }?.joinToString(" ").orEmpty()
        }
        if (text.isBlank()) text = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty()
        val all = "$title $text"

        if (!chosen) {
            // No se lee ni se envía nada de apps no elegidas; solo se recuerda su nombre para ofrecerla en la lista.
            if (amountHint.containsMatchIn(all)) {
                if (Capture.KNOWN.containsKey(pkg)) Capture.noteEvent(this, pkg, "not_selected")
                Capture.noteSeen(this, pkg, appLabel(pkg) ?: extras.getString("android.substName") ?: pkg)
            }
            return
        }
        // En una app elegida basta una cifra: muchos bancos ponen el importe solo en el título. El servidor decide si es un pago.
        if (all.isBlank() || !anyDigit.containsMatchIn(all)) {
            Capture.noteEvent(this, pkg, "no_amount")
            return
        }
        val item = JSONObject()
            .put("source", "notification")
            .put("app", pkg)
            .put("title", title.take(200))
            .put("text", text.take(1000))
            .put("at", Instant.ofEpochMilli(n.postTime).toString())
            // Mismo aviso reenviado (cola, reconexión): el servidor no lo duplica.
            .put("id", "a${pkg.hashCode()}-${n.postTime}-${all.hashCode()}")
        if (test) item.put("test", true)
        Capture.enqueue(this, item)
        Capture.noteEvent(this, pkg, "queued")
        Capture.flush(this)
    }

    private fun appLabel(pkg: String): String? = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString().takeIf { it.isNotBlank() }
    } catch (_: PackageManager.NameNotFoundException) { null } catch (_: Exception) { null }
}
