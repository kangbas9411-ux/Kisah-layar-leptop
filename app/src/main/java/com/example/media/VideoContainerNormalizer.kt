package com.example.media

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.util.Log
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer

data class NormalizedVideoResult(
    val file: File,
    val fileName: String,
    val mimeType: String,
    val durationMs: Long,
    val createdTempFile: Boolean,
)

/**
 * Ensures exported/shared/uploaded videos always have valid container duration metadata
 * and converts fragmented MP4 (fMP4 produced by Chromium/WebView MediaRecorder) into
 * standard non-fragmented MP4 using MediaExtractor + MediaMuxer (lossless, no re-encode).
 */
object VideoContainerNormalizer {
    private const val TAG = "VideoContainerNorm"
    private const val MIN_BUFFER_BYTES = 256 * 1024
    private const val MAX_BUFFER_BYTES = 4 * 1024 * 1024

    fun normalizeVideoFile(
        inputFile: File,
        cacheDir: File,
        fileName: String,
        mimeType: String,
        hintDurationMs: Long = 0L,
    ): NormalizedVideoResult {
        if (!inputFile.exists() || inputFile.length() < 32L) {
            return NormalizedVideoResult(inputFile, fileName, mimeType, 0L, false)
        }

        val header = readHeaderBytes(inputFile, 16)
        val isMp4 = isMp4Header(header) || mimeType.equals("video/mp4", ignoreCase = true)
        val isWebm = isWebmHeader(header) || mimeType.equals("video/webm", ignoreCase = true)

        val initialDurationMs = probeDurationMs(inputFile)

        if (isMp4) {
            val isFragmented = runCatching { hasMp4TopLevelBox(inputFile, "moof") }.getOrDefault(false)
            if (isFragmented || initialDurationMs <= 0L) {
                val remuxFile = File(cacheDir, "norm_${System.nanoTime()}_${safeMp4Name(fileName)}")
                val remuxOk = remuxMp4Lossless(inputFile, remuxFile)
                if (remuxOk && remuxFile.exists() && remuxFile.length() > 128L) {
                    val remuxDuration = probeDurationMs(remuxFile)
                    if (remuxDuration > 0L || initialDurationMs <= 0L) {
                        val finalDuration = maxOf(remuxDuration, initialDurationMs, hintDurationMs)
                        return NormalizedVideoResult(
                            file = remuxFile,
                            fileName = safeMp4Name(fileName),
                            mimeType = "video/mp4",
                            durationMs = finalDuration,
                            createdTempFile = true,
                        )
                    }
                }
                runCatching { remuxFile.delete() }
            }
            return NormalizedVideoResult(
                file = inputFile,
                fileName = fileName,
                mimeType = "video/mp4",
                durationMs = maxOf(initialDurationMs, hintDurationMs),
                createdTempFile = false,
            )
        }

        if (isWebm) {
            var currentDuration = initialDurationMs
            if (currentDuration <= 0L) {
                val patchedFile = File(cacheDir, "norm_${System.nanoTime()}_$fileName")
                val patchedOk = patchWebmDurationCopy(
                    sourceFile = inputFile,
                    destFile = patchedFile,
                    fallbackDurationMs = hintDurationMs,
                )
                if (patchedOk && patchedFile.exists() && patchedFile.length() > 32L) {
                    val afterDuration = probeDurationMs(patchedFile)
                    currentDuration = maxOf(afterDuration, hintDurationMs)
                    if (afterDuration > 0L) {
                        return NormalizedVideoResult(
                            file = patchedFile,
                            fileName = fileName,
                            mimeType = "video/webm",
                            durationMs = currentDuration,
                            createdTempFile = true,
                        )
                    }
                }
                runCatching { patchedFile.delete() }
            }
            return NormalizedVideoResult(
                file = inputFile,
                fileName = fileName,
                mimeType = "video/webm",
                durationMs = maxOf(currentDuration, hintDurationMs),
                createdTempFile = false,
            )
        }

        return NormalizedVideoResult(
            file = inputFile,
            fileName = fileName,
            mimeType = mimeType,
            durationMs = maxOf(initialDurationMs, hintDurationMs),
            createdTempFile = false,
        )
    }

