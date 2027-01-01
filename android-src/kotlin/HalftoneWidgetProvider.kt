package com.saurav.halftone

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle

/**
 * Base AppWidgetProvider for Halftone's 60 FPS RenderThread-animated home-screen widgets.
 */
abstract class HalftoneWidgetProviderBase(
    private val defaultTier: HalftoneWidgetEngine.SizeTier
) : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        HalftoneMediaListenerService.refreshActiveSessions(context.applicationContext)
        for (id in appWidgetIds) {
            HalftoneWidgetEngine.invalidateWidget(id)
            HalftoneWidgetEngine.updateSingleWidget(
                context.applicationContext,
                appWidgetManager,
                id,
                defaultTier,
                appWidgetManager.getAppWidgetOptions(id),
                forceFull = true
            )
        }
        HalftoneWidgetEngine.onWidgetsChanged(context.applicationContext)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        HalftoneWidgetEngine.invalidateWidget(appWidgetId)
        HalftoneWidgetEngine.updateSingleWidget(
            context.applicationContext,
            appWidgetManager,
            appWidgetId,
            defaultTier,
            newOptions,
            forceFull = true
        )
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        HalftoneWidgetEngine.onWidgetsChanged(context.applicationContext)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        HalftoneWidgetEngine.onWidgetsChanged(context.applicationContext)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        for (id in appWidgetIds) {
            HalftoneWidgetEngine.invalidateWidget(id)
        }
        HalftoneWidgetEngine.onWidgetsChanged(context.applicationContext)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val appCtx = context.applicationContext
        when (intent.action) {
            ACTION_PREV -> {
                HalftoneMediaListenerService.refreshActiveSessions(appCtx)
                HalftoneMediaListenerService.dispatchControl("prev", -1.0)
            }
            ACTION_TOGGLE -> {
                HalftoneMediaListenerService.refreshActiveSessions(appCtx)
                HalftoneMediaListenerService.dispatchControl("toggle", -1.0)
            }
            ACTION_NEXT -> {
                HalftoneMediaListenerService.refreshActiveSessions(appCtx)
                HalftoneMediaListenerService.dispatchControl("next", -1.0)
            }
            ACTION_REFRESH -> {
                HalftoneWidgetEngine.onWidgetsChanged(appCtx)
            }
        }
    }

    companion object {
        const val ACTION_PREV = "com.saurav.halftone.WIDGET_PREV"
        const val ACTION_TOGGLE = "com.saurav.halftone.WIDGET_TOGGLE"
        const val ACTION_NEXT = "com.saurav.halftone.WIDGET_NEXT"
        const val ACTION_REFRESH = "com.saurav.halftone.WIDGET_REFRESH"
    }
}

class HalftoneWidgetCompactProvider :
    HalftoneWidgetProviderBase(HalftoneWidgetEngine.SizeTier.COMPACT)

class HalftoneWidgetMediumProvider :
    HalftoneWidgetProviderBase(HalftoneWidgetEngine.SizeTier.MEDIUM)

class HalftoneWidgetLargeProvider :
    HalftoneWidgetProviderBase(HalftoneWidgetEngine.SizeTier.LARGE)
