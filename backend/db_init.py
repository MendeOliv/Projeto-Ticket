#!/usr/bin/env python3
import os
import sqlite3

from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(__file__)
DB_PATH = os.path.join(BASE_DIR, 'qcc.sqlite')


def add_column_if_missing(cursor, table, column, definition):
    cursor.execute(f'PRAGMA table_info({table})')
    columns = {row[1] for row in cursor.fetchall()}
    if column not in columns:
        cursor.execute(f'ALTER TABLE {table} ADD COLUMN {column} {definition}')


def ensure_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute(
        '''CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE,
            password TEXT,
            nome TEXT,
            email TEXT,
            perfil TEXT,
            area TEXT,
            ativo INTEGER,
            ultimoAcesso TEXT
        )'''
    )
    c.execute(
        '''CREATE TABLE IF NOT EXISTS tickets (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT UNIQUE,
            titulo TEXT,
            origem TEXT,
            areaTI TEXT,
            nome TEXT,
            email TEXT,
            descricao TEXT,
            prioridade TEXT,
            estado TEXT,
            tecnico TEXT,
            data TEXT,
            slaHoras INTEGER,
            horasDecorridas REAL
        )'''
    )
    c.execute(
        '''CREATE TABLE IF NOT EXISTS historico (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ticket_id TEXT,
            tempo TEXT,
            acao TEXT
        )'''
    )
    c.execute(
        '''CREATE TABLE IF NOT EXISTS kb (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            titulo TEXT,
            categoria TEXT,
            icone TEXT,
            conteudo TEXT,
            atualizado TEXT,
            tipo TEXT DEFAULT 'basico',
            publicoCliente INTEGER DEFAULT 1
        )'''
    )
    c.execute(
        '''CREATE TABLE IF NOT EXISTS audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tempo TEXT,
            utilizador TEXT,
            acao TEXT
        )'''
    )
    c.execute(
        '''CREATE TABLE IF NOT EXISTS password_resets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            token_hash TEXT UNIQUE,
            expires_at TEXT,
            used_at TEXT,
            created_at TEXT
        )'''
    )
    add_column_if_missing(c, 'kb', 'tipo', "TEXT DEFAULT 'basico'")
    add_column_if_missing(c, 'kb', 'publicoCliente', 'INTEGER DEFAULT 1')
    conn.commit()
    return conn


def seed(conn):
    c = conn.cursor()
    users = [
        ('admin', 'admin123', 'Erivaldo Guimaraes', 'erivaldo.guimaraes@quality.co.ao', 'Admin', 'Redes & Sistemas', 1, '07/05/2026 08:12'),
        ('tecnico1', 'tech123', 'Joao Geraldo', 'joao.geraldo@quality.co.ao', 'Técnico', 'Redes & Sistemas', 1, '07/05/2026 07:54'),
        ('tecnico2', 'tech123', 'Carlos Vissesse', 'carlos.vissesse@quality.co.ao', 'Técnico', 'Desenvolvimento', 1, '06/05/2026 16:30'),
        ('responsavel1', 'resp123', 'Maria Responsavel', 'maria.responsavel@quality.co.ao', 'Responsável', 'Redes & Sistemas', 1, 'Nunca'),
        ('diretor', 'diretor123', 'Diretor Geral', 'diretor@quality.co.ao', 'Diretor Geral', 'Direcao', 1, 'Nunca'),
        ('user1', 'user123', 'Antonio Mafuta', 'antonio.mafuta@quality.co.ao', 'Utilizador', 'Africell', 1, '07/05/2026 09:30'),
        ('cliente1', 'cliente123', 'Cliente Africell', 'cliente.africell@quality.co.ao', 'Cliente', 'Africell', 1, 'Nunca'),
    ]
    for username, pwd, nome, email, perfil, area, ativo, ultimo in users:
        c.execute('SELECT id FROM users WHERE username=?', (username,))
        if not c.fetchone():
            c.execute(
                '''INSERT INTO users(username,password,nome,email,perfil,area,ativo,ultimoAcesso)
                   VALUES (?,?,?,?,?,?,?,?)''',
                (username, generate_password_hash(pwd), nome, email, perfil, area, ativo, ultimo),
            )

    c.execute('SELECT COUNT(1) FROM tickets')
    if c.fetchone()[0] == 0:
        tickets = [
            ('TK-0001', 'Internet sem sinal no piso 2', 'Africell', 'Redes & Sistemas', 'Antonio Mafuta', 'antonio@quality.co.ao', 'Desde as 08h sem acesso a internet no piso 2.', 'Alta', 'Em Progresso', 'Joao Geraldo', '07/05/2026 08:15', 4, 2.5),
            ('TK-0002', 'Email corporativo nao abre', 'BAI', 'Redes & Sistemas', 'Marta Lopes', 'marta@quality.co.ao', 'Outlook nao abre, aparece erro 0x80004005.', 'Média', 'Aberto', '', '07/05/2026 09:00', 24, 1),
            ('TK-0003', 'Erro no sistema de faturacao', 'Financas', 'Desenvolvimento', 'Jose Cardoso', 'jose@quality.co.ao', 'O modulo de faturacao retorna erro 500 ao gerar faturas.', 'Alta', 'Em Progresso', 'Carlos Vissesse', '06/05/2026 14:00', 4, 19),
        ]
        for ticket in tickets:
            c.execute(
                '''INSERT INTO tickets(id,titulo,origem,areaTI,nome,email,descricao,prioridade,estado,tecnico,data,slaHoras,horasDecorridas)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                ticket,
            )
        c.execute('INSERT INTO historico(ticket_id,tempo,acao) VALUES (?,?,?)', ('TK-0001', '07/05/2026 08:15', 'Ticket aberto por Antonio Mafuta'))
        c.execute('INSERT INTO historico(ticket_id,tempo,acao) VALUES (?,?,?)', ('TK-0001', '07/05/2026 08:30', 'Atribuido a Joao Geraldo'))

    c.execute('SELECT COUNT(1) FROM kb')
    if c.fetchone()[0] == 0:
        kb = [
            ('Sem internet no posto de trabalho', 'Rede', '🌐', '1. Verifique se o cabo de rede esta bem ligado\n2. Reinicie o router/switch local\n3. Se persistir, abra ticket para Redes & Sistemas', '01/05/2026', 'basico', 1),
            ('Senha de dominio bloqueada', 'Acesso', '🔒', '1. Aguarde 15 minutos\n2. Confirme se o Caps Lock esta ativo\n3. Contacte Redes & Sistemas se continuar bloqueado', '25/04/2026', 'basico', 1),
        ]
        for article in kb:
            c.execute(
                '''INSERT INTO kb(titulo,categoria,icone,conteudo,atualizado,tipo,publicoCliente)
                   VALUES (?,?,?,?,?,?,?)''',
                article,
            )

    c.execute('SELECT COUNT(1) FROM audit')
    if c.fetchone()[0] == 0:
        audits = [
            ('07/05/2026 08:15', 'antonio11392', 'Abriu ticket TK-0001'),
            ('07/05/2026 08:30', 'joao.geraldo', 'Atribuiu TK-0001 a si proprio'),
            ('07/05/2026 07:00', 'admin', 'Login no sistema'),
        ]
        for item in audits:
            c.execute('INSERT INTO audit(tempo,utilizador,acao) VALUES (?,?,?)', item)

    conn.commit()
    print('Base inicial/migracoes aplicadas com sucesso em', DB_PATH)


if __name__ == '__main__':
    conn = ensure_db()
    seed(conn)
    conn.close()
