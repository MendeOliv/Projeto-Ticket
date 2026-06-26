& .\.venv\Scripts\Activate.ps1
$env:QCC_SECRET="test-secret-change-me-for-production-use"
python backend/db_init.py
python backend/app.py