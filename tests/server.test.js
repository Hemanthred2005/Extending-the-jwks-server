// tests/server.test.js

// 1️⃣ Make sure AES key is set BEFORE requiring db/server
process.env.NOT_MY_KEY =
  process.env.NOT_MY_KEY || "12345678901234567890123456789012";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");

// 2️⃣ Require app and seed AFTER env is set
const app = require("../src/server");
const { seed } = require("../src/seed_keys");

const dbPath = path.join(__dirname, "../totally_not_my_privateKeys.db");

// 3️⃣ Make sure DB + keys exist before tests run
beforeAll(async () => {
  await seed(); // safe even if DB already has rows
});

describe("JWKS Server Tests", () => {
  test("/auth returns a valid JWT", async () => {
    const res = await request(app)
      .post("/auth")
      .auth("userABC", "password123"); // Basic Auth path still supported

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();

    const decoded = jwt.decode(res.body.token, { complete: true });
    expect(decoded).not.toBeNull();
    expect(decoded.header).toHaveProperty("kid");
    expect(decoded.payload).toHaveProperty("exp");
  });

  test("/auth?expired=true returns an expired JWT", async () => {
    const res = await request(app)
      .post("/auth?expired=true")
      .auth("userABC", "password123");

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();

    const decoded = jwt.decode(res.body.token);
    expect(decoded).not.toBeNull();
    expect(decoded.exp < Math.floor(Date.now() / 1000)).toBe(true);
  });

  test("/.well-known/jwks.json exposes valid JWK keys", async () => {
    const res = await request(app).get("/.well-known/jwks.json");

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.keys)).toBe(true);
    expect(res.body.keys.length).toBeGreaterThan(0);

    const jwk = res.body.keys[0];
    expect(jwk).toHaveProperty("kid");
    expect(jwk).toHaveProperty("n");
    expect(jwk).toHaveProperty("e");
  });

  test("SQLite DB file exists", () => {
    expect(fs.existsSync(dbPath)).toBe(true);
  });
});
