@echo off
setlocal
cd /d "%~dp0"
set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if exist "%PYEXE%" goto found
set "PYEXE=python"
python --version >nul 2>&1
if errorlevel 1 (
    echo Python nao encontrado. Instale o Python 3.13 ou corrija o PATH.
    pause
    exit /b 1
)
:found
"%PYEXE%" -c "import numpy, zstandard" >nul 2>&1
if not errorlevel 1 goto analyze
echo O analisador precisa de numpy e zstandard para ler os estados locais.
choice /C SN /N /M "Instalar essas duas dependencias pelo pip? [S/N] "
if errorlevel 2 exit /b 1
"%PYEXE%" -m pip install numpy zstandard
if errorlevel 1 (
    echo Falha ao instalar as dependencias.
    pause
    exit /b 1
)
:analyze
"%PYEXE%" "%~dp0analisar_fim.py"
pause