    fun probeDurationMs(file: File): Long {
        if (!file.exists() || file.length() == 0L) return 0L
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(file.absolutePath)
            val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
            raw?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
        } catch (_: Exception) {
            0L
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun remuxMp4Lossless(inputFile: File, outputFile: File): Boolean {
        val extractor = MediaExtractor()
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        return try {
            extractor.setDataSource(inputFile.absolutePath)
            val trackCount = extractor.trackCount
            if (trackCount <= 0) return false

            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            val trackMap = LinkedHashMap<Int, Int>() // extractorTrack -> muxerTrack
            var maxBufferSize = MIN_BUFFER_BYTES
            var hasVideoTrack = false

            for (i in 0 until trackCount) {
                val format = extractor.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME).orEmpty().lowercase()
                val isSupportedVideo = mime.startsWith("video/") &&
                    (mime.contains("avc") || mime.contains("hevc") || mime.contains("mp4v"))
                val isSupportedAudio = mime.startsWith("audio/") &&
                    (mime.contains("mp4a") || mime.contains("aac"))
                if (!isSupportedVideo && !isSupportedAudio) continue

                val muxTrack = runCatching { muxer.addTrack(format) }.getOrNull() ?: continue
                trackMap[i] = muxTrack
                extractor.selectTrack(i)
                if (isSupportedVideo) hasVideoTrack = true
                val declaredMax = runCatching { format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE) }
                    .getOrDefault(0)
                if (declaredMax > maxBufferSize) {
                    maxBufferSize = declaredMax.coerceAtMost(MAX_BUFFER_BYTES)
                }
            }

            if (trackMap.isEmpty() || !hasVideoTrack) {
                return false
            }

            muxer.start()
            muxerStarted = true

            val buffer = ByteBuffer.allocate(maxBufferSize)
            val bufferInfo = MediaCodec.BufferInfo()
            val firstPtsByTrack = HashMap<Int, Long>()
            val lastPtsByTrack = HashMap<Int, Long>()
            var writtenSamples = 0

            while (true) {
                val trackIndex = extractor.sampleTrackIndex
                if (trackIndex < 0) break

                val muxTrack = trackMap[trackIndex]
                if (muxTrack == null) {
                    extractor.advance()
                    continue
                }

                buffer.clear()
                val sampleSize = extractor.readSampleData(buffer, 0)
                if (sampleSize < 0) break

                val rawFlags = extractor.sampleFlags
                val isCodecConfig = (rawFlags and MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME) != 0 && sampleSize == 0
                if (sampleSize > 0 && !isCodecConfig) {
                    val rawPts = extractor.sampleTime.coerceAtLeast(0L)
                    val basePts = firstPtsByTrack.getOrPut(trackIndex) { rawPts }
                    val shiftedPts = (rawPts - basePts).coerceAtLeast(0L)
                    val prevPts = lastPtsByTrack[trackIndex]
                    val monotonicPts = if (prevPts != null && shiftedPts <= prevPts) {
                        prevPts + 1L
                    } else {
                        shiftedPts
                    }
                    lastPtsByTrack[trackIndex] = monotonicPts

                    var muxFlags = 0
                    if ((rawFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                        muxFlags = muxFlags or MediaCodec.BUFFER_FLAG_KEY_FRAME
                    }
                    bufferInfo.set(0, sampleSize, monotonicPts, muxFlags)
                    buffer.position(0)
                    buffer.limit(sampleSize)
                    muxer.writeSampleData(muxTrack, buffer, bufferInfo)
                    writtenSamples += 1
                }

                if (!extractor.advance()) break
            }

            if (writtenSamples <= 0) {
                return false
            }
            muxer.stop()
            muxerStarted = false
            true
        } catch (err: Exception) {
            Log.w(TAG, "MP4 lossless remux failed: ${err.message}")
            runCatching { outputFile.delete() }
            false
        } finally {
            runCatching { extractor.release() }
            if (muxer != null) {
                if (muxerStarted) runCatching { muxer.stop() }
                runCatching { muxer.release() }
            }
        }
    }

