package com.example

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.lifecycleScope
import com.example.ai.GeminiStoryBridge
import com.example.ai.configureAppCheck
import com.example.media.VideoContainerNormalizer
import com.example.social.SocialUploadManager
import com.example.ui.theme.KisahLayarTheme
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

private const val TAG = "MainActivity"

class MainActivity : ComponentActivity() {

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var activeWebView: WebView? = null
    private var canHandleWebBack by mutableStateOf(false)
    private lateinit var aiBridge: GeminiStoryBridge
    private lateinit var socialUploadManager: SocialUploadManager
    private val fileIoExecutor = Executors.newSingleThreadExecutor()
    private val activeTransfers = ConcurrentHashMap<String, TransferSession>()

    private data class TransferSession(
        val file: File,
        val output: BufferedOutputStream,
    )

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            val callback = filePathCallback
            filePathCallback = null
            if (uris.isEmpty()) {
                callback?.onReceiveValue(null)
            } else {
                callback?.onReceiveValue(uris.toTypedArray())
            }
        }

    private val audioPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val req = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (req != null) {
                if (granted) {
                    req.grant(req.resources)
                } else {
                    req.deny()
                }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureAppCheck(this, intent)

        aiBridge = GeminiStoryBridge(this)
        socialUploadManager = SocialUploadManager(this)
        socialUploadManager.handleOAuthRedirectUri(intent?.data)
        enableEdgeToEdge()
        setContent {
            KisahLayarTheme {
                KisahLayarWebStudio()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (::socialUploadManager.isInitialized) {
            socialUploadManager.handleOAuthRedirectUri(intent.data)
        }
    }

    override fun onDestroy() {
        fileIoExecutor.execute {
            activeTransfers.values.forEach { session ->
                runCatching { session.output.close() }
                runCatching { session.file.delete() }
            }
            activeTransfers.clear()
        }
        fileIoExecutor.shutdown()
        aiBridge.shutdown()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Composable
    private fun KisahLayarWebStudio() {
        var webViewRef by remember { mutableStateOf<WebView?>(null) }
        val lifecycleOwner = LocalLifecycleOwner.current

        BackHandler(enabled = canHandleWebBack || webViewRef?.canGoBack() == true) {
            if (canHandleWebBack) {
                webViewRef?.evaluateJavascript(
                    "window.__kisahHandleAndroidBack && window.__kisahHandleAndroidBack();",
                    null,
                )
            } else if (webViewRef?.canGoBack() == true) {
                webViewRef?.goBack()
            }
        }

        DisposableEffect(lifecycleOwner, webViewRef) {
            val webView = webViewRef
            if (webView == null) {
                onDispose { }
            } else {
                val observer = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_RESUME -> webView.onResume()
                        Lifecycle.Event.ON_PAUSE -> webView.onPause()
                        else -> Unit
                    }
                }
                lifecycleOwner.lifecycle.addObserver(observer)
                onDispose {
                    lifecycleOwner.lifecycle.removeObserver(observer)
                }
            }
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF070C0A))
                .windowInsetsPadding(WindowInsets.safeDrawing),
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { context ->
                    WebView(context).apply {
                        webViewRef = this
                        activeWebView = this
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.databaseEnabled = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.allowFileAccess = false
                        settings.allowContentAccess = true
                        settings.useWideViewPort = true
                        settings.loadWithOverviewMode = true
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

                        addJavascriptInterface(AndroidStudioBridge(), "AndroidBridge")

                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(
                                view: WebView?,
                                request: WebResourceRequest?,
                            ): Boolean {
                                val url = request?.url ?: return false
                                val host = url.host.orEmpty()
                                val scheme = url.scheme.orEmpty().lowercase()
                                if (host == APP_HOST) return false
                                if (scheme == "http" || scheme == "https") {
                                    runCatching {
                                        val intent = Intent(Intent.ACTION_VIEW, url).apply {
                                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        }
                                        startActivity(intent)
                                    }
                                    return true
                                }
                                return false
                            }

                            override fun shouldInterceptRequest(
                                view: WebView?,
                                request: WebResourceRequest?,
                            ): WebResourceResponse? {
                                val url = request?.url ?: return null
                                if (url.host != APP_HOST) return null

                                val rawPath = url.path?.trimStart('/') ?: ""
                                val assetPath = if (rawPath.isEmpty()) "www/index.html" else "www/$rawPath"

                                return try {
                                    val stream = assets.open(assetPath)
                                    val mime = resolveMimeType(assetPath)
                                    WebResourceResponse(mime, "UTF-8", stream)
                                } catch (_: Exception) {
                                    if (!rawPath.contains('.')) {
                                        try {
                                            val fallback = assets.open("www/index.html")
                                            WebResourceResponse("text/html", "UTF-8", fallback)
                                        } catch (_: Exception) {
                                            WebResourceResponse(
                                                "text/plain",
                                                "UTF-8",
                                                404,
                                                "Not Found",
                                                emptyMap(),
                                                ByteArrayInputStream(ByteArray(0)),
                                            )
                                        }
                                    } else {
                                        null
                                    }
                                }
                            }
                        }

                        webChromeClient = object : WebChromeClient() {
                            override fun onShowFileChooser(
                                webView: WebView?,
                                callback: ValueCallback<Array<Uri>>?,
                                fileChooserParams: FileChooserParams?,
                            ): Boolean {
                                filePathCallback?.onReceiveValue(null)
                                filePathCallback = callback
                                val acceptTypes = normalizeMimeTypes(fileChooserParams?.acceptTypes)
                                try {
                                    fileChooserLauncher.launch(acceptTypes)
                                } catch (_: Exception) {
                                    filePathCallback = null
                                    callback?.onReceiveValue(null)
                                    return false
                                }
                                return true
                            }

                            override fun onPermissionRequest(request: PermissionRequest?) {
                                if (request == null) return
                                val needsAudio =
                                    request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                                if (!needsAudio) {
                                    request.deny()
                                    return
                                }
                                val hasMic = ContextCompat.checkSelfPermission(
                                    this@MainActivity,
                                    Manifest.permission.RECORD_AUDIO,
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasMic) {
                                    request.grant(request.resources)
                                } else {
                                    pendingWebPermissionRequest?.deny()
                                    pendingWebPermissionRequest = request
                                    audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                }
                            }
                        }

                        loadUrl("https://$APP_HOST/index.html")
                    }
                },
            )
        }
    }

    private fun dispatchJsCallback(callbackId: String, payload: JSONObject) {
        val encodedId = JSONObject.quote(callbackId)
        val encodedPayload = JSONObject.quote(payload.toString())
        val script = "window.__kisahBridgeResolve && window.__kisahBridgeResolve($encodedId, $encodedPayload);"
        runOnUiThread {
            activeWebView?.evaluateJavascript(script, null)
        }
    }

    private fun dispatchUploadProgress(transferId: String, percent: Int, label: String) {
        val encodedId = JSONObject.quote(transferId)
        val encodedLabel = JSONObject.quote(label)
        val script = "window.__kisahUploadProgress && window.__kisahUploadProgress($encodedId, $percent, $encodedLabel);"
        runOnUiThread {
            activeWebView?.evaluateJavascript(script, null)
        }
    }

    private fun normalizeMimeTypes(rawAcceptTypes: Array<String>?): Array<String> {
        if (rawAcceptTypes == null || rawAcceptTypes.isEmpty()) return arrayOf("*/*")
        val normalized = rawAcceptTypes
            .flatMap { it.split(',') }
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .mapNotNull { token ->
                when {
                    token.contains('/') -> token
                    token.equals(".json", ignoreCase = true) -> "application/json"
                    token.equals(".png", ignoreCase = true) -> "image/png"
                    token.equals(".jpg", ignoreCase = true) || token.equals(".jpeg", ignoreCase = true) -> "image/jpeg"
                    token.equals(".webp", ignoreCase = true) -> "image/webp"
                    token.equals(".mp3", ignoreCase = true) -> "audio/mpeg"
                    token.equals(".wav", ignoreCase = true) -> "audio/wav"
                    token.equals(".m4a", ignoreCase = true) -> "audio/mp4"
                    else -> null
                }
            }
            .distinct()
            .toTypedArray()
        return if (normalized.isEmpty()) arrayOf("*/*") else normalized
    }

    private fun decodeCleanBase64(rawInput: String): ByteArray {
        val afterPrefix = if (";base64," in rawInput) {
            rawInput.substringAfter(";base64,")
        } else {
            rawInput
        }
        val compact = afterPrefix.filterNot { it.isWhitespace() }
        return Base64.decode(compact, Base64.DEFAULT)
    }

    private fun normalizeTransferMimeType(rawMime: String, fileName: String): String {
        val base = rawMime.substringBefore(';').trim().lowercase()
        if (base.isNotEmpty() && '/' in base) return base
        val lower = fileName.lowercase()
        return when {
            lower.endsWith(".mp4") -> "video/mp4"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".gif") -> "image/gif"
            lower.endsWith(".wav") -> "audio/wav"
            lower.endsWith(".mp3") -> "audio/mpeg"
            lower.endsWith(".json") -> "application/json"
            else -> "application/octet-stream"
        }
    }

    private fun writeFileToDownloads(sourceFile: File, fileName: String, mimeType: String): String {
        val rawSafeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val rawCleanMime = normalizeTransferMimeType(mimeType, rawSafeName)
        val normalized = if (rawCleanMime.startsWith("video/")) {
            VideoContainerNormalizer.normalizeVideoFile(
                inputFile = sourceFile,
                cacheDir = cacheDir,
                fileName = rawSafeName,
                mimeType = rawCleanMime,
            )
        } else {
            null
        }
        val fileToSave = normalized?.file ?: sourceFile
        val safeName = (normalized?.fileName ?: rawSafeName).replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val cleanMime = normalized?.mimeType ?: rawCleanMime
        val durationMs = normalized?.durationMs ?: 0L

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, cleanMime)
                    put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        "${Environment.DIRECTORY_DOWNLOADS}/KisahLayar",
                    )
                    put(MediaStore.Downloads.IS_PENDING, 1)
                    if (cleanMime.startsWith("video/") && durationMs > 0L) {
                        put(MediaStore.MediaColumns.DURATION, durationMs)
                    }
                }
                val uri = contentResolver.insert(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    values,
                ) ?: throw IllegalStateException("Gagal membuat file di folder Downloads")
                try {
                    contentResolver.openOutputStream(uri)?.use { out ->
                        FileInputStream(fileToSave).use { input ->
                            input.copyTo(out, bufferSize = 65_536)
                        }
                        out.flush()
                    } ?: throw IllegalStateException("Gagal membuka stream folder Downloads")
                    val publishValues = ContentValues().apply {
                        put(MediaStore.Downloads.IS_PENDING, 0)
                        if (cleanMime.startsWith("video/") && durationMs > 0L) {
                            put(MediaStore.MediaColumns.DURATION, durationMs)
                        }
                    }
                    contentResolver.update(uri, publishValues, null, null)
                } catch (err: Exception) {
                    runCatching { contentResolver.delete(uri, null, null) }
                    throw err
                }
            } else {
                @Suppress("DEPRECATION")
                val dir = File(
                    Environment.getExternalStoragePublicDirectory(
                        Environment.DIRECTORY_DOWNLOADS,
                    ),
                    "KisahLayar",
                )
                if (!dir.exists()) dir.mkdirs()
                val destFile = File(dir, safeName)
                FileOutputStream(destFile).use { out ->
                    FileInputStream(fileToSave).use { input ->
                        input.copyTo(out, bufferSize = 65_536)
                    }
                    out.flush()
                }
                MediaScannerConnection.scanFile(
                    this@MainActivity,
                    arrayOf(destFile.absolutePath),
                    arrayOf(cleanMime),
                    null,
                )
            }
            return safeName
        } finally {
            if (normalized?.createdTempFile == true) {
                runCatching { normalized.file.delete() }
            }
        }
    }

    private fun launchShareChooserForFile(shareFile: File, safeName: String, mimeType: String) {
        val cleanMime = normalizeTransferMimeType(mimeType, safeName)
        val contentUri = FileProvider.getUriForFile(
            this@MainActivity,
            "${packageName}.fileprovider",
            shareFile,
        )
        runOnUiThread {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = cleanMime
                putExtra(Intent.EXTRA_STREAM, contentUri)
                putExtra(Intent.EXTRA_SUBJECT, safeName)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(intent, "Bagikan Video KisahLayar"))
        }
    }

    private inner class AndroidStudioBridge {

        @JavascriptInterface
        fun setCanNavigateBack(canBack: Boolean) {
            runOnUiThread {
                canHandleWebBack = canBack
            }
        }

        @JavascriptInterface
        fun openExternalUrl(rawUrl: String) {
            val trimmed = rawUrl.trim()
            if (!trimmed.startsWith("http://", ignoreCase = true) &&
                !trimmed.startsWith("https://", ignoreCase = true)
            ) {
                return
            }
            runOnUiThread {
                runCatching {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmed)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }.onFailure { err ->
                    Log.e(TAG, "openExternalUrl failed: $trimmed", err)
                    Toast.makeText(
                        this@MainActivity,
                        "Tidak dapat membuka browser untuk tautan tersebut.",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            }
        }

        @JavascriptInterface
        fun beginFileTransfer(transferId: String, fileName: String) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                runCatching {
                    activeTransfers.remove(safeId)?.let { prev ->
                        runCatching { prev.output.close() }
                        runCatching { prev.file.delete() }
                    }
                    val tempFile = File(cacheDir, "xfer_${safeId}_$safeName")
                    if (tempFile.exists()) tempFile.delete()
                    val stream = BufferedOutputStream(FileOutputStream(tempFile), 65_536)
                    activeTransfers[safeId] = TransferSession(tempFile, stream)
                }.onFailure { err ->
                    Log.e(TAG, "beginFileTransfer failed for $safeId", err)
                }
            }
        }

        @JavascriptInterface
        fun appendFileChunk(transferId: String, base64Chunk: String) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                val session = activeTransfers[safeId] ?: return@execute
                runCatching {
                    val bytes = decodeCleanBase64(base64Chunk)
                    if (bytes.isNotEmpty()) {
                        session.output.write(bytes)
                    }
                }.onFailure { err ->
                    Log.e(TAG, "appendFileChunk failed for $safeId", err)
                    activeTransfers.remove(safeId)
                    runCatching { session.output.close() }
                    runCatching { session.file.delete() }
                }
            }
        }

        @JavascriptInterface
        fun abortFileTransfer(transferId: String) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                activeTransfers.remove(safeId)?.let { session ->
                    runCatching { session.output.close() }
                    runCatching { session.file.delete() }
                }
            }
        }

        @JavascriptInterface
        fun finishSaveFile(callbackId: String, transferId: String, fileName: String, mimeType: String) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                val session = activeTransfers.remove(safeId)
                if (session == null) {
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", "Sesi transfer file tidak ditemukan.")
                        },
                    )
                    return@execute
                }
                try {
                    session.output.flush()
                    session.output.close()
                    val safeName = writeFileToDownloads(session.file, fileName, mimeType)
                    runCatching { session.file.delete() }
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Tersimpan di Downloads/KisahLayar/$safeName",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", JSONObject().apply { put("fileName", safeName) })
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "finishSaveFile failed", err)
                    runCatching { session.output.close() }
                    runCatching { session.file.delete() }
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Gagal menyimpan file: ${err.message}",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal menyimpan file")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun finishShareFile(callbackId: String, transferId: String, fileName: String, mimeType: String) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                val session = activeTransfers.remove(safeId)
                if (session == null) {
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", "Sesi transfer bagikan file tidak ditemukan.")
                        },
                    )
                    return@execute
                }
                try {
                    session.output.flush()
                    session.output.close()
                    val rawSafeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val rawCleanMime = normalizeTransferMimeType(mimeType, rawSafeName)
                    val normalized = if (rawCleanMime.startsWith("video/")) {
                        VideoContainerNormalizer.normalizeVideoFile(
                            inputFile = session.file,
                            cacheDir = cacheDir,
                            fileName = rawSafeName,
                            mimeType = rawCleanMime,
                        )
                    } else {
                        null
                    }
                    val sourceForShare = normalized?.file ?: session.file
                    val safeName = (normalized?.fileName ?: rawSafeName).replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val cleanMime = normalized?.mimeType ?: rawCleanMime
                    val shareFile = File(cacheDir, safeName)
                    if (shareFile.exists() && shareFile.absolutePath != sourceForShare.absolutePath) {
                        shareFile.delete()
                    }
                    if (shareFile.absolutePath != sourceForShare.absolutePath) {
                        if (!sourceForShare.renameTo(shareFile)) {
                            FileInputStream(sourceForShare).use { input ->
                                FileOutputStream(shareFile).use { out ->
                                    input.copyTo(out, bufferSize = 65_536)
                                }
                            }
                        }
                    }
                    if (normalized?.createdTempFile == true) {
                        runCatching { normalized.file.delete() }
                    }
                    runCatching { session.file.delete() }
                    launchShareChooserForFile(shareFile, safeName, cleanMime)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", JSONObject().apply { put("fileName", safeName) })
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "finishShareFile failed", err)
                    runCatching { session.output.close() }
                    runCatching { session.file.delete() }
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Gagal membagikan file: ${err.message}",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal membagikan file")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun saveFile(fileName: String, mimeType: String, base64Data: String) {
            fileIoExecutor.execute {
                try {
                    val bytes = decodeCleanBase64(base64Data)
                    val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val tempFile = File(cacheDir, "save_${System.nanoTime()}_$safeName")
                    try {
                        FileOutputStream(tempFile).use { it.write(bytes) }
                        writeFileToDownloads(tempFile, safeName, mimeType)
                    } finally {
                        runCatching { tempFile.delete() }
                    }
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Tersimpan di Downloads/KisahLayar/$safeName",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                } catch (err: Exception) {
                    Log.e(TAG, "saveFile failed", err)
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Gagal menyimpan file: ${err.message}",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                }
            }
        }

        @JavascriptInterface
        fun shareFile(fileName: String, mimeType: String, base64Data: String) {
            fileIoExecutor.execute {
                try {
                    val bytes = decodeCleanBase64(base64Data)
                    val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val shareFile = File(cacheDir, safeName)
                    FileOutputStream(shareFile).use { out ->
                        out.write(bytes)
                    }
                    launchShareChooserForFile(shareFile, safeName, mimeType)
                } catch (err: Exception) {
                    Log.e(TAG, "Share file failed", err)
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "Gagal membagikan file: ${err.message}",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                }
            }
        }

        @JavascriptInterface
        fun getTtsVoices(callbackId: String) {
            lifecycleScope.launch {
                try {
                    val voices = aiBridge.getVoices()
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("voices", voices)
                        },
                    )
                } catch (err: Exception) {
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal memuat suara TTS")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun speakTtsPreview(
            text: String,
            voiceName: String,
            rate: Double,
            pitch: Double,
            geminiVoice: String,
        ) {
            lifecycleScope.launch {
                aiBridge.speakPreview(
                    text = text,
                    voiceName = voiceName.ifBlank { null },
                    rate = rate.toFloat(),
                    pitch = pitch.toFloat(),
                    geminiVoice = geminiVoice.ifBlank { null },
                )
            }
        }

        @JavascriptInterface
        fun stopTtsPreview() {
            runOnUiThread {
                aiBridge.stopSpeaking()
            }
        }

        @JavascriptInterface
        fun synthesizeTtsWav(
            callbackId: String,
            text: String,
            voiceName: String,
            rate: Double,
            pitch: Double,
            geminiVoice: String,
            allowGemini: Boolean,
        ) {
            lifecycleScope.launch {
                try {
                    val res = aiBridge.synthesizeToWavBase64(
                        text = text,
                        voiceName = voiceName.ifBlank { null },
                        rate = rate.toFloat(),
                        pitch = pitch.toFloat(),
                        geminiVoice = geminiVoice.ifBlank { null },
                        allowGemini = allowGemini,
                    )
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", res)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "TTS WAV synthesis failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal membuat file audio suara")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun generateAiNarration(callbackId: String, payloadJson: String) {
            lifecycleScope.launch {
                try {
                    val result = aiBridge.generateAutoNarration(payloadJson)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", result)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "Gemini AI narration failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal terhubung ke Gemini AI")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun generateYouTubeSeo(callbackId: String, payloadJson: String) {
            lifecycleScope.launch {
                try {
                    val result = aiBridge.generateYouTubeSeo(payloadJson)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", result)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "Gemini YouTube SEO generation failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal membuat judul & SEO dengan Gemini")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun getSocialAccountStatus(callbackId: String) {
            runCatching { socialUploadManager.getAccountStatusJson() }
                .onSuccess { data ->
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", data)
                        },
                    )
                }
                .onFailure { err ->
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal membaca status akun")
                        },
                    )
                }
        }

        @JavascriptInterface
        fun startYouTubeOAuth(
            callbackId: String,
            clientId: String,
            clientSecret: String,
            targetPlatform: String,
            oauthClientType: String,
        ) {
            val isShorts = targetPlatform == "youtube_shorts"
            lifecycleScope.launch {
                try {
                    val data = socialUploadManager.startYouTubeOAuthPkce(
                        this@MainActivity,
                        clientId,
                        clientSecret,
                        isShorts = isShorts,
                        rawOauthType = oauthClientType,
                    )
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", data)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "startYouTubeOAuth failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal login OAuth YouTube")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun connectYouTubeToken(
            callbackId: String,
            accessToken: String,
            clientId: String,
            clientSecret: String,
            targetPlatform: String,
        ) {
            val isShorts = targetPlatform == "youtube_shorts"
            lifecycleScope.launch {
                try {
                    val data = socialUploadManager.connectYouTubeWithToken(
                        accessToken,
                        clientId,
                        clientSecret,
                        isShorts = isShorts,
                    )
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", data)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "connectYouTubeToken failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Token YouTube tidak valid")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun refreshYouTubeSession(callbackId: String, targetPlatform: String) {
            val isShorts = targetPlatform == "youtube_shorts"
            lifecycleScope.launch {
                try {
                    val data = socialUploadManager.refreshYouTubeSession(isShorts = isShorts)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", data)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "refreshYouTubeSession failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal memperbarui token YouTube")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun selectYouTubeAccount(
            callbackId: String,
            channelId: String,
            targetPlatform: String,
        ) {
            val isShorts = targetPlatform == "youtube_shorts"
            val data = socialUploadManager.selectYouTubeAccount(
                isShorts = isShorts,
                channelId = channelId,
            )
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun disconnectYouTube(
            callbackId: String,
            channelId: String,
            targetPlatform: String,
        ) {
            val isShorts = targetPlatform == "youtube_shorts"
            val data = socialUploadManager.disconnectYouTube(
                isShorts = isShorts,
                channelId = channelId.ifBlank { null },
            )
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun connectFacebookAccount(callbackId: String, accessToken: String, pageId: String) {
            lifecycleScope.launch {
                try {
                    val data = socialUploadManager.connectFacebookAccount(accessToken, pageId)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", data)
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "connectFacebookAccount failed", err)
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal menghubungkan akun Facebook")
                        },
                    )
                }
            }
        }

        @JavascriptInterface
        fun selectFacebookPage(callbackId: String, pageId: String) {
            val data = socialUploadManager.selectFacebookPage(pageId)
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun disconnectFacebook(callbackId: String) {
            val data = socialUploadManager.disconnectFacebook()
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun savePlatformLink(callbackId: String, platform: String, link: String) {
            val data = socialUploadManager.savePlatformLink(platform, link)
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun saveYouTubeCredentials(
            callbackId: String,
            clientId: String,
            clientSecret: String,
            accessToken: String,
            targetPlatform: String,
            oauthClientType: String,
        ) {
            val isShorts = targetPlatform == "youtube_shorts"
            val data = socialUploadManager.saveYouTubeCredentials(
                isShorts = isShorts,
                rawClientId = clientId,
                rawClientSecret = clientSecret,
                rawAccessToken = accessToken,
                rawOauthType = oauthClientType,
            )
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun clearYouTubeCredentials(callbackId: String, targetPlatform: String) {
            val isShorts = targetPlatform == "youtube_shorts"
            val data = socialUploadManager.clearYouTubeCredentials(isShorts = isShorts)
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun saveFacebookCredentials(callbackId: String, pageId: String, accessToken: String) {
            val data = socialUploadManager.saveFacebookCredentials(
                rawPageId = pageId,
                rawAccessToken = accessToken,
            )
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun clearFacebookCredentials(callbackId: String) {
            val data = socialUploadManager.clearFacebookCredentials()
            dispatchJsCallback(
                callbackId,
                JSONObject().apply {
                    put("ok", true)
                    put("data", data)
                },
            )
        }

        @JavascriptInterface
        fun finishUploadSocial(
            callbackId: String,
            transferId: String,
            fileName: String,
            mimeType: String,
            platform: String,
            metadataJson: String,
        ) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                val session = activeTransfers.remove(safeId)
                if (session == null) {
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", "Sesi transfer video upload tidak ditemukan.")
                        },
                    )
                    return@execute
                }
                runCatching {
                    session.output.flush()
                    session.output.close()
                }.onFailure { err ->
                    runCatching { session.file.delete() }
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal menyiapkan file video")
                        },
                    )
                    return@execute
                }

                val rawSafeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val rawCleanMime = normalizeTransferMimeType(mimeType, rawSafeName)
                val normalized = if (rawCleanMime.startsWith("video/")) {
                    VideoContainerNormalizer.normalizeVideoFile(
                        inputFile = session.file,
                        cacheDir = cacheDir,
                        fileName = rawSafeName,
                        mimeType = rawCleanMime,
                    )
                } else {
                    null
                }
                val uploadFile = normalized?.file ?: session.file
                val cleanMime = normalized?.mimeType ?: rawCleanMime
                val meta = runCatching { JSONObject(metadataJson) }.getOrElse { JSONObject() }

                lifecycleScope.launch {
                    try {
                        val result = when (platform) {
                            "youtube", "youtube_shorts" -> socialUploadManager.uploadToYouTube(
                                videoFile = uploadFile,
                                mimeType = cleanMime,
                                metadata = meta,
                                isShorts = platform == "youtube_shorts",
                                onProgress = { pct, label ->
                                    dispatchUploadProgress(transferId, pct, label)
                                },
                            )
                            "facebook" -> socialUploadManager.uploadToFacebook(
                                videoFile = uploadFile,
                                mimeType = cleanMime,
                                metadata = meta,
                                onProgress = { pct, label ->
                                    dispatchUploadProgress(transferId, pct, label)
                                },
                            )
                            else -> throw IllegalArgumentException("Platform upload tidak dikenal: $platform")
                        }
                        dispatchJsCallback(
                            callbackId,
                            JSONObject().apply {
                                put("ok", true)
                                put("data", result)
                            },
                        )
                    } catch (err: Exception) {
                        Log.e(TAG, "finishUploadSocial failed ($platform)", err)
                        dispatchJsCallback(
                            callbackId,
                            JSONObject().apply {
                                put("ok", false)
                                put("error", err.localizedMessage ?: "Gagal mengunggah video ke $platform")
                            },
                        )
                    } finally {
                        if (normalized?.createdTempFile == true) {
                            runCatching { normalized.file.delete() }
                        }
                        runCatching { session.file.delete() }
                    }
                }
            }
        }

        @JavascriptInterface
        fun finishShareSocialApp(
            callbackId: String,
            transferId: String,
            fileName: String,
            mimeType: String,
            platform: String,
            title: String,
            description: String,
        ) {
            val safeId = transferId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            fileIoExecutor.execute {
                val session = activeTransfers.remove(safeId)
                if (session == null) {
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", "Sesi transfer file untuk dikirim tidak ditemukan.")
                        },
                    )
                    return@execute
                }
                try {
                    session.output.flush()
                    session.output.close()
                    val rawSafeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val rawCleanMime = normalizeTransferMimeType(mimeType, rawSafeName)
                    val normalized = if (rawCleanMime.startsWith("video/")) {
                        VideoContainerNormalizer.normalizeVideoFile(
                            inputFile = session.file,
                            cacheDir = cacheDir,
                            fileName = rawSafeName,
                            mimeType = rawCleanMime,
                        )
                    } else {
                        null
                    }
                    val sourceForShare = normalized?.file ?: session.file
                    val safeName = (normalized?.fileName ?: rawSafeName).replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val cleanMime = normalized?.mimeType ?: rawCleanMime
                    val shareFile = File(cacheDir, safeName)
                    if (shareFile.exists() && shareFile.absolutePath != sourceForShare.absolutePath) {
                        shareFile.delete()
                    }
                    if (shareFile.absolutePath != sourceForShare.absolutePath) {
                        if (!sourceForShare.renameTo(shareFile)) {
                            FileInputStream(sourceForShare).use { input ->
                                FileOutputStream(shareFile).use { out ->
                                    input.copyTo(out, bufferSize = 65_536)
                                }
                            }
                        }
                    }
                    if (normalized?.createdTempFile == true) {
                        runCatching { normalized.file.delete() }
                    }
                    runCatching { session.file.delete() }
                    socialUploadManager.shareToPlatformApp(
                        activity = this@MainActivity,
                        shareFile = shareFile,
                        mimeType = cleanMime,
                        platform = platform,
                        title = title,
                        description = description,
                    )
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", true)
                            put("data", JSONObject().apply { put("fileName", safeName) })
                        },
                    )
                } catch (err: Exception) {
                    Log.e(TAG, "finishShareSocialApp failed", err)
                    runCatching { session.output.close() }
                    runCatching { session.file.delete() }
                    dispatchJsCallback(
                        callbackId,
                        JSONObject().apply {
                            put("ok", false)
                            put("error", err.localizedMessage ?: "Gagal membuka aplikasi tujuan")
                        },
                    )
                }
            }
        }
    }

    private fun resolveMimeType(path: String): String {
        return when {
            path.endsWith(".html", ignoreCase = true) -> "text/html"
            path.endsWith(".js", ignoreCase = true) -> "application/javascript"
            path.endsWith(".mjs", ignoreCase = true) -> "application/javascript"
            path.endsWith(".css", ignoreCase = true) -> "text/css"
            path.endsWith(".json", ignoreCase = true) -> "application/json"
            path.endsWith(".svg", ignoreCase = true) -> "image/svg+xml"
            path.endsWith(".png", ignoreCase = true) -> "image/png"
            path.endsWith(".jpg", ignoreCase = true) || path.endsWith(".jpeg", ignoreCase = true) ->
                "image/jpeg"
            path.endsWith(".wav", ignoreCase = true) -> "audio/wav"
            else -> {
                val ext = MimeTypeMap.getFileExtensionFromUrl(path)
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                    ?: "application/octet-stream"
            }
        }
    }

    companion object {
        private const val APP_HOST = "appassets.kisahlayar.local"
    }
}
