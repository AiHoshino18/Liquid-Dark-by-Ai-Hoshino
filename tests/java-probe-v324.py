"""AI-sandbox only. v324: type-checks the new plugin methods of LiquidNative.java (setAudioFx, setAutoLibrary, allowWrite, writeTags, writeLrc,
outputPicker, castPicker, castStop) together with the real TagWriter / AutoLibrary / AudioFxMath, against hand-made stubs (APIs from memory).
It proves "this compiles", not phone behaviour. Run: python3 tests/java-probe-v324.py"""
import pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import java_stubs_v324
SRC = (ROOT / 'native-android' / 'LiquidNative.java').read_text(encoding='utf-8')
a = SRC.index('  /* ================= v324 (owner): extra features'); b = SRC.index('  /* ---------- T22: sleep timer.')
tmp = pathlib.Path(tempfile.mkdtemp())
def w(path, src): f = tmp / path; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(src)
stubs = {k: v for k, v in java_stubs_v324.EXTRA.items() if k.startswith(('org/json', 'com/google/android/gms', 'androidx/mediarouter', 'androidx/media3/common/MediaItem', 'androidx/media3/common/MediaMetadata', 'android/net/'))}
# v339: in-place tag writing ("rw" file descriptor) and stopping / reloading the playing song
stubs['android/os/ParcelFileDescriptor.java'] = 'package android.os; public class ParcelFileDescriptor implements java.io.Closeable { public java.io.FileDescriptor getFileDescriptor(){return null;} public void close(){} }'
stubs['com/liquid/flacplayer/PlayerLite.java'] = 'package com.liquid.flacplayer; public interface PlayerLite { androidx.media3.common.MediaItem getCurrentMediaItem(); long getCurrentPosition(); void stop(); void prepare(); void seekTo(long ms); }'
stubs.update({'android/content/Context.java': 'package android.content; public class Context { public static java.io.File dir; public Object getSystemService(String n){return null;} public java.io.File getFilesDir(){return dir;} public java.io.File getCacheDir(){return dir;} public String getPackageName(){return "x";} public void sendBroadcast(Intent i){} public void startActivity(Intent i){} public ContentResolver getContentResolver(){return null;} }',
  'android/content/Intent.java': 'package android.content; public class Intent { public static final String ACTION_OPEN_DOCUMENT_TREE="t", ACTION_OPEN_DOCUMENT="o", CATEGORY_OPENABLE="c"; public Intent addCategory(String c){return this;} public Intent setType(String t){return this;} public static final int FLAG_ACTIVITY_NEW_TASK=1, FLAG_GRANT_READ_URI_PERMISSION=1, FLAG_GRANT_WRITE_URI_PERMISSION=2, FLAG_GRANT_PERSISTABLE_URI_PERMISSION=64, FLAG_GRANT_PREFIX_URI_PERMISSION=128; public Intent(String a){} public Intent addFlags(int f){return this;} public Intent setPackage(String p){return this;} public Intent putExtra(String k,String v){return this;} public Intent putExtra(String k,android.os.Parcelable v){return this;} public android.net.Uri getData(){return null;} }',
  'android/os/Parcelable.java': 'package android.os; public interface Parcelable {}',
  'android/util/Log.java': 'package android.util; public class Log { public static int i(String a,String b){return 0;} public static int w(String a,String b){return 0;} public static int w(String a,String b,Throwable t){return 0;} }',
})
stubs['org/json/JSONException.java'] = 'package org.json; public class JSONException extends Exception {}'
for k, v in stubs.items(): w(k, v)
w('android/net/Uri.java', 'package android.net; public class Uri implements android.os.Parcelable { public static Uri parse(String s){return new Uri();} public static String decode(String s){return s;} public String getAuthority(){return null;} }')
# v344: the media library rescan after a write
w('android/database/Cursor.java', 'package android.database; public interface Cursor extends java.io.Closeable { boolean moveToFirst(); boolean moveToNext(); String getString(int i); boolean isNull(int i); long getLong(int i); }')
# v378: lrcFiles / pickLrc (the .lrc files next to a song, the Files picker)
w('android/provider/OpenableColumns.java', 'package android.provider; public class OpenableColumns { public static final String DISPLAY_NAME="_display_name", SIZE="_size"; }')
w('com/getcapacitor/JSArray.java', 'package com.getcapacitor; public class JSArray { public JSArray put(Object o){return this;} }')
w('android/media/MediaScannerConnection.java', 'package android.media; public class MediaScannerConnection { public interface OnScanCompletedListener { void onScanCompleted(String p, android.net.Uri u); } public static void scanFile(android.content.Context c, String[] p, String[] m, OnScanCompletedListener l){} }')
w('android/os/Environment.java', 'package android.os; public class Environment { public static java.io.File getExternalStorageDirectory(){return new java.io.File("/storage/emulated/0");} }')
w('android/content/ContentResolver.java', 'package android.content; public class ContentResolver { public java.io.InputStream openInputStream(android.net.Uri u) throws java.io.FileNotFoundException {return null;} public java.io.OutputStream openOutputStream(android.net.Uri u,String m) throws java.io.FileNotFoundException {return null;} public android.database.Cursor query(android.net.Uri u,String[] p,String s,String[] a,String o){return null;} public void notifyChange(android.net.Uri u,Object o){} public android.os.ParcelFileDescriptor openFileDescriptor(android.net.Uri u,String m) throws java.io.FileNotFoundException {return null;} public java.util.List<UriPermission> getPersistedUriPermissions(){return null;} public void takePersistableUriPermission(android.net.Uri u,int f){} }')
w('android/content/UriPermission.java', 'package android.content; public class UriPermission { public boolean isWritePermission(){return false;} public android.net.Uri getUri(){return null;} }')
w('android/content/SharedPreferences.java', 'package android.content; public interface SharedPreferences { String getString(String k,String d); }')
w('android/provider/DocumentsContract.java', 'package android.provider; public class DocumentsContract { public static final String EXTRA_INITIAL_URI="i"; public static String getDocumentId(android.net.Uri u){return "";} public static boolean isDocumentUri(android.content.Context c, android.net.Uri u){return false;} public static String getTreeDocumentId(android.net.Uri u){return "";} public static android.net.Uri buildDocumentUriUsingTree(android.net.Uri t,String id){return null;} public static android.net.Uri buildChildDocumentsUriUsingTree(android.net.Uri t,String id){return null;} public static boolean deleteDocument(android.content.ContentResolver r,android.net.Uri u) throws java.io.FileNotFoundException {return true;} public static class Document { public static final String COLUMN_DOCUMENT_ID="d", COLUMN_DISPLAY_NAME="n", COLUMN_SIZE="s", COLUMN_LAST_MODIFIED="m"; } public static android.net.Uri createDocument(android.content.ContentResolver r,android.net.Uri p,String m,String n) throws java.io.FileNotFoundException {return null;} }')
w('android/provider/Settings.java', 'package android.provider; public class Settings { public static final String ACTION_BLUETOOTH_SETTINGS="b"; }')
w('android/os/Build.java', 'package android.os; public class Build { public static class VERSION { public static final int SDK_INT=34; } }')
w('android/media/MediaRouter2.java', 'package android.media; public class MediaRouter2 { public static MediaRouter2 getInstance(android.content.Context c){return null;} public boolean showSystemOutputSwitcher(){return false;} }')
w('android/app/Activity.java', 'package android.app; public class Activity extends android.content.Context { public static final int RESULT_OK=-1; public void runOnUiThread(Runnable r){} }')
w('androidx/activity/result/ActivityResult.java', 'package androidx.activity.result; public class ActivityResult { public int getResultCode(){return 0;} public android.content.Intent getData(){return null;} }')
w('androidx/mediarouter/app/MediaRouteChooserDialog.java', 'package androidx.mediarouter.app; public class MediaRouteChooserDialog { public MediaRouteChooserDialog(android.content.Context c){} public void setRouteSelector(androidx.mediarouter.media.MediaRouteSelector s){} public void show(){} }')
w('com/getcapacitor/JSObject.java', 'package com.getcapacitor; public class JSObject extends org.json.JSONObject { public JSObject put(String k,String v){return this;} public JSObject put(String k,boolean v){return this;} public JSObject put(String k,long v){return this;} public JSObject put(String k,Object v){return this;} public boolean has(String k){return false;} public Object opt(String k){return null;} }')
w('com/getcapacitor/PluginCall.java', 'package com.getcapacitor; public class PluginCall { public String getString(String k,String d){return d;} public Boolean getBoolean(String k,Boolean d){return d;} public JSObject getData(){return new JSObject();} public void resolve(){} public void resolve(JSObject o){} public void reject(String m){} }')
w('com/getcapacitor/Plugin.java', 'package com.getcapacitor; public class Plugin { public android.content.Context getContext(){return null;} public android.app.Activity getActivity(){return null;} public void startActivityForResult(PluginCall c,android.content.Intent i,String cb){} public void notifyListeners(String n,JSObject o){} }')
w('com/getcapacitor/PluginMethod.java', 'package com.getcapacitor; public @interface PluginMethod {}')
w('com/getcapacitor/annotation/ActivityCallback.java', 'package com.getcapacitor.annotation; public @interface ActivityCallback {}')
w('com/liquid/flacplayer/PlaybackService.java', 'package com.liquid.flacplayer; public class PlaybackService { static void setFx(org.json.JSONObject o){} static void castStop(){} static com.google.android.gms.cast.framework.CastContext castContext(){return null;} }')
for f in ['TagWriter.java', 'AutoLibrary.java', 'AudioFxMath.java', 'MediaPaths.java']: w('com/liquid/flacplayer/' + f, (ROOT / 'native-android' / f).read_text(encoding='utf-8'))
head = '''package com.liquid.flacplayer;
import android.app.Activity; import android.content.ContentResolver; import android.content.Context; import android.content.Intent; import android.content.SharedPreferences; import android.net.Uri; import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult; import com.getcapacitor.*; import com.getcapacitor.annotation.ActivityCallback; import android.util.Log;
import java.io.*; import java.nio.charset.StandardCharsets; import java.util.*; import org.json.JSONObject;
import java.nio.ByteBuffer; import java.util.concurrent.TimeUnit; import androidx.media3.common.MediaItem; import android.database.Cursor;
public class LiquidNative extends Plugin {
  private String displayName(Uri u) { return ""; } private long sizeOf(Uri u) { return 0; } private static String normName(String s) { return s; } private static String stripExt(String s) { return s; } private String readText(Uri u) throws Exception { return ""; } private static boolean isAudioName(String n) { return false; } static String versionMarks(String s) { return ""; }
  private SharedPreferences prefs() { return null; }
  private byte[] readHead(Uri u, int n) throws Exception { return new byte[0]; }
  private interface Use { void run(PlayerLite p); } private void withPlayer(Use u) { }
'''
w('com/liquid/flacplayer/LiquidNative.java', head + SRC[a:b] + '\n}\n')
(tmp / 'out').mkdir()
r = subprocess.run(['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none', '-encoding', 'UTF-8', '-Xlint:-options', '-d', str(tmp / 'out')] + [str(p) for p in tmp.rglob('*.java')], capture_output=True, text=True)
print(r.stdout + r.stderr)
if r.returncode: print('JAVA PROBE FAILED (compile)'); sys.exit(1)
print('JAVA PROBE v324 OK')
