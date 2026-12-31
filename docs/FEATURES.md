# Liquid Dark: feature checklist (single source of truth)

> Note (BUG-262): rows that say "phone test pending" were never confirmed on a real phone by the owner. They are left as they are on purpose; only the owner can confirm them.


"Source" tells you where each item came from:
- **You** = you asked for it directly.
- **Screenshot** = visible in your Apple Music screenshots.
- **Py file** = from your `liquid_all.py` FLAC report.
- **Suggested** = my addition. Delete it if you don't want it.

Every AI must treat the **You** items as locked. Anything marked Suggested can be cut.

## A. Product rules
| ID | Requirement | Source |
|---|---|---|
| A1 | Personal, local-library app only. No streaming, no accounts, no store release | You |
| A2 | **FLAC first**: 16-bit, 24-bit and higher, any sample rate. MP3 and AAC / M4A also play (added later). v339: ALAC (.m4a), Opus, Ogg Vorbis and WAV too, when the phone has a decoder for them (ALAC depends on the phone) | You |
| A3 | Built with GitHub Actions. No Android Studio. Download the APK from GitHub | You |
| A4 | Prompts written so cheap or free AI accounts can do each step. Several AIs, several chats | You |

## B. Look and feel
**LATEST USER DECISION (overrides B6, B10, B11 where they conflict): the whole app is black liquid glass, clear and transparent, with red as the only accent, like Apple Music. See `HANDOFF.md` section 5 and ticket T4b.**

