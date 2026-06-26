#!/usr/bin/env python3
import functools
import hashlib
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

import jwt
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.dirname(__file__)
DB_PATH = os.path.join(BASE_DIR, 'qcc.sqlite')
STATIC_DIR = os.path.abspath(os.path.join(BASE_DIR, '..', 'QCCTICKET'))

PROFILE_ALIASES = {
    'admin': 'Admin',
    'técnico': 'Técnico',
    'tã©cnico': 'Técnico',
    'responsável': 'Responsável',
    'responsã¡vel': 'Responsável',
    'diretor geral': 'Diretor Geral',
    'utilizador': 'Utilizador',
    'cliente': 'Cliente',
}
VALID_PROFILES = {'Admin', 'Técnico', 'Responsável', 'Diretor Geral', 'Utilizador', 'Cliente'}
VALID_STATUS = {'Aberto', 'Em Progresso', 'Aguardando Utilizador', 'Reencaminhado', 'Resolvido', 'Fechado'}
VALID_PRIORITIES = {'Alta', 'Média', 'Baixa'}
VALID_TI_AREAS = {'Redes & Sistemas', 'Desenvolvimento'}
TOKEN_TTL_MINUTES = int(os.environ.get('QCC_TOKEN_TTL_MINUTES', '60'))
RESET_TOKEN_TTL_MINUTES = int(os.environ.get('QCC_RESET_TOKEN_TTL_MINUTES', '30'))
MAX_TEXT = 5000


def get_required_secret():
    secret = os.environ.get('QCC_SECRET')
    if not secret:
        raise RuntimeError('QCC_SECRET é obrigatório e deve ter pelo menos 32 caracteres.')
    if len(secret.encode('utf-8')) < 32:
        raise RuntimeError('QCC_SECRET deve ter pelo menos 32 bytes para HS256.')
    return secret


def cors_origins():
    raw = os.environ.get('QCC_CORS_ORIGINS', 'http://127.0.0.1:5000,http://localhost:5000')
    return [origin.strip() for origin in raw.split(',') if origin.strip()]

app = Flask(__name__, static_folder=STATIC_DIR, static_url_path='/')
app.config['SECRET_KEY'] = get_required_secret()
CORS(app, resources={r'/api/*': {'origins': cors_origins()}})


def get_now_str():
    return datetime.now(timezone.utc).strftime('%d/%m/%Y %H:%M')


def normalize_profile(value):
    if not value:
        return ''
    key = str(value).strip().lower()
    return PROFILE_ALIASES.get(key, str(value).strip())


def get_db():
    db = getattr(g, '_database', None)
    if db is None:
        db = g._database = sqlite3.connect(DB_PATH)
        db.row_factory = sqlite3.Row
    return db


def row_to_dict(row):
    return dict(row) if row is not None else None


@app.teardown_appcontext
def close_connection(exception):
    db = getattr(g, '_database', None)
    if db is not None:
        db.close()


def query_db(query, args=(), one=False):
    cur = get_db().execute(query, args)
    rv = cur.fetchall()
    cur.close()
    return (rv[0] if rv else None) if one else rv


def audit(username, action):
    get_db().execute(
        'INSERT INTO audit(tempo,utilizador,acao) VALUES (?,?,?)',
        (get_now_str(), username or 'sistema', action),
    )


def create_token(user):
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=TOKEN_TTL_MINUTES)
    payload = {
        'user_id': user['id'],
        'username': user['username'],
        'perfil': normalize_profile(user['perfil']),
        'area': user['area'],
        'iat': datetime.now(timezone.utc),
        'exp': expires_at,
    }
    return jwt.encode(payload, app.config['SECRET_KEY'], algorithm='HS256'), expires_at


