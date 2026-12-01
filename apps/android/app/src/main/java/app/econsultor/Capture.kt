package app.econsultor

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.service.notification.NotificationListenerService
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Captura de pagos: lee los avisos de las apps de banco o cartera que la persona marca y los manda a SU servidor
 * (el servidor es quien los interpreta). Solo viajan avisos de las apps elegidas y que contienen una cifra.
 * Si no hay conexión, quedan en una cola del teléfono y se reintentan al llegar otro aviso, al abrir la app o al reiniciar.
 */
object Capture {
    /** Apps de bancos y pagos habituales: se ofrecen ya marcadas si están instaladas. */
    val KNOWN = linkedMapOf(
        "com.google.android.apps.walletnfcrel" to "Google Wallet",
        "com.samsung.android.spay" to "Samsung Wallet",
        "de.number26.android" to "N26",
        "com.paypal.android.p2pmobile" to "PayPal",
        "com.revolut.revolut" to "Revolut",
        "com.transferwise.android" to "Wise",
        "com.bunq.android" to "bunq",
        "com.dkb.banking" to "DKB",
        "de.dkb.portalapp" to "DKB",
        "com.starfinanz.smob.android.sfinanzstatus" to "Sparkasse",
        "de.ing.banking" to "ING",
        "com.ing.mobile" to "ING",
        "de.commerzbanking.mobil" to "Commerzbank",
        "de.postbank.finanzassistent" to "Postbank",
        "com.db.pbc.mibanco" to "Deutsche Bank",
        "de.santander.presentation" to "Santander",
        "es.bancosantander.apps" to "Santander",
        "com.bbva.bbvacontigo" to "BBVA",
        "com.bbva.nxt_spain" to "BBVA",
        "es.lacaixa.mobile.imaginBank" to "imagin",
        "es.caixabank.caixabanknow" to "CaixaBank",
        "com.intesasanpaolo.inbank" to "Intesa Sanpaolo",
        "it.nogood.container" to "Hype",
        "com.unicredit" to "UniCredit",
        "it.bnl.apps.banking" to "BNL",
        "it.nexi.nexipay" to "Nexi Pay",
        "com.satispay.customer" to "Satispay",
        "com.mooneyapp.android" to "Mooney",
        "com.mediolanum.android.fullbanca" to "Banca Mediolanum",
        "com.n26" to "N26",
    )

