# QCCTICKET — Backend (Flask + SQLite)

Este diretório contém um esqueleto de backend para o projeto QCCTICKET.

Requisitos
- Python 3.8+
- Veja `requirements.txt` (Flask, PyJWT)

Instalação (Windows)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Inicializar base de dados com dados demo:

```powershell
python db_init.py
```

Executar servidor de desenvolvimento:

```powershell
python app.py
# O servidor ficará disponível em http://127.0.0.1:5000
```

O servidor serve o frontend estático em `/` (a partir da pasta `../QCCTICKET`) e expõe a API em `/api/*`.

Testes automatizados
--------------------
Para executar os testes unitários (pytest):

```powershell
python -m pytest -q
```

O repositório contém testes básicos em `backend/tests/test_api.py` que validam login, listagem, criação e atualização de tickets.

Recuperação de senha (simulada)
--------------------------------
O backend fornece endpoints de demonstração para recuperação de senha:

- `POST /api/reset-request` com JSON `{ "username": "user" }` retorna um `reset_token` (simulação).
- `POST /api/reset-confirm` com JSON `{ "token": "...", "new_password": "nova" }` aceita o token e atualiza a password no DB.

Em produção, o `reset-request` deveria enviar email ao utilizador com o link de confirmação.