def auth_required(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        auth = request.headers.get('Authorization', '')
        if not auth.startswith('Bearer '):
            return jsonify({'error': 'missing token'}), 401
        token = auth.split(' ', 1)[1]
        try:
            payload = jwt.decode(token, app.config['SECRET_KEY'], algorithms=['HS256'])
            payload['perfil'] = normalize_profile(payload.get('perfil'))
            request.user = payload
        except jwt.ExpiredSignatureError:
            return jsonify({'error': 'token expired'}), 401
        except Exception:
            return jsonify({'error': 'invalid token'}), 401
        return fn(*args, **kwargs)

    return wrapper


def current_user_row():
    user_id = getattr(request, 'user', {}).get('user_id')
    if not user_id:
        return None
    return query_db(
        'SELECT id,username,nome,email,perfil,area,ativo,ultimoAcesso FROM users WHERE id=?',
        (user_id,),
        one=True,
    )


def has_profile(*profiles):
    profile = normalize_profile(getattr(request, 'user', {}).get('perfil'))
    return profile in profiles


def is_admin():
    return has_profile('Admin')


def can_manage_tickets():
    return has_profile('Admin', 'Técnico', 'Responsável')


def can_view_reports():
    return has_profile('Admin', 'Diretor Geral', 'Responsável', 'Técnico')


def can_manage_kb():
    return has_profile('Admin', 'Técnico', 'Responsável')


def can_view_user(row):
    profile = normalize_profile(getattr(request, 'user', {}).get('perfil'))
    if profile in {'Admin', 'Diretor Geral'}:
        return True
    user = current_user_row()
    if not user:
        return False
    if profile in {'Técnico', 'Responsável'}:
        return row['areaTI'] == user['area']
    if profile == 'Cliente':
        return row['origem'] == user['area']
    if profile == 'Utilizador':
        return row['nome'] == user['nome'] or (user['email'] and row['email'] == user['email'])
    return False


def json_error(message, status=400):
    return jsonify({'error': message}), status


def require_fields(data, fields):
    missing = [field for field in fields if not str(data.get(field, '')).strip()]
    return missing


def clean_text(value, field, required=False, max_len=255):
    text = str(value or '').strip()
    if required and not text:
        raise ValueError(f'{field} é obrigatório')
    if len(text) > max_len:
        raise ValueError(f'{field} excede {max_len} caracteres')
    return text


def clean_email(value, required=False):
    email = clean_text(value, 'email', required=required, max_len=254)
    if email and not re.match(r'^[^@\s]+@[^@\s]+\.[^@\s]+$', email):
        raise ValueError('email inválido')
    return email


def clean_username(value):
    username = clean_text(value, 'username', required=True, max_len=40)
    if not re.match(r'^[A-Za-z0-9_.-]+$', username):
        raise ValueError('username só pode conter letras, números, ponto, hífen e underscore')
    return username


def token_hash(token):
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


@app.route('/')
def index():
    return app.send_static_file('index.html')


@app.route('/api/ping')
def ping():
    return jsonify({'ok': True, 'time': datetime.now(timezone.utc).isoformat()})


@app.route('/api/login', methods=['POST'])
def login():
    data = request.get_json() or {}
    try:
        username = clean_username(data.get('username'))
        password = clean_text(data.get('password'), 'password', required=True, max_len=128)
    except ValueError as exc:
        return json_error(str(exc))

    user = query_db('SELECT * FROM users WHERE username=?', (username,), one=True)
    if not user or not check_password_hash(user['password'], password):
        return json_error('credenciais inválidas', 401)
    if not user['ativo']:
        return json_error('utilizador inativo', 403)

    user_dict = row_to_dict(user)
    user_dict['perfil'] = normalize_profile(user_dict['perfil'])
    token, expires_at = create_token(user_dict)
    get_db().execute('UPDATE users SET ultimoAcesso=? WHERE id=?', (get_now_str(), user['id']))
    audit(username, 'Login no sistema')
    get_db().commit()
    user_dict.pop('password', None)
    return jsonify({'token': token, 'expires_at': expires_at.isoformat(), 'user': user_dict})


@app.route('/api/session/refresh', methods=['POST'])
@auth_required
def refresh_session():
    user = query_db('SELECT * FROM users WHERE id=?', (request.user.get('user_id'),), one=True)
    if not user or not user['ativo']:
        return json_error('sessão inválida', 401)
    user_dict = row_to_dict(user)
    user_dict['perfil'] = normalize_profile(user_dict['perfil'])
    token, expires_at = create_token(user_dict)
    audit(user_dict['username'], 'Sessão renovada')
    get_db().commit()
    user_dict.pop('password', None)
    return jsonify({'token': token, 'expires_at': expires_at.isoformat(), 'user': user_dict})


@app.route('/api/users', methods=['GET', 'POST'])
@auth_required
def users_route():
    if request.method == 'GET':
        if not has_profile('Admin', 'Diretor Geral'):
            return json_error('sem permissão', 403)
        rows = query_db('SELECT id,username,nome,email,perfil,area,ativo,ultimoAcesso FROM users ORDER BY nome')
        users = [row_to_dict(r) for r in rows]
        for user in users:
            user['perfil'] = normalize_profile(user['perfil'])
        return jsonify(users)

    if not is_admin():
        return json_error('sem permissão', 403)
    data = request.get_json() or {}
    missing = require_fields(data, ['username', 'nome', 'email', 'perfil', 'area'])
    if missing:
        return json_error('campos obrigatórios: ' + ', '.join(missing))

    perfil = normalize_profile(data.get('perfil'))
    if perfil not in VALID_PROFILES:
        return json_error('perfil inválido')
    try:
        username = clean_username(data.get('username'))
        nome = clean_text(data.get('nome'), 'nome', required=True, max_len=120)
        email = clean_email(data.get('email'), required=True)
        area = clean_text(data.get('area'), 'area', required=True, max_len=80)
        password = clean_text(data.get('password') or secrets.token_urlsafe(12), 'password', required=True, max_len=128)
    except ValueError as exc:
        return json_error(str(exc))
    try:
        cur = get_db().execute(
            '''INSERT INTO users(username,password,nome,email,perfil,area,ativo,ultimoAcesso)
               VALUES (?,?,?,?,?,?,?,?)''',
            (
                username,
                generate_password_hash(password),
                nome,
                email,
                perfil,
                area,
                1 if data.get('ativo', True) else 0,
                'Nunca',
            ),
        )
        audit(request.user.get('username'), f'Criou utilizador {username}')
        get_db().commit()
    except sqlite3.IntegrityError:
        return json_error('username já existe', 409)

    row = query_db(
        'SELECT id,username,nome,email,perfil,area,ativo,ultimoAcesso FROM users WHERE id=?',
        (cur.lastrowid,),
        one=True,
    )
    return jsonify(row_to_dict(row)), 201


@app.route('/api/users/<int:user_id>', methods=['PUT', 'DELETE'])
@auth_required
def user_detail(user_id):
    if not is_admin():
        return json_error('sem permissão', 403)
    row = query_db('SELECT * FROM users WHERE id=?', (user_id,), one=True)
    if not row:
        return json_error('utilizador não encontrado', 404)
    if row['username'] == request.user.get('username') and request.method == 'DELETE':
        return json_error('não pode remover o próprio utilizador', 400)

    if request.method == 'DELETE':
        get_db().execute('DELETE FROM users WHERE id=?', (user_id,))
        audit(request.user.get('username'), f'Removeu utilizador {row["username"]}')
        get_db().commit()
        return jsonify({'ok': True})

    data = request.get_json() or {}
    allowed = {'nome', 'email', 'perfil', 'area', 'ativo', 'password'}
    updates = []
    args = []
    for field in allowed:
        if field not in data:
            continue
        if field == 'perfil':
            value = normalize_profile(data[field])
            if value not in VALID_PROFILES:
                return json_error('perfil inválido')
        elif field == 'ativo':
            value = 1 if data[field] else 0
        elif field == 'password':
            try:
                password = clean_text(data[field], 'password', required=True, max_len=128)
            except ValueError as exc:
                return json_error(str(exc))
            value = generate_password_hash(password)
        elif field == 'email':
            try:
                value = clean_email(data[field], required=True)
            except ValueError as exc:
                return json_error(str(exc))
        else:
            try:
                value = clean_text(data[field], field, required=True, max_len=120)
            except ValueError as exc:
                return json_error(str(exc))
        updates.append(f'{field}=?')
        args.append(value)
    if updates:
        args.append(user_id)
        get_db().execute(f'UPDATE users SET {", ".join(updates)} WHERE id=?', tuple(args))
        audit(request.user.get('username'), f'Atualizou utilizador {row["username"]}')
        get_db().commit()

    updated = query_db(
        'SELECT id,username,nome,email,perfil,area,ativo,ultimoAcesso FROM users WHERE id=?',
        (user_id,),
        one=True,
    )
    return jsonify(row_to_dict(updated))


@app.route('/api/tickets', methods=['GET', 'POST'])
@auth_required
def tickets_route():
    if request.method == 'GET':
        status = request.args.get('estado')
        prio = request.args.get('prioridade')
        area = request.args.get('area')
        q = 'SELECT * FROM tickets WHERE 1=1'
        args = []
        if status:
            q += ' AND estado=?'
            args.append(status)
        if prio:
            q += ' AND prioridade=?'
            args.append(prio)
        if area:
            q += ' AND areaTI=?'
            args.append(area)
        q += ' ORDER BY seq DESC'
        rows = query_db(q, tuple(args))
        return jsonify([row_to_dict(r) for r in rows if can_view_user(r)])

    data = request.get_json() or {}
    if has_profile('Diretor Geral'):
        return json_error('sem permissão para criar tickets', 403)
    missing = require_fields(data, ['nome', 'descricao'])
    if missing:
        return json_error('campos obrigatórios: ' + ', '.join(missing))
    try:
        nome = clean_text(data.get('nome'), 'nome', required=True, max_len=120)
        email = clean_email(data.get('email'), required=False)
        descricao = clean_text(data.get('descricao'), 'descricao', required=True, max_len=MAX_TEXT)
        prioridade = clean_text(data.get('prioridade') or 'Média', 'prioridade', required=True, max_len=20)
    except ValueError as exc:
        return json_error(str(exc))
    if prioridade not in VALID_PRIORITIES:
        return json_error('prioridade inválida')
    user_row = current_user_row()
    try:
        origem = clean_text(data.get('origem') or getattr(request, 'user', {}).get('area') or '', 'origem', required=True, max_len=80)
        area_ti = clean_text(data.get('areaTI') or 'Redes & Sistemas', 'areaTI', required=True, max_len=80)
    except ValueError as exc:
        return json_error(str(exc))
    if has_profile('Cliente') and user_row:
        origem = user_row['area']
        area_ti = 'Redes & Sistemas'
    if area_ti not in VALID_TI_AREAS:
        return json_error('área de TI inválida')

    next_seq = query_db('SELECT COALESCE(MAX(seq),0)+1 as nxt FROM tickets', one=True)['nxt']
    tid = f'TK-{str(next_seq).zfill(4)}'
    datahora = get_now_str()
    sla_map = {'Alta': 4, 'Média': 24, 'MÃ©dia': 24, 'Baixa': 72}
    db = get_db()
    db.execute(
        '''INSERT INTO tickets(id,seq,titulo,origem,areaTI,nome,email,descricao,prioridade,estado,tecnico,data,slaHoras,horasDecorridas)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
        (
            tid,
            next_seq,
            descricao[:50] + ('...' if len(descricao) > 50 else ''),
            origem,
            area_ti,
            nome,
            email,
            descricao,
            prioridade,
            'Aberto',
            '',
            datahora,
            sla_map.get(prioridade, 24),
            0,
        ),
    )
    db.execute('INSERT INTO historico(ticket_id,tempo,acao) VALUES (?,?,?)', (tid, datahora, f'Ticket aberto por {nome}'))
    audit(request.user.get('username'), f'Abriu ticket {tid}')
    db.commit()
    return jsonify({'ok': True, 'id': tid}), 201


@app.route('/api/tickets/<tid>', methods=['GET', 'PUT'])
@auth_required
def ticket_detail(tid):
    row = query_db('SELECT * FROM tickets WHERE id=?', (tid,), one=True)
    if not row:
        return json_error('ticket não encontrado', 404)
    if not can_view_user(row):
        return json_error('sem permissão', 403)

    if request.method == 'GET':
        hist = query_db('SELECT tempo,acao FROM historico WHERE ticket_id=? ORDER BY id', (tid,))
        return jsonify({'ticket': row_to_dict(row), 'historico': [row_to_dict(h) for h in hist]})

    if not can_manage_tickets():
        return json_error('sem permissão', 403)
    data = request.get_json() or {}
    now = get_now_str()
    db = get_db()
    updates = []
    args = []

    if data.get('nota'):
        try:
            nota = clean_text(data['nota'], 'nota', required=True, max_len=MAX_TEXT)
            db.execute('INSERT INTO historico(ticket_id,tempo,acao) VALUES (?,?,?)', (tid, now, f'[Nota] {nota} - {request.user.get("username")}'))
            audit(request.user.get('username'), f'Adicionou nota a {tid}')
        except ValueError as exc:
            return json_error(str(exc))

    for field in ('estado', 'tecnico', 'prioridade', 'areaTI'):
        if field not in data:
            continue
        try:
            value = clean_text(data[field], field, required=False, max_len=120)
        except ValueError as exc:
            return json_error(str(exc))
        if field == 'estado' and value not in VALID_STATUS:
            return json_error('estado inválido')
        if field == 'prioridade' and value not in VALID_PRIORITIES:
            return json_error('prioridade inválida')
        if field == 'areaTI' and value not in VALID_TI_AREAS:
            return json_error('área de TI inválida')
        updates.append(f'{field}=?')
        args.append(value)
    if updates:
        args.append(tid)
        db.execute(f'UPDATE tickets SET {", ".join(updates)} WHERE id=?', tuple(args))
        db.execute('INSERT INTO historico(ticket_id,tempo,acao) VALUES (?,?,?)', (tid, now, f'Atualizado por {request.user.get("username")}'))
        audit(request.user.get('username'), f'Atualizou {tid}')
        db.commit()
    return jsonify({'ok': True})


@app.route('/api/kb', methods=['GET', 'POST'])
@auth_required
def kb_route():
    if request.method == 'GET':
        rows = query_db('SELECT * FROM kb ORDER BY id DESC')
        items = [row_to_dict(r) for r in rows]
        if has_profile('Cliente'):
            items = [item for item in items if item.get('publicoCliente', 1)]
        return jsonify(items)

    if not can_manage_kb():
        return json_error('sem permissão', 403)
    data = request.get_json() or {}
    missing = require_fields(data, ['titulo', 'categoria', 'conteudo'])
    if missing:
        return json_error('campos obrigatórios: ' + ', '.join(missing))
    try:
        titulo = clean_text(data.get('titulo'), 'titulo', required=True, max_len=160)
        categoria = clean_text(data.get('categoria'), 'categoria', required=True, max_len=80)
        icone = clean_text(data.get('icone') or '📘', 'icone', required=True, max_len=8)
        conteudo = clean_text(data.get('conteudo'), 'conteudo', required=True, max_len=MAX_TEXT)
        tipo = clean_text(data.get('tipo') or 'basico', 'tipo', required=True, max_len=30)
    except ValueError as exc:
        return json_error(str(exc))
    cur = get_db().execute(
        '''INSERT INTO kb(titulo,categoria,icone,conteudo,atualizado,tipo,publicoCliente)
           VALUES (?,?,?,?,?,?,?)''',
        (
            titulo,
            categoria,
            icone,
            conteudo,
            datetime.now(timezone.utc).strftime('%d/%m/%Y'),
            tipo,
            1 if data.get('publicoCliente', True) else 0,
        ),
    )
    audit(request.user.get('username'), f'Criou artigo KB {titulo}')
    get_db().commit()
    row = query_db('SELECT * FROM kb WHERE id=?', (cur.lastrowid,), one=True)
    return jsonify(row_to_dict(row)), 201


@app.route('/api/kb/<int:article_id>', methods=['PUT', 'DELETE'])
@auth_required
def kb_detail(article_id):
    if not can_manage_kb():
        return json_error('sem permissão', 403)
    row = query_db('SELECT * FROM kb WHERE id=?', (article_id,), one=True)
    if not row:
        return json_error('artigo não encontrado', 404)
    if request.method == 'DELETE':
        get_db().execute('DELETE FROM kb WHERE id=?', (article_id,))
        audit(request.user.get('username'), f'Removeu artigo KB {row["titulo"]}')
        get_db().commit()
        return jsonify({'ok': True})

    data = request.get_json() or {}
    allowed = {'titulo', 'categoria', 'icone', 'conteudo', 'tipo', 'publicoCliente'}
    updates = []
    args = []
    for field in allowed:
        if field not in data:
            continue
        if field == 'publicoCliente':
            value = 1 if data[field] else 0
        else:
            try:
                limit = MAX_TEXT if field == 'conteudo' else 160
                value = clean_text(data[field], field, required=True, max_len=limit)
            except ValueError as exc:
                return json_error(str(exc))
        updates.append(f'{field}=?')
        args.append(value)
    if updates:
        updates.append('atualizado=?')
        args.append(datetime.now(timezone.utc).strftime('%d/%m/%Y'))
        args.append(article_id)
        get_db().execute(f'UPDATE kb SET {", ".join(updates)} WHERE id=?', tuple(args))
        audit(request.user.get('username'), f'Atualizou artigo KB {row["titulo"]}')
        get_db().commit()
    updated = query_db('SELECT * FROM kb WHERE id=?', (article_id,), one=True)
    return jsonify(row_to_dict(updated))


@app.route('/api/reset-request', methods=['POST'])
def reset_request():
    data = request.get_json() or {}
    try:
        username = clean_username(data.get('username'))
    except ValueError as exc:
        return json_error(str(exc))
    user = query_db('SELECT * FROM users WHERE username=?', (username,), one=True)
    if not user:
        # Do not reveal whether an account exists.
        return jsonify({'ok': True, 'message': 'Se o utilizador existir, será enviado um token de recuperação.'})
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=RESET_TOKEN_TTL_MINUTES)
    get_db().execute(
        '''INSERT INTO password_resets(user_id,token_hash,expires_at,used_at,created_at)
           VALUES (?,?,?,?,?)''',
        (user['id'], token_hash(token), expires_at.isoformat(), None, datetime.now(timezone.utc).isoformat()),
    )
    audit(username, 'Pedido de reset de senha')
    get_db().commit()
    response = {'ok': True, 'message': 'Se o utilizador existir, será enviado um token de recuperação.'}
    if app.config.get('TESTING') or os.environ.get('QCC_RETURN_RESET_TOKEN') == '1':
        response['reset_token'] = token
    return jsonify(response)


@app.route('/api/reset-confirm', methods=['POST'])
def reset_confirm():
    data = request.get_json() or {}
    try:
        token = clean_text(data.get('token'), 'token', required=True, max_len=256)
        newpw = clean_text(data.get('new_password'), 'new_password', required=True, max_len=128)
    except ValueError as exc:
        return json_error(str(exc))
    reset = query_db('SELECT * FROM password_resets WHERE token_hash=?', (token_hash(token),), one=True)
    if not reset or reset['used_at']:
        return json_error('token inválido ou expirado')
    try:
        expires_at = datetime.fromisoformat(reset['expires_at'])
    except Exception:
        return json_error('token inválido ou expirado')
    if expires_at < datetime.now(timezone.utc):
        return json_error('token inválido ou expirado')
    user = query_db('SELECT username FROM users WHERE id=?', (reset['user_id'],), one=True)
    get_db().execute('UPDATE users SET password=? WHERE id=?', (generate_password_hash(newpw), reset['user_id']))
    get_db().execute('UPDATE password_resets SET used_at=? WHERE id=?', (datetime.now(timezone.utc).isoformat(), reset['id']))
    audit(user['username'] if user else 'sistema', 'Reset de senha confirmado')
    get_db().commit()
    return jsonify({'ok': True})


@app.route('/api/audit', methods=['GET'])
@auth_required
def list_audit():
    if not is_admin():
        return json_error('sem permissão', 403)
    rows = query_db('SELECT tempo,utilizador,acao FROM audit ORDER BY id DESC')
    return jsonify([row_to_dict(r) for r in rows])


@app.route('/api/reports', methods=['GET'])
@auth_required
def reports():
    if not can_view_reports():
        return json_error('sem permissão', 403)
    rows = query_db('SELECT * FROM tickets ORDER BY seq DESC')
    items = [row_to_dict(r) for r in rows if can_view_user(r)]
    start = request.args.get('start')
    end = request.args.get('end')
    tecnico = request.args.get('tecnico')
    prioridade = request.args.get('prioridade')
    area = request.args.get('area')
    if tecnico:
        items = [t for t in items if t['tecnico'] == tecnico]
    if prioridade:
        items = [t for t in items if t['prioridade'] == prioridade]
    if area:
        items = [t for t in items if t['areaTI'] == area]
    if start or end:
        def parse_ticket_date(value):
            try:
                return datetime.strptime(value[:10], '%d/%m/%Y').date()
            except Exception:
                return None
        start_date = datetime.fromisoformat(start).date() if start else None
        end_date = datetime.fromisoformat(end).date() if end else None
        filtered = []
        for item in items:
            ticket_date = parse_ticket_date(item.get('data') or '')
            if start_date and ticket_date and ticket_date < start_date:
                continue
            if end_date and ticket_date and ticket_date > end_date:
                continue
            filtered.append(item)
        items = filtered
    return jsonify(items)


if __name__ == '__main__':
    if not os.path.exists(DB_PATH):
        print('Base de dados não encontrada. Execute backend/db_init.py antes de iniciar o servidor.')
    debug = os.environ.get('FLASK_DEBUG', 'False').lower() == 'true'
    print('A iniciar servidor Flask em http://127.0.0.1:5000')
    app.run(host='0.0.0.0', port=5000, debug=debug)
