// node dist/migrate.js : the controlled database step before a release.
import "reflect-metadata";
import { db } from "./store";
void (async () => {
  await db.initialize();
  const done = await db.runMigrations({ transaction: "each" });
  console.log(JSON.stringify({ migrated: done.map((m) => m.name) }));
  await db.destroy();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
