package com.liquid.flacplayer;

/** v344 (owner: "tags written into the file are not seen by other music apps, even after a rescan"): most players read Android's media library
 *  (MediaStore), not the file. MediaStore only reads a file again when it is told to, with a real file path. This turns the address the app has for a
 *  song (a folder-picker "document" id, a file path, a file:// address) into that path. Pure Java, so it is tested on a computer. null = no path known. */
final class MediaPaths {
  private MediaPaths() { }
  static final String EXTERNAL = "com.android.externalstorage.documents";

  /** authority + documentId come from the content:// address (DocumentsContract); primaryRoot = the phone's main storage (/storage/emulated/0). */
  static String pathOf(String uri, String authority, String documentId, String primaryRoot) {
    if (uri != null && uri.startsWith("/")) return uri;   // found with "All files access"
    if (uri != null && uri.startsWith("file://")) return decode(uri.substring(7));
    if (documentId == null || documentId.isEmpty()) return null;
    if (documentId.startsWith("raw:")) return documentId.substring(4);   // the Downloads provider sometimes hands out real paths
    if (!EXTERNAL.equals(authority)) return null;
    int c = documentId.indexOf(':'); if (c <= 0) return null;
    String vol = documentId.substring(0, c), rest = documentId.substring(c + 1);
    if (vol.contains("/") || rest.contains("..")) return null;
    String root = "primary".equalsIgnoreCase(vol) ? primaryRoot : "/storage/" + vol;   // an SD card / USB drive is /storage/<its id>
    if (root == null || root.isEmpty()) return null;
    while (rest.startsWith("/")) rest = rest.substring(1);
    return rest.isEmpty() ? root : root + "/" + rest;
  }

  /** %xx decoding (UTF-8), a '+' stays a '+' (file names may have one) */
  static String decode(String s) {
    java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (ch == '%' && i + 2 < s.length() && isHex(s.charAt(i + 1)) && isHex(s.charAt(i + 2))) { o.write(Integer.parseInt(s.substring(i + 1, i + 3), 16)); i += 2; }
      else { byte[] b = String.valueOf(ch).getBytes(java.nio.charset.StandardCharsets.UTF_8); o.write(b, 0, b.length); }
    }
    return new String(o.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
  }
  private static boolean isHex(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
}
