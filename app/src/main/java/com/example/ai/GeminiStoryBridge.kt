package com.example.ai

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.QuotaExceededException
import com.google.firebase.ai.type.RequestTimeoutException
import com.google.firebase.ai.type.ResponseModality
import com.google.firebase.ai.type.Schema
import com.google.firebase.ai.type.ServerException
import com.google.firebase.ai.type.SpeechConfig
import com.google.firebase.ai.type.ThinkingLevel
import com.google.firebase.ai.type.Voice
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import com.google.firebase.ai.type.thinkingConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt

private const val TAG = "GeminiStoryBridge"
private const val PRIMARY_TIMEOUT_MS = 25_000L
private const val FALLBACK_TIMEOUT_MS = 35_000L
private const val TTS_TIMEOUT_MS = 30_000L
private val SAMPLE_RATE_REGEX = Regex("rate=(\\d+)", RegexOption.IGNORE_CASE)

private val TRANSIENT_HTTP_STATUS_REGEX = Regex("\\b(?:429|503|504)\\b")
private val NON_TRANSIENT_HTTP_STATUS_REGEX = Regex("\\b(?:400|401|403)\\b")
private val TRANSIENT_SERVER_ERROR_PHRASES = listOf(
    "unavailable",
    "overloaded",
    "high demand",
    "resource exhausted",
    "resource_exhausted",
    "quota",
    "rate limit",
    "too many requests",
    "deadline exceeded",
)

