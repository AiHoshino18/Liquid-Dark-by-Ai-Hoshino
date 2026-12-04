package com.liquid.flacplayer;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * v325: "Export / Import pictures & videos". Every picture, GIF and video you set lives as a plain file in filesDir/lfpics/
 * (name = the key in hex, see src/picmirror.js) and every Canvas video in filesDir/canvas/ (map in canvas.json).
 * This writes them into ONE .zip and reads such a .zip back, streaming file by file: any number of files, any size, never all in memory.
 * Plain Java (java.util.zip only), so tests/java-probe-mediabackup.py runs it for real.
 *
 * Layout: manifest.json (always first), canvas.json (if any), lfpics/<name>.<ext>, canvas/<file>.
 * Reading refuses a .zip whose first entry is not a Liquid Dark manifest, and only ever writes names that pass the strict checks below
 * (no folders, no "..": nothing outside the two folders can be touched).
 */
public final class MediaBackup {
  private MediaBackup() { }

  public interface Progress { void step(int done, int total); }

  public static final class Result {
    public int pics, canvas, skipped;
    public String manifest = "", canvasMap = "";
    public final List<String> names = new ArrayList<>();   // picture file names without extension (= picmirror nameOf(key))
    public final List<String> canvasFiles = new ArrayList<>();
  }

  static final String MAGIC = "liquid-dark-media";
  static boolean picOk(String n) { return n != null && n.matches("[a-z0-9]{1,120}\\.[a-z0-9]{1,5}"); }
  static boolean canvasOk(String n) { return n != null && n.matches("[A-Za-z0-9_-]{1,100}\\.(mp4|webm|gif|webp)"); }

  private static List<File> pics(File dir) {
    List<File> out = new ArrayList<>(); File[] fs = dir == null ? null : dir.listFiles();
    if (fs != null) for (File f : fs) { String n = f.getName(); if (f.isFile() && !n.endsWith(".part") && f.length() > 0 && picOk(n)) out.add(f); }
    return out;
  }
  private static List<File> canvases(File dir) {
    List<File> out = new ArrayList<>(); File[] fs = dir == null ? null : dir.listFiles();
    if (fs != null) for (File f : fs) { if (f.isFile() && f.length() > 0 && canvasOk(f.getName())) out.add(f); }
    return out;
  }
  /** How many files an export would hold (for the "nothing to export" message). */
  public static int count(File picDir, File canvasDir) { return pics(picDir).size() + canvases(canvasDir).size(); }

  private static void put(ZipOutputStream z, String name, InputStream in, byte[] buf) throws IOException {
    z.putNextEntry(new ZipEntry(name));
    int n; while ((n = in.read(buf)) > 0) z.write(buf, 0, n);
    z.closeEntry();
  }

  /** Writes the backup. Returns the number of picture + Canvas files written. */
  public static int write(OutputStream os, File picDir, File canvasDir, File canvasJson, String manifest, Progress p) throws IOException {
    List<File> ps = pics(picDir), cs = canvases(canvasDir);
    int total = ps.size() + cs.size(), done = 0; byte[] buf = new byte[65536];
    ZipOutputStream z = new ZipOutputStream(os);
    z.setLevel(1);   // pictures and videos are already packed: fast beats small here
    put(z, "manifest.json", new java.io.ByteArrayInputStream((manifest == null || manifest.isEmpty() ? "{\"kind\":\"" + MAGIC + "\"}" : manifest).getBytes(StandardCharsets.UTF_8)), buf);
    if (canvasJson != null && canvasJson.isFile()) try (InputStream in = new FileInputStream(canvasJson)) { put(z, "canvas.json", in, buf); }
    for (File f : ps) { try (InputStream in = new FileInputStream(f)) { put(z, "lfpics/" + f.getName(), in, buf); } if (p != null) p.step(++done, total); }
    for (File f : cs) { try (InputStream in = new FileInputStream(f)) { put(z, "canvas/" + f.getName(), in, buf); } if (p != null) p.step(++done, total); }
    z.finish(); z.flush();
    return total;
  }

  private static String text(InputStream in, int max) throws IOException {
    ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n, t = 0;
    while ((n = in.read(buf)) > 0) { t += n; if (t > max) throw new IOException("file inside the backup is too big"); b.write(buf, 0, n); }
    return new String(b.toByteArray(), StandardCharsets.UTF_8);
  }
  /** Copies one entry to dir/name through a .part file; the finished file replaces older ones (for pictures: any extension of the same name). */
  private static void save(InputStream in, File dir, String name, boolean dropSameBase, byte[] buf) throws IOException {
    dir.mkdirs();
    File part = new File(dir, name + ".part");
    try (OutputStream out = new FileOutputStream(part)) { int n; while ((n = in.read(buf)) > 0) out.write(buf, 0, n); }
    if (part.length() == 0) { part.delete(); throw new IOException("empty"); }
    File fin = new File(dir, name);
    if (dropSameBase) {
      String base = name.substring(0, name.indexOf('.') + 1);
      File[] fs = dir.listFiles();
      if (fs != null) for (File f : fs) { String n = f.getName(); if (f.isFile() && n.startsWith(base) && !n.endsWith(".part") && !n.equals(name)) f.delete(); }
    }
    if (fin.exists() && !fin.delete()) { part.delete(); throw new IOException("cannot replace " + name); }
    if (!part.renameTo(fin)) { part.delete(); throw new IOException("rename failed"); }
  }

  /** Reads a backup made by write(). Throws IOException("Not a Liquid Dark pictures backup") for any other .zip. */
  public static Result read(InputStream is, File picDir, File canvasDir, int expected, Progress p) throws IOException {
    Result r = new Result(); byte[] buf = new byte[65536]; int done = 0;
    try (ZipInputStream z = new ZipInputStream(is)) {
      ZipEntry e = z.getNextEntry();
      if (e == null || !"manifest.json".equals(e.getName())) throw new IOException("Not a Liquid Dark pictures backup");
      r.manifest = text(z, 4 << 20);
      if (!r.manifest.contains(MAGIC)) throw new IOException("Not a Liquid Dark pictures backup");
      while ((e = z.getNextEntry()) != null) {
        String n = e.getName();
        if (e.isDirectory()) continue;
        try {
          if (n.equals("canvas.json")) { r.canvasMap = text(z, 16 << 20); continue; }
          if (n.startsWith("lfpics/") && picOk(n.substring(7))) { String f = n.substring(7); save(z, picDir, f, true, buf); r.pics++; r.names.add(f.substring(0, f.indexOf('.'))); }
          else if (n.startsWith("canvas/") && canvasOk(n.substring(7))) { String f = n.substring(7); save(z, canvasDir, f, false, buf); r.canvas++; r.canvasFiles.add(f); }
          else { r.skipped++; continue; }
        } catch (IOException x) { if (x.getMessage() != null && x.getMessage().contains("too big")) throw x; r.skipped++; continue; }
        if (p != null) p.step(++done, Math.max(expected, done));
      }
    }
    return r;
  }
}
