package com.liquid.flacplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Online library: runs only while a server is being read, so the reading goes on when the person leaves the app or the screen goes dark. Android 15 cuts the internet of an app
 * that is not on the screen and has no such service. It does no work itself (OnlineHub.sync does); it only shows "Reading your music server".
 */
public final class OnlineSyncService extends Service {
  private static final String CHANNEL = "liquid_online"; private static final int ID = 4211;
  private static int want = 0; private static OnlineSyncService live;

  static synchronized void begin(Context c) {
    want++; if (want > 1) return;
    try { ContextCompat.startForegroundService(c, new Intent(c, OnlineSyncService.class)); }
    catch (Exception e) { Log.w("LiquidNative", "online: reading without a notification: " + e); }   // started while the app is not on the screen: Android does not allow it; the reading waits until the app is back (OnlineCore.waitBack)
  }
  static synchronized void end() { if (want > 0) want--; if (want == 0 && live != null) live.done(); }

  @Override public int onStartCommand(Intent i, int flags, int startId) {
    show();   // always first: Android stops an app that was promised a foreground service and does not get one
    synchronized (OnlineSyncService.class) { live = this; if (want == 0) done(); }
    return START_NOT_STICKY;
  }
  private void show() {
    if (Build.VERSION.SDK_INT >= 26) { NotificationChannel ch = new NotificationChannel(CHANNEL, "Online library", NotificationManager.IMPORTANCE_LOW); ch.setShowBadge(false); getSystemService(NotificationManager.class).createNotificationChannel(ch); }
    PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    Notification n = new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Liquid Dark").setContentText("Reading your music server").setOngoing(true).setSilent(true).setProgress(0, 0, true).setContentIntent(open).build();
    try { if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(ID, n); } catch (Exception e) { Log.w("LiquidNative", "online: notification not shown: " + e); }
  }
  private void done() { try { stopForeground(true); } catch (Exception ignored) { } stopSelf(); }
  /** Android 15: a service like this may run six hours a day; then it has to end at once (the reading goes on while the app is open). */
  public void onTimeout(int startId, int type) { done(); }
  @Override public void onDestroy() { synchronized (OnlineSyncService.class) { if (live == this) live = null; } super.onDestroy(); }
  @Override public IBinder onBind(Intent i) { return null; }
}