class GeminiStoryBridge(context: Context) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private val ttsReady = CompletableDeferred<Boolean>()
    private val synthesisWaiters = ConcurrentHashMap<String, CompletableDeferred<Unit>>()
    private var previewPlayer: MediaPlayer? = null
    private var previewTempFile: File? = null

    @Volatile
    private var geminiTtsBlockedUntilMs: Long = 0L

    private val ttsWavCache = java.util.Collections.synchronizedMap(
        object : LinkedHashMap<String, ByteArray>(36, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>?): Boolean {
                return size > 36
            }
        },
    )

    private val narrationSchema = Schema.obj(
        properties = mapOf(
            "title" to Schema.string(description = "Judul singkat cerita atau promo dalam Bahasa Indonesia"),
            "recommendedMood" to Schema.enumeration(
                values = listOf("sedih", "ceria", "epik", "tegang", "damai"),
                description = "Nuansa musik latar yang cocok",
            ),
            "scenes" to Schema.array(
                items = Schema.obj(
                    properties = mapOf(
                        "sceneNumber" to Schema.integer(description = "Nomor urut adegan mulai dari 1"),
                        "narrationText" to Schema.string(
                            description = "Kalimat narasi atau promo alami berbahasa Indonesia untuk dibacakan oleh suara otomatis (1-2 kalimat padat, 10-24 kata).",
                        ),
                        "subtitleText" to Schema.string(
                            description = "Teks subtitle ringkas untuk layar video (maksimal 12 kata).",
                        ),
                    ),
                ),
                description = "Daftar narasi dan subtitle per adegan secara berurutan.",
            ),
        ),
    )

    private fun narrationConfig(level: ThinkingLevel) = generationConfig {
        responseMimeType = "application/json"
        responseSchema = narrationSchema
        maxOutputTokens = 8192
        thinkingConfig = thinkingConfig {
            thinkingLevel = level
        }
    }

    private val primaryNarrationModel by lazy {
        Firebase.ai.generativeModel(
            modelName = "gemini-4-hydrogen",
            generationConfig = narrationConfig(ThinkingLevel.LOW),
        )
    }

    private val fallbackNarrationModel by lazy {
        Firebase.ai.generativeModel(
            modelName = "gemini-3.5-flash-lite",
            generationConfig = narrationConfig(ThinkingLevel.MINIMAL),
        )
    }

    private val youtubeSeoSchema = Schema.obj(
        properties = mapOf(
            "title" to Schema.string(
                description = "Judul video YouTube/Shorts berbahasa Indonesia yang sangat memikat rasa penasaran (high CTR), mengandung kata kunci SEO utama, maksimal 95 karakter, tanpa emoji berlebihan.",
            ),
            "description" to Schema.string(
                description = "Deskripsi video YouTube SEO lengkap dalam Bahasa Indonesia: hook pembuka kuat, ringkasan cerita yang menggugah, ajakan like/komentar/subscribe, serta 5-8 hashtag relevan di bagian paling bawah.",
            ),
            "tags" to Schema.string(
                description = "12 sampai 18 tag atau kata kunci pencarian YouTube dengan SEO sangat kuat yang relevan langsung dengan cerita, dipisahkan koma tanpa simbol pagar.",
            ),
            "thumbnailHeadline" to Schema.string(
                description = "Teks judul thumbnail super singkat (2 sampai 5 kata HURUF BESAR yang memancing klik penonton, tanpa tanda kutip dan tanpa emoji).",
            ),
            "recommendedSceneNumber" to Schema.integer(
                description = "Nomor urut adegan (angka mulai dari 1) yang paling dramatis atau paling menarik untuk gambar latar thumbnail.",
            ),
        ),
        optionalProperties = listOf("thumbnailHeadline", "recommendedSceneNumber"),
    )

    private fun seoConfig(level: ThinkingLevel) = generationConfig {
        responseMimeType = "application/json"
        responseSchema = youtubeSeoSchema
        maxOutputTokens = 4096
        thinkingConfig = thinkingConfig {
            thinkingLevel = level
        }
    }

    private val primarySeoModel by lazy {
        Firebase.ai.generativeModel(
            modelName = "gemini-4-hydrogen",
            generationConfig = seoConfig(ThinkingLevel.LOW),
        )
    }

    private val fallbackSeoModel by lazy {
        Firebase.ai.generativeModel(
            modelName = "gemini-3.5-flash-lite",
            generationConfig = seoConfig(ThinkingLevel.MINIMAL),
        )
    }

    init {
        initTts()
    }

    private fun isIndonesianLocale(locale: Locale?): Boolean {
        if (locale == null) return false
        val lang = locale.language.lowercase(Locale.ROOT)
        val country = locale.country.uppercase(Locale.ROOT)
        return lang == "id" || lang == "in" || lang == "ind" || country == "ID"
    }

    private fun isVoiceUsable(voice: android.speech.tts.Voice): Boolean {
        val features = voice.features
        if (features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) {
            return false
        }
        return true
    }

    private fun initTts() {
        try {
            var probe: TextToSpeech? = null
            probe = TextToSpeech(appContext) { status ->
                val defaultEngine = probe
                if (status == TextToSpeech.SUCCESS && defaultEngine != null) {
                    val installedEngines = runCatching { defaultEngine.engines }.getOrNull().orEmpty()
                    val googlePkg = installedEngines.firstOrNull {
                        it.name == "com.google.android.tts"
                    }?.name
                    val defaultPkg = runCatching { defaultEngine.defaultEngine }.getOrNull()
                    val defaultHasId = hasUsableIndonesianTts(defaultEngine)

                    if (googlePkg != null && defaultPkg != googlePkg) {
                        initPreferredEngine(
                            packageName = googlePkg,
                            fallbackEngine = defaultEngine,
                            fallbackHasId = defaultHasId,
                        )
                    } else if (!defaultHasId) {
                        val alternatePkg = installedEngines.firstOrNull {
                            it.name != defaultPkg
                        }?.name
                        if (alternatePkg != null) {
                            initPreferredEngine(
                                packageName = alternatePkg,
                                fallbackEngine = defaultEngine,
                                fallbackHasId = false,
                            )
                        } else {
                            finalizeTtsEngine(defaultEngine)
                        }
                    } else {
                        finalizeTtsEngine(defaultEngine)
                    }
                } else {
                    runCatching { defaultEngine?.shutdown() }
                    initPreferredEngine(
                        packageName = "com.google.android.tts",
                        fallbackEngine = null,
                        fallbackHasId = false,
                    )
                }
            }
        } catch (err: Exception) {
            Log.e(TAG, "Failed to initialize Android TextToSpeech", err)
            if (!ttsReady.isCompleted) {
                ttsReady.complete(false)
            }
        }
    }

    private fun initPreferredEngine(
        packageName: String,
        fallbackEngine: TextToSpeech?,
        fallbackHasId: Boolean,
    ) {
        mainHandler.post {
            try {
                var candidate: TextToSpeech? = null
                candidate = TextToSpeech(
                    appContext,
                    { status ->
                        val preferred = candidate
                        if (status == TextToSpeech.SUCCESS && preferred != null) {
                            val preferredHasId = hasUsableIndonesianTts(preferred)
                            if (preferredHasId || !fallbackHasId || fallbackEngine == null) {
                                runCatching { fallbackEngine?.shutdown() }
                                finalizeTtsEngine(preferred)
                            } else {
                                runCatching { preferred.shutdown() }
                                finalizeTtsEngine(fallbackEngine)
                            }
                        } else {
                            runCatching { preferred?.shutdown() }
                            if (fallbackEngine != null) {
                                finalizeTtsEngine(fallbackEngine)
                            } else if (!ttsReady.isCompleted) {
                                ttsReady.complete(false)
                            }
                        }
                    },
                    packageName,
                )
            } catch (err: Exception) {
                Log.w(TAG, "Failed to bind preferred TTS engine $packageName", err)
                if (fallbackEngine != null) {
                    finalizeTtsEngine(fallbackEngine)
                } else if (!ttsReady.isCompleted) {
                    ttsReady.complete(false)
                }
            }
        }
    }

    private fun finalizeTtsEngine(engine: TextToSpeech) {
        engine.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        val indonesian = Locale.forLanguageTag("id-ID")
        val res = runCatching { engine.setLanguage(indonesian) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)
        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
            Log.w(TAG, "Indonesian system TTS lang res=$res; checking voices=${engine.voices?.size ?: 0}")
        }
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) = Unit

            override fun onDone(utteranceId: String?) {
                if (utteranceId != null) {
                    synthesisWaiters.remove(utteranceId)?.complete(Unit)
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                if (utteranceId != null) {
                    synthesisWaiters.remove(utteranceId)?.completeExceptionally(
                        IllegalStateException("Gagal membuat audio suara dari teks."),
                    )
                }
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                if (utteranceId != null) {
                    synthesisWaiters.remove(utteranceId)?.completeExceptionally(
                        IllegalStateException("Android TTS error code: $errorCode"),
                    )
                }
            }
        })
        tts = engine
        if (!ttsReady.isCompleted) {
            ttsReady.complete(true)
        }
    }

    private fun isQuotaFailure(e: Exception): Boolean {
        if (e is QuotaExceededException) return true
        val msg = e.message.orEmpty().lowercase(Locale.ROOT)
        return "quota" in msg ||
            "rate limit" in msg ||
            "rate-limit" in msg ||
            "resource_exhausted" in msg ||
            "resource exhausted" in msg ||
            "too many requests" in msg ||
            TRANSIENT_HTTP_STATUS_REGEX.containsMatchIn(msg)
    }

    private fun markGeminiTtsQuotaIfNeeded(e: Exception) {
        if (isQuotaFailure(e)) {
            geminiTtsBlockedUntilMs = System.currentTimeMillis() + 30 * 60_000L
            Log.w(TAG, "Gemini TTS quota reached; routing TTS requests to Android Indonesian TTS for 30 min")
        }
    }

    private fun isGeminiTtsAvailableNow(): Boolean =
        System.currentTimeMillis() >= geminiTtsBlockedUntilMs

    private fun formatFriendlyTtsError(e: Exception?): String {
        if (e != null && isQuotaFailure(e)) {
            return "Kuota suara Gemini AI harian sudah penuh dan mesin suara Indonesia di perangkat belum aktif. Aktifkan Google Text-to-Speech (Indonesia) di Pengaturan HP, atau rekam/pasang suara Anda sendiri."
        }
        val raw = e?.localizedMessage?.trim().orEmpty()
        return if (raw.isEmpty() || raw.length > 160) {
            "Gagal membuat suara Indonesia. Periksa koneksi internet atau aktifkan Google Text-to-Speech Bahasa Indonesia di perangkat."
        } else {
            "Gagal membuat suara Indonesia ($raw)."
        }
    }

    private fun isTransientAiFailure(e: Exception): Boolean {
        if (e is RequestTimeoutException || e is QuotaExceededException) {
            return true
        }
        if (e is ServerException) {
            val message = e.message.orEmpty().lowercase()
            if ("app check" in message || NON_TRANSIENT_HTTP_STATUS_REGEX.containsMatchIn(message)) {
                return false
            }
            return TRANSIENT_HTTP_STATUS_REGEX.containsMatchIn(message) ||
                TRANSIENT_SERVER_ERROR_PHRASES.any { phrase -> phrase in message }
        }
        return false
    }

    private suspend fun <T> runWithFallback(
        primary: GenerativeModel,
        fallback: GenerativeModel,
        block: suspend (GenerativeModel) -> T,
    ): T {
        try {
            return withTimeout(PRIMARY_TIMEOUT_MS) { block(primary) }
        } catch (e: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            Log.w(TAG, "Primary model timed out after ${PRIMARY_TIMEOUT_MS}ms; falling back", e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!isTransientAiFailure(e)) {
                throw e
            }
            Log.w(TAG, "Primary model hit transient error; falling back", e)
        }
        return withTimeout(FALLBACK_TIMEOUT_MS) { block(fallback) }
    }

    suspend fun generateAutoNarration(payloadJson: String): JSONObject = withContext(Dispatchers.IO) {
        val input = JSONObject(payloadJson)
        val promptTopic = input.optString("prompt", "").trim()
        val styleMode = input.optString("style", "Otomatis").trim()
        val sceneCount = input.optInt("sceneCount", 1).coerceIn(1, 60)
        val existingNarrations = input.optJSONArray("existingNarrations") ?: JSONArray()
        val imagesArray = input.optJSONArray("imagesBase64") ?: JSONArray()

        val bitmaps = mutableListOf<Pair<Int, Bitmap>>()
        for (i in 0 until minOf(imagesArray.length(), 8)) {
            val item = imagesArray.optJSONObject(i) ?: continue
            val sceneNum = item.optInt("sceneNumber", i + 1)
            val b64 = item.optString("base64", "")
            if (b64.isNotBlank()) {
                val decoded = decodeScaledBitmap(b64, maxSide = 448)
                if (decoded != null) {
                    bitmaps.add(sceneNum to decoded)
                }
            }
        }

        val existingHints = buildString {
            for (i in 0 until minOf(existingNarrations.length(), sceneCount)) {
                val line = existingNarrations.optString(i, "").trim()
                if (line.isNotEmpty()) {
                    appendLine("Adegan ${i + 1}: $line")
                }
            }
        }

        val systemInstructionText = buildString {
            appendLine("Kamu adalah penulis naskah video pendek dan narasi promo berbahasa Indonesia.")
            appendLine("Tugasmu memotong, membagi, atau mengembangkan topik/prompt pengguna menjadi tepat $sceneCount adegan secara berurutan (Adegan 1 hingga Adegan $sceneCount).")
            appendLine("Gaya penyampaian: $styleMode.")
            if (promptTopic.isNotEmpty()) {
                appendLine("Prompt / teks cerita / arahan pengguna:")
                appendLine(promptTopic)
                appendLine("Instruksi pemotongan adegan: Pecah dan distribusikan seluruh isi prompt/cerita pengguna di atas secara merata, logis, dan berurutan agar pas menjadi tepat $sceneCount adegan. Jika pengguna menuliskan beberapa kalimat, poin, paragraf, atau daftar adegan, potong sesuai urutan menjadi $sceneCount bagian yang saling menyambung tanpa ada adegan kosong.")
            } else {
                appendLine("Tidak ada topik tertulis; simpulkan alur cerita atau promo yang menarik dari gambar adegan yang dilampirkan lalu bagi merata menjadi tepat $sceneCount adegan.")
            }
            if (existingHints.isNotEmpty()) {
                appendLine("Catatan teks adegan yang sudah ada (sesuaikan/bagi ulang menjadi $sceneCount adegan):")
                appendLine(existingHints)
            }
            appendLine("Aturan ketat:")
            appendLine("1. Wajib menghasilkan tepat $sceneCount item pada array 'scenes', berurutan sceneNumber 1 sampai $sceneCount.")
            appendLine("2. 'narrationText' harus alami, komunikatif, siap dibacakan suara manusia/TTS dalam Bahasa Indonesia (tanpa emoji, tanpa tanda baca aneh).")
            appendLine("3. 'subtitleText' maksimal 12 kata agar terbaca jelas di tengah/bawah video.")
        }

        val requestContent = content {
            text(systemInstructionText)
            for ((sceneNum, bmp) in bitmaps) {
                text("Referensi visual Adegan $sceneNum:")
                image(bmp)
            }
        }

        try {
            val rawJson = runWithFallback(primaryNarrationModel, fallbackNarrationModel) { model ->
                val buffer = StringBuilder()
                model.generateContentStream(requestContent).collect { chunk ->
                    buffer.append(chunk.text.orEmpty())
                }
                buffer.toString()
            }
            if (rawJson.isBlank()) {
                throw IllegalStateException("Model Gemini mengembalikan respons kosong.")
            }
            JSONObject(rawJson)
        } finally {
            bitmaps.forEach { (_, bmp) ->
                if (!bmp.isRecycled) bmp.recycle()
            }
        }
    }

    suspend fun generateYouTubeSeo(payloadJson: String): JSONObject = withContext(Dispatchers.IO) {
        val input = JSONObject(payloadJson)
        val projectTitle = input.optString("projectTitle", "").trim()
        val platform = input.optString("platform", "youtube").trim()
        val styleMode = input.optString("style", "Otomatis").trim()
        val rawStory = input.optString("rawStory", "").trim()
        val aiPrompt = input.optString("aiPrompt", "").trim()
        val narrationsArray = input.optJSONArray("narrations") ?: JSONArray()

        val sceneSummary = buildString {
            for (i in 0 until minOf(narrationsArray.length(), 60)) {
                val line = narrationsArray.optString(i, "").trim()
                if (line.isNotEmpty()) {
                    appendLine("Adegan ${i + 1}: $line")
                }
            }
        }

        val platformLabel = when (platform) {
            "youtube_shorts" -> "YouTube Shorts (video vertikal singkat)"
            "facebook" -> "Facebook Video / Reels"
            else -> "YouTube (video panjang / reguler)"
        }

        val seoPrompt = buildString {
            appendLine("Kamu adalah pakar SEO YouTube dan copywriter viral berbahasa Indonesia.")
            appendLine("Buat metadata publikasi optimal untuk platform: $platformLabel.")
            appendLine("Gaya konten: $styleMode.")
            if (projectTitle.isNotEmpty()) {
                appendLine("Judul proyek awal: $projectTitle")
            }
            if (aiPrompt.isNotEmpty()) {
                appendLine("Topik / prompt cerita: $aiPrompt")
            }
            if (rawStory.isNotEmpty()) {
                appendLine("Naskah cerita lengkap:")
                appendLine(rawStory.take(4000))
            }
            if (sceneSummary.isNotEmpty()) {
                appendLine("Ringkasan narasi setiap adegan:")
                appendLine(sceneSummary.take(5000))
            }
            appendLine()
            appendLine("Instruksi wajib SEO:")
            appendLine("1. title: Judul berbahasa Indonesia yang kuat, memancing rasa penasaran alami, mengandung kata kunci utama yang dicari penonton di awal judul, panjang ideal 45-90 karakter (maksimal 95 karakter).")
            appendLine("2. description: Deskripsi lengkap yang kaya kata kunci SEO alami sesuai cerita tersebut — mulai dengan 2 kalimat hook kuat di baris pertama, lanjutkan rangkuman kisah yang menyentuh/informatif, tambahkan ajakan Like, Komentar, & Subscribe, dan akhiri dengan 5-8 hashtag relevan (sertakan #Shorts jika platform YouTube Shorts).")
            appendLine("3. tags: 12-18 kata kunci/frasa pencarian SEO yang paling kuat dan relevan dengan cerita tersebut (gabungan short-tail dan long-tail keyword), dipisahkan tanda koma tanpa simbol #.")
            appendLine("4. thumbnailHeadline: 2-5 kata HURUF BESAR paling memikat untuk teks besar di gambar thumbnail (tanpa emoji dan tanpa tanda kutip).")
            appendLine("5. recommendedSceneNumber: Nomor adegan (angka bulat 1 sampai ${maxOf(1, narrationsArray.length())}) yang momennya paling klimaks untuk gambar latar thumbnail.")
        }

        val rawJson = runWithFallback(primarySeoModel, fallbackSeoModel) { model ->
            val buffer = StringBuilder()
            model.generateContentStream(seoPrompt).collect { chunk ->
                buffer.append(chunk.text.orEmpty())
            }
            buffer.toString()
        }
        if (rawJson.isBlank()) {
            throw IllegalStateException("Gemini mengembalikan respons SEO kosong.")
        }
        JSONObject(rawJson)
    }

    private fun decodeScaledBitmap(base64Str: String, maxSide: Int): Bitmap? {
        return try {
            val clean = base64Str.substringAfter("base64,", base64Str)
            val bytes = Base64.decode(clean, Base64.DEFAULT)
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            var sample = 1
            while (opts.outWidth / sample > maxSide || opts.outHeight / sample > maxSide) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
        } catch (_: Exception) {
            null
        }
    }

    suspend fun getVoices(): JSONArray = withContext(Dispatchers.Default) {
        val ready = withTimeoutOrNull(4_000L) { ttsReady.await() } == true
        val arr = JSONArray()
        if (!ready) return@withContext arr

        val voices = runCatching { tts?.voices?.toList().orEmpty() }.getOrDefault(emptyList())
            .filter { isIndonesianLocale(it.locale) && isVoiceUsable(it) }
            .sortedWith(
                compareBy<android.speech.tts.Voice> { it.isNetworkConnectionRequired }
                    .thenBy { it.name },
            )
            .take(24)

        var idxId = 1
        voices.forEach { voice ->
            val langTag = voice.locale.toLanguageTag()
            val suffix = if (voice.isNetworkConnectionRequired) "Online" else "Lokal"
            val friendlyLabel = "Suara Indonesia ${idxId++} ($suffix)"
            arr.put(
                JSONObject().apply {
                    put("voiceURI", voice.name)
                    put("name", friendlyLabel)
                    put("rawName", voice.name)
                    put("lang", langTag)
                    put("local", !voice.isNetworkConnectionRequired)
                },
            )
        }
        arr
    }

    suspend fun speakPreview(
        text: String,
        voiceName: String?,
        rate: Float,
        pitch: Float,
        geminiVoice: String? = null,
    ): Boolean = withContext(Dispatchers.IO) {
        val cleanText = text.trim()
        if (cleanText.isEmpty()) return@withContext false

        stopSpeaking()

        val chosenGeminiVoice = geminiVoice.orEmpty().ifBlank { "Charon" }
        val cacheKey = "$cleanText|$chosenGeminiVoice|${voiceName.orEmpty()}|${(rate * 10).roundToInt()}|${(pitch * 10).roundToInt()}"
        val cached = ttsWavCache[cacheKey]
        if (cached != null) {
            playWavBytesNatively(cached)
            return@withContext true
        }

        if (isGeminiTtsAvailableNow()) {
            try {
                val wavBytes = synthesizeGeminiWavBytes(
                    text = cleanText,
                    geminiVoice = chosenGeminiVoice,
                    rate = rate,
                )
                ttsWavCache[cacheKey] = wavBytes
                playWavBytesNatively(wavBytes)
                return@withContext true
            } catch (err: CancellationException) {
                throw err
            } catch (err: Exception) {
                markGeminiTtsQuotaIfNeeded(err)
                Log.w(TAG, "Gemini TTS preview failed, checking local Indonesian Android TTS", err)
            }
        }

        val ready = withTimeoutOrNull(4_000L) { ttsReady.await() } == true
        val engine = tts ?: return@withContext false
        if (!ready || !hasUsableIndonesianTts(engine)) {
            return@withContext false
        }

        withContext(Dispatchers.Main) {
            applyVoiceSettings(engine, voiceName, rate, pitch, preferOffline = false)
            val params = Bundle().apply {
                putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
            }
            val uttId = "preview_${UUID.randomUUID()}"
            engine.speak(cleanText, TextToSpeech.QUEUE_FLUSH, params, uttId) == TextToSpeech.SUCCESS
        }
    }

    private suspend fun playWavBytesNatively(wavBytes: ByteArray) = withContext(Dispatchers.Main) {
        releasePreviewPlayer()
        val tempFile = File(appContext.cacheDir, "preview_${UUID.randomUUID()}.wav")
        tempFile.writeBytes(wavBytes)
        previewTempFile = tempFile

        val player = MediaPlayer().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            setDataSource(tempFile.absolutePath)
            setOnCompletionListener {
                releasePreviewPlayer()
            }
            setOnErrorListener { _, _, _ ->
                releasePreviewPlayer()
                true
            }
            prepare()
            start()
        }
        previewPlayer = player
    }

    private fun releasePreviewPlayer() {
        try {
            previewPlayer?.stop()
        } catch (_: Exception) {
            // ignore
        }
        try {
            previewPlayer?.release()
        } catch (_: Exception) {
            // ignore
        }
        previewPlayer = null
        previewTempFile?.let { file ->
            if (file.exists()) {
                file.delete()
            }
        }
        previewTempFile = null
    }

    fun stopSpeaking() {
        releasePreviewPlayer()
        try {
            tts?.stop()
        } catch (_: Exception) {
            // ignore
        }
    }

    suspend fun synthesizeToWavBase64(
        text: String,
        voiceName: String?,
        rate: Float,
        pitch: Float,
        geminiVoice: String? = null,
        allowGemini: Boolean = true,
    ): JSONObject = withContext(Dispatchers.IO) {
        val cleanText = text.trim()
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("Teks narasi kosong, tidak dapat disintesis ke audio.")
        }

        val chosenGeminiVoice = geminiVoice.orEmpty().ifBlank { "Charon" }
        val cacheKey = "$cleanText|$chosenGeminiVoice|${voiceName.orEmpty()}|${(rate * 10).roundToInt()}|${(pitch * 10).roundToInt()}"
        ttsWavCache[cacheKey]?.let { cachedBytes ->
            return@withContext buildWavJsonResult(cachedBytes, engineLabel = "cached")
        }

        val ready = withTimeoutOrNull(5_000L) { ttsReady.await() } == true
        val engine = tts
        val localAvailable = ready && engine != null && hasUsableIndonesianTts(engine)

        var lastFailure: Exception? = null

        // Use Gemini TTS first only when allowed (small projects / previews) and quota is healthy
        if (allowGemini && isGeminiTtsAvailableNow()) {
            try {
                val wavBytes = synthesizeGeminiWavBytes(
                    text = cleanText,
                    geminiVoice = chosenGeminiVoice,
                    rate = rate,
                )
                ttsWavCache[cacheKey] = wavBytes
                return@withContext buildWavJsonResult(wavBytes, engineLabel = "gemini-tts:$chosenGeminiVoice")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastFailure = e
                markGeminiTtsQuotaIfNeeded(e)
                Log.w(TAG, "Gemini TTS synthesis failed for voice=$chosenGeminiVoice, using local TTS fallback", e)
            }
        }

        // Fast, unlimited Indonesian Android TTS (Google Speech Services / system Indonesian TTS)
        if (localAvailable && engine != null) {
            try {
                val localBytes = synthesizeWithLocalAndroidTts(engine, cleanText, voiceName, rate, pitch)
                ttsWavCache[cacheKey] = localBytes
                return@withContext buildWavJsonResult(localBytes, engineLabel = "android-tts")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastFailure = lastFailure ?: e
                Log.w(TAG, "Local Android TTS synthesis failed", e)
            }
        }

        // Last-chance Gemini fallback if local TTS wasn't available when allowGemini was false
        if (!allowGemini && isGeminiTtsAvailableNow()) {
            try {
                val wavBytes = synthesizeGeminiWavBytes(
                    text = cleanText,
                    geminiVoice = chosenGeminiVoice,
                    rate = rate,
                )
                ttsWavCache[cacheKey] = wavBytes
                return@withContext buildWavJsonResult(wavBytes, engineLabel = "gemini-tts:$chosenGeminiVoice")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastFailure = e
                markGeminiTtsQuotaIfNeeded(e)
            }
        }

        throw IllegalStateException(formatFriendlyTtsError(lastFailure), lastFailure)
    }

    private fun buildWavJsonResult(wavBytes: ByteArray, engineLabel: String): JSONObject {
        val durationSec = parseWavDurationSec(wavBytes)
        val base64 = Base64.encodeToString(wavBytes, Base64.NO_WRAP)
        return JSONObject().apply {
            put("base64", base64)
            put("mimeType", "audio/wav")
            put("durationSec", durationSec)
            put("sizeBytes", wavBytes.size)
            put("engine", engineLabel)
        }
    }

    @OptIn(PublicPreviewAPI::class)
    private suspend fun synthesizeGeminiWavBytes(
        text: String,
        geminiVoice: String,
        rate: Float,
    ): ByteArray {
        val model = Firebase.ai.generativeModel(
            modelName = "gemini-3.1-flash-tts-preview",
            generationConfig = generationConfig {
                responseModalities = listOf(ResponseModality.AUDIO)
                speechConfig = SpeechConfig(
                    voice = Voice(geminiVoice),
                    languageCode = "id-ID",
                )
            },
        )

        val response = withTimeout(TTS_TIMEOUT_MS) {
            model.generateContent(text)
        }

        val audioPart = response.inlineDataParts.firstOrNull { part ->
            part.mimeType.startsWith("audio/", ignoreCase = true)
        } ?: response.inlineDataParts.firstOrNull()
            ?: throw IllegalStateException("Gemini TTS tidak mengembalikan data audio.")

        val rawBytes = audioPart.inlineData
        if (rawBytes.isEmpty()) {
            throw IllegalStateException("Audio suara dari Gemini TTS kosong.")
        }

        val isAlreadyWav = rawBytes.size >= 12 &&
            String(rawBytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
            String(rawBytes, 8, 4, Charsets.US_ASCII) == "WAVE"

        if (isAlreadyWav) {
            return applySpeedToWavIfNeeded(rawBytes, rate)
        }

        val sampleRate = SAMPLE_RATE_REGEX.find(audioPart.mimeType)
            ?.groupValues?.getOrNull(1)?.toIntOrNull()
            ?: 24_000

        val adjustedPcm = if (abs(rate - 1.0f) >= 0.04f) {
            resamplePcm16(rawBytes, rate.coerceIn(0.65f, 1.55f))
        } else {
            rawBytes
        }

        return wrapPcmAsWav(adjustedPcm, sampleRate = sampleRate, channels = 1, bitsPerSample = 16)
    }

    private fun applySpeedToWavIfNeeded(wavBytes: ByteArray, rate: Float): ByteArray {
        if (abs(rate - 1.0f) < 0.04f || wavBytes.size < 44) return wavBytes
        return try {
            val buf = ByteBuffer.wrap(wavBytes).order(ByteOrder.LITTLE_ENDIAN)
            val channels = buf.getShort(22).toInt().coerceAtLeast(1)
            val sampleRate = buf.getInt(24).coerceAtLeast(8000)
            val bitsPerSample = buf.getShort(34).toInt().coerceAtLeast(16)
            if (channels != 1 || bitsPerSample != 16) return wavBytes

            var offset = 12
            var dataOffset = -1
            var dataSize = 0
            while (offset + 8 <= wavBytes.size) {
                val chunkId = String(wavBytes, offset, 4, Charsets.US_ASCII)
                val chunkSize = buf.getInt(offset + 4)
                if (chunkId == "data" && offset + 8 + chunkSize <= wavBytes.size) {
                    dataOffset = offset + 8
                    dataSize = chunkSize
                    break
                }
                offset += 8 + chunkSize + (chunkSize and 1)
            }
            if (dataOffset < 0 || dataSize <= 0) return wavBytes
            val pcm = wavBytes.copyOfRange(dataOffset, dataOffset + dataSize)
            val resampled = resamplePcm16(pcm, rate.coerceIn(0.65f, 1.55f))
            wrapPcmAsWav(resampled, sampleRate = sampleRate, channels = 1, bitsPerSample = 16)
        } catch (_: Exception) {
            wavBytes
        }
    }

    private fun resamplePcm16(pcmBytes: ByteArray, speedFactor: Float): ByteArray {
        val sampleCount = pcmBytes.size / 2
        if (sampleCount < 4) return pcmBytes

        val inBuf = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN)
        val inSamples = ShortArray(sampleCount) { idx -> inBuf.getShort(idx * 2) }

        val outCount = (sampleCount / speedFactor).roundToInt().coerceAtLeast(2)
        val outBuf = ByteBuffer.allocate(outCount * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until outCount) {
            val srcPos = (i * speedFactor).coerceIn(0f, (sampleCount - 1).toFloat())
            val idx0 = srcPos.toInt()
            val idx1 = minOf(sampleCount - 1, idx0 + 1)
            val frac = srcPos - idx0
            val interp = inSamples[idx0] * (1f - frac) + inSamples[idx1] * frac
            outBuf.putShort(interp.roundToInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
        }
        return outBuf.array()
    }

    private fun wrapPcmAsWav(
        pcmBytes: ByteArray,
        sampleRate: Int,
        channels: Int,
        bitsPerSample: Int,
    ): ByteArray {
        val byteRate = sampleRate * channels * bitsPerSample / 8
        val blockAlign = channels * bitsPerSample / 8
        val dataSize = pcmBytes.size
        val chunkSize = 36 + dataSize

        val out = ByteArrayOutputStream(44 + dataSize)
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII))
        header.putInt(chunkSize)
        header.put("WAVE".toByteArray(Charsets.US_ASCII))
        header.put("fmt ".toByteArray(Charsets.US_ASCII))
        header.putInt(16) // PCM fmt chunk size
        header.putShort(1) // PCM format
        header.putShort(channels.toShort())
        header.putInt(sampleRate)
        header.putInt(byteRate)
        header.putShort(blockAlign.toShort())
        header.putShort(bitsPerSample.toShort())
        header.put("data".toByteArray(Charsets.US_ASCII))
        header.putInt(dataSize)
        out.write(header.array())
        out.write(pcmBytes)
        return out.toByteArray()
    }

    private fun hasUsableIndonesianTts(engine: TextToSpeech): Boolean {
        val availTag = runCatching { engine.isLanguageAvailable(Locale.forLanguageTag("id-ID")) }.getOrDefault(-2)
        val availId = runCatching { engine.isLanguageAvailable(Locale("id", "ID")) }.getOrDefault(-2)
        val availIn = runCatching { engine.isLanguageAvailable(Locale("in", "ID")) }.getOrDefault(-2)
        if (maxOf(availTag, availId, availIn) >= TextToSpeech.LANG_AVAILABLE) {
            return true
        }
        return runCatching {
            engine.voices?.any { isIndonesianLocale(it.locale) && isVoiceUsable(it) } == true
        }.getOrDefault(false)
    }

    private suspend fun synthesizeWithLocalAndroidTts(
        engine: TextToSpeech,
        cleanText: String,
        voiceName: String?,
        rate: Float,
        pitch: Float,
    ): ByteArray {
        val idVoices = runCatching {
            engine.voices?.toList().orEmpty()
                .filter { isIndonesianLocale(it.locale) && isVoiceUsable(it) }
                .sortedWith(
                    compareBy<android.speech.tts.Voice> { it.isNetworkConnectionRequired }
                        .thenBy { it.name },
                )
        }.getOrDefault(emptyList())

        val candidates = linkedSetOf<String?>()
        if (!voiceName.isNullOrBlank() && idVoices.any { it.name == voiceName }) {
            candidates.add(voiceName)
        }
        idVoices.firstOrNull { !it.isNetworkConnectionRequired }?.let { candidates.add(it.name) }
        idVoices.firstOrNull()?.let { candidates.add(it.name) }
        candidates.add(null) // Plain Locale("id", "ID") fallback

        var lastError: Exception? = null
        for (candidateVoice in candidates.take(3)) {
            try {
                return synthesizeSingleAttemptLocalTts(
                    engine = engine,
                    cleanText = cleanText,
                    voiceName = candidateVoice,
                    rate = rate,
                    pitch = pitch,
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastError = e
                Log.w(TAG, "Local TTS attempt failed with voice=${candidateVoice ?: "default-id"}", e)
            }
        }
        throw lastError ?: IllegalStateException("Android TextToSpeech Bahasa Indonesia tidak merespons.")
    }

    private suspend fun synthesizeSingleAttemptLocalTts(
        engine: TextToSpeech,
        cleanText: String,
        voiceName: String?,
        rate: Float,
        pitch: Float,
    ): ByteArray {
        val outFile = File(appContext.cacheDir, "tts_${UUID.randomUUID()}.wav")
        val uttId = "synth_${UUID.randomUUID()}"
        val waiter = CompletableDeferred<Unit>()
        synthesisWaiters[uttId] = waiter

        try {
            withContext(Dispatchers.Main) {
                applyVoiceSettings(engine, voiceName, rate, pitch, preferOffline = voiceName == null)
                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
                }
                val res = engine.synthesizeToFile(cleanText, params, outFile, uttId)
                if (res != TextToSpeech.SUCCESS) {
                    synthesisWaiters.remove(uttId)
                    throw IllegalStateException("Android TextToSpeech gagal memulai sintesis file WAV.")
                }
            }

            withTimeout(25_000L) { waiter.await() }

            if (!outFile.exists() || outFile.length() <= 44L) {
                throw IllegalStateException("File audio WAV hasil TTS kosong.")
            }

            return outFile.readBytes()
        } finally {
            synthesisWaiters.remove(uttId)
            if (outFile.exists()) {
                outFile.delete()
            }
        }
    }

    private fun applyVoiceSettings(
        engine: TextToSpeech,
        voiceName: String?,
        rate: Float,
        pitch: Float,
        preferOffline: Boolean,
    ) {
        engine.setSpeechRate(rate.coerceIn(0.5f, 2.0f))
        engine.setPitch(pitch.coerceIn(0.5f, 2.0f))

        val idVoices = runCatching {
            engine.voices?.toList().orEmpty()
                .filter { isIndonesianLocale(it.locale) && isVoiceUsable(it) }
                .sortedWith(
                    compareBy<android.speech.tts.Voice> { it.isNetworkConnectionRequired }
                        .thenBy { it.name },
                )
        }.getOrDefault(emptyList())

        if (!voiceName.isNullOrBlank()) {
            val matched = idVoices.firstOrNull { it.name == voiceName }
            if (matched != null) {
                engine.voice = matched
                return
            }
        }

        val picked = if (preferOffline) {
            idVoices.firstOrNull { !it.isNetworkConnectionRequired } ?: idVoices.firstOrNull()
        } else {
            idVoices.firstOrNull()
        }

        if (picked != null) {
            engine.voice = picked
        } else {
            val res = engine.setLanguage(Locale.forLanguageTag("id-ID"))
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                engine.language = Locale("in", "ID")
            }
        }
    }

    private fun parseWavDurationSec(wavBytes: ByteArray): Double {
        if (wavBytes.size < 44) return 4.0
        return try {
            val buf = ByteBuffer.wrap(wavBytes).order(ByteOrder.LITTLE_ENDIAN)
            val byteRate = buf.getInt(28)
            var dataSize = 0
            var offset = 12
            while (offset + 8 <= wavBytes.size) {
                val chunkId = String(wavBytes, offset, 4, Charsets.US_ASCII)
                val chunkSize = buf.getInt(offset + 4)
                if (chunkId == "data") {
                    dataSize = chunkSize
                    break
                }
                offset += 8 + chunkSize + (chunkSize and 1)
            }
            if (byteRate > 0 && dataSize > 0) {
                (dataSize.toDouble() / byteRate.toDouble()).coerceAtLeast(0.8)
            } else {
                4.0
            }
        } catch (_: Exception) {
            4.0
        }
    }

    fun shutdown() {
        releasePreviewPlayer()
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) {
            // ignore
        }
    }
}
