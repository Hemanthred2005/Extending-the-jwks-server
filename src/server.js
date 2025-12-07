const express = require("express");
const routes = require("./routes");
const { ready, db } = require("../db");
const { seed } = require("./seed_keys");

const app = express();
app.use(express.json());
app.use("/", routes);

// Export app for tests
module.exports = app;

/* ------------------------------------------------------------------
   BOOTSTRAP FUNCTION
   Ensures database is ready and seeded BEFORE server listens.
-------------------------------------------------------------------*/
async function bootstrap() {
  try {
    await ready; // Ensure tables exist

    const row = await new Promise((resolve, reject) => {
      db.get(`SELECT COUNT(*) as c FROM keys`, (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (row.c === 0) {
      console.log("⚠️ No keys found — seeding initial RSA keys…");
      await seed();
      console.log("✅ Key seeding complete.");
    }
  } catch (err) {
    console.error("❌ Bootstrap error:", err);
    throw err;
  }
}

/* ------------------------------------------------------------------
   START SERVER ONLY IF NOT IN TEST ENVIRONMENT
-------------------------------------------------------------------*/
if (require.main === module) {
  const PORT = 8080;

  bootstrap()
    .then(() => {
      app.listen(PORT, () =>
        console.log(`🚀 JWKS Server running on http://localhost:${PORT}`)
      );
    })
    .catch(err => {
      console.error("Fatal startup error:", err);
      process.exit(1);
    });
}