    private const val FILE = "econsultor_capture"
    private const val JOB_ID = 4711
    private const val TEST_CHANNEL = "prueba_captura"
    private val lock = Any()
    private val io = Executors.newSingleThreadExecutor()
    private fun sp(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private fun token(c: Context): String = sp(c).getString("token", "") ?: ""

    /** Hay token y el servidor no lo ha rechazado. */
    fun configured(c: Context): Boolean = token(c).startsWith("ecp_") && !sp(c).getBoolean("authFailed", false)

    /** Dirección donde está la web que creó el token: es la que lo reconoce. */
    private fun base(c: Context): String = (sp(c).getString("base", null) ?: Prefs.serverUrl(c)).trimEnd('/')

    fun setup(c: Context, baseUrl: String, tokenValue: String) {
        val e = sp(c).edit().putString("token", tokenValue).putBoolean("authFailed", false)
        if (Regex("^https://[^\\s]{3,200}$").matches(baseUrl.trim())) e.putString("base", baseUrl.trim().trimEnd('/'))
        e.apply()
        flush(c)
    }

    fun disable(c: Context) {
        synchronized(lock) { sp(c).edit().remove("token").remove("queue").remove("authFailed").apply() }
    }

    private fun installedKnown(c: Context): Set<String> =
        KNOWN.keys.filter { installed(c, it) }.toSet()

    private fun installed(c: Context, pkg: String): Boolean = try {
        c.packageManager.getPackageInfo(pkg, 0); true
    } catch (_: PackageManager.NameNotFoundException) { false }

    /** Mientras la persona no toque la lista, se leen todas las apps de banco conocidas que haya instaladas (también las que se instalen después). */
    fun selected(c: Context): Set<String> =
        if (sp(c).getBoolean("appsUser", false)) sp(c).getStringSet("apps", emptySet()) ?: emptySet()
        else installedKnown(c) + (sp(c).getStringSet("apps", emptySet()) ?: emptySet())

    fun setApps(c: Context, pkgs: List<String>) =
        sp(c).edit().putStringSet("apps", pkgs.filter { it.length in 3..200 }.toSet()).putBoolean("appsUser", true).apply()

    /** Apps de bancos instaladas, más otras que han mandado avisos con importes (para que la persona decida). */
    fun apps(c: Context): String {
        val on = selected(c)
        val out = JSONArray()
        val seen = HashSet<String>()
        for ((pkg, label) in KNOWN) if (installed(c, pkg) && seen.add(pkg)) out.put(entry(pkg, label, on.contains(pkg), true))
        val others = JSONObject(sp(c).getString("seen", "{}") ?: "{}")
        for (pkg in others.keys()) if (seen.add(pkg)) out.put(entry(pkg, others.optString(pkg, pkg), on.contains(pkg), false))
        // Apps elegidas que ya no aparecen en ninguna lista siguen visibles para poder desmarcarlas.
        for (pkg in on) if (seen.add(pkg)) out.put(entry(pkg, KNOWN[pkg] ?: pkg, true, KNOWN.containsKey(pkg)))
        return out.toString()
    }

    private fun entry(pkg: String, label: String, on: Boolean, known: Boolean) =
        JSONObject().put("pkg", pkg).put("label", label).put("on", on).put("known", known)

    /** Recuerda una app que mandó un aviso con cifras y no está elegida, para ofrecerla en la lista. */
    fun noteSeen(c: Context, pkg: String, label: String) {
        synchronized(lock) {
            val seen = JSONObject(sp(c).getString("seen", "{}") ?: "{}")
            if (seen.has(pkg) || seen.length() >= 25) return
            seen.put(pkg, label.take(40).ifBlank { pkg })
            sp(c).edit().putString("seen", seen.toString()).apply()
        }
    }

    /** Android entregó un aviso de cualquier app (no se guarda nada de él): prueba de que el servicio recibe. */
    fun noteHeard(c: Context) {
        val p = sp(c)
        p.edit().putInt("heard", p.getInt("heard", 0) + 1).putLong("heardAt", System.currentTimeMillis()).apply()
    }

    fun noteConnected(c: Context, on: Boolean) {
        sp(c).edit().putBoolean("connected", on).putLong("connectedAt", System.currentTimeMillis()).apply()
    }

    /** Último aviso de una app de banco que Android nos entregó y qué se hizo con él (sin guardar su texto). */
    fun noteEvent(c: Context, pkg: String, outcome: String) {
        val label = if (pkg == c.packageName) "EConsultor" else KNOWN[pkg] ?: pkg
        sp(c).edit().putString("last", JSONObject().put("pkg", pkg).put("label", label).put("at", System.currentTimeMillis()).put("outcome", outcome).toString()).apply()
    }

    private fun noteSend(c: Context, result: String, status: String = "") {
        sp(c).edit().putString("lastSend", result).putString("lastStatus", status).putLong("lastSendAt", System.currentTimeMillis()).apply()
    }

    /** Si el permiso está dado pero Android no tiene el servicio conectado, le pide que lo vuelva a enlazar. */
    fun rebind(c: Context) {
        try {
            if (NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.packageName)) {
                NotificationListenerService.requestRebind(ComponentName(c, NotificationCaptureService::class.java))
            }
        } catch (_: Exception) { /* sin permiso o servicio no disponible */ }
    }

