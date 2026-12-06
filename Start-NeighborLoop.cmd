@echo off
python -B "%~dp0demo.py" %*
exit /b %errorlevel%
