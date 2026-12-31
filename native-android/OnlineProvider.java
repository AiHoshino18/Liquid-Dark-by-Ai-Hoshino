package com.liquid.flacplayer;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.ParcelFileDescriptor;
import android.os.ProxyFileDescriptorCallback;
import android.os.storage.StorageManager;
import android.provider.OpenableColumns;
import android.system.ErrnoException;
import android.system.OsConstants;
import android.util.Log;
import java.io.FileNotFoundException;

/**
 * Online library: makes a song on a server look like a normal, seekable file (openProxyFileDescriptor, Android 8+). The tag reader, lyrics, Song info, crossfade study,
 * Perfect sync and casting read it without knowing it is far away. Only this app can use it (not exported). The player itself streams through OnlineDataSource.
 */
public class OnlineProvider extends ContentProvider {
  @Override public boolean onCreate() { return true; }

  @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (!"r".equals(mode)) throw new FileNotFoundException("Songs on a server are read-only");
    OnlineHub hub = OnlineHub.get(getContext());
    if (!uri.getPathSegments().isEmpty() && OnlineHub.FILES.equals(uri.getPathSegments().get(0))) return ParcelFileDescriptor.open(hub.localFile(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    if (Build.VERSION.SDK_INT < 26) throw new FileNotFoundException("Android 8 or newer is needed");
    HandlerThread th = null;
    try {
      final OnlineCore.Reader r = new OnlineCore.Reader(hub.open(uri));
      th = new HandlerThread("lf-online-file"); th.start(); final HandlerThread t = th;
      return getContext().getSystemService(StorageManager.class).openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, new ProxyFileDescriptorCallback() {
        @Override public long onGetSize() { return r.size(); }
        @Override public int onRead(long off, int size, byte[] data) throws ErrnoException {
          try { return r.read(off, data, 0, size); } catch (Throwable e) { Log.w("LiquidNative", "online: read failed: " + e); throw new ErrnoException("read", OsConstants.EIO); }
        }
        @Override public void onRelease() { r.close(); t.quitSafely(); }
      }, new Handler(t.getLooper()));
    } catch (Throwable e) { if (th != null) th.quitSafely(); FileNotFoundException f = new FileNotFoundException(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()); f.initCause(e); throw f; }
  }

  @Override public Cursor query(Uri uri, String[] cols, String sel, String[] args, String sort) {
    if (cols == null) cols = new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    MatrixCursor c = new MatrixCursor(cols, 1); Object[] row = new Object[cols.length];
    for (int i = 0; i < cols.length; i++) {
      if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = uri.getLastPathSegment();
      else if (OpenableColumns.SIZE.equals(cols[i])) try { row[i] = OnlineHub.get(getContext()).open(uri).size(); } catch (Exception e) { row[i] = null; }
    }
    c.addRow(row); return c;
  }
  @Override public String getType(Uri uri) { return CastBridge.mimeOf(uri.toString()); }
  @Override public Uri insert(Uri uri, ContentValues v) { return null; }
  @Override public int delete(Uri uri, String s, String[] a) { return 0; }
  @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
