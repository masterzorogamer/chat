import sqlite3
import hashlib
import secrets
import string
import json
from datetime import datetime

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware


# ============================================================
# APP
# ============================================================

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============================================================
# DATABASE
# ============================================================

DB = "chat.db"


def get_db():
    return sqlite3.connect(DB)


def setup_database():
    db = get_db()
    cur = db.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS servers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            server_id TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            owner TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            server_id TEXT NOT NULL,
            username TEXT NOT NULL,
            message TEXT NOT NULL,
            timestamp TEXT NOT NULL
        )
    """)

    # Create default servers
    cur.execute(
        "SELECT * FROM servers WHERE server_id = ?",
        ("BUGS",)
    )

    if not cur.fetchone():
        cur.execute(
            "INSERT INTO servers (server_id, name, owner) VALUES (?, ?, ?)",
            ("BUGS", "🐛 BUGS", "SYSTEM")
        )

    cur.execute(
        "SELECT * FROM servers WHERE server_id = ?",
        ("NEWS",)
    )

    if not cur.fetchone():
        cur.execute(
            "INSERT INTO servers (server_id, name, owner) VALUES (?, ?, ?)",
            ("NEWS", "📰 NEWS", "SYSTEM")
        )

    db.commit()
    db.close()


setup_database()


# ============================================================
# PASSWORD FUNCTIONS
# ============================================================

def hash_password(password):
    return hashlib.sha256(password.encode()).hexdigest()


# ============================================================
# SERVER ID
# ============================================================

def generate_server_id():
    characters = string.ascii_uppercase + string.digits

    while True:
        server_id = "".join(
            secrets.choice(characters)
            for _ in range(6)
        )

        db = get_db()
        cur = db.cursor()

        cur.execute(
            "SELECT * FROM servers WHERE server_id = ?",
            (server_id,)
        )

        exists = cur.fetchone()
        db.close()

        if not exists:
            return server_id


# ============================================================
# CONNECTED USERS
# ============================================================

# {
#     "SERVERID": {
#         websocket: username
#     }
# }

connections = {}


# ============================================================
# HOME PAGE
# ============================================================

@app.get("/")
async def home():
    return FileResponse("index.html")


# ============================================================
# CREATE ACCOUNT
# ============================================================

@app.post("/register")
async def register(data: dict):

    username = data.get("username", "").strip()
    password = data.get("password", "")

    if len(username) < 3:
        return {
            "success": False,
            "message": "Username must be at least 3 characters."
        }

    if len(password) < 4:
        return {
            "success": False,
            "message": "Password must be at least 4 characters."
        }

    db = get_db()
    cur = db.cursor()

    try:
        cur.execute(
            "INSERT INTO users (username, password) VALUES (?, ?)",
            (username, hash_password(password))
        )

        db.commit()

    except sqlite3.IntegrityError:
        db.close()

        return {
            "success": False,
            "message": "Username already exists."
        }

    db.close()

    return {
        "success": True,
        "message": "Account created!"
    }


# ============================================================
# LOGIN
# ============================================================

@app.post("/login")
async def login(data: dict):

    username = data.get("username", "").strip()
    password = data.get("password", "")

    db = get_db()
    cur = db.cursor()

    cur.execute(
        "SELECT username FROM users WHERE username = ? AND password = ?",
        (username, hash_password(password))
    )

    user = cur.fetchone()

    db.close()

    if not user:
        return {
            "success": False,
            "message": "Incorrect username or password."
        }

    return {
        "success": True,
        "username": username
    }


# ============================================================
# CREATE SERVER
# ============================================================

@app.post("/create_server")
async def create_server(data: dict):

    name = data.get("name", "").strip()
    owner = data.get("owner", "").strip()

    if not name:
        return {
            "success": False,
            "message": "Server name cannot be empty."
        }

    server_id = generate_server_id()

    db = get_db()
    cur = db.cursor()

    cur.execute(
        """
        INSERT INTO servers
        (server_id, name, owner)
        VALUES (?, ?, ?)
        """,
        (server_id, name, owner)
    )

    db.commit()
    db.close()

    return {
        "success": True,
        "server_id": server_id,
        "name": name
    }


# ============================================================
# GET SERVERS
# ============================================================

@app.get("/servers")
async def get_servers():

    db = get_db()
    cur = db.cursor()

    cur.execute(
        "SELECT server_id, name, owner FROM servers"
    )

    servers = cur.fetchall()

    db.close()

    return {
        "servers": [
            {
                "id": s[0],
                "name": s[1],
                "owner": s[2]
            }
            for s in servers
        ]
    }


# ============================================================
# GET MESSAGE HISTORY
# ============================================================

@app.get("/messages/{server_id}")
async def get_messages(server_id: str):

    db = get_db()
    cur = db.cursor()

    cur.execute(
        """
        SELECT username, message, timestamp
        FROM messages
        WHERE server_id = ?
        ORDER BY id ASC
        LIMIT 100
        """,
        (server_id,)
    )

    messages = cur.fetchall()

    db.close()

    return {
        "messages": [
            {
                "username": m[0],
                "message": m[1],
                "timestamp": m[2]
            }
            for m in messages
        ]
    }


# ============================================================
# WEBSOCKET CHAT
# ============================================================

@app.websocket("/ws/{server_id}/{username}")
async def websocket_chat(
    websocket: WebSocket,
    server_id: str,
    username: str
):

    await websocket.accept()

    # Check server exists
    db = get_db()
    cur = db.cursor()

    cur.execute(
        "SELECT name FROM servers WHERE server_id = ?",
        (server_id,)
    )

    server = cur.fetchone()

    db.close()

    if not server:
        await websocket.send_json({
            "type": "error",
            "message": "Server does not exist."
        })

        await websocket.close()
        return

    if server_id not in connections:
        connections[server_id] = {}

    connections[server_id][websocket] = username

    # Tell everyone user joined
    await broadcast(
        server_id,
        {
            "type": "system",
            "message": f"{username} joined the server."
        }
    )

    try:

        while True:

            data = await websocket.receive_json()

            if data.get("type") != "message":
                continue

            message = data.get("message", "").strip()

            if not message:
                continue

            # Limit message length
            if len(message) > 2000:
                message = message[:2000]

            timestamp = datetime.now().strftime(
                "%Y-%m-%d %H:%M:%S"
            )

            # Save message
            db = get_db()
            cur = db.cursor()

            cur.execute(
                """
                INSERT INTO messages
                (server_id, username, message, timestamp)
                VALUES (?, ?, ?, ?)
                """,
                (
                    server_id,
                    username,
                    message,
                    timestamp
                )
            )

            db.commit()
            db.close()

            # Send message to everybody
            await broadcast(
                server_id,
                {
                    "type": "message",
                    "username": username,
                    "message": message,
                    "timestamp": timestamp
                }
            )

    except WebSocketDisconnect:

        if server_id in connections:
            connections[server_id].pop(websocket, None)

        await broadcast(
            server_id,
            {
                "type": "system",
                "message": f"{username} left the server."
            }
        )


# ============================================================
# BROADCAST
# ============================================================

async def broadcast(server_id, data):

    if server_id not in connections:
        return

    disconnected = []

    for websocket in connections[server_id]:

        try:
            await websocket.send_json(data)

        except Exception:
            disconnected.append(websocket)

    for websocket in disconnected:
        connections[server_id].pop(websocket, None)
