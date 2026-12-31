# A tiny HTTP + SOCKS5 proxy with a login (u / p). Counts what goes through it: "used" lines on stdout.
import socket,threading,base64,sys
def pipe(a,b):
    try:
        while True:
            d=a.recv(65536)
            if not d: break
            b.sendall(d)
    except OSError: pass
    finally:
        for s in(a,b):
            try: s.shutdown(2)
            except OSError: pass
def join(c,h,p,first=b'',ok=b''):
    s=socket.create_connection(('127.0.0.1' if h=='10.0.2.2' else h,p),10); print('used',h,p,flush=True); c.sendall(ok); s.sendall(first) if first else None
    threading.Thread(target=pipe,args=(s,c),daemon=True).start(); pipe(c,s)
def rd(c,n):
    b=b''
    while len(b)<n: b+=c.recv(n-len(b)) or (_ for _ in ()).throw(OSError())
    return b
def one(c):
    try:
        f=rd(c,1)
        if f==b'\x05':
            rd(c,rd(c,1)[0]); c.sendall(b'\x05\x02'); rd(c,1); u=rd(c,rd(c,1)[0]); p=rd(c,rd(c,1)[0]); good=(u,p)==(b'u',b'p'); c.sendall(b'\x01\x00' if good else b'\x01\x01')
            if not good: return c.close()
            t=rd(c,4)[3]; h=socket.inet_ntoa(rd(c,4)) if t==1 else rd(c,rd(c,1)[0]).decode(); p=int.from_bytes(rd(c,2),'big'); return join(c,h,p,ok=b'\x05\x00\x00\x01'+b'\0'*6)
        b=f
        while b'\r\n\r\n' not in b: b+=c.recv(65536)
        if base64.b64encode(b'u:p') not in b: c.sendall(b'HTTP/1.1 407 no\r\nProxy-Authenticate: Basic realm="x"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return c.close()
        m,u,_=b.split(b'\r\n')[0].decode().split(' ')
        if m=='CONNECT': h,p=u.rsplit(':',1); return join(c,h,int(p),ok=b'HTTP/1.1 200 ok\r\n\r\n')
        r=u.split('/',3); h,_,p=r[2].partition(':'); join(c,h,int(p or 80),b.replace(u.encode(),b'/'+r[3].encode(),1).replace(b'Connection: Keep-Alive',b'Connection: close'))
    except Exception as e: print('err',e,flush=True); c.close()
s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(('0.0.0.0',3128)); s.listen(50)
while True: threading.Thread(target=one,args=(s.accept()[0],),daemon=True).start()
