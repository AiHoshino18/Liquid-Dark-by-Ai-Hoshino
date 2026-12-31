package com.liquid.flacplayer;
import java.io.*; import java.nio.file.*; import java.util.*; import org.json.*;
public class DriveProbe {
  public static void main(String[] a) throws Exception {
    Path root=Paths.get(a[0]); 
    System.out.println("real Google, wrong key -> "+OnlineProbe.code(OnlineProbe.cfg("gdrive","https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing","","AIzaWrong")));
    try{ OnlineCore.make(OnlineProbe.cfg("gdrive","https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp","","AIzaWrong")).login(); }catch(OnlineCore.NetError e){ System.out.println("  "+e.getMessage()); OnlineProbe.t(e.getMessage().contains("API key"),"real Google: key message"); }
    JSONObject ro=OnlineProbe.cfg("gdrive","","x.apps.googleusercontent.com","bad").put("refresh","nope"); try{ OnlineCore.make(ro).login(); }catch(OnlineCore.NetError e){ System.out.println("  real Google, wrong client: "+e.getMessage()); OnlineProbe.t(e.getMessage().contains("client ID"),"real Google: client message"); }
    OnlineCore.driveApi="http://127.0.0.1:8099"; OnlineCore.googleToken="http://127.0.0.1:8099/token";
    OnlineCore.GoogleLogin g=new OnlineCore.GoogleLogin("cid","sec"); okhttp3.HttpUrl u=okhttp3.HttpUrl.parse(g.address()); String back=u.queryParameter("redirect_uri");
    new Thread(()->{ try{ for(String x:new String[]{"/favicon.ico","/?state=evil&code=X","/?state="+u.queryParameter("state")+"&code=C-"+u.queryParameter("code_challenge")}) new java.net.URL(back+x).openConnection().getHeaderField(0); }catch(Exception e){ e.printStackTrace(); } }).start();
    String ref=g.await(); g.close(); OnlineProbe.t(ref.equals("REF"),"sign-in gives a refresh token");
    for(JSONObject c:new JSONObject[]{OnlineProbe.cfg("gdrive","https://drive.google.com/drive/folders/FOLDER_ROOT_1?usp=sharing","","KEY"),OnlineProbe.cfg("gdrive","","cid","sec").put("refresh",ref)}){
      OnlineCore.Source s=OnlineProbe.open(c); List<OnlineCore.Entry> l=s.files((d,n)->{}); Set<String> want=new TreeSet<>(),got=new TreeSet<>(); try(var w=Files.walk(root)){ for(Path p:(Iterable<Path>)w.filter(Files::isRegularFile)::iterator) want.add(root.relativize(p).toString()); }
      for(OnlineCore.Entry e:l){ got.add(e.path); byte[] o=Files.readAllBytes(root.resolve(e.path)); OnlineProbe.t(o.length==e.size,"size"); OnlineProbe.bytes("drive "+e.path,s,e.ref,List.of(o)); }
      OnlineProbe.t(want.equals(got),"all files over sub-folders and pages"); System.out.println("  "+l.size()+" files");
    }
    OnlineProbe.t(OnlineProbe.code(OnlineProbe.cfg("gdrive","https://drive.google.com/drive/folders/NOT_SHARED_12","","KEY")).equals("notfound"),"not shared"); OnlineProbe.t(OnlineProbe.code(OnlineProbe.cfg("gdrive","hello","","KEY")).equals("input"),"no link");
    OnlineProbe.t(OnlineProbe.code(OnlineProbe.cfg("gdrive","","cid","sec").put("refresh","gone")).equals("input"),"signed out");
    System.out.println(OnlineProbe.ok+" ok, "+OnlineProbe.bad+" failed"); System.exit(OnlineProbe.bad>0?1:0);
  }
}