    private fun readHeaderBytes(file: File, count: Int): ByteArray {
        val buf = ByteArray(count)
        return try {
            FileInputStream(file).use { input ->
                val n = input.read(buf)
                if (n <= 0) ByteArray(0) else buf.copyOf(n)
            }
        } catch (_: Exception) {
            ByteArray(0)
        }
    }

    private fun isMp4Header(header: ByteArray): Boolean {
        return header.size >= 8 &&
            header[4] == 'f'.code.toByte() &&
            header[5] == 't'.code.toByte() &&
            header[6] == 'y'.code.toByte() &&
            header[7] == 'p'.code.toByte()
    }

    private fun isWebmHeader(header: ByteArray): Boolean {
        return header.size >= 4 &&
            header[0] == 0x1A.toByte() &&
            header[1] == 0x45.toByte() &&
            header[2] == 0xDF.toByte() &&
            header[3] == 0xA3.toByte()
    }

    private fun hasMp4TopLevelBox(file: File, targetType: String): Boolean {
        val fileLen = file.length()
        RandomAccessFile(file, "r").use { raf ->
            var offset = 0L
            val header = ByteArray(16)
            var guard = 0
            while (offset + 8L <= fileLen && guard < 10_000) {
                guard += 1
                raf.seek(offset)
                val read = raf.read(header, 0, 8)
                if (read < 8) break
                val size32 = ((header[0].toLong() and 0xFF) shl 24) or
                    ((header[1].toLong() and 0xFF) shl 16) or
                    ((header[2].toLong() and 0xFF) shl 8) or
                    (header[3].toLong() and 0xFF)
                val type = String(header, 4, 4, Charsets.US_ASCII)
                if (type == targetType) return true
                val boxSize = when (size32) {
                    1L -> {
                        if (raf.read(header, 8, 8) < 8) return false
                        var ext = 0L
                        for (i in 8 until 16) {
                            ext = (ext shl 8) or (header[i].toLong() and 0xFF)
                        }
                        ext
                    }
                    0L -> fileLen - offset
                    else -> size32
                }
                if (boxSize < 8L) break
                offset += boxSize
            }
        }
        return false
    }

    private fun safeMp4Name(fileName: String): String {
        val base = fileName.replace(Regex("\\.[^.]+$"), "")
        return "$base.mp4"
    }

    /**
     * Patches EBML Info->Duration (and unknown Segment size) for WebM files that lack duration,
     * scanning Cluster timestamps first so even older cached WebM files gain a real duration.
     */
    private fun patchWebmDurationCopy(
        sourceFile: File,
        destFile: File,
        fallbackDurationMs: Long,
    ): Boolean {
        if (sourceFile.length() > 80L * 1024L * 1024L) {
            return false // avoid large heap copy for very big files
        }
        return try {
            val bytes = sourceFile.readBytes()
            val patched = patchWebmDurationBytes(bytes, fallbackDurationMs) ?: return false
            FileOutputStream(destFile).use { out ->
                out.write(patched)
            }
            true
        } catch (err: Exception) {
            Log.w(TAG, "WebM duration patch failed: ${err.message}")
            runCatching { destFile.delete() }
            false
        }
    }

    private data class VintInfo(val value: Long, val length: Int, val unknown: Boolean)

    private fun readVintId(bytes: ByteArray, offset: Int): Pair<Int, Int>? {
        if (offset >= bytes.size) return null
        val first = bytes[offset].toInt() and 0xFF
        if (first == 0) return null
        var mask = 0x80
        var length = 1
        while (length <= 4 && (first and mask) == 0) {
            mask = mask shr 1
            length += 1
        }
        if (length > 4 || offset + length > bytes.size) return null
        var id = 0
        for (i in 0 until length) {
            id = (id shl 8) or (bytes[offset + i].toInt() and 0xFF)
        }
        return id to length
    }

