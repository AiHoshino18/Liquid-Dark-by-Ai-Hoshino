"""AI-sandbox only. v325: runs the REAL native-android/MediaBackup.java (plain java.util.zip, no Android) on made-up picture / Canvas folders:
export -> import into empty folders gives the same bytes; an older picture with another extension is replaced; a foreign .zip is refused;
names with folders or '..' are never written. Then type-checks the exportMedia / importMedia plugin methods against small stubs.
Run: python3 tests/java-probe-mediabackup.py"""
import pathlib, subprocess, sys, tempfile, zipfile, os
ROOT = pathlib.Path(__file__).resolve().parent.parent
tmp = pathlib.Path(tempfile.mkdtemp())
def w(path, src): f = tmp / path; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(src)
w('com/liquid/flacplayer/MediaBackup.java', (ROOT / 'native-android' / 'MediaBackup.java').read_text(encoding='utf-8'))
w('Main.java', r'''
import com.liquid.flacplayer.MediaBackup; import java.io.*; import java.nio.file.*; import java.util.*;
public class Main {
  static void check(boolean ok, String m) { if (!ok) { System.out.println("FAIL " + m); System.exit(1); } System.out.println("PASS " + m); }
  static byte[] rnd(int n, int seed) { byte[] b = new byte[n]; new Random(seed).nextBytes(b); return b; }
  public static void main(String[] a) throws Exception {
    File base = new File(a[0]), pics = new File(base, "src/lfpics"), canv = new File(base, "src/canvas"); pics.mkdirs(); canv.mkdirs();
    Files.write(new File(pics, "k6c662d736f6e67706963733a31.gif").toPath(), rnd(3_000_000, 1));   // a big GIF
    Files.write(new File(pics, "k6c662d70726f66696c653a6d65646961.mp4").toPath(), rnd(200_000, 2));
    Files.write(new File(pics, "k6162.png.part").toPath(), rnd(10, 3));   // half-written: never exported
    Files.write(new File(canv, "c1a2b.mp4").toPath(), rnd(500_000, 4));
    File cj = new File(base, "src/canvas.json"); Files.write(cj.toPath(), "{\"s1\":\"/data/x/files/canvas/c1a2b.mp4\"}".getBytes("UTF-8"));
    File zip = new File(base, "b.zip"); final int[] prog = {0};
    try (OutputStream o = new FileOutputStream(zip)) { int n = MediaBackup.write(o, pics, canv, cj, "{\"kind\":\"liquid-dark-media\",\"v\":1}", (d, t) -> prog[0] = d); check(n == 3, "export writes 2 pictures + 1 Canvas (no .part)"); }
    check(prog[0] == 3, "progress reaches the end");
    File dp = new File(base, "dst/lfpics"), dc = new File(base, "dst/canvas"); dp.mkdirs();
    Files.write(new File(dp, "k6c662d736f6e67706963733a31.jpg").toPath(), rnd(100, 9));   // an OLDER picture for the same key, other extension
    MediaBackup.Result r; try (InputStream in = new FileInputStream(zip)) { r = MediaBackup.read(in, dp, dc, 0, null); }
    check(r.pics == 2 && r.canvas == 1 && r.skipped == 0, "import puts 2 pictures + 1 Canvas back");
    check(Arrays.equals(Files.readAllBytes(new File(dp, "k6c662d736f6e67706963733a31.gif").toPath()), rnd(3_000_000, 1)), "big GIF bytes identical");
    check(Arrays.equals(Files.readAllBytes(new File(dc, "c1a2b.mp4").toPath()), rnd(500_000, 4)), "Canvas bytes identical");
    check(!new File(dp, "k6c662d736f6e67706963733a31.jpg").exists(), "the older copy with another extension is replaced");
    check(r.canvasMap.contains("c1a2b.mp4") && r.manifest.contains("liquid-dark-media"), "canvas map + manifest handed back");
    check(r.names.contains("k6c662d736f6e67706963733a31") && r.names.size() == 2, "picture names handed back");
    check(new File(dp.getParentFile(), "lfpics").list().length == 2, "no .part files left");
    // a foreign zip
    File f2 = new File(base, "other.zip");
    try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(new FileOutputStream(f2))) { z.putNextEntry(new java.util.zip.ZipEntry("data.json")); z.write("{}".getBytes()); z.closeEntry(); }
    boolean refused = false; try (InputStream in = new FileInputStream(f2)) { MediaBackup.read(in, dp, dc, 0, null); } catch (IOException e) { refused = e.getMessage().startsWith("Not a Liquid Dark"); }
    check(refused, "a .zip that is not a pictures backup is refused");
    // evil names
    File f3 = new File(base, "evil.zip");
    try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(new FileOutputStream(f3))) {
      for (String[] e : new String[][] { {"manifest.json", "{\"kind\":\"liquid-dark-media\"}"}, {"lfpics/../../evil.gif", "x"}, {"canvas/../x.mp4", "x"}, {"lfpics/sub/k1.gif", "x"}, {"lfpics/K1.gif", "x"}, {"lfpics/k1.gif", "ok"} }) { z.putNextEntry(new java.util.zip.ZipEntry(e[0])); z.write(e[1].getBytes()); z.closeEntry(); }
    }
    File ep = new File(base, "e/lfpics"), ec = new File(base, "e/canvas");
    try (InputStream in = new FileInputStream(f3)) { r = MediaBackup.read(in, ep, ec, 0, null); }
    check(r.pics == 1 && r.skipped == 4 && !new File(base, "evil.gif").exists() && !new File(base, "e/x.mp4").exists(), "names with folders, '..' or capitals are skipped");
    check(MediaBackup.count(new File(base, "none"), new File(base, "none2")) == 0, "nothing to export counts 0");
    System.out.println("MEDIABACKUP RUN OK");
  }
}''')
(tmp / 'out').mkdir()
J = ['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none', '-encoding', 'UTF-8', '-Xlint:-options']
r = subprocess.run(J + ['-d', str(tmp / 'out'), str(tmp / 'Main.java'), str(tmp / 'com/liquid/flacplayer/MediaBackup.java')], capture_output=True, text=True)
if r.returncode: print(r.stdout + r.stderr); print('MEDIABACKUP PROBE FAILED (compile)'); sys.exit(1)
work = tmp / 'run'; work.mkdir()
r = subprocess.run(['java', '-cp', str(tmp / 'out'), 'Main', str(work)], capture_output=True, text=True)
print(r.stdout + r.stderr)
if r.returncode or 'MEDIABACKUP RUN OK' not in r.stdout: print('MEDIABACKUP PROBE FAILED (run)'); sys.exit(1)

