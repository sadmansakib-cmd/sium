@echo off
setlocal enabledelayedexpansion

set "JAVAC_BIN="
set "JAVA_BIN="

where javac >nul 2>nul
if %errorlevel%==0 (
    set "JAVAC_BIN=javac"
    set "JAVA_BIN=java"
)

if not defined JAVAC_BIN if defined JAVA_HOME if exist "%JAVA_HOME%\bin\javac.exe" (
    set "JAVAC_BIN=%JAVA_HOME%\bin\javac.exe"
    set "JAVA_BIN=%JAVA_HOME%\bin\java.exe"
)

if not defined JAVAC_BIN (
    for %%R in ("C:\Program Files\Java" "C:\Program Files\Eclipse Adoptium" "C:\Program Files\Microsoft" "C:\Program Files\JetBrains") do (
        if exist %%R (
            for /d %%D in ("%%~R\*") do (
                if not defined JAVAC_BIN if exist "%%~D\bin\javac.exe" (
                    set "JAVAC_BIN=%%~D\bin\javac.exe"
                    set "JAVA_BIN=%%~D\bin\java.exe"
                )
                if not defined JAVAC_BIN if exist "%%~D\jbr\bin\javac.exe" (
                    set "JAVAC_BIN=%%~D\jbr\bin\javac.exe"
                    set "JAVA_BIN=%%~D\jbr\bin\java.exe"
                )
            )
        )
    )
)

if not defined JAVAC_BIN (
    echo JDK not found. Install JDK 17+ or add javac.exe to PATH.
    exit /b 1
)

if not exist out mkdir out
dir /s /b src\*.java > sources.txt
"%JAVAC_BIN%" -d out @sources.txt
if errorlevel 1 exit /b %errorlevel%
"%JAVA_BIN%" -cp out web.WebServer %*
