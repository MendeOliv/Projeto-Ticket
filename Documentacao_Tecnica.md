# Documentação Técnica

## Arquitetura
- **Backend:** Flask (Python) com JWT para autenticação.
- **Database:** SQLite3.
- **Frontend:** Vanilla JS, CSS3, HTML5 (SPA).

## Endpoints Principais
- `POST /api/login`: Autenticação e geração de token.
- `GET /api/tickets`: Listagem filtrada por permissões.
- `POST /api/tickets`: Criação de novos incidentes.
- `PUT /api/tickets/<tid>`: Atualização de estado e notas.

## Variáveis de Ambiente
- `QCC_SECRET`: Chave mestra para cifragem JWT (mínimo 32 caracteres).
- `FLASK_DEBUG`: Definir como `True` apenas em desenvolvimento.