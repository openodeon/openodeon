package com.openodeon.scan

import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * The sound and haptic of each kind of result, told apart without looking: one short high beep
 * and one tap for ok; a low double tone and three strong buzzes for a refusal; a rising prompt and
 * a long double pulse for a result that needs staff to check something. Tones from the system's
 * ToneGenerator, no audio files.
 */
class FeedbackPlayer(context: Context) {
    private val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Vibrator::class.java)
    }
    private val tones: ToneGenerator? = runCatching { ToneGenerator(AudioManager.STREAM_MUSIC, 100) }.getOrNull()

    fun play(feedback: Feedback) {
        when (feedback) {
            Feedback.Ok -> {
                tones?.startTone(ToneGenerator.TONE_PROP_ACK, 150)
                vibrate(longArrayOf(0, 40), intArrayOf(0, 180))
            }
            Feedback.Refused -> {
                tones?.startTone(ToneGenerator.TONE_SUP_ERROR, 600)
                vibrate(longArrayOf(0, 120, 80, 120, 80, 120), intArrayOf(0, 255, 0, 255, 0, 255))
            }
            Feedback.Attention -> {
                tones?.startTone(ToneGenerator.TONE_PROP_PROMPT, 500)
                vibrate(longArrayOf(0, 350, 150, 350), intArrayOf(0, 200, 0, 200))
            }
        }
    }

    private fun vibrate(timings: LongArray, amplitudes: IntArray) {
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        val effect = if (v.hasAmplitudeControl()) {
            VibrationEffect.createWaveform(timings, amplitudes, -1)
        } else {
            VibrationEffect.createWaveform(timings, -1)
        }
        runCatching { v.vibrate(effect) }
    }

    fun release() {
        tones?.release()
    }
}
