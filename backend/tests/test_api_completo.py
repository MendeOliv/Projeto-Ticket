"""Suite de testes completa — QCCTICKET Backend."""
import os
import uuid
import pytest

os.environ.setdefault('QCC_SECRET', 'test-secret-for-qcc-ticket-32-bytes-minimum')
os.environ.setdefault('QCC_RETURN_RESET_TOKEN', '1')

import sys
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))

from backend.app import app as flask_app
from backend.db_init import ensure_db, seed


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(scope='session')
def app():
    flask_app.config['TESTING'] = True
    # usa BD em memória para testes isolados
    flask_app.config['DATABASE'] = ':memory:'
    import backend.app as app_module
    import backend.db_init as db_init_module
    app_module.DB_PATH = ':memory:'
    db_init_module.DB_PATH = ':memory:'
    with flask_app.app_context():
        conn = ensure_db()
        seed(conn)
        conn.close()
    yield flask_app


@pytest.fixture
def client(tmp_path):
    """Cliente com BD temporária por teste para isolamento total."""
    db_file = str(tmp_path / 'test.sqlite')
    import backend.app as app_module
    import backend.db_init as db_init_module
    original_db = app_module.DB_PATH
    original_db_init = db_init_module.DB_PATH
    app_module.DB_PATH = db_file
    db_init_module.DB_PATH = db_file
    flask_app.config['TESTING'] = True

    from backend.db_init import ensure_db, seed
    c = ensure_db()
    seed(c)
    c.close()

    with flask_app.test_client() as c:
        yield c

    app_module.DB_PATH = original_db
    db_init_module.DB_PATH = original_db_init


def tok(client, username='admin', password='admin123'):
    rv = client.post('/api/login', json={'username': username, 'password': password})
    return rv.get_json()['token']


def auth(token):
    return {'Authorization': f'Bearer {token}'}


# ---------------------------------------------------------------------------
# 1. Infra
# ---------------------------------------------------------------------------

class TestPing:
    def test_ok(self, client):
        rv = client.get('/api/ping')
        assert rv.status_code == 200
        assert rv.get_json()['ok'] is True

    def test_has_time(self, client):
        rv = client.get('/api/ping')
        assert 'time' in rv.get_json()


# ---------------------------------------------------------------------------
# 2. Login
# ---------------------------------------------------------------------------

class TestLogin:
    def test_success_admin(self, client):
        rv = client.post('/api/login', json={'username': 'admin', 'password': 'admin123'})
        assert rv.status_code == 200
        data = rv.get_json()
        assert 'token' in data
        assert 'user' in data
        assert 'password' not in data['user']

    def test_wrong_password(self, client):
        rv = client.post('/api/login', json={'username': 'admin', 'password': 'errada'})
        assert rv.status_code == 401

    def test_unknown_user(self, client):
        rv = client.post('/api/login', json={'username': 'naoexiste', 'password': 'x'})
        assert rv.status_code == 401

    def test_missing_fields(self, client):
        rv = client.post('/api/login', json={'username': 'admin'})
        assert rv.status_code == 400

    def test_invalid_username_chars(self, client):
        rv = client.post('/api/login', json={'username': 'ab cd', 'password': 'x'})
        assert rv.status_code == 400

    def test_all_demo_users(self, client):
        creds = [
            ('admin', 'admin123'),
            ('tecnico1', 'tech123'),
            ('tecnico2', 'tech123'),
            ('responsavel1', 'resp123'),
            ('diretor', 'diretor123'),
            ('user1', 'user123'),
            ('cliente1', 'cliente123'),
        ]
        for u, p in creds:
            rv = client.post('/api/login', json={'username': u, 'password': p})
            assert rv.status_code == 200, f'Login falhou para {u}'


# ---------------------------------------------------------------------------
# 3. Auth guard
# ---------------------------------------------------------------------------

class TestAuthGuard:
    @pytest.mark.parametrize('method,url', [
        ('GET', '/api/tickets'),
        ('GET', '/api/users'),
        ('GET', '/api/kb'),
        ('GET', '/api/reports'),
        ('GET', '/api/audit'),
    ])
    def test_requires_token(self, client, method, url):
        rv = getattr(client, method.lower())(url)
        assert rv.status_code == 401

    def test_bad_token(self, client):
        rv = client.get('/api/tickets', headers={'Authorization': 'Bearer token_invalido'})
        assert rv.status_code == 401

    def test_session_refresh(self, client):
        token = tok(client)
        rv = client.post('/api/session/refresh', headers=auth(token))
        assert rv.status_code == 200
        assert 'token' in rv.get_json()


