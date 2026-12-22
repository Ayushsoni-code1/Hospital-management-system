import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { seedDemoClinicData } from '../services/seed.service.js';
import { destroyStorageClients } from '../services/storage.service.js';

async function run() {
  if (env.USE_MEMORY_DB) {
    console.warn(
      '[seed] USE_MEMORY_DB=true: seeding into an ephemeral in-memory replica set. ' +
        'For local dev with USE_MEMORY_DB=true, the dev server auto-seeds on startup.',
    );
  }

  if (process.env.RESET_DEMO_PASSWORDS === 'true' && env.NODE_ENV === 'production') {
    throw new Error('Refusing RESET_DEMO_PASSWORDS=true when NODE_ENV=production');
  }
  await connectDatabase();
  const result = await seedDemoClinicData({
    resetExistingPasswords: process.env.RESET_DEMO_PASSWORDS === 'true',
  });

  console.log('[seed] Clinic settings created:', result.clinicSettingsCreated);
  console.log(
    `[seed] Demo data summary: ${result.patientsCreated} patients, ${result.visitsCreated} visits, ` +
      `${result.invoicesCreated} invoices, ${result.paymentsCreated} payments, ` +
      `${result.installmentPlansCreated} installment plans, ${result.showcaseCasesCreated} showcase cases`,
  );
  console.log('[seed] Demo user accounts (save passwords now; shown once):');
  for (const user of result.users) {
    if (user.password) {
      console.log(`  - ${user.email} [${user.roles.join(', ')}] => password: ${user.password}`);
    } else {
      console.log(`  - ${user.email} [${user.roles.join(', ')}] => already exists (unchanged)`);
    }
  }

  await disconnectDatabase();
  destroyStorageClients();
}

run().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
