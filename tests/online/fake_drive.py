# a pretend Google Drive: files.list / get / alt=media + the token address, over the test music folder
import http.server,json,os,sys,urllib.parse as U,threading,hashlib,base64
R=sys.argv[1]; ID={'root':'','FOLDER_ROOT_1':''}; P={}
for d,ds,fs in os.walk(R):
    for n in ds+fs:
        r=os.path.relpath(os.path.join(d,n),R); i='id_'+hashlib.md5(r.encode()).hexdigest(); ID[i]=r; P[r]=i
FO='application/vnd.google-apps.folder'; hits={'n':0}; ch={}
class H(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(s,*a): pass
    def out(s,c,o,h={}):
        b=o if isinstance(o,bytes) else json.dumps(o).encode(); s.send_response(c); [s.send_header(*x) for x in h.items()]
        if not isinstance(o,bytes): s.send_header('Content-Type','application/json')
        s.send_header('Content-Length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def err(s,c,r,m): s.out(c,{'error':{'code':c,'message':m,'errors':[{'reason':r}]}})
    def do_POST(s):
        q=dict(U.parse_qsl(s.rfile.read(int(s.headers['Content-Length'])).decode()))
        if q.get('client_secret')!='sec': return s.out(401,{'error':'invalid_client'})
        if q['grant_type']=='authorization_code':
            v=base64.urlsafe_b64encode(hashlib.sha256(q['code_verifier'].encode()).digest()).decode().rstrip('=')
            return s.out(200,{'access_token':'T','refresh_token':'REF','expires_in':3600}) if q['code']=='C-'+v else s.out(400,{'error':'invalid_grant'})
        hits['n']+=1
        s.out(200,{'access_token':'T' if hits['n']>1 else 'OLD','expires_in':3600}) if q.get('refresh_token')=='REF' else s.out(400,{'error':'invalid_grant'})
    def do_GET(s):
        u=U.urlparse(s.path); q=dict(U.parse_qsl(u.query)); a=s.headers.get('Authorization'); k=s.headers.get('X-Goog-Api-Key')
        if a!='Bearer T' and k!='KEY': return s.err(401,'authError','Invalid Credentials') if a else s.err(400,'badRequest','API key not valid. Please pass a valid API key.')
        f=u.path.split('/drive/v3/files')[1].strip('/')
        def meta(r):
            p=os.path.join(R,r); d=os.path.isdir(p); o={'id':P.get(r,'FOLDER_ROOT_1'),'name':os.path.basename(r) or 'My music','mimeType':FO if d else 'audio/x','modifiedTime':'2024-05-06T07:08:09.123Z'}
            if not d: o['size']=str(os.path.getsize(p))
            return o
        if f:
            if f not in ID: return s.err(404,'notFound','File not found')
            if q.get('alt')!='media': return s.out(200,meta(ID[f]))
            b=open(os.path.join(R,ID[f]),'rb').read(); g=s.headers.get('Range')
            if not g: return s.out(200,b)
            st=int(g[6:].split('-')[0]); return s.out(206,b[st:],{'Content-Range':f'bytes {st}-{len(b)-1}/{len(b)}'})
        hits['l']=hits.get('l',0)+1
        if hits['l']==3: return s.err(403,'userRateLimitExceeded','slow down')
        d=ID[q['q'].split("'")[1]]; l=sorted(os.listdir(os.path.join(R,d))); at=int(q.get('pageToken','0')); o={'files':[meta(os.path.join(d,n) if d else n) for n in l[at:at+2]]}   # two a page
        if at+2<len(l): o['nextPageToken']=str(at+2)
        s.out(200,o)
http.server.ThreadingHTTPServer(('127.0.0.1',8099),H).serve_forever()