# ---------------------------------------------------------------------------
# 4. Tickets
# ---------------------------------------------------------------------------

class TestTickets:
    def test_list_admin_sees_all(self, client):
        token = tok(client)
        rv = client.get('/api/tickets', headers=auth(token))
        assert rv.status_code == 200
        assert isinstance(rv.get_json(), list)

    def test_create_ticket(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'Teste', 'email': 't@t.com',
            'descricao': 'Problema de rede', 'prioridade': 'Alta',
            'origem': 'ENSA', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        assert rv.status_code == 201
        assert rv.get_json()['id'].startswith('TK-')

    def test_create_missing_fields(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={'nome': 'X'}, headers=auth(token))
        assert rv.status_code == 400

    def test_create_invalid_priority(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'X', 'descricao': 'Y', 'prioridade': 'Urgente',
            'origem': 'A', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        assert rv.status_code == 400

    def test_create_invalid_area(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'X', 'descricao': 'Y', 'prioridade': 'Alta',
            'origem': 'A', 'areaTI': 'Area Invalida'
        }, headers=auth(token))
        assert rv.status_code == 400

    def test_diretor_cannot_create_ticket(self, client):
        token = tok(client, 'diretor', 'diretor123')
        rv = client.post('/api/tickets', json={
            'nome': 'X', 'descricao': 'Y', 'prioridade': 'Alta',
            'origem': 'A', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        assert rv.status_code == 403

    def test_update_ticket_estado(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'U', 'descricao': 'D', 'prioridade': 'Baixa',
            'origem': 'O', 'areaTI': 'Desenvolvimento'
        }, headers=auth(token))
        tid = rv.get_json()['id']
        rv2 = client.put(f'/api/tickets/{tid}', json={'estado': 'Em Progresso'}, headers=auth(token))
        assert rv2.status_code == 200

    def test_update_ticket_invalid_status(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'U', 'descricao': 'D', 'prioridade': 'Baixa',
            'origem': 'O', 'areaTI': 'Desenvolvimento'
        }, headers=auth(token))
        tid = rv.get_json()['id']
        rv2 = client.put(f'/api/tickets/{tid}', json={'estado': 'Apagado'}, headers=auth(token))
        assert rv2.status_code == 400

    def test_ticket_detail_has_historico(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'H', 'descricao': 'D', 'prioridade': 'Média',
            'origem': 'O', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        tid = rv.get_json()['id']
        rv2 = client.get(f'/api/tickets/{tid}', headers=auth(token))
        assert rv2.status_code == 200
        data = rv2.get_json()
        assert 'ticket' in data
        assert 'historico' in data
        assert len(data['historico']) >= 1

    def test_ticket_not_found(self, client):
        token = tok(client)
        rv = client.get('/api/tickets/TK-9999', headers=auth(token))
        assert rv.status_code == 404

    def test_add_nota(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'N', 'descricao': 'D', 'prioridade': 'Baixa',
            'origem': 'O', 'areaTI': 'Desenvolvimento'
        }, headers=auth(token))
        tid = rv.get_json()['id']
        rv2 = client.put(f'/api/tickets/{tid}', json={'nota': 'Nota de teste'}, headers=auth(token))
        assert rv2.status_code == 200

    def test_filter_by_estado(self, client):
        token = tok(client)
        rv = client.get('/api/tickets?estado=Aberto', headers=auth(token))
        assert rv.status_code == 200
        for t in rv.get_json():
            assert t['estado'] == 'Aberto'

    def test_sla_alta_4h(self, client):
        token = tok(client)
        rv = client.post('/api/tickets', json={
            'nome': 'SLA', 'descricao': 'Urgente', 'prioridade': 'Alta',
            'origem': 'O', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        tid = rv.get_json()['id']
        rv2 = client.get(f'/api/tickets/{tid}', headers=auth(token))
        assert rv2.get_json()['ticket']['slaHoras'] == 4


# ---------------------------------------------------------------------------
# 5. Utilizadores (CRUD)
# ---------------------------------------------------------------------------

class TestUsers:
    def test_list_requires_admin_or_diretor(self, client):
        token = tok(client, 'user1', 'user123')
        assert client.get('/api/users', headers=auth(token)).status_code == 403

        token = tok(client, 'diretor', 'diretor123')
        assert client.get('/api/users', headers=auth(token)).status_code == 200

    def test_create_user_admin(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/users', json={
            'username': f'novo_{suffix}', 'nome': 'Novo User',
            'email': f'novo_{suffix}@e.com', 'perfil': 'Utilizador',
            'area': 'Africell', 'password': 'senha123'
        }, headers=auth(token))
        assert rv.status_code == 201
        assert rv.get_json()['username'] == f'novo_{suffix}'

    def test_create_duplicate_username(self, client):
        token = tok(client)
        payload = {
            'username': 'admin', 'nome': 'X',
            'email': 'x@x.com', 'perfil': 'Utilizador', 'area': 'A'
        }
        rv = client.post('/api/users', json=payload, headers=auth(token))
        assert rv.status_code == 409

    def test_create_invalid_profile(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/users', json={
            'username': f'u_{suffix}', 'nome': 'X', 'email': f'x_{suffix}@e.com',
            'perfil': 'SuperAdmin', 'area': 'A'
        }, headers=auth(token))
        assert rv.status_code == 400

    def test_create_invalid_email(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/users', json={
            'username': f'u_{suffix}', 'nome': 'X', 'email': 'nao-e-email',
            'perfil': 'Utilizador', 'area': 'A'
        }, headers=auth(token))
        assert rv.status_code == 400

    def test_update_and_delete_user(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/users', json={
            'username': f'tmp_{suffix}', 'nome': 'Tmp', 'email': f'tmp_{suffix}@e.com',
            'perfil': 'Utilizador', 'area': 'A', 'password': 'abc12345'
        }, headers=auth(token))
        uid = rv.get_json()['id']

        up = client.put(f'/api/users/{uid}', json={'ativo': False}, headers=auth(token))
        assert up.status_code == 200
        assert up.get_json()['ativo'] == 0

        dl = client.delete(f'/api/users/{uid}', headers=auth(token))
        assert dl.status_code == 200

    def test_cannot_delete_self(self, client):
        token = tok(client)
        users = client.get('/api/users', headers=auth(token)).get_json()
        admin = next(u for u in users if u['username'] == 'admin')
        rv = client.delete(f'/api/users/{admin["id"]}', headers=auth(token))
        assert rv.status_code == 400

    def test_non_admin_cannot_create_user(self, client):
        token = tok(client, 'user1', 'user123')
        rv = client.post('/api/users', json={
            'username': 'zzz', 'nome': 'Z', 'email': 'z@z.com',
            'perfil': 'Utilizador', 'area': 'A'
        }, headers=auth(token))
        assert rv.status_code == 403


