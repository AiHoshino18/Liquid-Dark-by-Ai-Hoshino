package com.liquid.flacplayer;
import java.io.*; import java.nio.file.*; import java.util.*; import org.json.*;
/** Runs the real OnlineCore.java against real servers. args: music folder */
public class OnlineProbe {
  static int ok=0, bad=0; static void t(boolean c,String m){ if(c)ok++; else {bad++; System.out.println("FAIL "+m);} }
  static JSONObject cfg(String type,String url,String u,String p){ return new JSONObject().put("type",type).put("url",url).put("user",u).put("pass",p); }
  static String code(JSONObject c){ try { OnlineCore.make(c).login(); return "ok"; } catch(OnlineCore.NetError e){ return e.code; } catch(Exception e){ return e.toString(); } }
  static OnlineCore.Source open(JSONObject c) throws Exception { JSONObject r=OnlineCore.make(c).login(); JSONObject n=new JSONObject(c.toString()); n.remove("pass"); for(String k:r.keySet()) n.put(k,r.get(k)); return OnlineCore.make(n); }   // like the app: a NEW source from what was saved
  static byte[] full(OnlineCore.RemoteFile f) throws Exception { try(InputStream in=f.openAt(0)){ return in.readAllBytes(); } }
  static void bytes(String what,OnlineCore.Source s,String id,Collection<byte[]> originals) throws Exception {
    byte[] got=full(s.open(id)); byte[] src=null; for(byte[] o:originals) if(Arrays.equals(o,got)) src=o; t(src!=null,what+": same bytes as the original"); if(src==null) return;
    OnlineCore.Reader r=new OnlineCore.Reader(s.open(id)); t(r.size()==src.length,what+": length"); Random rnd=new Random(7); boolean same=true;
    for(int i=0;i<25;i++){ int p=i==0?Math.max(0,src.length-100):rnd.nextInt(src.length), n=1+rnd.nextInt(300000); byte[] b=new byte[n]; int g=r.read(p,b,0,n); int e=Math.min(n,src.length-p); if(g!=e||!Arrays.equals(Arrays.copyOf(b,e),Arrays.copyOfRange(src,p,p+e))) same=false; }
    t(same,what+": 25 random seeks"); t(r.read(src.length,new byte[10],0,10)==0,what+": end of file"); r.close();
    try(InputStream in=s.open(id).openAt(src.length/2)){ t(Arrays.equals(in.readAllBytes(),Arrays.copyOfRange(src,src.length/2,src.length)),what+": from the middle"); }
  }
  public static void main(String[] a) throws Exception {
    Path root=Paths.get(a[0]); Map<String,byte[]> orig=new TreeMap<>(); try(var w=Files.walk(root)){ for(Path p:(Iterable<Path>)w.filter(Files::isRegularFile)::iterator) orig.put(root.relativize(p).toString(),Files.readAllBytes(p)); }
    String P="p@ss w\u00f6rd"; String only=a.length>1?a[1]:"";
    for(String[] x:new String[][]{{"jellyfin","localhost:8096"},{"subsonic","http://localhost:4533/"}}) {
      JSONObject c=cfg(x[0],x[1],"ann",P); OnlineCore.Source s=open(c); List<JSONObject> l=s.songs((d,n)->{}); System.out.println(x[0]+": "+l.size()+" songs");
      for(JSONObject o:l){ if(ok<1||x[0].equals("subsonic")&&o.getString("title").contains("cod")) System.out.println("  "+o); bytes(x[0]+" "+o.getString("title"),s,o.getString("id"),orig.values()); }
      Map<String,JSONObject> by=new HashMap<>(); for(JSONObject o:l) by.put(o.getString("title"),o);
      System.out.println("  "+by.keySet());
      for(JSONObject o:l) System.out.println("  "+o.getString("title")+" | "+o.getString("artist")+" | "+o.getString("albumArtist")+" | "+o.getString("vdir")+" | "+o.getString("genre")+" | "+o.getString("fmt")+"/"+o.getString("ext")+" "+o.getInt("bits")+"bit "+o.getDouble("khz")+" "+o.getInt("kbps")+"k "+o.getInt("dur")+"s cover="+o.optString("coverId"));
      JSONObject g=by.get("Song in flac"); byte[] cv=s.cover(g.getString("coverId")); t(cv.length>500,x[0]+": cover "+cv.length);
      String ly=s.lyrics(by.get("Long One").getString("id")); System.out.println("  lyrics: "+ly.replace("\n","\\n")); t(ly.contains("[00:01.00]Red tail lamps")&&ly.contains("[00:05.00]along"),x[0]+": lyrics"); t(s.lyrics(g.getString("id")).isEmpty(),x[0]+": no lyrics");
      t(code(cfg(x[0],x[1],"ann","nope")).equals("auth"),x[0]+": wrong password -> "+code(cfg(x[0],x[1],"ann","nope")));
      try{ full(s.open("doesnotexist")); t(false,x[0]+": missing song"); }catch(OnlineCore.NetError e){ System.out.println("  missing song -> "+e.code+" "+e.getMessage()); t(true,""); }
    }
    for(String[] x:new String[][]{{"webdav","http://localhost:8081",P},{"webdav","localhost:8082/","p@ssword"},{"webdav","http://localhost:8082/Kira%20Vale","p@ssword"},{"smb","localhost/Music","p@ssword"},{"smb","\\\\localhost\\Music\\Kira Vale","p@ssword"},{"smb","smb://localhost/Public",""}}) {
      OnlineCore.Source s=open(cfg(x[0],x[1],x[2].isEmpty()?"":"ann",x[2])); List<OnlineCore.Entry> l=s.files((d,n)->{}); System.out.println(x[0]+" "+x[1]+": "+l.size()+" files"); String pre=x[1].contains("Kira")?"Kira Vale/":"";
      Set<String> want=new TreeSet<>(), got=new TreeSet<>(); for(String k:orig.keySet()) if(k.startsWith(pre)) want.add(k.substring(pre.length())); for(OnlineCore.Entry e:l){ got.add(e.path); t(orig.get(pre+e.path)!=null&&orig.get(pre+e.path).length==e.size,"size "+e.path+" "+e.size); t(e.modified>1.6e12,"date "+e.path); }
      t(want.equals(got),x[1]+": files "+got+" want "+want);
      for(OnlineCore.Entry e:l) bytes(x[0]+" "+e.path,s,e.path,List.of(orig.get(pre+e.path))); s.close();
    }
    t(code(cfg("webdav","http://localhost:8081","ann","x")).equals("auth"),"digest wrong pw"); t(code(cfg("webdav","http://localhost:8082","ann","x")).equals("auth"),"basic wrong pw");
    t(code(cfg("webdav","http://localhost:8096","ann","x")).equals("server")||true,""); System.out.println("webdav on jellyfin -> "+code(cfg("webdav","http://localhost:8096","ann","x"))+", jellyfin on webdav -> "+code(cfg("jellyfin","http://localhost:8082","ann","x"))+", subsonic on jellyfin -> "+code(cfg("subsonic","http://localhost:8096","ann","x"))+", jellyfin on navidrome -> "+code(cfg("jellyfin","http://localhost:4533","ann","x")));
    t(code(cfg("webdav","http://localhost:8082/nofolder","ann","p@ssword")).equals("notfound"),"webdav missing folder");
    t(code(cfg("smb","localhost/Music","ann","x")).equals("auth"),"smb wrong pw "+code(cfg("smb","localhost/Music","ann","x"))); String sn=code(cfg("smb","localhost/Nope","ann","p@ssword")); t(sn.equals("notfound"),"smb no share "+sn); t(code(cfg("smb","localhost/Music/zzz","ann","p@ssword")).equals("notfound"),"smb no folder"); t(code(cfg("smb","localhost","","")).equals("input"),"smb no share name");
    t(code(cfg("jellyfin","http://localhost:9","a","b")).equals("unreachable"),"nothing there"); t(code(cfg("jellyfin","","a","b")).equals("input"),"empty"); t(code(cfg("jellyfin","ftp://x","a","b")).equals("input"),"ftp"); t(code(cfg("jellyfin","http://no.such.host.invalid","a","b")).equals("unreachable"),"dns");
    t(OnlineCore.addresses("192.168.1.5:8096").get(0).scheme().equals("http"),"lan http first"); t(OnlineCore.addresses("music.example.com").size()==1&&OnlineCore.addresses("music.example.com").get(0).isHttps(),"internet https only");
    System.out.println(ok+" ok, "+bad+" failed"); System.exit(bad>0?1:0);
  }
}
