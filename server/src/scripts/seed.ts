import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { seedFoundations } from '../services/seed.service.js';

async function run() {
  if (env.USE_MEMORY_DB) {
    console.warn(
      '[seed] USE_MEMORY_DB=true: seeding into an ephemeral in-memory replica set. ' +
        'For local dev with USE_MEMORY_DB=true, the dev server auto-seeds on startup.',
    );
  }

  await connectDatabase();
  const result = await seedFoundations({
    resetExistingPasswords: process.env.RESET_DEMO_PASSWORDS === 'true',
  });

  console.log('[seed] Clinic settings created:', result.clinicSettingsCreated);
  console.log('[seed] Demo user accounts (save passwords now; shown once):');
  for (const user of result.users) {
    if (user.password) {
      console.log(`  - ${user.email} [${user.roles.join(', ')}] => password: ${user.password}`);
    } else {
      console.log(`  - ${user.email} [${user.roles.join(', ')}] => already exists (unchanged)`);
    }
  }

  await disconnectDatabase();
}

run().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