# ---------------------------------------------------------------------------
# 6. Base de Conhecimento (KB)
# ---------------------------------------------------------------------------

class TestKB:
    def test_admin_creates_kb(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/kb', json={
            'titulo': f'Artigo {suffix}', 'categoria': 'Rede',
            'icone': '🌐', 'conteudo': 'Passos de diagnóstico.', 'tipo': 'basico'
        }, headers=auth(token))
        assert rv.status_code == 201

    def test_missing_fields_kb(self, client):
        token = tok(client)
        rv = client.post('/api/kb', json={'titulo': 'Só título'}, headers=auth(token))
        assert rv.status_code == 400

    def test_client_cannot_see_private_article(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/kb', json={
            'titulo': f'Privado {suffix}', 'categoria': 'Int',
            'icone': '🔒', 'conteudo': 'Interno', 'publicoCliente': False
        }, headers=auth(token))
        article_id = rv.get_json()['id']

        c_token = tok(client, 'cliente1', 'cliente123')
        lista = client.get('/api/kb', headers=auth(c_token)).get_json()
        assert all(a['id'] != article_id for a in lista)

    def test_update_kb(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/kb', json={
            'titulo': f'Edit {suffix}', 'categoria': 'C',
            'icone': 'E', 'conteudo': 'V1'
        }, headers=auth(token))
        aid = rv.get_json()['id']
        up = client.put(f'/api/kb/{aid}', json={'conteudo': 'V2'}, headers=auth(token))
        assert up.status_code == 200
        assert up.get_json()['conteudo'] == 'V2'

    def test_delete_kb(self, client):
        token = tok(client)
        suffix = uuid.uuid4().hex[:6]
        rv = client.post('/api/kb', json={
            'titulo': f'Del {suffix}', 'categoria': 'C', 'icone': 'D', 'conteudo': 'X'
        }, headers=auth(token))
        aid = rv.get_json()['id']
        dl = client.delete(f'/api/kb/{aid}', headers=auth(token))
        assert dl.status_code == 200

    def test_kb_not_found(self, client):
        token = tok(client)
        rv = client.delete('/api/kb/99999', headers=auth(token))
        assert rv.status_code == 404

    def test_utilizador_cannot_manage_kb(self, client):
        token = tok(client, 'user1', 'user123')
        rv = client.post('/api/kb', json={
            'titulo': 'X', 'categoria': 'C', 'icone': 'I', 'conteudo': 'Y'
        }, headers=auth(token))
        assert rv.status_code == 403


