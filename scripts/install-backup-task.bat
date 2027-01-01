@echo off
rem شغّله مرة واحدة: بيعمل مهمة في Windows تاخد نسخة احتياطية كل يوم الساعة 4 الفجر.
schtasks /create /tn "MAXS Daily Backup" /tr "\"%~dp0backup-daily.bat\"" /sc daily /st 04:00 /f
echo.
echo تمام. للتجربة دلوقتي:  schtasks /run /tn "MAXS Daily Backup"
pause
