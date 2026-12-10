package com.riyad.pumpbot

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.util.AttributeSet
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.ProgressBar
import kotlin.math.abs

class PullToRefreshLayout @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0,
) : FrameLayout(context, attrs, defStyleAttr) {

    var onRefresh: (() -> Unit)? = null
    var canChildScrollUp: (() -> Boolean)? = null

    private val density = resources.displayMetrics.density
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val triggerDistancePx = 88f * density
    private val maxPullPx = 132f * density
    private val indicatorSizePx = (44f * density).toInt()
    private val restTopMarginPx = (16f * density).toInt()

    private val indicatorContainer: FrameLayout
    private val spinner: ProgressBar

    private val mainHandler = Handler(Looper.getMainLooper())
    private val safetyTimeoutRunnable = Runnable { setRefreshing(false) }

    private var startX = 0f
    private var startY = 0f
    private var dragging = false
    private var refreshing = false
    private var currentPull = 0f

    init {
        indicatorContainer = FrameLayout(context).apply {
            val bg = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#161922"))
                setStroke((1.5f * density).toInt().coerceAtLeast(1), Color.parseColor("#F59E0B"))
            }
            background = bg
            elevation = 8f * density
            visibility = GONE
            translationY = -indicatorSizePx.toFloat()
        }

        spinner = ProgressBar(context).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(Color.parseColor("#F59E0B"))
        }
        val pad = (9f * density).toInt()
        spinner.setPadding(pad, pad, pad, pad)
        indicatorContainer.addView(
            spinner,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT),
        )
    }

    override fun onFinishInflate() {
        super.onFinishInflate()
        if (indicatorContainer.parent == null) {
            val lp = LayoutParams(indicatorSizePx, indicatorSizePx, Gravity.TOP or Gravity.CENTER_HORIZONTAL)
            addView(indicatorContainer, lp)
        }
    }

    fun setRefreshing(active: Boolean) {
        mainHandler.removeCallbacks(safetyTimeoutRunnable)
        refreshing = active
        if (active) {
            indicatorContainer.visibility = VISIBLE
            indicatorContainer.bringToFront()
            indicatorContainer.animate()
                .translationY(restTopMarginPx.toFloat())
                .alpha(1f)
                .setDuration(150)
                .start()
            mainHandler.postDelayed(safetyTimeoutRunnable, 8_000L)
        } else {
            indicatorContainer.animate()
                .translationY(-indicatorSizePx.toFloat())
                .alpha(0f)
                .setDuration(180)
                .withEndAction {
                    if (!refreshing && !dragging) {
                        indicatorContainer.visibility = GONE
                    }
                }
                .start()
        }
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (refreshing) return false
        if (canChildScrollUp?.invoke() == true) return false

        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                startX = ev.x
                startY = ev.y
                dragging = false
                currentPull = 0f
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = ev.x - startX
                val dy = ev.y - startY
                if (dy > touchSlop * 1.5f && dy > abs(dx) * 1.6f && canChildScrollUp?.invoke() != true) {
                    dragging = true
                    indicatorContainer.visibility = VISIBLE
                    indicatorContainer.bringToFront()
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                dragging = false
            }
        }
        return false
    }

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        if (!dragging) return super.onTouchEvent(ev)

        when (ev.actionMasked) {
            MotionEvent.ACTION_MOVE -> {
                val dy = (ev.y - startY).coerceAtLeast(0f)
                currentPull = (dy * 0.48f).coerceAtMost(maxPullPx)
                val progress = (currentPull / triggerDistancePx).coerceIn(0f, 1f)
                indicatorContainer.translationY = -indicatorSizePx + currentPull
                indicatorContainer.alpha = (0.35f + 0.65f * progress).coerceIn(0f, 1f)
                indicatorContainer.rotation = currentPull * 2.2f
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                dragging = false
                if (ev.actionMasked == MotionEvent.ACTION_UP && currentPull >= triggerDistancePx) {
                    setRefreshing(true)
                    onRefresh?.invoke()
                } else {
                    setRefreshing(false)
                }
                currentPull = 0f
            }
        }
        return true
    }
}
