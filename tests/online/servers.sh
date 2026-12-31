#!/usr/bin/env bash
# Starts real Jellyfin, Navidrome, WebDAV (digest + basic) and Samba servers on ./music, plus the pretend Google Drive. Test accounts only: these are not real passwords.
set -e
M="$PWD/music"; chmod -R a+rX "$M"; HERE="$(cd "$(dirname "$0")" && pwd)"
docker run -d --name jf -p 8096:8096 -v "$M:/media:ro" jellyfin/jellyfin >/dev/null
docker run -d --name nd -p 4533:4533 -v "$M:/music:ro" deluan/navidrome >/dev/null
docker run -d --name dav -p 8081:80 -e AUTH_TYPE=Digest -e USERNAME=ann -e PASSWORD='p@ss wörd' -v "$M:/var/lib/dav/data" bytemark/webdav >/dev/null
docker run -d --name davb -p 8082:80 -e AUTH_TYPE=Basic -e USERNAME=ann -e PASSWORD='p@ssword' -v "$M:/var/lib/dav/data" bytemark/webdav >/dev/null
docker run -d --name smb -p 445:445 -v "$M:/share:ro" dperson/samba -u "ann;p@ssword" -s "Music;/share;yes;yes;no;ann" -s "Public;/share;yes;yes;yes" >/dev/null
nohup python3 "$HERE/fake_drive.py" "$M" > drive.log 2>&1 &
J=http://localhost:8096; C='Content-Type: application/json'; H='Authorization: MediaBrowser Client="x", Device="x", DeviceId="x", Version="1"'
for i in $(seq 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' $J/Startup/User)" = 200 ] && break; sleep 2; done
curl -sf -X POST $J/Startup/Configuration -H "$C" -d '{"UICulture":"en-US","MetadataCountryCode":"US","PreferredMetadataLanguage":"en"}'
curl -sf $J/Startup/User >/dev/null; curl -sf -X POST $J/Startup/User -H "$C" -d '{"Name":"ann","Password":"p@ss wörd"}'; curl -sf -X POST $J/Startup/Complete
T=$(curl -sf -X POST $J/Users/AuthenticateByName -H "$H" -H "$C" -d '{"Username":"ann","Pw":"p@ss wörd"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['AccessToken'])")
curl -sf -X POST "$J/Library/VirtualFolders?name=Music&collectionType=music&paths=%2Fmedia&refreshLibrary=true" -H "$H, Token=\"$T\"" -H "$C" -d '{"LibraryOptions":{}}'
for i in $(seq 30); do curl -sf -X POST http://localhost:4533/auth/createAdmin -H "$C" -d '{"username":"ann","password":"p@ss wörd"}' >/dev/null && break; sleep 2; done
for i in $(seq 60); do N=$(curl -sf "$J/Items?recursive=true&includeItemTypes=Audio" -H "$H, Token=\"$T\"" | python3 -c "import json,sys;print(json.load(sys.stdin)['TotalRecordCount'])"); [ "$N" = 10 ] && break; [ $((i % 10)) = 9 ] && curl -s -X POST "$J/Library/Refresh" -H "$H, Token=\"$T\""; sleep 2; done
[ "$N" = 10 ] || { echo "the test Jellyfin did not read its music"; exit 1; }
echo "Jellyfin has $N songs"