    private fun readVintSize(bytes: ByteArray, offset: Int): VintInfo? {
        if (offset >= bytes.size) return null
        val first = bytes[offset].toInt() and 0xFF
        if (first == 0) return null
        var mask = 0x80
        var length = 1
        while (length <= 8 && (first and mask) == 0) {
            mask = mask shr 1
            length += 1
        }
        if (length > 8 || offset + length > bytes.size) return null
        val firstVal = first and (mask - 1)
        var value = firstVal.toLong()
        var allOnes = firstVal == (mask - 1)
        for (i in 1 until length) {
            val b = bytes[offset + i].toInt() and 0xFF
            value = (value shl 8) or b.toLong()
            if (b != 0xFF) allOnes = false
        }
        return VintInfo(value, length, allOnes)
    }

    private fun encodeVintSize8(size: Long): ByteArray {
        val out = ByteArray(8)
        var remaining = size.coerceAtLeast(0L)
        for (i in 7 downTo 1) {
            out[i] = (remaining and 0xFFL).toByte()
            remaining = remaining shr 8
        }
        out[0] = (0x01L or (remaining and 0x7FL)).toByte()
        return out
    }

    private fun readUintBE(bytes: ByteArray, offset: Int, length: Int): Long {
        var value = 0L
        for (i in 0 until length) {
            if (offset + i >= bytes.size) break
            value = (value shl 8) or (bytes[offset + i].toLong() and 0xFFL)
        }
        return value
    }

    private fun writeUintBE(bytes: ByteArray, offset: Int, length: Int, value: Long) {
        var remaining = value.coerceAtLeast(0L)
        for (i in length - 1 downTo 0) {
            bytes[offset + i] = (remaining and 0xFFL).toByte()
            remaining = remaining shr 8
        }
    }

