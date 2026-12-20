@echo off
chcp 65001 >nul
title Trener debiutow - serwer lokalny
echo.
echo  Serwer dziala: http://localhost:8765/
echo  Zamknij to okno, aby go zatrzymac.
echo.
if not defined NOBROWSER start "" "http://localhost:8765/"
powershell -NoProfile -Command "$root='%~dp0'; $l=New-Object Net.HttpListener; $l.Prefixes.Add('http://localhost:8765/'); try{$l.Start()}catch{Write-Host 'Serwer juz dziala pod http://localhost:8765/'; Start-Sleep 2; exit}; $m=@{'.html'='text/html; charset=utf-8';'.js'='text/javascript; charset=utf-8';'.css'='text/css; charset=utf-8';'.wasm'='application/wasm';'.json'='application/json'}; while($l.IsListening){ $c=$l.GetContext(); try{ $p=[Uri]::UnescapeDataString($c.Request.Url.AbsolutePath).TrimStart('/'); if($p -eq ''){$p='index.html'}; $f=[IO.Path]::GetFullPath((Join-Path $root $p)); if($f.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $f -PathType Leaf)){ $b=[IO.File]::ReadAllBytes($f); $e=[IO.Path]::GetExtension($f).ToLower(); if($m[$e]){$c.Response.ContentType=$m[$e]}else{$c.Response.ContentType='application/octet-stream'}; $c.Response.Headers.Add('Cache-Control','no-store'); $c.Response.OutputStream.Write($b,0,$b.Length) } else { $c.Response.StatusCode=404 } } catch {} finally { $c.Response.Close() } }"