    private fun batteryFree(c: Context): Boolean = try {
        c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)
    } catch (_: Exception) { false }

    fun status(c: Context): String {
        val p = sp(c)
        val access = NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.packageName)
        val last = try { JSONObject(p.getString("last", "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
        return JSONObject()
            .put("access", access).put("configured", configured(c)).put("authFailed", p.getBoolean("authFailed", false))
            .put("tokenHint", token(c).takeLast(4)).put("base", base(c))
            .put("queued", queue(c).length()).put("sent", p.getInt("sent", 0))
            .put("connected", p.getBoolean("connected", false)).put("connectedAt", p.getLong("connectedAt", 0L))
            .put("heard", p.getInt("heard", 0)).put("heardAt", p.getLong("heardAt", 0L))
            .put("apps", selected(c).size).put("battery", batteryFree(c)).put("sdk", Build.VERSION.SDK_INT)
            .put("last", last).put("lastSend", p.getString("lastSend", "") ?: "").put("lastStatus", p.getString("lastStatus", "") ?: "")
            .put("lastSendAt", p.getLong("lastSendAt", 0L))
            .toString()
    }

    private fun queue(c: Context): JSONArray = try { JSONArray(sp(c).getString("queue", "[]")) } catch (_: Exception) { JSONArray() }

    fun enqueue(c: Context, item: JSONObject) {
        synchronized(lock) {
            val q = queue(c)
            // Un aviso con el mismo id ya está esperando: no se repite.
            for (i in 0 until q.length()) if (q.getJSONObject(i).optString("id") == item.optString("id")) return
            q.put(item)
            // Como mucho 50 pendientes de envío: los más antiguos se descartan.
            val keep = JSONArray()
            for (i in maxOf(0, q.length() - 50) until q.length()) keep.put(q.get(i))
            sp(c).edit().putString("queue", keep.toString()).apply()
        }
    }

    /**
     * Manda lo que haya en cola. Se para en el primer fallo de red o de servidor y programa un reintento del sistema
     * (con red, sin depender de que llegue otro aviso). [done] recibe true si aún quedan avisos por enviar.
     */
    fun flush(c: Context, done: ((Boolean) -> Unit)? = null) {
        val app = c.applicationContext
        if (!configured(app)) { done?.invoke(false); return }
        io.execute {
            var left = false
            while (true) {
                val item = synchronized(lock) { queue(app).optJSONObject(0) } ?: break
                val r = send(app, item)
                if (r == Sent.OK || r == Sent.DROP) {
                    synchronized(lock) {
                        val q = queue(app)
                        val rest = JSONArray()
                        for (i in 1 until q.length()) rest.put(q.get(i))
                        sp(app).edit().putString("queue", rest.toString()).putInt("sent", sp(app).getInt("sent", 0) + 1).apply()
                    }
                } else {
                    // AUTH: el token ya no vale (la persona espera a vincular otro; la cola se conserva). RETRY: red o servidor.
                    left = r == Sent.RETRY
                    break
                }
            }
            if (left) scheduleRetry(app)
            done?.invoke(left)
        }
    }

    private fun scheduleRetry(c: Context) {
        try {
            val job = JobInfo.Builder(JOB_ID, ComponentName(c, CaptureJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setMinimumLatency(30_000L)
                .setPersisted(true)
                .build()
            c.getSystemService(JobScheduler::class.java).schedule(job)
        } catch (_: Exception) { /* sin planificador: se reintenta con el siguiente aviso o al abrir la app */ }
    }

    fun hasQueue(c: Context): Boolean = queue(c).length() > 0

    private enum class Sent { OK, DROP, AUTH, RETRY }

    private fun send(c: Context, item: JSONObject): Sent {
        return try {
            val conn = URL(base(c) + "/api/capture/in").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            conn.doOutput = true
            conn.setRequestProperty("content-type", "application/json")
            conn.setRequestProperty("authorization", "Bearer " + token(c))
            conn.outputStream.use { it.write(item.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            // El servidor contesta {ok, status}: «added», «pending», «ignored» (no entendió el aviso), «duplicate»…
            val status = try {
                if (code in 200..299) JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optString("status") else ""
            } catch (_: Exception) { "" }
            conn.disconnect()
            noteSend(c, code.toString(), status)
            when {
                code in 200..299 -> Sent.OK
                code == 401 -> { sp(c).edit().putBoolean("authFailed", true).apply(); Sent.AUTH }
                code == 400 || code == 413 -> Sent.DROP // el servidor lo rechaza por su forma: reintentar no lo arregla
                else -> Sent.RETRY // 404/429, 5xx, proxy…
            }
        } catch (_: Exception) {
            noteSend(c, "net")
            Sent.RETRY
        }
    }

    /** Manda un aviso de prueba directo al servidor (sin pasar por Android): comprueba teléfono → servidor. */
    fun sendTest(c: Context) {
        val item = JSONObject().put("source", "notification").put("app", c.packageName).put("title", "Café de prueba").put("text", "Has pagado 3,50 € en Café de prueba")
            .put("test", true).put("id", "t${System.currentTimeMillis()}")
        enqueue(c, item)
        flush(c)
    }

    /**
     * Publica una notificación de prueba de la propia app: el servicio de lectura la recibe como una de banco.
     * Comprueba permiso de Android → servicio → cola → servidor. Devuelve false si Android no deja publicarla.
     */
    fun selfTest(c: Context): Boolean {
        return try {
            if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return false
            if (Build.VERSION.SDK_INT >= 26) {
                c.getSystemService(NotificationManager::class.java)
                    .createNotificationChannel(NotificationChannel(TEST_CHANNEL, "Prueba de captura", NotificationManager.IMPORTANCE_LOW))
            }
            val extras = android.os.Bundle().apply { putBoolean("ec_test", true) }
            val n = NotificationCompat.Builder(c, TEST_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_bell)
                .setContentTitle("Café de prueba")
                .setContentText("Has pagado 3,50 € en Café de prueba")
                .setAutoCancel(true)
                .setTimeoutAfter(20_000L)
                .addExtras(extras)
                .build()
            NotificationManagerCompat.from(c).notify(4712, n)
            true
        } catch (_: SecurityException) { false } catch (_: Exception) { false }
    }
}