    private fun patchWebmDurationBytes(source: ByteArray, fallbackDurationMs: Long): ByteArray? {
        if (!isWebmHeader(source)) return null
        val ebmlId = readVintId(source, 0) ?: return null
        val ebmlSize = readVintSize(source, ebmlId.second) ?: return null
        if (ebmlSize.unknown) return null
        val segmentOffset = (ebmlId.second + ebmlSize.length + ebmlSize.value).toInt()
        if (segmentOffset >= source.size - 4) return null

        val segId = readVintId(source, segmentOffset) ?: return null
        if (segId.first != 0x18538067) return null
        val segSize = readVintSize(source, segmentOffset + segId.second) ?: return null
        val segmentDataStart = segmentOffset + segId.second + segSize.length
        val segmentEnd = if (segSize.unknown) {
            source.size
        } else {
            minOf(source.size, (segmentDataStart + segSize.value).toInt())
        }

        var cursor = segmentDataStart
        var infoOffset = -1
        var infoHeaderLen = 0
        var infoDataStart = -1
        var infoEnd = -1
        while (cursor < segmentEnd - 2) {
            val idInfo = readVintId(source, cursor) ?: break
            val sizeInfo = readVintSize(source, cursor + idInfo.second) ?: break
            val dStart = cursor + idInfo.second + sizeInfo.length
            val elemEnd = if (sizeInfo.unknown) {
                segmentEnd
            } else {
                minOf(segmentEnd, (dStart + sizeInfo.value).toInt())
            }
            if (idInfo.first == 0x1549A966) {
                if (sizeInfo.unknown) return null
                infoOffset = cursor
                infoHeaderLen = idInfo.second + sizeInfo.length
                infoDataStart = dStart
                infoEnd = elemEnd
                break
            }
            if (sizeInfo.unknown || elemEnd <= cursor) break
            cursor = elemEnd
        }
        if (infoOffset < 0 || infoEnd <= infoDataStart) return null

        var timecodeScaleNs = 1_000_000L
        var durationDataOffset = -1
        var durationLength = 0
        var iPos = infoDataStart
        while (iPos < infoEnd - 2) {
            val idInfo = readVintId(source, iPos) ?: break
            val sizeInfo = readVintSize(source, iPos + idInfo.second) ?: break
            if (sizeInfo.unknown) break
            val dStart = iPos + idInfo.second + sizeInfo.length
            val dEnd = minOf(infoEnd, (dStart + sizeInfo.value).toInt())
            if (idInfo.first == 0x2AD7B1 && sizeInfo.value in 1..8) {
                val parsed = readUintBE(source, dStart, sizeInfo.value.toInt())
                if (parsed > 0L) timecodeScaleNs = parsed
            } else if (idInfo.first == 0x4489 && (sizeInfo.value == 4L || sizeInfo.value == 8L)) {
                durationDataOffset = dStart
                durationLength = sizeInfo.value.toInt()
            }
            if (dEnd <= iPos) break
            iPos = dEnd
        }

        val maxClusterTc = estimateWebmMaxTimestamp(source, segmentDataStart, segmentEnd)
        val fallbackUnits = if (fallbackDurationMs > 0L) {
            (fallbackDurationMs.toDouble() * 1_000_000.0) / timecodeScaleNs.toDouble()
        } else {
            0.0
        }
        val targetUnits = if (maxClusterTc > 0.0) maxOf(maxClusterTc, fallbackUnits * 0.85) else fallbackUnits
        if (targetUnits <= 0.0 || !targetUnits.isFinite()) return null

        if (durationDataOffset >= 0 && (durationLength == 4 || durationLength == 8)) {
            val out = source.copyOf()
            val bb = ByteBuffer.wrap(out, durationDataOffset, durationLength)
            if (durationLength == 4) bb.putFloat(targetUnits.toFloat()) else bb.putDouble(targetUnits)
            if (segSize.unknown && segSize.length == 8) {
                System.arraycopy(
                    encodeVintSize8((out.size - segmentDataStart).toLong()),
                    0,
                    out,
                    segmentOffset + segId.second,
                    8,
                )
            }
            return out
        }

        val durElem = ByteArray(11)
        durElem[0] = 0x44.toByte()
        durElem[1] = 0x89.toByte()
        durElem[2] = 0x88.toByte()
        ByteBuffer.wrap(durElem, 3, 8).putDouble(targetUnits)

        val infoPayloadLen = infoEnd - infoDataStart
        val newInfoPayloadLen = infoPayloadLen + durElem.size
        val newInfoSizeEnc = encodeVintSize8(newInfoPayloadLen.toLong())
        val newInfoHeaderLen = 4 + newInfoSizeEnc.size
        val delta = (newInfoHeaderLen + newInfoPayloadLen) - (infoHeaderLen + infoPayloadLen)

        val out = ByteArray(source.size + delta)
        System.arraycopy(source, 0, out, 0, infoOffset)
        out[infoOffset] = 0x15.toByte()
        out[infoOffset + 1] = 0x49.toByte()
        out[infoOffset + 2] = 0xA9.toByte()
        out[infoOffset + 3] = 0x66.toByte()
        System.arraycopy(newInfoSizeEnc, 0, out, infoOffset + 4, newInfoSizeEnc.size)
        val newInfoDataStart = infoOffset + newInfoHeaderLen
        System.arraycopy(source, infoDataStart, out, newInfoDataStart, infoPayloadLen)
        System.arraycopy(durElem, 0, out, newInfoDataStart + infoPayloadLen, durElem.size)
        System.arraycopy(source, infoEnd, out, newInfoDataStart + newInfoPayloadLen, source.size - infoEnd)

        if (infoOffset > segmentDataStart && delta > 0) {
            shiftSeekHeadOffsets(out, segmentDataStart, infoOffset, infoEnd - segmentDataStart, delta)
        }
        if (segSize.unknown && segSize.length == 8) {
            System.arraycopy(
                encodeVintSize8((out.size - segmentDataStart).toLong()),
                0,
                out,
                segmentOffset + segId.second,
                8,
            )
        }
        return out
    }

