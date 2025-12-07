const express = require("express");
const jwt = require("jsonwebtoken");
const forge = require("node-forge");
const {
  createUser,
  getUserByUsername,
  logAuthRequest,
  getAllValidKeys,
  getKey,
  ready
} = require("../db");

const argon2 = require("argon2");
const { v4: uuidv4 } = require("uuid");

const router = express.Router();

/* ---------------------- Helper: Convert PEM → JWK ---------------------- */
function pemToJWK(pem, kid) {
  const pub = forge.pki.publicKeyFromPem(pem);

  const n = Buffer.from(pub.n.toByteArray()).toString("base64url");
  const e = Buffer.from(pub.e.toByteArray()).toString("base64url");

  return {
    kty: "RSA",
    kid,
    use: "sig",
    alg: "RS256",
    n,
    e
  };
}

/* ---------------------- Rate Limiter (10 req/sec per IP) ---------------------- */
const rateWindow = {};
const RATE_LIMIT = 10; // per second

function rateLimit(req) {
  const ip = req.ip || req.socket.remoteAddress;
  const now = Date.now();

  if (!rateWindow[ip]) {
    rateWindow[ip] = { start: now, count: 0 };
  }

  const win = rateWindow[ip];

  if (now - win.start > 1000) {
    win.start = now;
    win.count = 0;
  }

  if (win.count >= RATE_LIMIT) {
    return false;
  }

  win.count++;
  return true;
}

/* ---------------------- POST:/auth ---------------------- */
router.post("/auth", async (req, res) => {
  try {
    await ready;

    // 1️⃣ Apply rate limit
    if (!rateLimit(req)) {
      return res.status(429).json({ error: "Too Many Requests" });
    }

    // 2️⃣ Extract username from JSON or Basic Auth
    let username = req.body?.username || null;

    if (!username && req.headers.authorization) {
      try {
        const encoded = req.headers.authorization.split(" ")[1];
        const decoded = Buffer.from(encoded, "base64").toString("utf8");
        username = decoded.split(":")[0];
      } catch {
        return res.status(400).json({ error: "Invalid Authorization header" });
      }
    }

    if (!username) {
      return res.status(400).json({ error: "Missing username" });
    }

    // 3️⃣ Load user from DB
    const user = await getUserByUsername(username);
    const userId = user ? user.id : null;

    // 4️⃣ Select RSA Key (expired or valid)
    const expired = req.query.expired === "true";
    const keyRow = await getKey(expired);
    if (!keyRow) {
      return res.status(500).json({ error: "No signing key available" });
    }

    // 5️⃣ Build JWT
    const payload = {
      sub: username,
      iat: Math.floor(Date.now() / 1000),
      exp: expired
        ? Math.floor(Date.now() / 1000) - 10
        : Math.floor(Date.now() / 1000) + 3600
    };

    const token = jwt.sign(payload, keyRow.key, {
      algorithm: "RS256",
      header: { kid: String(keyRow.kid) }
    });

    const rawIp =
    req.headers["x-forwarded-for"] ||
    req.socket?.remoteAddress ||
    req.connection?.remoteAddress ||
    '0.0.0.0';

    // If x-forwarded-for has "client,proxy,proxy", take first
    const ip = String(rawIp).split(',')[0].trim();

    await logAuthRequest(ip, userId);    
    res.status(200).json({ token });

  } catch (err) {
    console.error("AUTH ERROR:", err);
    return res.status(500).json({ error: "Auth error" });
  }
});

/* ---------------------- GET:/.well-known/jwks.json ---------------------- */
router.get("/.well-known/jwks.json", async (req, res) => {
  try {
    await ready;

    const rows = await getAllValidKeys();

    const jwks = rows.map(r => {
      const priv = forge.pki.privateKeyFromPem(r.key);
      const pub = forge.pki.setRsaPublicKey(priv.n, priv.e);
      const pubPem = forge.pki.publicKeyToPem(pub);
      return pemToJWK(pubPem, String(r.kid));
    });

    return res.json({ keys: jwks });

  } catch (err) {
    console.error("JWKS ERROR:", err);
    return res.status(500).json({ error: "Failed to generate JWKS" });
  }
});

/* ---------------------- POST:/register ---------------------- */
router.post("/register", async (req, res) => {
  try {
    await ready;

    const { username, email } = req.body;

    if (!username) {
      return res.status(400).json({ error: "username is required" });
    }

    const exists = await getUserByUsername(username);
    if (exists) {
      return res.status(400).json({ error: "User already exists" });
    }

    const plainPassword = uuidv4();
    const hash = await argon2.hash(plainPassword);

    await createUser(username, email, hash);

    return res.status(201).json({ password: plainPassword });

  } catch (err) {
    console.error("REGISTER ERROR:", err);
    return res.status(500).json({ error: "Registration failed" });
  }
});

module.exports = router;