| ID | Requirement | Source |
|---|---|---|
| B1 | Layout and UX follow Apple Music as exactly as possible | You |
| B2 | Red is the main colour (Apple Music red, `#FA243C`) on pure black | You |
| B3 | Visual glass is YOUR liquid glass from `liquid_all.py` (clear glass, rim light, gliding lens bubble), not Apple's | You |
| B4 | Bottom bar = floating pill with 4 tabs: **Home, Albums, Library, Search** | You |
| B4b | **(REMOVED, picker deleted in the leftover cleanup)** ~~Lyrics colour~~: built-in colour wheel (drag the circle), brightness slider, live preview and a Hex code box (3 or 6 digits, with or without #). No preset colours, no system colour dialog. A picked colour is used exactly. "Back to Auto" = the cover's own average colour of its main colour area, no boost | You | (NOTE: the menu row is removed, it only worked with the removed Album cover colour style)
| B5 | Sliding liquid bubble on the tab bar, with the flowing / moving glass feel. Its size is the **Glass bar size** slider (Display options and the Animation screen, one setting) | You |
| B5b | **Tab bar icons you choose** (Settings > Tab bar): keep or remove Home / Albums / Library / Search, add Settings as a fifth icon (slide the glass bubble onto it to open Settings). Landscape: the pill stretches and magnifies like in portrait, and the bar follows Glass bar size. With nothing playing the bar is extra wide; when music starts the mini player splits out of it like water, and merges back when music stops (Settings > Animation > Landscape mini player: Cell split, Long stretch, Drip, Jelly pop or Off, with Speed and Stretch). Turning the phone sideways plays the split; the landscape player hides into the bar after 8 s without a touch (Hide after: Never or any time from 3 s to 10 min) and comes back on a swipe up on the bar, a new song or play / pause. With the Settings icon in the bar, Settings is its own page | You |
| B6 | Liquid glass used in a few places only, not everywhere (see usage map in `docs/HANDOFF.md`) | You |
| B7 | Large titles, round header buttons (back, and a gear + "Settings" pill since v224, it used to be 3 dots), Recently Added 2-column grid, mini player above the tab bar | Screenshot |
| B8 | Settings page: Theme (Dark), Motion, Lyrics, Increase Contrast | Screenshot |
| B9 | Reduce Motion option (turns glide/jelly into plain fades) | Suggested |
| B10 | Bright vibrant colours in small secondary spots (quality badges, group headers, chips, playlist gradients, optional cover-colour glow). Red stays dominant | You |
| B11 | Appearance option: **Color style = Black & Red (default) or Vibrant** | You |
| B12 | Black & Red = pure black + black liquid glass + red as the only colour | You |

## C. Library and browsing
| ID | Requirement | Source |
|---|---|---|
| C1 | Browse by Artist, Album, Song | You |
| C2 | Search across artists, albums, songs and lyrics (the Apple Music search bar says "Artists, Songs, Lyrics and more") | You / Screenshot |
| C3 | Library list: Playlists, Artists, Albums, Songs (Genres and Folders as extra rows) | Screenshot / Suggested |
| C4 | Folder-based local scan, remembers your music folder, rescans only what changed | Suggested |
| C-setsearch | Search box in Settings, sub-pages included (v410) | You |
| C-online | Online library: Jellyfin, Navidrome / Subsonic, WebDAV / Nextcloud, SMB shares, Google Drive (picked songs, folder link, sign-in), optional proxy (v407, Android and Windows) | You |

## D. Playback
| ID | Requirement | Source |
|---|---|---|
| D1 | Play, pause, seek, next, previous, shuffle, repeat | Suggested (standard) |
| D2 | Keeps playing in the background and with the screen off | Suggested (standard) |
| D3 | Shows the real format while playing, e.g. "FLAC 24-bit / 96 kHz" | You (implied by hi-res request) |

## E. Notification and dynamic island / notch
| ID | Requirement | Source |
|---|---|---|
| E1 | Media notification shows the **album cover**, **song name** and **album name** | You |
| E2 | Song name is the biggest, boldest line | You |
| E3 | Second line is **"Artist, Album"** (artist name, comma, album name) | You |
| E4 | Cover sits on one side, song title big and bold beside it (island-style pill) **(DROPPED v40: the user's notch app draws it from the normal notification)** | You |
| E5 | On a phone with a dynamic island / notch pill, the same info appears there **(drawn by the user's notch app from the normal notification)** | You |
| E6 | Previous, Play/Pause, Next buttons, and tapping opens Now Playing | Suggested (standard) |
| E7 | First-launch notification permission prompt (Android 13+) | Suggested (needed) |
| E8 | Notification test button in Settings > Diagnostics | Suggested |

## F. Song info
**Exact tile list for F2 to F7: see `docs/EXTRA_DETAILS.md` (taken from the `liquid_flac_report` code inside `liquid_all.py`).**

| ID | Requirement | Source |
|---|---|---|
| F1 | **Basic** info like Apple Music: artwork, title, artist, album, genre, year, track/disc, duration | You |
| F2 | **Extra details** toggle with ALL the categories from your FLAC report | You |
| F3 | Extra: Tags (Title, Album, Artist, Album-Artist, Composer, Lyricist, Genre, Year, Label, Comment, Track, Disc) | Py file |
| F4 | Extra: Lyrics (embedded synced/plain, .lrc file name/size/encoding/synced/word-level/lines/first+last timestamp) | Py file |
| F5 | Extra: Audio (bit depth, sample rate, channels, length, bitrate, file size, block size, MD5) | Py file |
| F6 | Extra: Cover (count, resolution, format, type, depth, size) | Py file |
| F7 | Extra: Path (file path, folder) and unreadable-file info (the separate Library health screen was removed in v51) | Py file |
| F8 | Beautiful glass UI for it, in the same style as your report tiles | You |

## G. Custom loop media
| ID | Requirement | Source |
|---|---|---|
| G1 | Attach a custom **GIF, MP4 or image** to a song | You |
| G2 | It loops (replays) as a clip on Now Playing | You |
| G3 | Separate from album cover | You |
| G4 | Fallback order: song loop, then album loop, then blurred cover | Suggested |

## H. Lyrics
| ID | Requirement | Source |
|---|---|---|
| H1 | **Read synced lyrics files** (.lrc next to the FLAC, same name) | You |
| H2 | **Display them synced** like Apple Music: current line highlighted, auto-scroll | You |
| H3 | Tap a lyric line to jump to that point | Suggested |
| H4 | Word-by-word highlight for word-level (enhanced) .lrc files | Py file |
| H5 | Fuzzy-match a .lrc whose name is slightly different | Py file |
| H6 | Use embedded lyrics tags when there is no .lrc; plain lyrics as scrollable text | Py file |
| H7 | Handle encodings (UTF-8, UTF-8 BOM, UTF-16, GBK, Latin-1), the offset tag, several timestamps per line | Py file / Suggested |
| H8 | Lyrics size setting; lyrics text is searchable | Screenshot |

## I. Playlists
| ID | Requirement | Source |
|---|---|---|
| I1 | **Playlists**: create, rename, delete | You |
| I2 | Add, remove and reorder songs | Suggested (standard) |
| I3 | "Add to Playlist" sheet from the 3-dot menu | Suggested (standard) |
| I4 | Play and shuffle a playlist | Suggested (standard) |
| I5 | Playlists row in Library and a playlist detail screen | Screenshot |
| I6 | Cover = 2x2 mosaic of the first four album covers | Suggested |
| I7 | Playlists survive rescans | Suggested |
| I8 | **Pictures and GIFs of any size in a playlist**: add many at once, view full screen, remove, first one = playlist cover (v132) | You |
| I9 | Pictures are stored untouched on the phone (IndexedDB, plus a plain file copy in filesDir/lfpics since v150), only a small description is in the playlist file; export / import does not include them | Suggested |
| I10 | **Update popup picture / GIF**: whatever is in the GitHub folder `update-popup-gif-pic/` shows on the update popups (live, no rebuild, checked every second; no picture = plain popup) (v132, every second in v133) | You |
| I11a | **A custom picture or GIF REPLACES the original** (albums, songs, artists, genres, playlists): the original cover is not drawn under it. Each menu's "Back to ..." button restores the original. The background picture's Darken slider now starts at 0% | You |
| I11 | **Your own background picture or GIF of any size** behind every screen (Home, tabs, album / artist / playlist pages, Settings, Now Playing, lyrics): Settings > Home > Background picture or GIF, Fill / Fit, Darken slider, Remove; stored untouched on the phone (IndexedDB, plus a plain file copy in filesDir/lfpics since v150) | You |

## J. Queue and loop
| ID | Requirement | Source |
|---|---|---|
| J1 | **Loop / repeat playback**: Off, Repeat All, Repeat One (I read "loop feature" this way; the custom GIF/MP4 loop is G1-G4, tell me if you meant something else) | You |
| J2 | Optional A-B loop on a song (DONE v36, phone test pending) | Suggested |
| J3 | Up Next queue view opened from Now Playing | You (Smart queue) |
| J4 | Play Next and Add to Queue from the 3-dot menu of songs | Suggested (standard) |
| J5 | Drag to reorder, Clear, Save queue as playlist | Suggested (standard) |
| J6 | **Smart queue**: Autoplay adds similar songs from the local library when the queue runs low (same artist or same genre; skips songs already in the queue) | You |
| J7 | Smart shuffle: avoids same artist or album back-to-back | Suggested |
| J8 | Queue and position survive closing the app | Suggested |
| J9 | Queue drives the notification and lock-screen Next / Previous | Suggested (standard) |

## K. Missing essentials (added after v13; tickets in `HANDOFF.md` section 10)
| ID | Requirement | Ticket | Source |
|---|---|---|---|
| K1 | **Stable signing key**: every build is signed with one saved key so a new APK installs over the old one (no uninstall, no lost playlists) | T14 (done v14) | You |
| K2 | **Own app icon and splash** (an uploaded launcher logo is fitted whole into the visible part of the icon so nothing is cut (v208+, replaces BUG-162's full-size fill)): red liquid glass note on a black liquid glass tile (glass shine, rim light), black splash screen | T15 (done v14, glass look v51 round 6) | You |
| K3 | **"Copy log" button** in Settings that copies errors to paste to an AI (no Android Studio needed) | T16 (done v14) | You |
| K4 | **Export / import playlists** (survive an uninstall) | T17 | You (DONE v28, phone test pending) |
| K5 | **Scan progress** shown as "n / total" | T18 | You (DONE v29, phone test pending) |
| K6 | **Automatic check** for new or removed files | T18 | You (DONE v29, phone test pending) |
| K7 | **Favorites** | T19 | You (DONE v29, phone test pending) |
| K8 | **Recently Played and Most Played** | T20 | You (DONE v30, phone test pending) |
| K9 | **ReplayGain** volume levelling | T21 | You (NOT in the current code: no ReplayGain source or setting in v90) |
| K10 | **Sleep timer** | T22 | You (DONE v31, phone test pending) |
| K11 | **Sorting** of songs, albums, artists | T23 (DONE v36 merge, phone test pending) | You |
| K12 | **A-Z side index** | T23 (DONE v36 merge, phone test pending) | You |
| K13 | **Gapless playback** check | T24 (code in place; DONE v36, phone test pending) | You |
| K14 | **Phone call** behaviour (pause and resume) | T24 (code in place; DONE v36, phone test pending) | You |
| K15 | **Bluetooth** behaviour (buttons, car display) | T24 (code in place; DONE v36, phone test pending) | You |
| K16 | **Resume the last song** after closing the app | T24 (code in place; DONE v36, phone test pending) | You |
| K17 | **Disc headers** for multi-disc albums | T25 (DONE v36 merge, phone test pending) | You |
| K18 | **Various Artists** handling | T25 (DONE v36 merge, phone test pending) | You |
| K19 | **Recent searches** | T25 (DONE v36 merge, phone test pending) | You |
| K20 | **Accessibility** (TalkBack labels, touch size, font size) | T26 (DONE v36 merge, phone test pending; text still px) | You |
| K21 | **Equalizer** (the AI must ask the user which kind first) | T27 (DONE v36: option A system EQ, phone test pending). Per brand: OnePlus = Dirac Audio Tuner, OPPO / Realme = Real Sound Technology, other brands = their own sound effects page (`openEqualizer`) | You |
| K25 | **Background style**: black with red lyrics (default), Cover colour palette, or Cover blur (the picture itself, blurred behind white lyrics; follows a Canvas / GIF). The plain album cover colour and the gradient Cover colour mix were removed v277: one more: **Home screen background** (your Home picture / GIF behind the lyrics, or plain black when you have none) (v285: the custom-picture style was removed). A song with a Canvas shows its Canvas video instead, as it is. v278: **Lyrics text colour**: Automatic, White or Black, on any background style. v286: **Song picture** (the picture or GIF you set for the song or album, else the cover) and **Word fade-in** (Apple Music style, Settings > Lyrics animation). | v95 | You |
| K25c | **Cover colour palette** (Background style, fourth choice): a colour gradient from the picture or GIF set for the song or album, else the original cover; worked out in a Web Worker so the app never freezes (v290: `src/palcore.js`, `src/palworker.js`) (primary in the middle, four others in the corners, small vivid colours such as a yellow title or a blue figure kept, and on a dark still picture the colour of the eyes and a blush, when there is room); white lyrics; switch back to any other style any time | `src/main.js` (`tintPaletteFromPixels`, `tintPaletteGrad`), `src/styles/app.css` | `tests/lyrics-palette-v236.test.mjs`, `tests/lyrics-palette-still-accents-v239.test.mjs` No two colours of the palette look alike (v240): a repeated skin shade, the same eye twice or a stripe taken for an eye are merged, and gold hair and pale skin are kept as two colours. Thin or pale small colours (a turquoise bed stripe on the edge) get their own colour when a slot is free (v241), and a Canvas video is read like a GIF. |
| K25b | **Playing bar time** (Settings > Display options): the right-hand time under the Now Playing bar shows time left (default, -1:54) or song length (3:34); `tests/time-style.test.mjs` | 0.208.0 | You |
| K22 | **Cover images from the folder**: `cover.jpg`, `folder.jpg` (also front / albumart / album) count as album art when a FLAC has no picture inside | T4c step 3 (done v14) | You |
| K23 | **Cover viewer**: tap the Now Playing / album cover = black screen with only the cover | v90 | You |
| K25 | **Tap cover shows original**: Now Playing tap = original cover (default, switch on) or your own picture / GIF (switch off); album page tap always = your own picture / GIF (Settings > Tap cover shows original) | v208 | You |
| K24 | **Cover shortcut**: press and hold the Now Playing cover = open lyrics (Settings > Cover shortcuts) | v90 | You |
| K26 | **Popup that fits any picture**: the author's message and "Update available" share one look (black background, picture, text, liquid glass buttons); any shape or size is scaled to fit | v104 | You |
| K27 | **In-app updates**: "Update available" when a newer build is published; the update is mandatory since v138 (no Later, the screen cannot be closed); picture or docs changes never trigger it; an update whose signature the phone cannot read is no longer blocked as a "different key" (Android's installer still refuses a truly different key) | v95 to v104 | You |
| K28 | **Home greeting** per hour of the day (210 messages for each hour) with your name, set in Settings > Profile | v119 | You |
| K29 | **Home screen settings**: show, hide and reorder sections, cards per row, card size, pinned playlists / artists / albums, a different Home per part of the day, your own names, quick buttons | v119 | You |
| K30 | **Home rows**: See All on every row, calm default layout, Playlists row, Heavy Rotation, Favorites Mix, New Music Mix; Home updates itself | v119 | You |
| K30b | **No big "Home" title on the Home screen**: the greeting is the first line under the top bar (other screens keep their titles); `tests/home-no-title.test.mjs` | 0.208.0 | You |
| K31 | **Now Playing cover size** (40 to 100%, live preview, Reset = automatic) | v119 | You |
| K32 | **Lyrics animation** settings (glide and fade speed, line sizes, brightness, blur, playing line) | v119 | You |
| K33 | **Artist photo from Home**: press and hold an artist card to pick your photo or an album cover | v119 | You |
| K34 | **Earphone and headset buttons** (wired: 1 / 2 / 3 presses; Bluetooth media keys); a play button starts the saved queue after the app was closed. Not yet tested on a phone | v119 | You |
| K35 | **Background-allow popup picture** (`background-allow-gif-pic/`): live picture / GIF on the Allow background activity popup, shown once per upload; while background activity is OFF in Android it is shown on every app open until allowed (v208) | v146 | You |
| K36 | **Home picture box above Listening Stats** (`stats-banner-gif-pic/`): liquid-glass box, empty without a picture, sized to the picture | v146 | You |
| K37 | **Song back to original cover + album reset**: a song can go back to the cover from its own file even when its album has your picture; Back to default on an album resets the album and every song in it (their own pictures, GIFs and marks too) | v208 | You |
| K39 | **Allow cards on every open** (Allow on the background card opens the Power consumption controls page first on OnePlus / OPPO / Realme, `openOplusAppPage`; when the phone protects that page, App info + native toast "Tap Battery usage..."; other brands keep their own order, run-time search as fallback): while Android's background activity or notifications are OFF, their cards (pictures from `background-allow-gif-pic/` and `notification-popup-gif-pic/`, two separate pictures) are shown every time the app is opened until the person allows; Later hides only until the next open | v208 | You **Order (v209):** when both are off, the notification card comes first and the background card follows **10 seconds after the notification card is gone** (Allow, Later or Back), never together. `openBackgroundSettings` tries the phone brand's own page (`openOemBackgroundPage()`) before the generic ones. | **Accessibility (v214):** Back / Escape close the Accessibility card (Not now) and the background card (Later); while a card is open the app behind it is inert for TalkBack and keyboard, and focus returns when it closes; screenshots have alt text; step 2 has a text-only route.
| K38 | **Import / export files of any size**: no 80 MB pick / save cap, no 200 MB per-file cap inside a .zip, zip64 .zip files are read; only the phone's own limits remain (storage, memory, ~2 GB plain text file) | v208 | You |
| K40 | **Eleven switchable extras (v324)**: crossfade 1-12 s, volume levelling (ReplayGain song / album + boost), speed & pitch 0.5-2x, skip silence, smart playlists, saved queues, tag editing (into the file; v379: no app-only tags), lyrics editor + timing tool (save in app, "Overwrite the existing LRC file" = changes the real .lrc on the phone (v337), write a new .lrc, or overwrite embedded lyrics when they come from the music file, the same steps for both (v339), written into FLAC, MP3, AAC / ALAC .m4a, raw AAC, Opus and Ogg Vorbis; previous versions kept 24 h; ↶ Undo / ↷ Redo step by step, Undo after a save (v344)), Android Auto, casting & speaker picker. Each has its own switch in Settings. |
| K41 | **Player screen + complete backups (v325)**: Settings > Now Playing > Player screen (bottom-row buttons on / off and order, speed + equalizer buttons, hide shuffle / repeat / heart / ⋯ / badge / Bluetooth chip / times); Export / Import pictures & videos (.zip of every custom picture, GIF, video and Canvas video); settings backup also holds lyrics versions and album-linked artist photos; Favorites-only playlist backup. |
| K42 | **Press and hold anything to change its picture (v332)**: any album, artist, genre, playlist or song card / row (Home and every list) opens its picture / GIF sheet; switch in Settings > Look. Album pages: track number / 1, 2, 3 / off; Albums list song count (Settings > Library). |
| K43 | **Cover inside the music files (v347, v356)**: (v379: always offered, no Settings switch; it asks first) One song: its ⋯ menu or Song info. An album: the album page button, or press and hold the album: **Whole album** or **Choose songs** (tick list with All / None; a file that can not hold a cover is listed but can not be ticked; v357: every format the app plays can, WAV included). Always a preview and "Replace the cover?" first; progress song by song, a summary naming any song that failed, one Undo for all (24 h). Your own picture / GIF in Liquid Dark is never touched. | Py file |
| K44 | **Tags, covers and lyrics written into WAV too (v357)**: a WAV file keeps them in an "id3 " chunk (the same ID3 tag as MP3, read by foobar2000, Mp3tag, MusicBee, ffmpeg) plus a LIST INFO chunk (Windows and many players). The music never moves when the old tag was after it, the RIFF size is set after writing, and the library scan reads the WAV tags, cover and lyrics itself (Android reads none from WAV). Edit tags, Cover inside the file and the lyrics editor now work for every format the app plays. | Py file |
| K45 | **Lyrics, tags and covers only in the real files (v378, v379)**: nothing is saved in the app. Lyrics editor: the .lrc file and the lyrics inside the music file side by side, read fresh; ✓ saves straight into the one being edited (overwrite, or a new .lrc named exactly like the song, or written inside the music file); delete either; "Choose LRC file…" (files of this song only, or the Files app; remembered); a deleted .lrc gets a new one; ⋯ > Lyrics from… (also in the player) switches the lyrics screen and has "Choose which LRC file…". Edit tags: only "Overwrite the file". Cover inside the file: always offered, Save writes it at once (Undo). Every format: FLAC, MP3, AAC / ALAC, Opus, Ogg, WAV. | You |
| K46 | **Safer edits, fresher covers (v380)**: tags ask before writing (old → new); the cover inside the file is a picture only and asks "Replace the cover?"; the lyrics background / player / notification / widgets follow a changed cover at once; Snapshot: original covers or your own pictures & GIFs; a record label in the genre tag is not a genre; every Settings page keeps Settings lit in the glass bar. | You |
| K47 | **Lyrics search for every song, Stats tab (v381)**: search looks in the .lrc text and the lyrics inside the music file (every format), ignoring capitals, accents, apostrophes and punctuation, and finds newly saved lyrics at once; a Stats icon for the glass bar (Customize navigation, off by default) opens Listening Stats as its own page, also from Home's View All Stats and the widgets (the icon shows up while it is open even when off, like Settings); a song whose file moved is no longer counted twice in the stats |
| K48 | **Lyrics: LRC file or Embedded lyrics (v382)**: two big choices only (no Automatic); until you choose, a song shows what it has; a choice is remembered per song and used even when empty (No lyrics); "Choose a specific LRC file…" under More options; big Delete this LRC file / Remove lyrics from the music file buttons; empty .lrc files and empty embedded lyrics can be saved |
| K49 | **Liquid Dark Wrapped (v385)**: an animated, full-screen story of your listening for a day, week, month, year, all time or custom dates (Spotify Wrapped / Apple Music Replay style: cover wall, odometer minutes, milestones, quiz, artist race, cover flow, dial, bubbles, confetti, liquid colours); on Listening Stats, Stats icon lit; separate from the Snapshot |

## Windows app (v405)
| # | Feature |
|---|---|
| W1 | **Same app on Windows 10 / 11** (desktop/, Electron): every screen and feature of the phone app; the Windows side answers the same native calls as the Android plugin. Built by Windows.yml into Liquid-Dark-Setup.exe on the Latest build release (v405c: the build finishes; electron-builder publishes nothing itself; v405d: the upload knows the repository; v405e: the first upload does not fail on the clean-up). |
| W2 | **Desktop layout** in a window 900 px or wider: sidebar with the app name, wide pages and more covers per row, player bar along the bottom, Now Playing with cover left and controls right; narrower = phone layout. |
| W3 | **Player** (v405b: ffmpeg streaming into an AudioWorklet queue): FLAC, MP3, AAC (.m4a / .aac), ALAC, Opus, Ogg Vorbis, WAV; true gapless; crossfade with the same edge detection, ReplayGain / R128 levelling, speed and pitch separately, sample-exact skip silence, sleep timer with fade, play counting and history like the phone. |
| W4 | **Tags, covers and lyrics** written into the files (backup copy, read-back check), .lrc files, Perfect sync identical to Android's. |
| W5 | **Windows integration**: media keys and media overlay, taskbar thumbnail buttons, tray (keep playing when closed), start with Windows, Settings > Windows, updates from the GitHub release. |
| W8 | **v405f**: Windows updates like the phone: found by itself (start, every 6 h, back at the window), downloaded in the background, checked, Update ready + Install, installed silently and reopened. |
| W9 | **v405g**: Windows volume slider (player bar + Now Playing, mouse wheel, remembered, controls Chromecast), keyboard shortcuts (? lists them), drag and drop of folders / songs from File Explorer, song in the window title. |
| W10 | **v405h**: Home > Recommended Albums (whole albums picked for you daily from your artists, genres and favourites; phone and PC); Settings > Bluetooth devices no longer shows code. |
| W7 | **v405e**: the sidebar is the same liquid glass bar standing up (clicks, glide, stretch, magnifier); Glass bar size, Now Playing cover size, Immersive, Lyrics landscape mode, Home card sizes and the animations (even with Windows Animation effects off) work on the PC; clear mini player; quality badge with bits / kHz; Song info shows the LRC encoding (and no longer a Block size, phone too). |
| W6 | **v405b**: casting (Chromecast, Google / Nest speakers and displays, TVs) and this PC's outputs from the speaker button; the desktop widget (Settings > Windows); the update card with the Update Popup picture. Android Auto stays on the phone (it connects a car to an Android phone). |

## Not in scope
Formats beyond FLAC, MP3, AAC / ALAC (.m4a), Opus, Ogg Vorbis and WAV (v339 added the last four). Streaming, accounts, cloud sync, Apple Music subscription features, "Automatically Send" diagnostics.

## Background colour follows what is shown
- Now Playing (Immersive) and Lyrics take their colour from what the screen shows: the Canvas when it is on, else the picture or GIF set for the song, else the one set for the album, else the original cover. Animated sources are read over several frames.