    private fun estimateWebmMaxTimestamp(
        bytes: ByteArray,
        segmentDataStart: Int,
        segmentEnd: Int,
    ): Double {
        var cursor = segmentDataStart
        var maxTc = 0L
        while (cursor < segmentEnd - 2) {
            val idInfo = readVintId(bytes, cursor) ?: break
            val sizeInfo = readVintSize(bytes, cursor + idInfo.second) ?: break
            val dStart = cursor + idInfo.second + sizeInfo.length
            val elemEnd = if (sizeInfo.unknown) {
                segmentEnd
            } else {
                minOf(segmentEnd, (dStart + sizeInfo.value).toInt())
            }
            if (idInfo.first == 0x1F43B675) {
                var clusterTc = 0L
                var maxRel = 0L
                var cPos = dStart
                var safety = 0
                while (cPos < elemEnd - 2 && safety < 20_000) {
                    safety += 1
                    val cId = readVintId(bytes, cPos) ?: break
                    val cSize = readVintSize(bytes, cPos + cId.second) ?: break
                    if (cSize.unknown) break
                    val cStart = cPos + cId.second + cSize.length
                    val cEnd = minOf(elemEnd, (cStart + cSize.value).toInt())
                    if (cEnd <= cPos) break
                    if (cId.first == 0xE7 && cSize.value in 1..8) {
                        clusterTc = readUintBE(bytes, cStart, cSize.value.toInt())
                    } else if (cId.first == 0xA3 && cSize.value >= 4) {
                        val tv = readVintSize(bytes, cStart)
                        if (tv != null && cStart + tv.length + 2 <= cEnd) {
                            val hi = bytes[cStart + tv.length].toInt() and 0xFF
                            val lo = bytes[cStart + tv.length + 1].toInt() and 0xFF
                            val raw = (hi shl 8) or lo
                            val rel = (if (raw >= 0x8000) raw - 0x10000 else raw).toLong()
                            if (rel > maxRel) maxRel = rel
                        }
                    }
                    cPos = cEnd
                }
                val total = clusterTc + maxRel
                if (total > maxTc) maxTc = total
            }
            if (sizeInfo.unknown || elemEnd <= cursor) break
            cursor = elemEnd
        }
        return maxTc.toDouble()
    }

    private fun shiftSeekHeadOffsets(
        bytes: ByteArray,
        segmentDataStart: Int,
        seekHeadEnd: Int,
        thresholdRelOffset: Int,
        delta: Int,
    ) {
        var pos = segmentDataStart
        while (pos < seekHeadEnd - 2) {
            val idInfo = readVintId(bytes, pos) ?: break
            val sizeInfo = readVintSize(bytes, pos + idInfo.second) ?: break
            if (sizeInfo.unknown) break
            val dStart = pos + idInfo.second + sizeInfo.length
            val elemEnd = minOf(seekHeadEnd, (dStart + sizeInfo.value).toInt())
            if (idInfo.first == 0x114D9B74) {
                var shPos = dStart
                while (shPos < elemEnd - 2) {
                    val sId = readVintId(bytes, shPos) ?: break
                    val sSize = readVintSize(bytes, shPos + sId.second) ?: break
                    if (sSize.unknown) break
                    val sStart = shPos + sId.second + sSize.length
                    val sEnd = minOf(elemEnd, (sStart + sSize.value).toInt())
                    if (sId.first == 0x4DBB) {
                        var ePos = sStart
                        while (ePos < sEnd - 2) {
                            val pId = readVintId(bytes, ePos) ?: break
                            val pSize = readVintSize(bytes, ePos + pId.second) ?: break
                            if (pSize.unknown) break
                            val pStart = ePos + pId.second + pSize.length
                            val pEnd = minOf(sEnd, (pStart + pSize.value).toInt())
                            if (pId.first == 0x53AC && pSize.value in 1..6) {
                                val oldPos = readUintBE(bytes, pStart, pSize.value.toInt())
                                if (oldPos >= thresholdRelOffset.toLong()) {
                                    writeUintBE(bytes, pStart, pSize.value.toInt(), oldPos + delta.toLong())
                                }
                            }
                            if (pEnd <= ePos) break
                            ePos = pEnd
                        }
                    }
                    if (sEnd <= shPos) break
                    shPos = sEnd
                }
            }
            if (elemEnd <= pos) break
            pos = elemEnd
        }
    }
}
