package pe.kuota.app

import android.content.Intent
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * Exportación y compartición nativa de archivos (CSV de ventas/liquidaciones, HTML de boletas)
 * mediante FileProvider + hoja de compartir de Android (evita descargas rotas en WebView).
 */
@CapacitorPlugin(name = "KuotaFiles")
class KuotaFilesPlugin : Plugin() {

    @PluginMethod
    fun shareTextFile(call: PluginCall) {
        val rawName = call.getString("filename") ?: "kuota-export.txt"
        val content = call.getString("content")
        val mimeType = call.getString("mimeType") ?: "text/plain"
        val title = call.getString("title") ?: "Compartir archivo"

        if (content == null) {
            call.reject("Falta el contenido del archivo.", "INVALID_INPUT")
            return
        }

        val safeName = rawName.replace(Regex("""[^A-Za-z0-9._-]"""), "_").take(80).ifBlank { "kuota-export.txt" }

        try {
            val exportDir = File(context.cacheDir, "exports").apply { mkdirs() }
            val file = File(exportDir, safeName)
            file.writeText(content, Charsets.UTF_8)

            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, safeName)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(shareIntent, title).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(chooser)
            call.resolve(JSObject().put("shared", true).put("filename", safeName))
        } catch (e: Exception) {
            call.reject("No pudimos compartir el archivo.", "SHARE_FAILED", e)
        }
    }
}