# ---------------------------------------------------------------------------
# 7. Reset de senha
# ---------------------------------------------------------------------------

class TestPasswordReset:
    def test_request_reset_existing_user(self, client):
        rv = client.post('/api/reset-request', json={'username': 'admin'})
        assert rv.status_code == 200
        data = rv.get_json()
        assert 'reset_token' in data  # QCC_RETURN_RESET_TOKEN=1

    def test_request_reset_unknown_user(self, client):
        # Não deve revelar se o utilizador existe
        rv = client.post('/api/reset-request', json={'username': 'naoexiste'})
        assert rv.status_code == 200
        assert 'reset_token' not in rv.get_json()

    def test_confirm_reset_changes_password(self, client):
        rv = client.post('/api/reset-request', json={'username': 'user1'})
        token_reset = rv.get_json()['reset_token']
        rv2 = client.post('/api/reset-confirm', json={
            'token': token_reset, 'new_password': 'NovaSenha99'
        })
        assert rv2.status_code == 200
        # confirmar login com nova senha
        rv3 = client.post('/api/login', json={'username': 'user1', 'password': 'NovaSenha99'})
        assert rv3.status_code == 200

    def test_confirm_reset_token_invalid(self, client):
        rv = client.post('/api/reset-confirm', json={
            'token': 'token_completamente_falso', 'new_password': 'X'
        })
        assert rv.status_code == 400

    def test_confirm_reset_token_reuse(self, client):
        rv = client.post('/api/reset-request', json={'username': 'tecnico1'})
        t = rv.get_json()['reset_token']
        client.post('/api/reset-confirm', json={'token': t, 'new_password': 'NovaSenha1'})
        # segundo uso deve falhar
        rv2 = client.post('/api/reset-confirm', json={'token': t, 'new_password': 'OutraSenha'})
        assert rv2.status_code == 400


# ---------------------------------------------------------------------------
# 8. Auditoria
# ---------------------------------------------------------------------------

class TestAudit:
    def test_admin_can_read_audit(self, client):
        # garante pelo menos um evento (login)
        tok(client)
        token = tok(client)
        rv = client.get('/api/audit', headers=auth(token))
        assert rv.status_code == 200
        data = rv.get_json()
        assert isinstance(data, list)
        assert len(data) > 0
        assert {'tempo', 'utilizador', 'acao'}.issubset(data[0].keys())

    def test_non_admin_cannot_read_audit(self, client):
        token = tok(client, 'user1', 'user123')
        rv = client.get('/api/audit', headers=auth(token))
        assert rv.status_code == 403


# ---------------------------------------------------------------------------
# 9. Relatórios
# ---------------------------------------------------------------------------

class TestReports:
    def test_admin_can_view(self, client):
        token = tok(client)
        rv = client.get('/api/reports', headers=auth(token))
        assert rv.status_code == 200

    def test_utilizador_forbidden(self, client):
        token = tok(client, 'user1', 'user123')
        rv = client.get('/api/reports', headers=auth(token))
        assert rv.status_code == 403

    def test_filter_by_area(self, client):
        token = tok(client)
        rv = client.get('/api/reports?area=Redes%20%26%20Sistemas', headers=auth(token))
        assert rv.status_code == 200
        for item in rv.get_json():
            assert item['areaTI'] == 'Redes & Sistemas'

    def test_filter_by_prioridade(self, client):
        # cria ticket Alta
        token = tok(client)
        client.post('/api/tickets', json={
            'nome': 'R', 'descricao': 'R', 'prioridade': 'Alta',
            'origem': 'O', 'areaTI': 'Redes & Sistemas'
        }, headers=auth(token))
        rv = client.get('/api/reports?prioridade=Alta', headers=auth(token))
        assert rv.status_code == 200
        for item in rv.get_json():
            assert item['prioridade'] == 'Alta'
