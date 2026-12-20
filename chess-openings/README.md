# Trener debiutów szachowych i analiza partii

Statyczna aplikacja webowa (HTML + CSS + JS + Stockfish 19 WASM) działająca w całości w przeglądarce — bez backendu i bez zewnętrznych zależności.

## Funkcje
- **Trening debiutów**: warianty Gry włoskiej (białe i czarne) oraz Obrony sycylijskiej (czarne), tryb Nauka z podpowiedziami oraz Test.
- **Puzzle**: zadania taktyczne i teoretyczne z obu otwarć oraz puzzle generowane automatycznie z Twoich własnych błędów.
- **Wolna gra**: swobodna gra z rozpoznawaniem teorii debiutowej.
- **Analiza partii**: analiza partii z Chess.com (po linku lub PGN) silnikiem Stockfish 19 w modelu wzorowanym na Game Review (Expected Points + CAPS2).
- **Profil gracza**: analiza ostatnich partii (do 20) z profilu Chess.com lub wklejonej listy linków/PGN, raport słowny z mocnych i słabych stron oraz personalizowane puzzle.

## Uruchomienie lokalne (Windows)
Silnik Stockfish (Web Worker + WebAssembly) wymaga protokołu `http://` lub `https://` (przeglądarki blokują Workery na `file://`).
Kliknij dwukrotnie **`start.bat`** — uruchomi lokalny serwer pod `http://localhost:8765/` i otworzy stronę w przeglądarce.

## Upublicznienie (darmowy hosting statyczny)
Strona nie wymaga konfiguracji serwera ani specjalnych nagłówków `COOP/COEP` (korzysta z jednowątkowego `stockfish-19-lite-single.wasm`). Wystarczy wysłać cały folder na dowolny hosting statyczny:

- **GitHub Pages**: wrzuć zawartość folderu do repozytorium i włącz *Settings → Pages → Deploy from a branch* (plik `.nojekyll` jest już dodany).
- **Cloudflare Pages / Netlify / Vercel**: wskaż folder projektu jako katalog główny (`/`), bez komendy budowania.

## Licencje
Silnik Stockfish 19 WASM w katalogu `sf/` jest objęty licencją GPLv3 ([sf/Copying.txt](sf/Copying.txt)).
