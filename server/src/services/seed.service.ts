import crypto from 'node:crypto';
import type { Role } from '../config/roles.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { User } from '../models/User.js';
import { hashPassword } from './auth.service.js';
import { ensureDefaultServices } from './serviceCatalog.service.js';

export interface SeededUserCredentials {
  email: string;
  roles: Role[];
  password?: string;
  created: boolean;
}

export interface SeedResult {
  clinicSettingsCreated: boolean;
  users: SeededUserCredentials[];
}

function generateDemoPassword(): string {
  return `Clin!${crypto.randomBytes(6).toString('base64url')}9`;
}

export async function ensureDefaultClinicSettings() {
  let settings = await ClinicSettings.findOne({ singletonKey: 'default' });
  let created = false;
  if (!settings) {
    settings = await ClinicSettings.create({
      singletonKey: 'default',
      name: 'Arogya Outpatient Clinic',
      address: '14 MG Road, Indiranagar, Bengaluru 560038',
      phone: '+918041234567',
      registrationNo: 'KA-BLR-OPD-2026-001',
      invoicePrefix: 'INV',
      receiptPrefix: 'REC',
      singleConsultationPerDoctor: true,
      showcasePublic: false,
      kioskTokens: [],
    });
    created = true;
  }
  return { settings, created };
}

export async function seedFoundations(options?: {
  fixedPasswords?: {
    admin?: string;
    doctor?: string;
    receptionist?: string;
  };
  resetExistingPasswords?: boolean;
}): Promise<SeedResult> {
  const { created: clinicSettingsCreated } = await ensureDefaultClinicSettings();

  const definitions: Array<{
    key: 'admin' | 'doctor' | 'receptionist';
    name: string;
    email: string;
    mobile: string;
    roles: Role[];
    doctorProfile?: {
      speciality: string;
      registrationNo: string;
      allowSignatureOnBills: boolean;
    };
  }> = [
    {
      key: 'admin',
      name: 'Ananya Deshmukh',
      email: 'admin@clinic.local',
      mobile: '+919800000001',
      roles: ['admin'],
    },
    {
      key: 'doctor',
      name: 'Dr. Rohan Kulkarni',
      email: 'doctor@clinic.local',
      mobile: '+919800000002',
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'General Medicine',
        registrationNo: 'KMC-44219',
        allowSignatureOnBills: false,
      },
    },
    {
      key: 'receptionist',
      name: 'Priya Nair',
      email: 'reception@clinic.local',
      mobile: '+919800000003',
      roles: ['receptionist'],
    },
  ];

  const results: SeededUserCredentials[] = [];

  for (const def of definitions) {
    const existing = await User.findOne({ email: def.email });
    if (!existing) {
      const password = options?.fixedPasswords?.[def.key] ?? generateDemoPassword();
      const passwordHash = await hashPassword(password);
      await User.create({
        name: def.name,
        email: def.email,
        mobile: def.mobile,
        passwordHash,
        roles: def.roles,
        doctorProfile: def.doctorProfile,
        isActive: true,
      });
      results.push({
        email: def.email,
        roles: def.roles,
        password,
        created: true,
      });
    } else if (options?.resetExistingPasswords) {
      const password = options.fixedPasswords?.[def.key] ?? generateDemoPassword();
      existing.passwordHash = await hashPassword(password);
      existing.failedLoginAttempts = 0;
      existing.lockedUntil = undefined;
      existing.isActive = true;
      await existing.save();
      results.push({
        email: def.email,
        roles: def.roles,
        password,
        created: false,
      });
    } else {
      results.push({
        email: def.email,
        roles: def.roles,
        created: false,
      });
    }
  }

  await ensureDefaultServices();

  return {
    clinicSettingsCreated,
    users: results,
  };
}
