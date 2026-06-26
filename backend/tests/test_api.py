import json
import os
import uuid
import pytest

os.environ.setdefault('QCC_SECRET', 'test-secret-for-qcc-ticket-32-bytes-minimum')
os.environ.setdefault('QCC_RETURN_RESET_TOKEN', '1')

from backend.app import app


@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as client:
        yield client


def test_ping(client):
    rv = client.get('/api/ping')
    assert rv.status_code == 200
    data = rv.get_json()
    assert data.get('ok') is True


def test_login_success(client):
    rv = client.post('/api/login', json={'username':'admin','password':'admin123'})
    assert rv.status_code == 200
    data = rv.get_json()
    assert 'token' in data and 'user' in data


def test_tickets_requires_auth(client):
    rv = client.get('/api/tickets')
    assert rv.status_code == 401


def get_token(client, username='admin', password='admin123'):
    rv = client.post('/api/login', json={'username':username,'password':password})
    data = rv.get_json()
    return data['token']


def test_get_tickets_with_auth(client):
    token = get_token(client)
    rv = client.get('/api/tickets', headers={'Authorization':f'Bearer {token}'})
    assert rv.status_code == 200
    data = rv.get_json()
    assert isinstance(data, list)


def test_create_and_update_ticket(client):
    token = get_token(client)
    payload = {
        'nome':'Test User', 'email':'test@example.com', 'descricao':'Teste criação', 'prioridade':'Baixa', 'origem':'ENSA', 'areaTI':'Redes & Sistemas'
    }
    rv = client.post('/api/tickets', json=payload, headers={'Authorization':f'Bearer {token}'})
    assert rv.status_code == 201
    data = rv.get_json()
    tid = data.get('id')
    assert tid

    # update
    rv2 = client.put(f'/api/tickets/{tid}', json={'estado':'Em Progresso'}, headers={'Authorization':f'Bearer {token}'})
    assert rv2.status_code == 200

    # fetch detail
    rv3 = client.get(f'/api/tickets/{tid}', headers={'Authorization':f'Bearer {token}'})
    assert rv3.status_code == 200
    d = rv3.get_json()
    assert d['ticket']['estado'] == 'Em Progresso'


def test_user_crud_requires_admin_and_persists(client):
    user_token = get_token(client, 'user1', 'user123')
    forbidden = client.get('/api/users', headers={'Authorization':f'Bearer {user_token}'})
    assert forbidden.status_code == 403

    token = get_token(client)
    suffix = uuid.uuid4().hex[:8]
    payload = {
        'username': f'testuser_{suffix}',
        'nome': 'Teste Utilizador',
        'email': f'testuser_{suffix}@example.com',
        'perfil': 'Utilizador',
        'area': 'Africell',
        'password': 'temp1234',
    }
    created = client.post('/api/users', json=payload, headers={'Authorization':f'Bearer {token}'})
    assert created.status_code == 201
    user_id = created.get_json()['id']

    updated = client.put(f'/api/users/{user_id}', json={'ativo': False}, headers={'Authorization':f'Bearer {token}'})
    assert updated.status_code == 200
    assert updated.get_json()['ativo'] == 0

    deleted = client.delete(f'/api/users/{user_id}', headers={'Authorization':f'Bearer {token}'})
    assert deleted.status_code == 200


def test_kb_crud_and_client_read_filter(client):
    token = get_token(client)
    suffix = uuid.uuid4().hex[:8]
    payload = {
        'titulo': f'Artigo teste {suffix}',
        'categoria': 'Rede',
        'icone': 'T',
        'conteudo': 'Conteudo de teste',
        'tipo': 'tecnico',
        'publicoCliente': False,
    }
    created = client.post('/api/kb', json=payload, headers={'Authorization':f'Bearer {token}'})
    assert created.status_code == 201
    article_id = created.get_json()['id']

    client_token = get_token(client, 'cliente1', 'cliente123')
    client_list = client.get('/api/kb', headers={'Authorization':f'Bearer {client_token}'})
    assert client_list.status_code == 200
    assert all(item['id'] != article_id for item in client_list.get_json())

    updated = client.put(f'/api/kb/{article_id}', json={'publicoCliente': True}, headers={'Authorization':f'Bearer {token}'})
    assert updated.status_code == 200
    assert updated.get_json()['publicoCliente'] == 1

    deleted = client.delete(f'/api/kb/{article_id}', headers={'Authorization':f'Bearer {token}'})
    assert deleted.status_code == 200


def test_reports_permissions_and_shape(client):
    user_token = get_token(client, 'user1', 'user123')
    forbidden = client.get('/api/reports', headers={'Authorization':f'Bearer {user_token}'})
    assert forbidden.status_code == 403

    token = get_token(client)
    report = client.get('/api/reports?area=Redes%20%26%20Sistemas', headers={'Authorization':f'Bearer {token}'})
    assert report.status_code == 200
    data = report.get_json()
    assert isinstance(data, list)
    if data:
        assert {'id', 'titulo', 'estado', 'prioridade', 'areaTI'}.issubset(data[0].keys())
