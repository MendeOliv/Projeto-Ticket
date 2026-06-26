Write-Host "Instalando QCCTICKET..." -ForegroundColor Cyan
python -m venv .venv
& .\.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
python backend/db_init.py
Write-Host "Instalação concluída com sucesso!" -ForegroundColor Green