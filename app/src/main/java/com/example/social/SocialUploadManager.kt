package com.example.social

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.core.content.FileProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

private const val PREFS_NAME = "kisahlayar_social_accounts"
private const val YT_SCOPES =
    "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"

class SocialUploadManager(context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    @Volatile
    private var pendingOAuthRedirect: CompletableDeferred<Uri>? = null

    init {
        migrateLegacyYouTubePrefsIfNeeded()
    }

    fun handleOAuthRedirectUri(uri: Uri?): Boolean {
        if (uri == null) return false
        val expectedScheme = appContext.packageName
        if (!uri.scheme.equals(expectedScheme, ignoreCase = true)) return false
        val deferred = pendingOAuthRedirect ?: return false
        return deferred.complete(uri)
    }

    @Suppress("DEPRECATION")
    private fun getAppSigningSha1(): String {
        return runCatching {
            val pm = appContext.packageManager
            val certBytes: ByteArray? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(
                    appContext.packageName,
                    PackageManager.GET_SIGNING_CERTIFICATES,
                )
                val signingInfo = info.signingInfo
                val sigs = if (signingInfo?.hasMultipleSigners() == true) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo?.signingCertificateHistory
                }
                sigs?.firstOrNull()?.toByteArray()
            } else {
                val info = pm.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNATURES)
                info.signatures?.firstOrNull()?.toByteArray()
            }
            if (certBytes == null) return@runCatching ""
            val digest = MessageDigest.getInstance("SHA-1").digest(certBytes)
            digest.joinToString(":") { byte -> "%02X".format(byte.toInt() and 0xFF) }
        }.getOrDefault("")
    }

    private fun migrateLegacyYouTubePrefsIfNeeded() {
        val legacyToken = prefs.getString("yt_access_token", "").orEmpty()
        val legacyRefresh = prefs.getString("yt_refresh_token", "").orEmpty()
        val newToken = prefs.getString("yt_long_access_token", "").orEmpty()
        if ((legacyToken.isNotBlank() || legacyRefresh.isNotBlank()) && newToken.isBlank()) {
            prefs.edit().apply {
                putString("yt_long_client_id", prefs.getString("yt_client_id", "").orEmpty())
                putString("yt_long_access_token", legacyToken)
                putString("yt_long_refresh_token", legacyRefresh)
                putLong("yt_long_expires_at_ms", prefs.getLong("yt_expires_at_ms", 0L))
                putString("yt_long_channel_id", prefs.getString("yt_channel_id", "").orEmpty())
                putString("yt_long_channel_title", prefs.getString("yt_channel_title", "").orEmpty())
                remove("yt_client_id")
                remove("yt_access_token")
                remove("yt_refresh_token")
                remove("yt_expires_at_ms")
                remove("yt_channel_id")
                remove("yt_channel_title")
            }.apply()
        }
    }

    private fun ytPrefix(isShorts: Boolean): String = if (isShorts) "yt_shorts_" else "yt_long_"

    private fun loadYouTubeAccounts(prefix: String): MutableList<JSONObject> {
        val raw = prefs.getString("${prefix}accounts_json", "[]").orEmpty()
        val arr = runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
        val list = mutableListOf<JSONObject>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val cid = obj.optString("channelId").trim()
            if (cid.isNotEmpty()) {
                list.add(obj)
            }
        }
        val activeChannelId = prefs.getString("${prefix}channel_id", "").orEmpty().trim()
        val activeToken = prefs.getString("${prefix}access_token", "").orEmpty().trim()
        val activeRefresh = prefs.getString("${prefix}refresh_token", "").orEmpty().trim()
        if (activeChannelId.isNotEmpty() &&
            (activeToken.isNotEmpty() || activeRefresh.isNotEmpty()) &&
            list.none { it.optString("channelId") == activeChannelId }
        ) {
            list.add(
                JSONObject().apply {
                    put("channelId", activeChannelId)
                    put(
                        "channelTitle",
                        prefs.getString("${prefix}channel_title", "").orEmpty().ifBlank { "Channel YouTube" },
                    )
                    put("clientId", prefs.getString("${prefix}client_id", "").orEmpty())
                    put("clientSecret", prefs.getString("${prefix}client_secret", "").orEmpty())
                    put("accessToken", activeToken)
                    put("refreshToken", activeRefresh)
                    put("expiresAtMs", prefs.getLong("${prefix}expires_at_ms", 0L))
                },
            )
            saveYouTubeAccounts(prefix, list)
        }
        return list
    }

    private fun saveYouTubeAccounts(prefix: String, accounts: List<JSONObject>) {
        val arr = JSONArray()
        accounts.forEach { arr.put(it) }
        prefs.edit().putString("${prefix}accounts_json", arr.toString()).apply()
    }

    private fun applyActiveYouTubeAccount(prefix: String, entry: JSONObject) {
        val cid = entry.optString("clientId").trim()
        val csecret = entry.optString("clientSecret").trim()
        val refresh = entry.optString("refreshToken").trim()
        val oauthType = entry.optString("oauthType").trim().takeIf { it == "android" || it == "desktop" }
        prefs.edit().apply {
            if (cid.isNotEmpty()) putString("${prefix}client_id", cid)
            if (csecret.isNotEmpty()) putString("${prefix}client_secret", csecret)
            if (oauthType != null) putString("${prefix}oauth_type", oauthType)
            putString("${prefix}access_token", entry.optString("accessToken"))
            if (refresh.isNotEmpty()) {
                putString("${prefix}refresh_token", refresh)
            } else {
                remove("${prefix}refresh_token")
            }
            putLong("${prefix}expires_at_ms", entry.optLong("expiresAtMs", 0L))
            putString("${prefix}channel_id", entry.optString("channelId"))
            putString("${prefix}channel_title", entry.optString("channelTitle"))
        }.commit()
    }

    private fun upsertYouTubeAccount(
        prefix: String,
        channelId: String,
        channelTitle: String,
        clientId: String,
        clientSecret: String,
        accessToken: String,
        refreshToken: String,
        expiresAtMs: Long,
        oauthType: String = "",
    ) {
        val list = loadYouTubeAccounts(prefix)
        val existingIdx = list.indexOfFirst { it.optString("channelId") == channelId }
        val existing = if (existingIdx >= 0) list[existingIdx] else null
        val effectiveClientId = clientId.ifBlank { existing?.optString("clientId").orEmpty() }
        val effectiveOauthType = oauthType.takeIf { it == "android" || it == "desktop" }
            ?: existing?.optString("oauthType")?.takeIf { it == "android" || it == "desktop" }
            ?: prefs.getString("${prefix}oauth_type", "desktop").orEmpty().ifBlank { "desktop" }
        val effectiveClientSecret = if (effectiveOauthType == "android") {
            ""
        } else {
            clientSecret.ifBlank {
                if (effectiveClientId == existing?.optString("clientId").orEmpty()) {
                    existing?.optString("clientSecret").orEmpty()
                } else {
                    ""
                }
            }
        }
        val effectiveRefresh = refreshToken.ifBlank { existing?.optString("refreshToken").orEmpty() }
        val entry = JSONObject().apply {
            put("channelId", channelId)
            put("channelTitle", channelTitle)
            put("clientId", effectiveClientId)
            put("clientSecret", effectiveClientSecret)
            put("oauthType", effectiveOauthType)
            put("accessToken", accessToken)
            put("refreshToken", effectiveRefresh)
            put("expiresAtMs", expiresAtMs)
        }
        if (existingIdx >= 0) {
            list[existingIdx] = entry
        } else {
            list.add(entry)
        }
        saveYouTubeAccounts(prefix, list)
        applyActiveYouTubeAccount(prefix, entry)
    }

    private fun buildYouTubeStatusJson(isShorts: Boolean): JSONObject {
        val p = ytPrefix(isShorts)
        val accounts = loadYouTubeAccounts(p)
        val token = prefs.getString("${p}access_token", "").orEmpty()
        val refresh = prefs.getString("${p}refresh_token", "").orEmpty()
        val channelId = prefs.getString("${p}channel_id", "").orEmpty()
        val channelTitle = prefs.getString("${p}channel_title", "").orEmpty()
        val clientId = prefs.getString("${p}client_id", "").orEmpty()
        val clientSecret = prefs.getString("${p}client_secret", "").orEmpty()
        val oauthType = prefs.getString("${p}oauth_type", "desktop").orEmpty().ifBlank { "desktop" }
        val savedLink = prefs.getString("${p}saved_link", "").orEmpty()
        val sanitizedAccounts = JSONArray()
        for (item in accounts) {
            sanitizedAccounts.put(
                JSONObject().apply {
                    put("channelId", item.optString("channelId"))
                    put("channelTitle", item.optString("channelTitle"))
                },
            )
        }

        return JSONObject().apply {
            put("connected", token.isNotBlank() || refresh.isNotBlank())
            put("clientId", clientId)
            put("clientSecret", clientSecret)
            put("hasClientSecret", clientSecret.isNotBlank())
            put("oauthClientType", oauthType)
            put("accessToken", token)
            put("channelId", channelId)
            put("channelTitle", channelTitle)
            put("hasRefreshToken", refresh.isNotBlank())
            put("savedLink", savedLink)
            put("accounts", sanitizedAccounts)
        }
    }

    fun getAccountStatusJson(): JSONObject {
        val fbToken = prefs.getString("fb_access_token", "").orEmpty()
        val fbPageId = prefs.getString("fb_page_id", "").orEmpty()
        val fbPageName = prefs.getString("fb_page_name", "").orEmpty()
        val fbSavedLink = prefs.getString("fb_saved_link", "").orEmpty()
        val fbPagesRaw = prefs.getString("fb_pages_json", "[]").orEmpty()
        val fbPages = runCatching { JSONArray(fbPagesRaw) }.getOrElse { JSONArray() }

        return JSONObject().apply {
            put("youtube", buildYouTubeStatusJson(isShorts = false))
            put("youtube_shorts", buildYouTubeStatusJson(isShorts = true))
            put("facebook", JSONObject().apply {
                put("connected", fbToken.isNotBlank() && fbPageId.isNotBlank())
                put("pageId", fbPageId)
                put("pageName", fbPageName)
                put("accessToken", fbToken)
                put("hasAccessToken", fbToken.isNotBlank())
                put("pages", fbPages)
                put("savedLink", fbSavedLink)
            })
            put("appInfo", JSONObject().apply {
                put("packageName", appContext.packageName)
                put("sha1", getAppSigningSha1())
            })
        }
    }

    private fun validateManualYouTubeTokenFormat(rawToken: String): String {
        val cleaned = rawToken.trim().removePrefix("Bearer ").trim()
        if (cleaned.isEmpty()) {
            throw IllegalArgumentException("Masukkan Token Akses OAuth terlebih dahulu.")
        }
        if (cleaned.contains(' ') || cleaned.contains('\n') || cleaned.contains('\r')) {
            throw IllegalArgumentException("Format token tidak valid (mengandung spasi atau baris baru).")
        }
        if (cleaned.startsWith("http://", ignoreCase = true) || cleaned.startsWith("https://", ignoreCase = true)) {
            throw IllegalArgumentException("Yang ditempel adalah link/URL, bukan OAuth Access Token.")
        }
        if (cleaned.startsWith("GOCSPX-")) {
            throw IllegalArgumentException("Yang ditempel adalah Client Secret (GOCSPX-...), bukan Access Token (ya29...).")
        }
        if (cleaned.startsWith("1//")) {
            throw IllegalArgumentException("Yang ditempel adalah Refresh Token (1//...), bukan Access Token (ya29...). Gunakan tombol Login & Integrasikan Akun agar refresh token otomatis.")
        }
        if (cleaned.startsWith("4/0")) {
            throw IllegalArgumentException("Yang ditempel adalah Authorization Code (4/0...), bukan Access Token (ya29...).")
        }
        if (cleaned.length < 20) {
            throw IllegalArgumentException("Token terlalu pendek atau terpotong. Gunakan tombol Login & Integrasikan Akun untuk mengambil token otomatis.")
        }
        return cleaned
    }

    fun saveYouTubeCredentials(
        isShorts: Boolean,
        rawClientId: String,
        rawClientSecret: String,
        rawAccessToken: String,
        rawOauthType: String = "",
    ): JSONObject {
        val prefix = ytPrefix(isShorts)
        val cid = rawClientId.trim()
        val csecret = rawClientSecret.trim()
        val otype = rawOauthType.trim().takeIf { it == "android" || it == "desktop" }
        val existingRefresh = prefs.getString("${prefix}refresh_token", "").orEmpty().trim()
        val cleanedToken = rawAccessToken.trim().removePrefix("Bearer ").trim()

        prefs.edit().apply {
            if (cid.isNotEmpty()) putString("${prefix}client_id", cid)
            if (csecret.isNotEmpty()) putString("${prefix}client_secret", csecret)
            if (otype != null) putString("${prefix}oauth_type", otype)
            // Protect active auto-refresh sessions from being overwritten by unverified pasted drafts
            if (cleanedToken.isNotEmpty() && existingRefresh.isEmpty() && cleanedToken.startsWith("ya29.")) {
                putString("${prefix}access_token", cleanedToken)
            }
        }.commit()
        return getAccountStatusJson()
    }

    fun clearYouTubeCredentials(isShorts: Boolean): JSONObject {
        val prefix = ytPrefix(isShorts)
        prefs.edit()
            .remove("${prefix}client_id")
            .remove("${prefix}client_secret")
            .remove("${prefix}access_token")
            .remove("${prefix}refresh_token")
            .remove("${prefix}expires_at_ms")
            .remove("${prefix}channel_id")
            .remove("${prefix}channel_title")
            .remove("${prefix}accounts_json")
            .commit()
        return getAccountStatusJson()
    }

    fun saveFacebookCredentials(
        rawPageId: String,
        rawAccessToken: String,
    ): JSONObject {
        val pid = rawPageId.trim()
        val token = rawAccessToken.trim()
        prefs.edit().apply {
            if (pid.isNotEmpty()) putString("fb_page_id", pid)
            if (token.isNotEmpty()) putString("fb_access_token", token)
        }.commit()
        return getAccountStatusJson()
    }

    fun clearFacebookCredentials(): JSONObject {
        prefs.edit()
            .remove("fb_access_token")
            .remove("fb_page_id")
            .remove("fb_page_name")
            .remove("fb_pages_json")
            .commit()
        return getAccountStatusJson()
    }

    suspend fun startYouTubeOAuthPkce(
        activity: Activity,
        rawClientId: String,
        rawClientSecret: String,
        isShorts: Boolean,
        rawOauthType: String = "desktop",
    ): JSONObject = withContext(Dispatchers.IO) {
        val prefix = ytPrefix(isShorts)
        val oauthType = if (rawOauthType == "android") "android" else "desktop"
        val storedClientId = prefs.getString("${prefix}client_id", "").orEmpty().trim()
        val storedClientSecret = prefs.getString("${prefix}client_secret", "").orEmpty().trim()
        val clientId = rawClientId.trim().ifEmpty { storedClientId }
        if (clientId.isEmpty()) {
            throw IllegalArgumentException("Masukkan Google OAuth Client ID terlebih dahulu.")
        }
        val clientSecret = if (oauthType == "android") {
            ""
        } else {
            rawClientSecret.trim().ifEmpty {
                if (clientId == storedClientId) storedClientSecret else ""
            }
        }
        prefs.edit().apply {
            putString("${prefix}client_id", clientId)
            putString("${prefix}oauth_type", oauthType)
            if (clientSecret.isNotEmpty()) {
                putString("${prefix}client_secret", clientSecret)
            }
        }.commit()

        val verifier = generateCodeVerifier()
        val challenge = sha256Base64Url(verifier)
        val state = UUID.randomUUID().toString().replace("-", "")

        if (oauthType == "android") {
            val redirectUri = "${appContext.packageName}:/oauth2redirect"
            val deferred = CompletableDeferred<Uri>()
            pendingOAuthRedirect = deferred
            try {
                val authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth")
                    .buildUpon()
                    .appendQueryParameter("client_id", clientId)
                    .appendQueryParameter("redirect_uri", redirectUri)
                    .appendQueryParameter("response_type", "code")
                    .appendQueryParameter("scope", YT_SCOPES)
                    .appendQueryParameter("code_challenge", challenge)
                    .appendQueryParameter("code_challenge_method", "S256")
                    .appendQueryParameter("access_type", "offline")
                    .appendQueryParameter("prompt", "select_account consent")
                    .appendQueryParameter("state", state)
                    .build()

                withContext(Dispatchers.Main) {
                    val intent = Intent(Intent.ACTION_VIEW, authUrl).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(intent)
                }

                val callbackUri = runCatching {
                    withTimeout(180_000L) { deferred.await() }
                }.getOrElse {
                    throw IllegalStateException(
                        "Waktu login Android OAuth habis. Pastikan di Google Cloud Console → Client Android → Advanced settings, opsi 'Enable custom URI scheme' sudah dicentang, atau gunakan mode Desktop App.",
                    )
                }
                val errorParam = callbackUri.getQueryParameter("error")
                val stateParam = callbackUri.getQueryParameter("state")
                val code = callbackUri.getQueryParameter("code")
                if (errorParam != null) {
                    throw IllegalStateException("Login Google dibatalkan: $errorParam")
                }
                if (stateParam != state || code.isNullOrBlank()) {
                    throw IllegalStateException("Kode otorisasi Google tidak valid.")
                }

                val tokenJson = exchangeGoogleAuthCode(clientId, "", code, verifier, redirectUri)
                val accessToken = tokenJson.optString("access_token")
                val refreshToken = tokenJson.optString("refresh_token")
                val expiresIn = tokenJson.optLong("expires_in", 3600L)
                if (accessToken.isBlank()) {
                    throw IllegalStateException("Token akses Google tidak diterima.")
                }

                persistOAuthSessionSafely(
                    prefix = prefix,
                    oauthType = "android",
                    clientId = clientId,
                    clientSecret = "",
                    accessToken = accessToken,
                    refreshToken = refreshToken,
                    expiresAtMs = System.currentTimeMillis() + (expiresIn * 1000L),
                )
                return@withContext getAccountStatusJson()
            } finally {
                if (pendingOAuthRedirect === deferred) {
                    pendingOAuthRedirect = null
                }
            }
        }

        val serverSocket = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        serverSocket.soTimeout = 180_000
        val port = serverSocket.localPort
        val redirectUri = "http://127.0.0.1:$port/oauth2callback"

        try {
            val authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth")
                .buildUpon()
                .appendQueryParameter("client_id", clientId)
                .appendQueryParameter("redirect_uri", redirectUri)
                .appendQueryParameter("response_type", "code")
                .appendQueryParameter("scope", YT_SCOPES)
                .appendQueryParameter("code_challenge", challenge)
                .appendQueryParameter("code_challenge_method", "S256")
                .appendQueryParameter("access_type", "offline")
                .appendQueryParameter("prompt", "select_account consent")
                .appendQueryParameter("state", state)
                .build()

            withContext(Dispatchers.Main) {
                val intent = Intent(Intent.ACTION_VIEW, authUrl).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
            }

            val code = awaitOAuthCallbackCode(serverSocket, state)
            val tokenJson = exchangeGoogleAuthCode(clientId, clientSecret, code, verifier, redirectUri)
            val accessToken = tokenJson.optString("access_token")
            val refreshToken = tokenJson.optString("refresh_token")
            val expiresIn = tokenJson.optLong("expires_in", 3600L)

            if (accessToken.isBlank()) {
                throw IllegalStateException("Token akses Google tidak diterima.")
            }

            persistOAuthSessionSafely(
                prefix = prefix,
                oauthType = "desktop",
                clientId = clientId,
                clientSecret = clientSecret,
                accessToken = accessToken,
                refreshToken = refreshToken,
                expiresAtMs = System.currentTimeMillis() + (expiresIn * 1000L),
            )

            getAccountStatusJson()
        } finally {
            runCatching { serverSocket.close() }
        }
    }

    private fun persistOAuthSessionSafely(
        prefix: String,
        oauthType: String,
        clientId: String,
        clientSecret: String,
        accessToken: String,
        refreshToken: String,
        expiresAtMs: Long,
    ) {
        val channelResult = runCatching { fetchYouTubeChannelInfo(accessToken) }
        val channel = channelResult.getOrNull()
        if (channel != null) {
            upsertYouTubeAccount(
                prefix = prefix,
                channelId = channel.first,
                channelTitle = channel.second,
                clientId = clientId,
                clientSecret = clientSecret,
                accessToken = accessToken,
                refreshToken = refreshToken,
                expiresAtMs = expiresAtMs,
                oauthType = oauthType,
            )
            return
        }

        val err = channelResult.exceptionOrNull()
        val msg = err?.message.orEmpty().lowercase()
        val isQuotaError = msg.contains("kuota harian") || msg.contains("quota")
        if (!isQuotaError) {
            throw (err ?: IllegalStateException("Gagal memeriksa Channel YouTube."))
        }

        // Preserve valid OAuth tokens even if channels.list temporarily hit daily quota
        val existingChannelId = prefs.getString("${prefix}channel_id", "").orEmpty().trim()
        val existingChannelTitle = prefs.getString("${prefix}channel_title", "").orEmpty().trim()
        prefs.edit().apply {
            putString("${prefix}client_id", clientId)
            putString("${prefix}oauth_type", oauthType)
            if (oauthType == "android") {
                remove("${prefix}client_secret")
            } else if (clientSecret.isNotEmpty()) {
                putString("${prefix}client_secret", clientSecret)
            }
            putString("${prefix}access_token", accessToken)
            if (refreshToken.isNotBlank()) {
                putString("${prefix}refresh_token", refreshToken)
            }
            putLong("${prefix}expires_at_ms", expiresAtMs)
            if (existingChannelTitle.isBlank()) {
                putString("${prefix}channel_title", "Akun YouTube Terhubung")
            }
        }.commit()
        if (existingChannelId.isNotEmpty()) {
            val accounts = loadYouTubeAccounts(prefix)
            accounts.firstOrNull { it.optString("channelId") == existingChannelId }?.let { entry ->
                entry.put("clientId", clientId)
                entry.put("clientSecret", if (oauthType == "android") "" else clientSecret)
                entry.put("oauthType", oauthType)
                entry.put("accessToken", accessToken)
                if (refreshToken.isNotBlank()) entry.put("refreshToken", refreshToken)
                entry.put("expiresAtMs", expiresAtMs)
                saveYouTubeAccounts(prefix, accounts)
            }
        }
    }

    suspend fun refreshYouTubeSession(isShorts: Boolean): JSONObject = withContext(Dispatchers.IO) {
        val prefix = ytPrefix(isShorts)
        val refreshedToken = ensureValidYouTubeAccessToken(isShorts = isShorts, forceRefresh = true)
        val currentTitle = prefs.getString("${prefix}channel_title", "").orEmpty()
        val currentId = prefs.getString("${prefix}channel_id", "").orEmpty()
        if (currentId.isBlank() || currentTitle == "Akun YouTube Terhubung") {
            runCatching { fetchYouTubeChannelInfo(refreshedToken) }.onSuccess { (cid, ctitle) ->
                val clientId = prefs.getString("${prefix}client_id", "").orEmpty()
                val oauthType = prefs.getString("${prefix}oauth_type", "desktop").orEmpty()
                val clientSecret = if (oauthType == "android") "" else prefs.getString("${prefix}client_secret", "").orEmpty()
                val refreshToken = prefs.getString("${prefix}refresh_token", "").orEmpty()
                val expiresAt = prefs.getLong("${prefix}expires_at_ms", 0L)
                upsertYouTubeAccount(
                    prefix = prefix,
                    channelId = cid,
                    channelTitle = ctitle,
                    clientId = clientId,
                    clientSecret = clientSecret,
                    accessToken = refreshedToken,
                    refreshToken = refreshToken,
                    expiresAtMs = expiresAt,
                    oauthType = oauthType,
                )
            }
        }
        getAccountStatusJson()
    }

    suspend fun connectYouTubeWithToken(
        rawToken: String,
        rawClientId: String?,
        rawClientSecret: String?,
        isShorts: Boolean,
    ): JSONObject = withContext(Dispatchers.IO) {
        val token = validateManualYouTubeTokenFormat(rawToken)
        val prefix = ytPrefix(isShorts)
        val storedClientId = prefs.getString("${prefix}client_id", "").orEmpty().trim()
        val storedClientSecret = prefs.getString("${prefix}client_secret", "").orEmpty().trim()
        val oauthType = prefs.getString("${prefix}oauth_type", "desktop").orEmpty().ifBlank { "desktop" }
        val effectiveClientId = rawClientId?.trim().orEmpty().ifEmpty { storedClientId }
        val effectiveClientSecret = if (oauthType == "android") {
            ""
        } else {
            rawClientSecret?.trim().orEmpty().ifEmpty {
                if (effectiveClientId == storedClientId) storedClientSecret else ""
            }
        }
        val channel = fetchYouTubeChannelInfo(token)
        upsertYouTubeAccount(
            prefix = prefix,
            channelId = channel.first,
            channelTitle = channel.second,
            clientId = effectiveClientId,
            clientSecret = effectiveClientSecret,
            accessToken = token,
            refreshToken = "",
            expiresAtMs = System.currentTimeMillis() + 3500_000L,
            oauthType = oauthType,
        )
        getAccountStatusJson()
    }

    fun selectYouTubeAccount(isShorts: Boolean, channelId: String): JSONObject {
        val prefix = ytPrefix(isShorts)
        val targetId = channelId.trim()
        val accounts = loadYouTubeAccounts(prefix)
        val found = accounts.firstOrNull { it.optString("channelId") == targetId }
        if (found != null) {
            applyActiveYouTubeAccount(prefix, found)
        }
        return getAccountStatusJson()
    }

    fun disconnectYouTube(isShorts: Boolean, channelId: String? = null): JSONObject {
        val prefix = ytPrefix(isShorts)
        val activeChannelId = prefs.getString("${prefix}channel_id", "").orEmpty()
        val targetId = channelId?.trim()?.takeIf { it.isNotEmpty() } ?: activeChannelId
        val accounts = loadYouTubeAccounts(prefix)
        val remaining = if (targetId.isNotEmpty()) {
            accounts.filterNot { it.optString("channelId") == targetId }
        } else {
            emptyList()
        }
        saveYouTubeAccounts(prefix, remaining)

        if (remaining.isNotEmpty()) {
            val stillActive = remaining.firstOrNull { it.optString("channelId") == activeChannelId }
            if (stillActive == null) {
                applyActiveYouTubeAccount(prefix, remaining.first())
            }
        } else {
            prefs.edit()
                .remove("${prefix}access_token")
                .remove("${prefix}refresh_token")
                .remove("${prefix}expires_at_ms")
                .remove("${prefix}channel_id")
                .remove("${prefix}channel_title")
                .apply()
        }
        return getAccountStatusJson()
    }

    suspend fun connectFacebookAccount(
        rawToken: String,
        rawPageId: String?,
    ): JSONObject = withContext(Dispatchers.IO) {
        val token = rawToken.trim()
        if (token.isEmpty()) {
            throw IllegalArgumentException("Masukkan Access Token Facebook terlebih dahulu.")
        }
        val pageIdInput = rawPageId?.trim().orEmpty()

        if (pageIdInput.isNotEmpty()) {
            val url =
                "https://graph.facebook.com/v21.0/${urlEncode(pageIdInput)}?fields=id,name&access_token=${urlEncode(token)}"
            val resp = httpGetJson(url)
            val resolvedId = resp.optString("id").ifBlank { pageIdInput }
            val resolvedName = resp.optString("name").ifBlank { "Halaman $resolvedId" }
            val pageEntry = JSONObject().apply {
                put("id", resolvedId)
                put("name", resolvedName)
                put("access_token", token)
            }
            prefs.edit()
                .putString("fb_access_token", token)
                .putString("fb_page_id", resolvedId)
                .putString("fb_page_name", resolvedName)
                .putString("fb_pages_json", JSONArray().put(pageEntry).toString())
                .apply()
            return@withContext getAccountStatusJson()
        }

        val accountsUrl =
            "https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token&access_token=${urlEncode(token)}"
        val accountsResp = runCatching { httpGetJson(accountsUrl) }.getOrNull()
        val dataArray = accountsResp?.optJSONArray("data")

        if (dataArray != null && dataArray.length() > 0) {
            val sanitizedPages = JSONArray()
            var pickedId = ""
            var pickedName = ""
            var pickedToken = token
            for (i in 0 until dataArray.length()) {
                val p = dataArray.optJSONObject(i) ?: continue
                val pid = p.optString("id")
                val pname = p.optString("name").ifBlank { "Halaman $pid" }
                val ptoken = p.optString("access_token").ifBlank { token }
                sanitizedPages.put(JSONObject().apply {
                    put("id", pid)
                    put("name", pname)
                    put("access_token", ptoken)
                })
                if (i == 0) {
                    pickedId = pid
                    pickedName = pname
                    pickedToken = ptoken
                }
            }
            if (pickedId.isNotBlank()) {
                prefs.edit()
                    .putString("fb_access_token", pickedToken)
                    .putString("fb_page_id", pickedId)
                    .putString("fb_page_name", pickedName)
                    .putString("fb_pages_json", sanitizedPages.toString())
                    .apply()
                return@withContext getAccountStatusJson()
            }
        }

        val meResp = httpGetJson(
            "https://graph.facebook.com/v21.0/me?fields=id,name&access_token=${urlEncode(token)}",
        )
        val meId = meResp.optString("id")
        val meName = meResp.optString("name").ifBlank { "Akun Facebook" }
        if (meId.isBlank()) {
            throw IllegalStateException("Token Facebook tidak valid atau tidak memiliki izin Halaman.")
        }
        val singlePage = JSONArray().put(JSONObject().apply {
            put("id", meId)
            put("name", meName)
            put("access_token", token)
        })
        prefs.edit()
            .putString("fb_access_token", token)
            .putString("fb_page_id", meId)
            .putString("fb_page_name", meName)
            .putString("fb_pages_json", singlePage.toString())
            .apply()
        getAccountStatusJson()
    }

    fun selectFacebookPage(pageId: String): JSONObject {
        val raw = prefs.getString("fb_pages_json", "[]").orEmpty()
        val arr = runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            if (item.optString("id") == pageId) {
                prefs.edit()
                    .putString("fb_page_id", item.optString("id"))
                    .putString("fb_page_name", item.optString("name"))
                    .putString("fb_access_token", item.optString("access_token"))
                    .apply()
                break
            }
        }
        return getAccountStatusJson()
    }

    fun disconnectFacebook(): JSONObject {
        prefs.edit()
            .remove("fb_access_token")
            .remove("fb_page_id")
            .remove("fb_page_name")
            .remove("fb_pages_json")
            .apply()
        return getAccountStatusJson()
    }

    fun savePlatformLink(platform: String, rawLink: String): JSONObject {
        val trimmed = rawLink.trim()
        val normalized = when {
            trimmed.isEmpty() -> ""
            trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true) -> trimmed
            trimmed.startsWith("@") && platform != "facebook" ->
                "https://www.youtube.com/$trimmed"
            else -> "https://$trimmed"
        }
        val key = when (platform) {
            "youtube_shorts" -> "yt_shorts_saved_link"
            "facebook" -> "fb_saved_link"
            else -> "yt_long_saved_link"
        }
        prefs.edit().apply {
            if (normalized.isEmpty()) remove(key) else putString(key, normalized)
        }.commit()
        return getAccountStatusJson()
    }

    suspend fun uploadToYouTube(
        videoFile: File,
        mimeType: String,
        metadata: JSONObject,
        isShorts: Boolean,
        onProgress: (Int, String) -> Unit,
    ): JSONObject = withContext(Dispatchers.IO) {
        if (!videoFile.exists() || videoFile.length() == 0L) {
            throw IllegalStateException("File video untuk diupload tidak ditemukan.")
        }

        val rawTitle = metadata.optString("title").trim().ifEmpty { "Video KisahLayar" }
        val finalTitle = if (isShorts && !rawTitle.contains("#shorts", ignoreCase = true) && rawTitle.length <= 92) {
            "$rawTitle #Shorts"
        } else {
            rawTitle.take(100)
        }
        val rawDesc = metadata.optString("description").trim()
        val finalDesc = if (isShorts && !rawDesc.contains("#shorts", ignoreCase = true)) {
            if (rawDesc.isEmpty()) "#Shorts" else "$rawDesc\n\n#Shorts"
        } else {
            rawDesc
        }
        val privacy = metadata.optString("privacyStatus", "private").ifBlank { "private" }
        val categoryId = metadata.optString("categoryId", "22").ifBlank { "22" }
        val madeForKids = metadata.optBoolean("madeForKids", false)
        val containsSyntheticMedia = metadata.optBoolean("containsSyntheticMedia", false)
        val tagsInput = metadata.optString("tags", "")
        val tagsArr = JSONArray()
        tagsInput.split(',').map { it.trim() }.filter { it.isNotEmpty() }.forEach { tagsArr.put(it) }
        if (isShorts) tagsArr.put("Shorts")

        val bodyJson = JSONObject().apply {
            put("snippet", JSONObject().apply {
                put("title", finalTitle)
                put("description", finalDesc)
                put("categoryId", categoryId)
                if (tagsArr.length() > 0) put("tags", tagsArr)
            })
            put("status", JSONObject().apply {
                put("privacyStatus", privacy)
                put("selfDeclaredMadeForKids", madeForKids)
                put("containsSyntheticMedia", containsSyntheticMedia)
            })
        }

        val targetLabel = if (isShorts) "YouTube Shorts" else "YouTube"
        onProgress(5, "Menyiapkan sesi upload $targetLabel...")

        var activeToken = ensureValidYouTubeAccessToken(isShorts)
        var uploadLocation = ""
        for (attempt in 0..1) {
            val initUrl = URL("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status")
            val initConn = (initUrl.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 25_000
                readTimeout = 30_000
                setRequestProperty("Authorization", "Bearer $activeToken")
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("X-Upload-Content-Length", videoFile.length().toString())
                setRequestProperty("X-Upload-Content-Type", mimeType)
            }
            try {
                OutputStreamWriter(initConn.outputStream, StandardCharsets.UTF_8).use { writer ->
                    writer.write(bodyJson.toString())
                }
                val code = initConn.responseCode
                if (code == 401 && attempt == 0 && hasStoredYouTubeRefreshToken(isShorts)) {
                    onProgress(6, "Memperbarui token $targetLabel otomatis...")
                    activeToken = ensureValidYouTubeAccessToken(isShorts, forceRefresh = true)
                    continue
                }
                if (code !in 200..299) {
                    val errBody = readStreamText(initConn.errorStream ?: initConn.inputStream)
                    throw IllegalStateException(
                        extractApiErrorMessage(errBody, "Gagal memulai upload $targetLabel ($code)"),
                    )
                }
                val rawLocation = initConn.getHeaderField("Location").orEmpty().trim()
                if (!isTrustedGoogleUploadUrl(rawLocation)) {
                    throw IllegalStateException("Server YouTube mengembalikan URL unggahan yang tidak valid.")
                }
                uploadLocation = rawLocation
                break
            } finally {
                initConn.disconnect()
            }
        }
        val token = activeToken

        onProgress(10, "Mengunggah video ke $targetLabel...")
        val putConn = (URL(uploadLocation).openConnection() as HttpURLConnection).apply {
            requestMethod = "PUT"
            doOutput = true
            connectTimeout = 30_000
            readTimeout = 120_000
            setFixedLengthStreamingMode(videoFile.length())
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Content-Type", mimeType)
        }

        try {
            val totalBytes = videoFile.length().coerceAtLeast(1L)
            var uploadedBytes = 0L
            val buffer = ByteArray(65_536)
            var lastReportedPct = 10

            FileInputStream(videoFile).use { input ->
                putConn.outputStream.use { out ->
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        out.write(buffer, 0, read)
                        uploadedBytes += read
                        val pct = 10 + ((uploadedBytes * 88) / totalBytes).toInt()
                        if (pct > lastReportedPct) {
                            lastReportedPct = pct
                            onProgress(pct.coerceIn(10, 98), "Mengunggah ke $targetLabel... $pct%")
                        }
                    }
                    out.flush()
                }
            }

            val code = putConn.responseCode
            val rawResp = readStreamText(if (code in 200..299) putConn.inputStream else putConn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(extractApiErrorMessage(rawResp, "Upload $targetLabel gagal ($code)"))
            }

            val respJson = runCatching { JSONObject(rawResp) }.getOrElse { JSONObject() }
            val videoId = respJson.optString("id")
            val watchUrl = if (videoId.isNotBlank()) {
                if (isShorts) "https://youtube.com/shorts/$videoId" else "https://youtu.be/$videoId"
            } else {
                ""
            }

            var thumbnailUploaded = false
            var thumbnailWarning = ""
            val thumbB64 = metadata.optString("thumbnailBase64", "").trim()
            if (videoId.isNotBlank() && thumbB64.isNotEmpty()) {
                val thumbMime =
                    metadata.optString("thumbnailMimeType", "image/jpeg").ifBlank { "image/jpeg" }
                onProgress(98, "Mengunggah thumbnail ke $targetLabel...")
                runCatching {
                    val thumbBytes = Base64.decode(thumbB64, Base64.DEFAULT)
                    if (thumbBytes.isNotEmpty()) {
                        uploadYouTubeThumbnail(token, videoId, thumbBytes, thumbMime)
                    }
                }.onSuccess {
                    thumbnailUploaded = true
                }.onFailure { err ->
                    val shouldRetryThumb =
                        err.message?.contains("kedaluwarsa", ignoreCase = true) == true &&
                            hasStoredYouTubeRefreshToken(isShorts)
                    if (shouldRetryThumb) {
                        runCatching {
                            val renewed = ensureValidYouTubeAccessToken(isShorts, forceRefresh = true)
                            val thumbBytes = Base64.decode(thumbB64, Base64.DEFAULT)
                            uploadYouTubeThumbnail(renewed, videoId, thumbBytes, thumbMime)
                        }.onSuccess {
                            thumbnailUploaded = true
                        }.onFailure { retryErr ->
                            thumbnailWarning =
                                retryErr.localizedMessage ?: "Thumbnail belum dapat dipasang otomatis."
                        }
                    } else {
                        thumbnailWarning =
                            err.localizedMessage ?: "Thumbnail belum dapat dipasang otomatis."
                    }
                }
            }

            onProgress(100, "Berhasil diupload ke $targetLabel!")
            JSONObject().apply {
                put("platform", if (isShorts) "youtube_shorts" else "youtube")
                put("videoId", videoId)
                put("url", watchUrl)
                put("title", finalTitle)
                put("thumbnailUploaded", thumbnailUploaded)
                put("thumbnailWarning", thumbnailWarning)
            }
        } finally {
            putConn.disconnect()
        }
    }

    suspend fun uploadToFacebook(
        videoFile: File,
        mimeType: String,
        metadata: JSONObject,
        onProgress: (Int, String) -> Unit,
    ): JSONObject = withContext(Dispatchers.IO) {
        if (!videoFile.exists() || videoFile.length() == 0L) {
            throw IllegalStateException("File video untuk diupload tidak ditemukan.")
        }

        val token = prefs.getString("fb_access_token", "").orEmpty().trim()
        val pageId = prefs.getString("fb_page_id", "").orEmpty().trim()
        if (token.isEmpty() || pageId.isEmpty()) {
            throw IllegalStateException(
                "Akun Facebook belum terhubung. Masukkan Page ID & Access Token Facebook di kolom Integrasi Akun.",
            )
        }

        val fbMode = metadata.optString("facebookMode", "feed")
        val title = metadata.optString("title").trim().ifEmpty { "Video KisahLayar" }
        val description = metadata.optString("description").trim()

        if (fbMode == "reels") {
            return@withContext uploadFacebookReels(videoFile, pageId, token, title, description, onProgress)
        }

        onProgress(8, "Menghubungkan ke server video Facebook...")
        val boundary = "----KisahLayarBoundary${UUID.randomUUID().toString().replace("-", "")}"
        val endpoint = URL("https://graph-video.facebook.com/v21.0/${urlEncode(pageId)}/videos")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 30_000
            readTimeout = 120_000
            setChunkedStreamingMode(65_536)
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        }

        val thumbB64 = metadata.optString("thumbnailBase64", "").trim()
        val thumbMime =
            metadata.optString("thumbnailMimeType", "image/jpeg").ifBlank { "image/jpeg" }
        val thumbBytes = if (thumbB64.isNotEmpty()) {
            runCatching { Base64.decode(thumbB64, Base64.DEFAULT) }.getOrNull()
        } else {
            null
        }

        try {
            val totalBytes = videoFile.length().coerceAtLeast(1L)
            var uploadedBytes = 0L
            var lastReportedPct = 10

            conn.outputStream.use { rawOut ->
                fun writeTextField(name: String, value: String) {
                    val header =
                        "--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n"
                    rawOut.write(header.toByteArray(StandardCharsets.UTF_8))
                }

                writeTextField("access_token", token)
                writeTextField("title", title)
                if (description.isNotEmpty()) {
                    writeTextField("description", description)
                }
                writeTextField("published", "true")

                if (thumbBytes != null && thumbBytes.isNotEmpty()) {
                    val ext = if (thumbMime.contains("png", ignoreCase = true)) "png" else "jpg"
                    val thumbHeader =
                        "--$boundary\r\nContent-Disposition: form-data; name=\"thumb\"; filename=\"thumbnail.$ext\"\r\nContent-Type: $thumbMime\r\n\r\n"
                    rawOut.write(thumbHeader.toByteArray(StandardCharsets.UTF_8))
                    rawOut.write(thumbBytes)
                    rawOut.write("\r\n".toByteArray(StandardCharsets.UTF_8))
                }

                val fileHeader =
                    "--$boundary\r\nContent-Disposition: form-data; name=\"source\"; filename=\"${videoFile.name}\"\r\nContent-Type: $mimeType\r\n\r\n"
                rawOut.write(fileHeader.toByteArray(StandardCharsets.UTF_8))

                val buffer = ByteArray(65_536)
                FileInputStream(videoFile).use { input ->
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        rawOut.write(buffer, 0, read)
                        uploadedBytes += read
                        val pct = 10 + ((uploadedBytes * 88) / totalBytes).toInt()
                        if (pct > lastReportedPct) {
                            lastReportedPct = pct
                            onProgress(pct.coerceIn(10, 98), "Mengunggah ke Facebook... $pct%")
                        }
                    }
                }
                rawOut.write("\r\n--$boundary--\r\n".toByteArray(StandardCharsets.UTF_8))
                rawOut.flush()
            }

            val code = conn.responseCode
            val rawResp = readStreamText(if (code in 200..299) conn.inputStream else conn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(extractApiErrorMessage(rawResp, "Upload Facebook gagal ($code)"))
            }

            val respJson = runCatching { JSONObject(rawResp) }.getOrElse { JSONObject() }
            val videoId = respJson.optString("id")
            onProgress(100, "Berhasil diupload ke Facebook!")
            JSONObject().apply {
                put("platform", "facebook")
                put("videoId", videoId)
                put("url", if (videoId.isNotBlank()) "https://www.facebook.com/$videoId" else "")
                put("title", title)
                put("thumbnailUploaded", thumbBytes != null && thumbBytes.isNotEmpty())
                put("thumbnailWarning", "")
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun uploadFacebookReels(
        videoFile: File,
        pageId: String,
        token: String,
        title: String,
        description: String,
        onProgress: (Int, String) -> Unit,
    ): JSONObject {
        onProgress(8, "Memulai sesi Facebook Reels...")
        val startUrl =
            "https://graph.facebook.com/v21.0/${urlEncode(pageId)}/video_reels?upload_phase=start&access_token=${urlEncode(token)}"
        val startJson = httpPostForm(startUrl, emptyMap())
        val videoId = startJson.optString("video_id")
        val uploadUrl = startJson.optString("upload_url")
            .ifBlank { "https://rupload.facebook.com/video-upload/v21.0/$videoId" }
        if (videoId.isBlank()) {
            throw IllegalStateException("Facebook Reels tidak mengembalikan video_id.")
        }

        onProgress(15, "Mengunggah video Reels ke Facebook...")
        val fileLen = videoFile.length()
        val putConn = (URL(uploadUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 30_000
            readTimeout = 120_000
            setFixedLengthStreamingMode(fileLen)
            setRequestProperty("Authorization", "OAuth $token")
            setRequestProperty("offset", "0")
            setRequestProperty("file_size", fileLen.toString())
            setRequestProperty("Content-Type", "application/octet-stream")
        }

        try {
            var sent = 0L
            var lastPct = 15
            val buffer = ByteArray(65_536)
            FileInputStream(videoFile).use { input ->
                putConn.outputStream.use { out ->
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        out.write(buffer, 0, read)
                        sent += read
                        val pct = 15 + ((sent * 75) / fileLen.coerceAtLeast(1L)).toInt()
                        if (pct > lastPct) {
                            lastPct = pct
                            onProgress(pct.coerceIn(15, 90), "Mengunggah Facebook Reels... $pct%")
                        }
                    }
                    out.flush()
                }
            }
            val code = putConn.responseCode
            val rawResp = readStreamText(if (code in 200..299) putConn.inputStream else putConn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(extractApiErrorMessage(rawResp, "Upload byte Reels gagal ($code)"))
            }
        } finally {
            putConn.disconnect()
        }

        onProgress(93, "Menerbitkan Facebook Reels...")
        val caption = listOf(title, description).filter { it.isNotBlank() }.joinToString("\n\n")
        val finishUrl = "https://graph.facebook.com/v21.0/${urlEncode(pageId)}/video_reels"
        httpPostForm(
            finishUrl,
            mapOf(
                "access_token" to token,
                "video_id" to videoId,
                "upload_phase" to "finish",
                "video_state" to "PUBLISHED",
                "description" to caption,
            ),
        )
        onProgress(100, "Facebook Reels berhasil diterbitkan!")
        return JSONObject().apply {
            put("platform", "facebook")
            put("videoId", videoId)
            put("url", "https://www.facebook.com/reel/$videoId")
            put("title", title)
        }
    }

    fun shareToPlatformApp(
        activity: Activity,
        shareFile: File,
        mimeType: String,
        platform: String,
        title: String,
        description: String,
    ) {
        val uri = FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            shareFile,
        )
        val combinedText = listOf(title.trim(), description.trim())
            .filter { it.isNotEmpty() }
            .joinToString("\n\n")

        val targetPackages = when (platform) {
            "youtube", "youtube_shorts" -> listOf("com.google.android.youtube")
            "facebook" -> listOf("com.facebook.katana", "com.facebook.lite")
            else -> emptyList()
        }

        val pm = activity.packageManager
        val matchedPkg = targetPackages.firstOrNull { pkg ->
            val probe = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                setPackage(pkg)
            }
            probe.resolveActivity(pm) != null
        }

        activity.runOnUiThread {
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
                if (combinedText.isNotBlank()) putExtra(Intent.EXTRA_TEXT, combinedText)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (matchedPkg != null) {
                    setPackage(matchedPkg)
                }
            }
            if (matchedPkg != null) {
                runCatching { activity.startActivity(sendIntent) }.onFailure {
                    activity.startActivity(Intent.createChooser(sendIntent.apply { setPackage(null) }, "Kirim Video"))
                }
            } else {
                val chooserTitle = when (platform) {
                    "youtube_shorts" -> "Kirim Video ke YouTube Shorts"
                    "youtube" -> "Kirim Video ke YouTube"
                    "facebook" -> "Kirim Video ke Facebook"
                    else -> "Kirim Video"
                }
                activity.startActivity(Intent.createChooser(sendIntent, chooserTitle))
            }
        }
    }

    private fun isTrustedGoogleUploadUrl(rawUrl: String): Boolean {
        if (rawUrl.isBlank()) return false
        val uri = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()
        return scheme == "https" && (host == "googleapis.com" || host.endsWith(".googleapis.com"))
    }

    private fun hasStoredYouTubeRefreshToken(isShorts: Boolean): Boolean {
        val prefix = ytPrefix(isShorts)
        val direct = prefs.getString("${prefix}refresh_token", "").orEmpty().trim()
        val clientId = prefs.getString("${prefix}client_id", "").orEmpty().trim()
        if (direct.isNotEmpty() && clientId.isNotEmpty()) return true
        val activeChannelId = prefs.getString("${prefix}channel_id", "").orEmpty().trim()
        if (activeChannelId.isNotEmpty()) {
            val entry = loadYouTubeAccounts(prefix).firstOrNull { it.optString("channelId") == activeChannelId }
            val entryRefresh = entry?.optString("refreshToken").orEmpty().trim()
            val entryCid = entry?.optString("clientId").orEmpty().trim().ifEmpty { clientId }
            return entryRefresh.isNotEmpty() && entryCid.isNotEmpty()
        }
        return false
    }

    private fun ensureValidYouTubeAccessToken(
        isShorts: Boolean,
        forceRefresh: Boolean = false,
    ): String {
        val prefix = ytPrefix(isShorts)
        val activeChannelId = prefs.getString("${prefix}channel_id", "").orEmpty().trim()
        val activeEntry = if (activeChannelId.isNotEmpty()) {
            loadYouTubeAccounts(prefix).firstOrNull { it.optString("channelId") == activeChannelId }
        } else {
            null
        }

        val token = prefs.getString("${prefix}access_token", "").orEmpty().trim()
            .ifEmpty { activeEntry?.optString("accessToken").orEmpty().trim() }
        val refresh = prefs.getString("${prefix}refresh_token", "").orEmpty().trim()
            .ifEmpty { activeEntry?.optString("refreshToken").orEmpty().trim() }
        val clientId = prefs.getString("${prefix}client_id", "").orEmpty().trim()
            .ifEmpty { activeEntry?.optString("clientId").orEmpty().trim() }
        val oauthType = activeEntry?.optString("oauthType")?.takeIf { it == "android" || it == "desktop" }
            ?: prefs.getString("${prefix}oauth_type", "desktop").orEmpty().trim()
        val clientSecret = if (oauthType == "android") {
            ""
        } else {
            prefs.getString("${prefix}client_secret", "").orEmpty().trim()
                .ifEmpty { activeEntry?.optString("clientSecret").orEmpty().trim() }
        }
        val expiresAt = prefs.getLong("${prefix}expires_at_ms", 0L)
            .let { if (it > 0L) it else activeEntry?.optLong("expiresAtMs", 0L) ?: 0L }

        val tokenStillFresh = token.isNotEmpty() &&
            (expiresAt == 0L || System.currentTimeMillis() < expiresAt - 120_000L)

        if (!forceRefresh && tokenStillFresh) {
            return token
        }

        if (refresh.isNotEmpty() && clientId.isNotEmpty()) {
            val refreshResult = runCatching {
                refreshGoogleAccessToken(clientId, clientSecret, refresh)
            }
            val refreshed = refreshResult.getOrNull()
            val newAccess = refreshed?.optString("access_token").orEmpty().trim()
            val expiresIn = refreshed?.optLong("expires_in", 3600L) ?: 3600L
            if (newAccess.isNotBlank()) {
                val nextExpires = System.currentTimeMillis() + expiresIn * 1000L
                prefs.edit()
                    .putString("${prefix}access_token", newAccess)
                    .putString("${prefix}refresh_token", refresh)
                    .putLong("${prefix}expires_at_ms", nextExpires)
                    .commit()
                if (activeChannelId.isNotEmpty()) {
                    val accounts = loadYouTubeAccounts(prefix)
                    accounts.firstOrNull { it.optString("channelId") == activeChannelId }?.let { entry ->
                        entry.put("accessToken", newAccess)
                        entry.put("refreshToken", refresh)
                        entry.put("expiresAtMs", nextExpires)
                        saveYouTubeAccounts(prefix, accounts)
                    }
                }
                return newAccess
            }
            val refreshErr = refreshResult.exceptionOrNull()
            if (forceRefresh || token.isEmpty() || expiresAt > 0L) {
                throw (refreshErr ?: IllegalStateException(
                    "Token otomatis tidak dapat diperbarui. Silakan tekan Login & Integrasikan Akun ulang.",
                ))
            }
        }

        if (!forceRefresh && token.isNotEmpty()) return token
        val targetName = if (isShorts) "YouTube Shorts" else "YouTube"
        throw IllegalStateException(
            "Sesi token $targetName sudah kedaluwarsa dan tidak memiliki refresh token otomatis. Tekan Login & Integrasikan Akun $targetName agar token diambil & diperbarui otomatis.",
        )
    }

    private fun awaitOAuthCallbackCode(serverSocket: ServerSocket, expectedState: String): String {
        repeat(8) {
            val socket = serverSocket.accept()
            socket.use { client ->
                val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8))
                val requestLine = reader.readLine().orEmpty()
                val rawPathAndQuery = requestLine.split(' ').getOrNull(1).orEmpty()
                val pathOnly = rawPathAndQuery.substringBefore('?')
                if (!pathOnly.startsWith("/oauth2callback")) {
                    BufferedWriter(OutputStreamWriter(client.getOutputStream(), StandardCharsets.UTF_8)).use { writer ->
                        writer.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
                        writer.flush()
                    }
                    return@use
                }

                val queryPart = rawPathAndQuery.substringAfter('?', "")
                val params = parseQueryParams(queryPart)

                val errorParam = params["error"]
                val stateParam = params["state"]
                val codeParam = params["code"]

                val html = if (errorParam != null || codeParam.isNullOrBlank() || stateParam != expectedState) {
                    "<html><body style='font-family:sans-serif;background:#070c0a;color:#fecaca;padding:32px;text-align:center;'>" +
                        "<h2>Otorisasi Dibatalkan</h2><p>Silakan kembali ke aplikasi KisahLayar.</p></body></html>"
                } else {
                    "<html><body style='font-family:sans-serif;background:#070c0a;color:#4ade80;padding:32px;text-align:center;'>" +
                        "<h2>Akun Berhasil Terhubung!</h2><p>Anda dapat menutup halaman ini dan kembali ke KisahLayar.</p></body></html>"
                }

                BufferedWriter(OutputStreamWriter(client.getOutputStream(), StandardCharsets.UTF_8)).use { writer ->
                    writer.write("HTTP/1.1 200 OK\r\n")
                    writer.write("Content-Type: text/html; charset=UTF-8\r\n")
                    writer.write("Content-Length: ${html.toByteArray(StandardCharsets.UTF_8).size}\r\n")
                    writer.write("Connection: close\r\n\r\n")
                    writer.write(html)
                    writer.flush()
                }

                if (errorParam != null) {
                    throw IllegalStateException("Login Google dibatalkan: $errorParam")
                }
                if (stateParam != expectedState || codeParam.isNullOrBlank()) {
                    throw IllegalStateException("Kode otorisasi Google tidak valid.")
                }
                return codeParam
            }
        }
        throw IllegalStateException("Tidak menerima respon otorisasi dari browser.")
    }

    private fun exchangeGoogleAuthCode(
        clientId: String,
        clientSecret: String,
        code: String,
        verifier: String,
        redirectUri: String,
    ): JSONObject {
        val params = mutableMapOf(
            "client_id" to clientId,
            "code" to code,
            "code_verifier" to verifier,
            "redirect_uri" to redirectUri,
            "grant_type" to "authorization_code",
        )
        if (clientSecret.isNotBlank()) {
            params["client_secret"] = clientSecret
        }
        return httpPostForm("https://oauth2.googleapis.com/token", params)
    }

    private fun refreshGoogleAccessToken(
        clientId: String,
        clientSecret: String,
        refreshToken: String,
    ): JSONObject {
        val params = mutableMapOf(
            "client_id" to clientId,
            "refresh_token" to refreshToken,
            "grant_type" to "refresh_token",
        )
        if (clientSecret.isNotBlank()) {
            params["client_secret"] = clientSecret
        }
        return httpPostForm("https://oauth2.googleapis.com/token", params)
    }

    private fun uploadYouTubeThumbnail(
        accessToken: String,
        videoId: String,
        imageBytes: ByteArray,
        mimeType: String,
    ) {
        val url = URL(
            "https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${urlEncode(videoId)}&uploadType=media",
        )
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 20_000
            readTimeout = 30_000
            setFixedLengthStreamingMode(imageBytes.size)
            setRequestProperty("Authorization", "Bearer $accessToken")
            setRequestProperty("Content-Type", mimeType)
        }
        try {
            conn.outputStream.use { out ->
                out.write(imageBytes)
                out.flush()
            }
            val code = conn.responseCode
            val text = readStreamText(if (code in 200..299) conn.inputStream else conn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(
                    extractApiErrorMessage(text, "Gagal memasang thumbnail YouTube ($code)"),
                )
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchYouTubeChannelInfo(accessToken: String): Pair<String, String> {
        val url = URL("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("Authorization", "Bearer $accessToken")
        }
        try {
            val code = conn.responseCode
            val text = readStreamText(if (code in 200..299) conn.inputStream else conn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(
                    extractApiErrorMessage(text, "Token YouTube ditolak ($code)"),
                )
            }
            val json = JSONObject(text)
            val items = json.optJSONArray("items")
            if (items == null || items.length() == 0) {
                throw IllegalStateException("Akun Google ini belum memiliki Channel YouTube aktif.")
            }
            val ch = items.getJSONObject(0)
            val id = ch.optString("id")
            val title = ch.optJSONObject("snippet")?.optString("title").orEmpty().ifBlank { "Channel YouTube" }
            return id to title
        } finally {
            conn.disconnect()
        }
    }

    private fun httpGetJson(rawUrl: String): JSONObject {
        val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
        }
        try {
            val code = conn.responseCode
            val text = readStreamText(if (code in 200..299) conn.inputStream else conn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(extractApiErrorMessage(text, "Permintaan HTTP gagal ($code)"))
            }
            return JSONObject(text)
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostForm(rawUrl: String, params: Map<String, String>): JSONObject {
        val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 20_000
            readTimeout = 30_000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
        }
        try {
            val formBody = params.entries.joinToString("&") { (k, v) ->
                "${urlEncode(k)}=${urlEncode(v)}"
            }
            OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use { writer ->
                writer.write(formBody)
            }
            val code = conn.responseCode
            val text = readStreamText(if (code in 200..299) conn.inputStream else conn.errorStream)
            if (code !in 200..299) {
                throw IllegalStateException(extractApiErrorMessage(text, "Permintaan API gagal ($code)"))
            }
            return runCatching { JSONObject(text) }.getOrElse { JSONObject() }
        } finally {
            conn.disconnect()
        }
    }

    private fun extractApiErrorMessage(rawBody: String, fallback: String): String {
        val trimmed = rawBody.trim()
        if (trimmed.isEmpty()) return fallback
        val rawMsg = runCatching {
            val json = JSONObject(trimmed)
            val errObj = json.optJSONObject("error")
            val msg = errObj?.optString("message")?.takeIf { it.isNotBlank() }
                ?: json.optString("error_description").takeIf { it.isNotBlank() }
                ?: json.optString("error").takeIf { it.isNotBlank() }
            msg ?: fallback
        }.getOrElse { fallback }

        val clean = rawMsg
            .replace(Regex("<[^>]*>"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        val lower = clean.lowercase()

        return when {
            lower.contains("exceeded your quota") ||
                lower.contains("quotaexceeded") ||
                lower.contains("dailylimitexceeded") ->
                "Kuota harian YouTube API sudah habis (di-reset otomatis sekitar pukul 15.00 WIB). Hindari tombol Token Manual Playground karena kuotanya dipakai bersama — gunakan Login & Integrasikan Akun dengan Client ID Anda sendiri."

            lower.contains("invalid authentication credentials") ||
                lower.contains("unauthenticated") ||
                lower.contains("invalid credentials") ->
                "Sesi token YouTube sudah kedaluwarsa atau tidak valid. Tekan Perbarui Token atau Login & Integrasikan Akun agar aplikasi mengambil token otomatis."

            lower.contains("invalid_grant") ->
                "Izin akses Google sudah dicabut atau kedaluwarsa. Silakan tekan Login & Integrasikan Akun ulang."

            lower.contains("youtubesignuprequired") || lower.contains("channelnotfound") ->
                "Akun Google ini belum memiliki Channel YouTube aktif."

            lower.contains("access_denied") ->
                "Akses login Google ditolak. Pastikan email Anda sudah ditambahkan di Test Users atau status aplikasi sudah Publish di Google Cloud Console."

            else -> clean.ifBlank { fallback }
        }
    }

    private fun readStreamText(stream: InputStream?): String {
        if (stream == null) return ""
        return stream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
    }

    private fun parseQueryParams(query: String): Map<String, String> {
        if (query.isBlank()) return emptyMap()
        val result = mutableMapOf<String, String>()
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                result[k] = v
            }
        }
        return result
    }

    private fun urlEncode(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun generateCodeVerifier(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun sha256Base64Url(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(input.toByteArray(StandardCharsets.US_ASCII))
        return Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }
}
