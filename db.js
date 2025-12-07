const sqlite3 = require("sqlite3").verbose();
const crypto = require("crypto");
const path = require("path");

// === DATABASE FILE ===
const DB_PATH = path.join(__dirname, "totally_not_my_privateKeys.db");
const db = new sqlite3.Database(DB_PATH);

// === AES KEY (must be 32 bytes) ===
const AES_KEY = Buffer.from(process.env.NOT_MY_KEY || "", "utf8");
if (AES_KEY.length !== 32) {
  throw new Error("Environment variable NOT_MY_KEY must be 32 bytes long.");
}

// === DATABASE INITIALIZATION ===
const ready = new Promise((resolve, reject) => {
  db.serialize(() => {
    db.run(
      `CREATE TABLE IF NOT EXISTS keys(
        kid INTEGER PRIMARY KEY AUTOINCREMENT,
        key BLOB NOT NULL,
        exp INTEGER NOT NULL
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS users(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        email TEXT UNIQUE,
        date_registered TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_login TIMESTAMP
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS auth_logs(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_ip TEXT NOT NULL,
        request_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER,
        FOREIGN KEY(user_id) REFERENCES users(id)
      )`,
      err => (err ? reject(err) : resolve())
    );
  });
});

// === AES HELPERS ===
function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", AES_KEY, iv);
  let encrypted = cipher.update(text, "utf8", "base64");
  encrypted += cipher.final("base64");
  return iv.toString("base64") + ":" + encrypted;
}

function decrypt(data) {
  const [ivStr, encText] = data.split(":");
  const iv = Buffer.from(ivStr, "base64");
  const decipher = crypto.createDecipheriv("aes-256-cbc", AES_KEY, iv);
  let decrypted = decipher.update(encText, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

// === KEY MANAGEMENT ===
function insertKey(pemPrivateKey, expEpochSeconds) {
  return new Promise((resolve, reject) => {
    const encrypted = encrypt(pemPrivateKey);
    db.run(
      `INSERT INTO keys (key, exp) VALUES (?, ?)`,
      [encrypted, expEpochSeconds],
      function (err) {
        err ? reject(err) : resolve(this.lastID);
      }
    );
  });
}

function getKey(expired) {
  return new Promise((resolve, reject) => {
    const now = Math.floor(Date.now() / 1000);
    const sql = expired
      ? `SELECT * FROM keys WHERE exp < ? ORDER BY exp DESC LIMIT 1`
      : `SELECT * FROM keys WHERE exp > ? ORDER BY exp ASC LIMIT 1`;

    db.get(sql, [now], (err, row) => {
      if (err) return reject(err);
      if (row) row.key = decrypt(row.key);
      resolve(row || null);
    });
  });
}

function getAllValidKeys() {
  return new Promise((resolve, reject) => {
    const now = Math.floor(Date.now() / 1000);

    db.all(
      `SELECT * FROM keys WHERE exp > ? ORDER BY exp ASC`,
      [now],
      (err, rows) => {
        if (err) return reject(err);
        rows.forEach(r => (r.key = decrypt(r.key)));
        resolve(rows);
      }
    );
  });
}

// === USER TABLE ===
function createUser(username, email, passwordHash) {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO users (username, password_hash, email)
       VALUES (?, ?, ?)`,
      [username, passwordHash, email],
      function (err) {
        if (err) return reject(err);
        resolve(this.lastID);
      }
    );
  });
}

function getUserByUsername(username) {
  return new Promise((resolve, reject) => {
    db.get(
      `SELECT * FROM users WHERE username = ?`,
      [username],
      (err, row) => (err ? reject(err) : resolve(row || null))
    );
  });
}

// === AUTH LOGGING ===
function logAuthRequest(ip, userId) {
  return new Promise((resolve, reject) => {
    const safeIp = ip || '0.0.0.0'; // 🔥 never NULL, avoids NOT NULL crash

    db.run(
      `INSERT INTO auth_logs (request_ip, user_id)
       VALUES (?, ?)`,
      [safeIp, userId ?? null],
      function (err) {
        if (err) return reject(err);
        resolve(this.lastID);
      }
    );
  });
}


// === EXPORTS ===
module.exports = {
  db,
  ready,
  insertKey,
  getKey,
  getAllValidKeys,
  createUser,
  getUserByUsername,
  logAuthRequest,
  DB_PATH
};
