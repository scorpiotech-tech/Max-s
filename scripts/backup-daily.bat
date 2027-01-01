@echo off
rem نسخة احتياطية يومية: بتشغل backup.js وبتمسح النسخ الأقدم من 30 يوم.
cd /d "%~dp0.."
if not exist "scripts\backup.env.bat" (echo Missing scripts\backup.env.bat & exit /b 1)
call "scripts\backup.env.bat"
node scripts\backup.js >> backups-log.txt 2>&1
if errorlevel 1 (echo [%date% %time%] BACKUP FAILED >> backups-log.txt & exit /b 1)
rem احتفظ بآخر 30 يوم بس
forfiles /p "backups" /d -30 /c "cmd /c if @isdir==TRUE rmdir /s /q @path" 2>nul
rem نسخة تانية لمكان آمن (لو متحدد)
if not "%BACKUP_COPY_TO%"=="" (
  for /f "delims=" %%D in ('dir /b /ad /o-n backups') do (xcopy "backups\%%D" "%BACKUP_COPY_TO%\%%D" /e /i /y >nul & goto :done)
)
:done
echo [%date% %time%] backup ok >> backups-log.txt
