QCCTICKET — README
===================

Breve
-----
QCCTICKET é uma aplicação web de gestão de tickets (Helpdesk) para o Quality Contact Center.
Incui um **backend Flask** com API REST, autenticação JWT, base de dados SQLite e um **frontend SPA** (HTML/CSS/JS).
Os dados persistem entre sessões na base de dados `backend/qcc.sqlite`.

Como executar localmente
------------------------
Opções rápidas:

1) Abrir diretamente no browser

- Abra o ficheiro [QCCTICKET/QCCTICKET.html](QCCTICKET/QCCTICKET.html) no seu browser.

2) Servir via um servidor HTTP simples (recomendado para exceções CORS e anexos)

No terminal (na pasta do projeto):

```bash
python -m http.server 8000
# depois abra: http://localhost:8000/QCCTICKET/QCCTICKET.html
```

Credenciais Demo
-----------------
| Utilizador | Senha | Perfil |
|---|---|---|
| `admin` | `admin123` | Admin |
| `tecnico1` | `tech123` | Técnico (Redes & Sistemas) |
| `tecnico2` | `tech123` | Técnico (Desenvolvimento) |
| `responsavel1` | `resp123` | Responsável |
| `diretor` | `diretor123` | Diretor Geral |
| `user1` | `user123` | Utilizador |
| `cliente1` | `cliente123` | Cliente (Africell) |

Runner de Testes (Fase 5)
-------------------------
- Para executar os testes embutidos: iniciar sessão como Admin e clicar no botão "🧪 Testes" na topbar.
- O runner valida carregamento de dados, renderização e criação temporária de ticket.

Notas de Produção (Fase 6)
-------------------------
- Este projecto é um protótipo. Para produção é necessária uma API backend (autenticação, persistência, permissões), base de dados e envio de emails/alertas.

Files modificados nesta entrega
- `QCCTICKET/QCCTICKET.html` — adiciona runner de testes e botão na topbar
- `Documentação.txt` — anotações das Fases 5 e 6

Backend (Flask)
---------------
Para rodar o backend e servir o frontend (recomendado):

```powershell
# Instalar dependências (se ainda não instalou)
python -m pip install -r backend/requirements.txt
# Inicializar base de dados (cria backend/qcc.sqlite)
python backend/db_init.py
# Iniciar servidor Flask
python backend/app.py
# depois abra: http://127.0.0.1:5000
```

Ao servir o frontend a partir do backend, não é necessário rodar `python -m http.server`. 

### Resolução de Problemas (Troubleshooting)
- **Erro de Base de Dados:** Garanta que correu `python backend/db_init.py` antes de iniciar o servidor.
- **Erro de Permissão (PowerShell):** Corra `Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope Process` para permitir a ativação do `.venv`.
- **Login falhou:** Verifique se as credenciais coincidem com as listadas na secção "Credenciais Demo".