# --- the plugin methods compile against stubs (APIs from memory) ---
t2 = pathlib.Path(tempfile.mkdtemp())
def w2(path, src): f = t2 / path; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(src)
SRC = (ROOT / 'native-android' / 'LiquidNative.java').read_text(encoding='utf-8')
a = SRC.index('  /* ---------- v325: pictures & videos backup'); b = SRC.index('  /* ---------- v150: custom pictures / GIFs / videos')
w2('com/liquid/flacplayer/MediaBackup.java', (ROOT / 'native-android' / 'MediaBackup.java').read_text(encoding='utf-8'))
w2('org/json/JSONObject.java', 'package org.json; public class JSONObject {}')
w2('org/json/JSONArray.java', 'package org.json; public class JSONArray { public JSONArray put(Object o){return this;} }')
w2('android/content/Context.java', 'package android.content; public class Context { public java.io.File getFilesDir(){return null;} public ContentResolver getContentResolver(){return null;} }')
w2('android/content/ContentResolver.java', 'package android.content; public class ContentResolver { public java.io.InputStream openInputStream(android.net.Uri u) throws java.io.FileNotFoundException {return null;} public java.io.OutputStream openOutputStream(android.net.Uri u,String m) throws java.io.FileNotFoundException {return null;} }')
w2('android/content/Intent.java', 'package android.content; public class Intent { public static final String ACTION_CREATE_DOCUMENT="c", ACTION_OPEN_DOCUMENT="o", CATEGORY_OPENABLE="k", EXTRA_TITLE="t"; public Intent(String a){} public Intent addCategory(String c){return this;} public Intent setType(String t){return this;} public Intent putExtra(String k,String v){return this;} public android.net.Uri getData(){return null;} }')
w2('android/net/Uri.java', 'package android.net; public class Uri {}')
w2('android/app/Activity.java', 'package android.app; public class Activity { public static final int RESULT_OK=-1; }')
w2('android/util/Log.java', 'package android.util; public class Log { public static int e(String a,String b,Throwable t){return 0;} }')
w2('androidx/activity/result/ActivityResult.java', 'package androidx.activity.result; public class ActivityResult { public int getResultCode(){return 0;} public android.content.Intent getData(){return null;} }')
w2('com/getcapacitor/JSObject.java', 'package com.getcapacitor; public class JSObject extends org.json.JSONObject { public JSObject put(String k,String v){return this;} public JSObject put(String k,int v){return this;} public JSObject put(String k,Object v){return this;} }')
w2('com/getcapacitor/JSArray.java', 'package com.getcapacitor; public class JSArray extends org.json.JSONArray {}')
w2('com/getcapacitor/PluginCall.java', 'package com.getcapacitor; public class PluginCall { public String getString(String k,String d){return d;} public void resolve(JSObject o){} public void reject(String m){} }')
w2('com/getcapacitor/Plugin.java', 'package com.getcapacitor; public class Plugin { public android.content.Context getContext(){return null;} public void startActivityForResult(PluginCall c,android.content.Intent i,String cb){} public void notifyListeners(String n,JSObject o){} }')
w2('com/getcapacitor/PluginMethod.java', 'package com.getcapacitor; public @interface PluginMethod {}')
w2('com/getcapacitor/annotation/ActivityCallback.java', 'package com.getcapacitor.annotation; public @interface ActivityCallback {}')
head = '''package com.liquid.flacplayer;
import android.app.Activity; import android.content.Intent; import android.net.Uri; import androidx.activity.result.ActivityResult; import com.getcapacitor.*; import com.getcapacitor.annotation.ActivityCallback; import android.util.Log;
import java.io.*;
public class LiquidNative extends Plugin {
  private File picDir() { return null; } private File canvasFile() { return null; }
'''
w2('com/liquid/flacplayer/LiquidNative.java', head + SRC[a:b] + '\n}\n')
(t2 / 'out').mkdir()
r = subprocess.run(J + ['-d', str(t2 / 'out')] + [str(p) for p in t2.rglob('*.java')], capture_output=True, text=True)
print(r.stdout + r.stderr)
if r.returncode: print('MEDIABACKUP PROBE FAILED (plugin compile)'); sys.exit(1)
print('MEDIABACKUP PROBE OK')
