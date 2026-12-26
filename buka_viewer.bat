@echo off
title Surakarta 3D OSM Recon - Three.js Game
cd /d "%~dp0"
echo ======================================================
echo   Menjalankan Surakarta 3D OSM Recon...
echo   Buka di browser: http://127.0.0.1:8770
echo   Tekan Ctrl+C atau tutup jendela ini untuk berhenti.
echo ======================================================
start "" "http://127.0.0.1:8770"
python -m http.server 8770 --bind 127.0.0.1
pause
