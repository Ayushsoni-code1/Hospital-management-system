import crypto from 'node:crypto';
import type { Types } from 'mongoose';
import sharp from 'sharp';
import type { Role } from '../config/roles.js';
import { Appointment } from '../models/Appointment.js';
import { ClinicalNote } from '../models/ClinicalNote.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { nextSequence } from '../models/Counter.js';
import { InstallmentPlan } from '../models/InstallmentPlan.js';
import { Invoice } from '../models/Invoice.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { Payment, type PaymentMode } from '../models/Payment.js';
import { Service } from '../models/Service.js';
import { ShowcaseCase } from '../models/ShowcaseCase.js';
import { TreatmentPlan } from '../models/TreatmentPlan.js';
import { User } from '../models/User.js';
import { Visit, type VisitDocument, type VisitStatus } from '../models/Visit.js';
import { computeInvoiceTotals } from '../utils/money.js';
import {
  addISTDays,
  addISTMonths,
  getFinancialYear,
  getISTDateKey,
  istDateKeyToDate,
} from '../utils/time.js';
import { hashPassword } from './auth.service.js';
import { computeInstallmentItemStatus } from './billing.service.js';
import { generateNextUhid } from './patient.service.js';
import { ensureDefaultMedicines } from './pharmacy.service.js';
import { ensureDefaultServices } from './serviceCatalog.service.js';
import { saveUploadedBuffer } from './storage.service.js';

export interface SeededUserCredentials {
  email: string;
  roles: Role[];
  password?: string;
  created: boolean;
}

export interface SeedResult {
  clinicSettingsCreated: boolean;
  users: SeededUserCredentials[];
  medicines: number;
}

export interface DemoSeedResult extends SeedResult {
  patientsCreated: number;
  visitsCreated: number;
  invoicesCreated: number;
  paymentsCreated: number;
  installmentPlansCreated: number;
  showcaseCasesCreated: number;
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

export async function ensureClinicFoundations(): Promise<{
  settingsCreated: boolean;
  servicesCreated: number;
  medicinesCreated: number;
}> {
  const [{ created: settingsCreated }, servicesCreated, medicinesCreated] = await Promise.all([
    ensureDefaultClinicSettings(),
    ensureDefaultServices(),
    ensureDefaultMedicines(),
  ]);
  return {
    settingsCreated,
    servicesCreated,
    medicinesCreated,
  };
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

  const [, medicines] = await Promise.all([ensureDefaultServices(), ensureDefaultMedicines()]);

  return {
    clinicSettingsCreated,
    users: results,
    medicines,
  };
}

async function createDemoSvgPng(svgContent: string): Promise<Buffer> {
  return sharp(Buffer.from(svgContent)).png().toBuffer();
}

const DEMO_PATIENTS_DATA: Array<{
  name: string;
  gender: 'male' | 'female' | 'other';
  ageYears: number;
  mobile: string;
  city: string;
  bloodGroup: 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';
  allergies: string[];
  chronicConditions: string[];
  complaint: string;
}> = [
  {
    name: 'Aarav Sharma',
    gender: 'male',
    ageYears: 34,
    mobile: '+919876543201',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: ['Penicillin'],
    chronicConditions: ['Allergic Rhinitis'],
    complaint: 'Seasonal sneezing and nasal congestion',
  },
  {
    name: 'Diya Verma',
    gender: 'female',
    ageYears: 29,
    mobile: '+919876543202',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: ['Hypothyroidism'],
    complaint: 'Routine thyroid follow-up and fatigue check',
  },
  {
    name: 'Kabir Nair',
    gender: 'male',
    ageYears: 45,
    mobile: '+919876543203',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: ['Sulfa drugs'],
    chronicConditions: ['Type 2 Diabetes', 'Hypertension'],
    complaint: 'Blood sugar review and dizziness',
  },
  {
    name: 'Meera Iyer',
    gender: 'female',
    ageYears: 38,
    mobile: '+919876543204',
    city: 'Bengaluru',
    bloodGroup: 'AB+',
    allergies: ['Latex'],
    chronicConditions: [],
    complaint: 'Chronic migraine episodes',
  },
  {
    name: 'Ishaan Patel',
    gender: 'male',
    ageYears: 52,
    mobile: '+919876543205',
    city: 'Mysuru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: ['Hypertension'],
    complaint: 'Blood pressure monitoring and ECG',
  },
  {
    name: 'Anika Menon',
    gender: 'female',
    ageYears: 24,
    mobile: '+919876543206',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: ['Dust mites'],
    chronicConditions: ['Mild Asthma'],
    complaint: 'Dry cough and wheezing at night',
  },
  {
    name: 'Rohan Joshi',
    gender: 'male',
    ageYears: 41,
    mobile: '+919876543207',
    city: 'Bengaluru',
    bloodGroup: 'A-',
    allergies: [],
    chronicConditions: [],
    complaint: 'Ankle sprain dressing review',
  },
  {
    name: 'Kavya Reddy',
    gender: 'female',
    ageYears: 31,
    mobile: '+919876543208',
    city: 'Bengaluru',
    bloodGroup: 'O-',
    allergies: ['Ibuprofen'],
    chronicConditions: [],
    complaint: 'Contact dermatitis rash on forearm',
  },
  {
    name: 'Vikram Malhotra',
    gender: 'male',
    ageYears: 58,
    mobile: '+919876543209',
    city: 'Bengaluru',
    bloodGroup: 'B-',
    allergies: [],
    chronicConditions: ['Type 2 Diabetes'],
    complaint: 'Foot numbness evaluation',
  },
  {
    name: 'Sneha Hegde',
    gender: 'female',
    ageYears: 27,
    mobile: '+919876543210',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Acute viral fever and sore throat',
  },
  {
    name: 'Siddharth Rao',
    gender: 'male',
    ageYears: 36,
    mobile: '+919876543211',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: ['GERD'],
    complaint: 'Epigastric burning after meals',
  },
  {
    name: 'Nandini Bhat',
    gender: 'female',
    ageYears: 49,
    mobile: '+919876543212',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: ['Aspirin'],
    chronicConditions: ['Osteoarthritis'],
    complaint: 'Right knee stiffness and pain',
  },
  {
    name: 'Arjun Deshpande',
    gender: 'male',
    ageYears: 22,
    mobile: '+919876543213',
    city: 'Bengaluru',
    bloodGroup: 'AB+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Sports laceration wound dressing',
  },
  {
    name: 'Pooja Shetty',
    gender: 'female',
    ageYears: 33,
    mobile: '+919876543214',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: ['Iron Deficiency Anemia'],
    complaint: 'General weakness and lab review',
  },
  {
    name: 'Nikhil Gupta',
    gender: 'male',
    ageYears: 44,
    mobile: '+919876543215',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: ['Dyslipidemia'],
    complaint: 'Lipid profile review',
  },
  {
    name: 'Tanya Kapoor',
    gender: 'female',
    ageYears: 26,
    mobile: '+919876543216',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: ['Amoxicillin'],
    chronicConditions: [],
    complaint: 'Recurrent sinus headache',
  },
  {
    name: 'Harish Gowda',
    gender: 'male',
    ageYears: 61,
    mobile: '+919876543217',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: ['COPD', 'Hypertension'],
    complaint: 'Shortness of breath on exertion',
  },
  {
    name: 'Lakshmi Subramanian',
    gender: 'female',
    ageYears: 54,
    mobile: '+919876543218',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: ['Type 2 Diabetes'],
    complaint: 'HbA1c quarterly review',
  },
  {
    name: 'Pranav Kulkarni',
    gender: 'male',
    ageYears: 30,
    mobile: '+919876543219',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Lower back muscle strain',
  },
  {
    name: 'Ritu Agarwal',
    gender: 'female',
    ageYears: 42,
    mobile: '+919876543220',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: ['Peanuts'],
    chronicConditions: [],
    complaint: 'Acute urticaria flare',
  },
  {
    name: 'Devansh Chatterjee',
    gender: 'male',
    ageYears: 37,
    mobile: '+919876543221',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: [],
    complaint: 'High fever since 2 days',
  },
  {
    name: 'Shruti Saxena',
    gender: 'female',
    ageYears: 28,
    mobile: '+919876543222',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: ['Cephalosporins'],
    chronicConditions: [],
    complaint: 'Persistent dry cough',
  },
  {
    name: 'Manish Tiwari',
    gender: 'male',
    ageYears: 47,
    mobile: '+919876543223',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: ['Hypertension'],
    complaint: 'Chest tightness check and ECG',
  },
  {
    name: 'Anjali Nambiar',
    gender: 'female',
    ageYears: 35,
    mobile: '+919876543224',
    city: 'Bengaluru',
    bloodGroup: 'AB-',
    allergies: [],
    chronicConditions: [],
    complaint: 'Ear ache and blocked sensation',
  },
  {
    name: 'Gaurav Bansal',
    gender: 'male',
    ageYears: 39,
    mobile: '+919876543225',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Minor burn dressing',
  },
  {
    name: 'Neha Krishnan',
    gender: 'female',
    ageYears: 25,
    mobile: '+919876543226',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Post-viral fatigue',
  },
  {
    name: 'Suresh Kamath',
    gender: 'male',
    ageYears: 64,
    mobile: '+919876543227',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: ['Penicillin'],
    chronicConditions: ['Type 2 Diabetes', 'Hypertension'],
    complaint: 'Routine blood pressure and medication review',
  },
  {
    name: 'Divya Murthy',
    gender: 'female',
    ageYears: 32,
    mobile: '+919876543228',
    city: 'Bengaluru',
    bloodGroup: 'B+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Wrist pain after fall',
  },
  {
    name: 'Karan Johar-Fake',
    gender: 'other',
    ageYears: 29,
    mobile: '+919876543229',
    city: 'Bengaluru',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: [],
    complaint: 'Annual preventive health check',
  },
  {
    name: 'Pallavi Deshmukh',
    gender: 'female',
    ageYears: 46,
    mobile: '+919876543230',
    city: 'Bengaluru',
    bloodGroup: 'A+',
    allergies: [],
    chronicConditions: ['Hypothyroidism'],
    complaint: 'Joint stiffness and vitamin D review',
  },
];

export async function seedDemoClinicData(options?: {
  fixedPasswords?: {
    admin?: string;
    doctor?: string;
    receptionist?: string;
  };
  resetExistingPasswords?: boolean;
}): Promise<DemoSeedResult> {
  const foundations = await seedFoundations(options);
  const { settings } = await ensureDefaultClinicSettings();
  const [adminUser, doctorUser, receptionistUser, services] = await Promise.all([
    User.findOne({ email: 'admin@clinic.local' }),
    User.findOne({ email: 'doctor@clinic.local' }),
    User.findOne({ email: 'reception@clinic.local' }),
    Service.find({ isActive: true }).sort({ name: 1 }),
  ]);

  if (!adminUser || !doctorUser || !receptionistUser) {
    throw new Error('Core seed users were not created');
  }

  // Ensure demo clinic logo, stamp, and doctor signature exist for PDF bills
  let settingsDirty = false;
  if (!settings.logoKey) {
    const logoBuf = await createDemoSvgPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160">
        <rect width="160" height="160" rx="24" fill="#0f766e"/>
        <rect x="68" y="34" width="24" height="92" rx="6" fill="#ffffff"/>
        <rect x="34" y="68" width="92" height="24" rx="6" fill="#ffffff"/>
      </svg>`,
    );
    const savedLogo = await saveUploadedBuffer(logoBuf, 'image/png', {
      strictImageValidation: true,
    });
    settings.logoKey = savedLogo.storageKey;
    settingsDirty = true;
  }
  if (!settings.stampKey) {
    const stampBuf = await createDemoSvgPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="140">
        <rect x="6" y="6" width="208" height="128" rx="14" fill="none" stroke="#1d4ed8" stroke-width="5"/>
        <text x="110" y="56" font-family="sans-serif" font-size="18" font-weight="bold" fill="#1d4ed8" text-anchor="middle">AROGYA CLINIC</text>
        <text x="110" y="84" font-family="sans-serif" font-size="13" fill="#1d4ed8" text-anchor="middle">REG: KA-BLR-OPD-001</text>
        <text x="110" y="108" font-family="sans-serif" font-size="12" fill="#1d4ed8" text-anchor="middle">AUTHORIZED STAMP</text>
      </svg>`,
    );
    const savedStamp = await saveUploadedBuffer(stampBuf, 'image/png', {
      strictImageValidation: true,
    });
    settings.stampKey = savedStamp.storageKey;
    settingsDirty = true;
  }
  if (settingsDirty) {
    await settings.save();
  }

  if (doctorUser.doctorProfile && !doctorUser.doctorProfile.signatureKey) {
    const sigBuf = await createDemoSvgPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80">
        <path d="M18,54 C42,16 62,64 88,36 C108,14 118,58 148,38 C170,24 192,48 222,30" fill="none" stroke="#0f172a" stroke-width="3.5" stroke-linecap="round"/>
      </svg>`,
    );
    const savedSig = await saveUploadedBuffer(sigBuf, 'image/png', {
      strictImageValidation: true,
    });
    doctorUser.doctorProfile.signatureKey = savedSig.storageKey;
    doctorUser.doctorProfile.allowSignatureOnBills = true;
    await doctorUser.save();
  }

  let patientsCreated = 0;
  let visitsCreated = 0;
  let invoicesCreated = 0;
  let paymentsCreated = 0;
  let installmentPlansCreated = 0;
  let showcaseCasesCreated = 0;

  const existingPatientsCount = await Patient.countDocuments({});
  if (existingPatientsCount === 0) {
    const now = new Date();
    const todayKey = getISTDateKey(now);
    const fy = getFinancialYear(now);
    const createdPatients: PatientDocument[] = [];

    for (let i = 0; i < DEMO_PATIENTS_DATA.length; i += 1) {
      const def = DEMO_PATIENTS_DATA[i]!;
      const uhid = await generateNextUhid();
      const consentDate = istDateKeyToDate(addISTDays(todayKey, -((i % 25) + 1)));

      const doc = await Patient.create({
        uhid,
        name: def.name,
        gender: def.gender,
        ageYears: def.ageYears,
        mobile: def.mobile,
        address: {
          line: `${10 + i} Cross Road, Indiranagar`,
          city: def.city,
          pin: '560038',
        },
        bloodGroup: def.bloodGroup,
        idProof: {
          type: 'aadhaar',
          last4: String(4100 + i).slice(-4),
        },
        allergies: def.allergies,
        chronicConditions: def.chronicConditions,
        otherMedications:
          i % 3 === 0
            ? [
                {
                  name: 'Metformin 500 mg',
                  dose: '1 tablet after dinner',
                  prescribedBy: 'other_doctor',
                  since: 'Jan 2025',
                  active: true,
                  updatedBy: receptionistUser._id,
                  updatedAt: now,
                },
              ]
            : [],
        otherTreatments:
          i % 5 === 0
            ? [
                {
                  description: 'Physiotherapy session (shoulder/knee)',
                  provider: 'City Rehab Studio',
                  prescribedBy: 'other_doctor',
                  since: 'Oct 2026',
                  active: true,
                  updatedBy: receptionistUser._id,
                  updatedAt: now,
                },
              ]
            : [],
        consent: {
          given: true,
          givenAt: consentDate,
          recordedBy: receptionistUser.name,
          recordedById: receptionistUser._id,
        },
        initialChiefComplaint: def.complaint,
      });
      createdPatients.push(doc);
      patientsCreated += 1;
    }

    // Prior-day completed visits + ClinicalNotes + TreatmentPlans on first 20 patients (RETURNING)
    const diagnoses = [
      'Allergic Rhinitis',
      'Subclinical Hypothyroidism',
      'Type 2 Diabetes Mellitus — Stable',
      'Migraine without Aura',
      'Essential Hypertension',
      'Mild Persistent Asthma',
      'Grade 1 Ankle Sprain',
      'Allergic Contact Dermatitis',
      'Peripheral Neuropathy Screen',
      'Acute Viral Upper Respiratory Infection',
    ];

    const pastVisits: Array<{
      visit: VisitDocument;
      patient: PatientDocument;
    }> = [];

    for (let i = 0; i < 20; i += 1) {
      const patient = createdPatients[i]!;
      const daysAgo = (i % 15) + 2;
      const pastDateKey = addISTDays(todayKey, -daysAgo);
      const visitTime = new Date(istDateKeyToDate(pastDateKey).getTime() + 10 * 60 * 60 * 1000);
      const endTime = new Date(visitTime.getTime() + 20 * 60 * 1000);
      const pastToken = await nextSequence(`visit_token:${doctorUser.id}:${pastDateKey}`);

      const visit = await Visit.create({
        patientId: patient._id,
        doctorId: doctorUser._id,
        date: pastDateKey,
        token: pastToken,
        type: 'new',
        chiefComplaint: DEMO_PATIENTS_DATA[i]!.complaint,
        status: 'Completed',
        statusHistory: [
          {
            from: null,
            to: 'Waiting',
            by: receptionistUser._id,
            byName: receptionistUser.name,
            at: visitTime,
          },
          {
            from: 'Waiting',
            to: 'In Consultation',
            by: doctorUser._id,
            byName: doctorUser.name,
            at: new Date(visitTime.getTime() + 5 * 60 * 1000),
          },
          {
            from: 'In Consultation',
            to: 'Completed',
            by: doctorUser._id,
            byName: doctorUser.name,
            at: endTime,
          },
        ],
        checkInAt: visitTime,
        startedAt: new Date(visitTime.getTime() + 5 * 60 * 1000),
        endedAt: endTime,
        waitingAccumulatedMs: 5 * 60 * 1000,
        vitals: {
          tempC: 36.8,
          bpSystolic: 122,
          bpDiastolic: 78,
          pulseBpm: 76,
          spo2Pct: 98,
        },
        needsReview: false,
      });
      visitsCreated += 1;
      pastVisits.push({ visit, patient });

      await ClinicalNote.create({
        visitId: visit._id,
        patientId: patient._id,
        doctorId: doctorUser._id,
        diagnosis: diagnoses[i % diagnoses.length],
        treatmentDone: 'OPD consultation & counseling',
        prescription: [
          {
            drug: 'Tab. Paracetamol 650 mg',
            dose: '1 tablet',
            frequency: 'SOS (max 3/day)',
            duration: '3 days',
            instructions: 'After food if fever or pain',
          },
        ],
        sharedNotes: 'Reviewed vitals and explained warning signs. Advised hydration and rest.',
        privateNote: 'Demo doctor-only private note: assess medication adherence at follow-up.',
        followUpDate: istDateKeyToDate(addISTDays(todayKey, 7 + (i % 10))),
      });

      if (i < 5) {
        await TreatmentPlan.create({
          patientId: patient._id,
          doctorId: doctorUser._id,
          title:
            i === 2 ? 'Comprehensive Metabolic Follow-up Package' : '4-Week Outpatient Rehab Plan',
          description: 'Scheduled review visits and diagnostics over 4 weeks.',
          estimatedTotalPaise: i === 2 ? 1200000 : 600000,
          status: 'active',
        });
      }
    }

    // Today's live queue visits (8 visits across statuses)
    const todayQueueSpecs: Array<{
      patientIdx: number;
      status: VisitStatus;
      type: 'new' | 'follow-up';
      holdReason?: string;
    }> = [
      { patientIdx: 20, status: 'Waiting', type: 'new' },
      { patientIdx: 21, status: 'Waiting', type: 'new' },
      { patientIdx: 2, status: 'Waiting', type: 'follow-up' },
      { patientIdx: 22, status: 'Arrived', type: 'new' },
      { patientIdx: 23, status: 'On Hold', type: 'new', holdReason: 'awaiting report' },
      { patientIdx: 24, status: 'Expected', type: 'new' },
      { patientIdx: 5, status: 'Expected', type: 'follow-up' },
      { patientIdx: 25, status: 'Completed', type: 'new' },
    ];

    for (let idx = 0; idx < todayQueueSpecs.length; idx += 1) {
      const spec = todayQueueSpecs[idx]!;
      const patient = createdPatients[spec.patientIdx]!;
      const def = DEMO_PATIENTS_DATA[spec.patientIdx]!;
      const needsToken =
        spec.status === 'Waiting' || spec.status === 'On Hold' || spec.status === 'Completed';
      const token = needsToken
        ? await nextSequence(`visit_token:${doctorUser.id}:${todayKey}`)
        : undefined;
      const offsetMinutes = (todayQueueSpecs.length - idx) * 6;
      const checkInAt =
        spec.status === 'Expected'
          ? undefined
          : new Date(now.getTime() - offsetMinutes * 60 * 1000);

      const visit = await Visit.create({
        patientId: patient._id,
        doctorId: doctorUser._id,
        date: todayKey,
        token,
        type: spec.type,
        chiefComplaint: def.complaint,
        status: spec.status,
        holdReason: spec.holdReason,
        statusHistory: [
          {
            from: null,
            to: spec.status === 'On Hold' ? 'Waiting' : spec.status,
            by: receptionistUser._id,
            byName: receptionistUser.name,
            at: checkInAt ?? now,
          },
          ...(spec.status === 'On Hold'
            ? [
                {
                  from: 'Waiting' as const,
                  to: 'On Hold' as const,
                  by: receptionistUser._id,
                  byName: receptionistUser.name,
                  at: new Date(now.getTime() - 2 * 60 * 1000),
                  reason: spec.holdReason,
                },
              ]
            : []),
        ],
        checkInAt,
        startedAt:
          spec.status === 'Completed' ? new Date(now.getTime() - 12 * 60 * 1000) : undefined,
        endedAt: spec.status === 'Completed' ? new Date(now.getTime() - 3 * 60 * 1000) : undefined,
        waitingAccumulatedMs: spec.status === 'Completed' ? 5 * 60 * 1000 : 0,
        waitingSince:
          spec.status === 'Arrived' || spec.status === 'Waiting' ? checkInAt : undefined,
        needsReview: false,
      });
      visitsCreated += 1;

      if (spec.status === 'Completed') {
        await ClinicalNote.create({
          visitId: visit._id,
          patientId: patient._id,
          doctorId: doctorUser._id,
          diagnosis: 'Post-viral asthenia',
          sharedNotes: 'Hydration, multivitamins, and rest advised.',
          prescription: [
            {
              drug: 'Cap. B-Complex',
              dose: '1 capsule',
              frequency: 'Once daily',
              duration: '14 days',
            },
          ],
        });
      }
    }

    // Next appointments / follow-ups (overdue, due today, and upcoming)
    const seededAppointmentSpecs = [
      {
        patientIdx: 0,
        scheduledDateIST: addISTDays(todayKey, -3),
        reason: 'Allergic Rhinitis review',
        notes: 'Check nasal spray response',
        status: 'Scheduled' as const,
      },
      {
        patientIdx: 1,
        scheduledDateIST: addISTDays(todayKey, -1),
        reason: 'TSH lab report review',
        notes: 'Fasting thyroid panel due',
        status: 'Missed' as const,
      },
      {
        patientIdx: 3,
        scheduledDateIST: todayKey,
        reason: 'Migraine diary & prophylaxis follow-up',
        notes: 'Morning OPD review',
        status: 'Scheduled' as const,
      },
      {
        patientIdx: 6,
        scheduledDateIST: todayKey,
        reason: 'Ankle sprain dressing & mobility check',
        notes: '',
        status: 'Scheduled' as const,
      },
      {
        patientIdx: 4,
        scheduledDateIST: addISTDays(todayKey, 3),
        reason: 'BP monitoring & ECG review',
        notes: '',
        status: 'Scheduled' as const,
      },
      {
        patientIdx: 7,
        scheduledDateIST: addISTDays(todayKey, 7),
        reason: 'Contact dermatitis rash clearance check',
        notes: '',
        status: 'Scheduled' as const,
      },
      {
        patientIdx: 10,
        scheduledDateIST: addISTDays(todayKey, 10),
        reason: 'GERD therapy step-down review',
        notes: '',
        status: 'Scheduled' as const,
      },
    ];

    for (const apptSpec of seededAppointmentSpecs) {
      const targetPatient = createdPatients[apptSpec.patientIdx]!;
      const sourceEntry = pastVisits.find((pv) => pv.patient.id === targetPatient.id);
      await Appointment.create({
        patientId: targetPatient._id,
        doctorId: doctorUser._id,
        scheduledDateIST: apptSpec.scheduledDateIST,
        visitType: 'follow-up',
        reason: apptSpec.reason,
        notes: apptSpec.notes,
        status: apptSpec.status,
        sourceVisitId: sourceEntry?.visit._id,
        createdBy: doctorUser._id,
        updatedBy: doctorUser._id,
      });
    }

    // Invoices, Payments, and InstallmentPlans (including R3 ₹12,000 + overdue installment)
    const consultSvc = services.find((s) => s.name.includes('OPD')) ?? services[0];
    const ecgSvc = services.find((s) => s.name.includes('ECG'));

    const buildSnapshotForPatient = (patient: PatientDocument) => ({
      clinic: {
        name: settings.name,
        address: settings.address,
        phone: settings.phone,
        registrationNo: settings.registrationNo,
        gstin: settings.gstin,
        logoKey: settings.logoKey,
        stampKey: settings.stampKey,
      },
      doctor: {
        id: doctorUser._id,
        name: doctorUser.name,
        speciality: doctorUser.doctorProfile?.speciality,
        registrationNo: doctorUser.doctorProfile?.registrationNo,
        signatureKey: doctorUser.doctorProfile?.signatureKey,
        allowSignatureOnBills: Boolean(doctorUser.doctorProfile?.allowSignatureOnBills),
      },
      patient: {
        name: patient.name,
        uhid: patient.uhid,
        ageYears: patient.ageYears,
        gender: patient.gender,
        mobile: patient.mobile,
      },
    });

    const createFinalizedSeedInvoice = async (opts: {
      patient: PatientDocument;
      visitId?: Types.ObjectId;
      items: Array<{
        serviceId?: string;
        description: string;
        quantity: number;
        ratePaise: number;
        discountPaise?: number;
        taxPct?: number;
      }>;
      finalizedAt: Date;
      payments: Array<{
        amountPaise: number;
        mode: PaymentMode;
        paidAt: Date;
        reference?: string;
      }>;
    }) => {
      const totals = computeInvoiceTotals(opts.items);
      const seq = await nextSequence(`invoice:${fy}`);
      const invoiceNo = `${settings.invoicePrefix}/${fy}/${String(seq).padStart(4, '0')}`;
      const inv = await Invoice.create({
        kind: 'invoice',
        invoiceNo,
        financialYear: fy,
        patientId: opts.patient._id,
        visitId: opts.visitId,
        doctorId: doctorUser._id,
        items: totals.items,
        subtotalPaise: totals.subtotalPaise,
        invoiceDiscountPaise: 0,
        discountPaise: totals.discountPaise,
        taxPaise: totals.taxPaise,
        totalPaise: totals.totalPaise,
        status: 'finalized',
        finalizedAt: opts.finalizedAt,
        finalizedBy: receptionistUser._id,
        verificationToken: crypto.randomBytes(16).toString('base64url'),
        snapshot: buildSnapshotForPatient(opts.patient),
        createdBy: receptionistUser._id,
      });
      invoicesCreated += 1;

      for (const p of opts.payments) {
        const recSeq = await nextSequence(`receipt:${fy}`);
        const receiptNo = `${settings.receiptPrefix}/${fy}/${String(recSeq).padStart(4, '0')}`;
        await Payment.create({
          receiptNo,
          financialYear: fy,
          invoiceId: inv._id,
          patientId: opts.patient._id,
          amountPaise: p.amountPaise,
          mode: p.mode,
          reference: p.reference,
          receivedBy: receptionistUser._id,
          paidAt: p.paidAt,
          paidDateIST: getISTDateKey(p.paidAt),
        });
        paymentsCreated += 1;
      }

      return inv;
    };

    // 1-3: Fully paid finalized invoices (today + yesterday)
    await createFinalizedSeedInvoice({
      patient: createdPatients[0]!,
      visitId: pastVisits[0]?.visit._id,
      items: [
        {
          serviceId: consultSvc?.id,
          description: consultSvc?.name ?? 'OPD Consultation',
          quantity: 1,
          ratePaise: 50000,
        },
      ],
      finalizedAt: now,
      payments: [{ amountPaise: 50000, mode: 'upi', paidAt: now, reference: 'UPI-DEMO-001' }],
    });

    await createFinalizedSeedInvoice({
      patient: createdPatients[4]!,
      visitId: pastVisits[4]?.visit._id,
      items: [
        {
          serviceId: consultSvc?.id,
          description: consultSvc?.name ?? 'OPD Consultation',
          quantity: 1,
          ratePaise: 50000,
        },
        {
          serviceId: ecgSvc?.id,
          description: ecgSvc?.name ?? 'ECG (12-Lead)',
          quantity: 1,
          ratePaise: 35000,
        },
      ],
      finalizedAt: now,
      payments: [{ amountPaise: 85000, mode: 'card', paidAt: now, reference: 'POS-4821' }],
    });

    const yesterday = istDateKeyToDate(addISTDays(todayKey, -1));
    await createFinalizedSeedInvoice({
      patient: createdPatients[6]!,
      visitId: pastVisits[6]?.visit._id,
      items: [{ description: 'Wound Dressing & Follow-up', quantity: 1, ratePaise: 70000 }],
      finalizedAt: yesterday,
      payments: [{ amountPaise: 70000, mode: 'cash', paidAt: yesterday }],
    });

    // 4: ₹12,000 finalized invoice with ₹4,000 down payment + 4 x ₹2,000 monthly installments
    // Installment #1 (due -35d) Paid via ₹2,000 payment; Installment #2 (due -5d) Overdue!
    const emiStartDate = istDateKeyToDate(addISTDays(todayKey, -40));
    const emiInvoice = await createFinalizedSeedInvoice({
      patient: createdPatients[2]!,
      visitId: pastVisits[2]?.visit._id,
      items: [
        {
          description: 'Comprehensive Metabolic Care Package (4-Month)',
          quantity: 1,
          ratePaise: 1200000,
        },
      ],
      finalizedAt: emiStartDate,
      payments: [
        { amountPaise: 400000, mode: 'bank_transfer', paidAt: emiStartDate, reference: 'NEFT-901' },
        {
          amountPaise: 200000,
          mode: 'upi',
          paidAt: istDateKeyToDate(addISTDays(todayKey, -35)),
          reference: 'UPI-EMI-1',
        },
      ],
    });

    const emiDueDates = [
      addISTDays(todayKey, -35),
      addISTDays(todayKey, -5),
      addISTMonths(todayKey, 1),
      addISTMonths(todayKey, 2),
    ];
    await InstallmentPlan.create({
      invoiceId: emiInvoice._id,
      patientId: createdPatients[2]!._id,
      totalPaise: 1200000,
      downPaymentPaise: 400000,
      frequency: 'monthly',
      schedule: emiDueDates.map((dueDateIST, idx) => {
        const paidPaise = idx === 0 ? 200000 : 0;
        return {
          sequence: idx + 1,
          dueDate: istDateKeyToDate(dueDateIST),
          dueDateIST,
          amountPaise: 200000,
          paidPaise,
          status: computeInstallmentItemStatus(200000, paidPaise, dueDateIST, todayKey),
        };
      }),
      createdBy: receptionistUser._id,
    });
    installmentPlansCreated += 1;

    // 5: ₹6,000 invoice with future installment schedule (Pending)
    const futureInv = await createFinalizedSeedInvoice({
      patient: createdPatients[3]!,
      visitId: pastVisits[3]?.visit._id,
      items: [
        { description: 'Migraine Preventive Therapy (3-Month)', quantity: 1, ratePaise: 600000 },
      ],
      finalizedAt: now,
      payments: [{ amountPaise: 200000, mode: 'cash', paidAt: now }],
    });
    const fDue1 = addISTDays(todayKey, 15);
    const fDue2 = addISTDays(todayKey, 45);
    await InstallmentPlan.create({
      invoiceId: futureInv._id,
      patientId: createdPatients[3]!._id,
      totalPaise: 600000,
      downPaymentPaise: 200000,
      frequency: 'monthly',
      schedule: [fDue1, fDue2].map((dueDateIST, idx) => ({
        sequence: idx + 1,
        dueDate: istDateKeyToDate(dueDateIST),
        dueDateIST,
        amountPaise: 200000,
        paidPaise: 0,
        status: 'Pending',
      })),
      createdBy: receptionistUser._id,
    });
    installmentPlansCreated += 1;

    // 6: Partly paid finalized invoice (₹2,500 total, ₹1,000 paid)
    await createFinalizedSeedInvoice({
      patient: createdPatients[7]!,
      visitId: pastVisits[7]?.visit._id,
      items: [{ description: 'Dermatology Patch Test & Consult', quantity: 1, ratePaise: 250000 }],
      finalizedAt: now,
      payments: [{ amountPaise: 100000, mode: 'upi', paidAt: now, reference: 'UPI-PART-1' }],
    });

    // 7-8: Two draft invoices ready for reception demo
    const draft1Totals = computeInvoiceTotals([
      {
        serviceId: consultSvc?.id,
        description: consultSvc?.name ?? 'OPD Consultation',
        quantity: 1,
        ratePaise: 50000,
      },
    ]);
    await Invoice.create({
      kind: 'invoice',
      financialYear: fy,
      patientId: createdPatients[20]!._id,
      doctorId: doctorUser._id,
      items: draft1Totals.items,
      subtotalPaise: draft1Totals.subtotalPaise,
      invoiceDiscountPaise: 0,
      discountPaise: draft1Totals.discountPaise,
      taxPaise: draft1Totals.taxPaise,
      totalPaise: draft1Totals.totalPaise,
      status: 'draft',
      createdBy: receptionistUser._id,
    });
    invoicesCreated += 1;

    const draft2Totals = computeInvoiceTotals([
      { description: 'Nebulization + Follow-up', quantity: 1, ratePaise: 50000 },
    ]);
    await Invoice.create({
      kind: 'invoice',
      financialYear: fy,
      patientId: createdPatients[21]!._id,
      doctorId: doctorUser._id,
      items: draft2Totals.items,
      subtotalPaise: draft2Totals.subtotalPaise,
      invoiceDiscountPaise: 0,
      discountPaise: draft2Totals.discountPaise,
      taxPaise: draft2Totals.taxPaise,
      totalPaise: draft2Totals.totalPaise,
      status: 'draft',
      createdBy: receptionistUser._id,
    });
    invoicesCreated += 1;
  }

  // 3 Anonymized Showcase Cases (2 Published, 1 Pending approval)
  const existingShowcaseCount = await ShowcaseCase.countDocuments({});
  if (existingShowcaseCount === 0) {
    const beforePng1 = await createDemoSvgPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">
        <rect width="600" height="400" fill="#fef2f2"/>
        <circle cx="300" cy="200" r="95" fill="#fca5a5" opacity="0.7"/>
        <text x="300" y="345" font-family="sans-serif" font-size="22" font-weight="bold" fill="#991b1b" text-anchor="middle">ANONYMIZED BASELINE DIAGRAM</text>
      </svg>`,
    );
    const afterPng1 = await createDemoSvgPng(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">
        <rect width="600" height="400" fill="#ecfdf5"/>
        <circle cx="300" cy="200" r="95" fill="#6ee7b7" opacity="0.7"/>
        <text x="300" y="345" font-family="sans-serif" font-size="22" font-weight="bold" fill="#065f46" text-anchor="middle">ANONYMIZED WEEK 4 RECOVERY</text>
      </svg>`,
    );

    const savedBefore1 = await saveUploadedBuffer(beforePng1, 'image/png', {
      strictImageValidation: true,
      maxDimension: 1600,
    });
    const savedAfter1 = await saveUploadedBuffer(afterPng1, 'image/png', {
      strictImageValidation: true,
      maxDimension: 1600,
    });
    const savedBefore2 = await saveUploadedBuffer(beforePng1, 'image/png', {
      strictImageValidation: true,
      maxDimension: 1600,
    });
    const savedAfter2 = await saveUploadedBuffer(afterPng1, 'image/png', {
      strictImageValidation: true,
      maxDimension: 1600,
    });

    const now = new Date();
    const consentDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);

    await ShowcaseCase.create([
      {
        doctorId: doctorUser._id,
        title: 'Allergic Contact Dermatitis Resolution',
        tags: ['Dermatology', 'Allergy'],
        story: {
          problem: 'Persistent localized erythema and pruritic scaling over flexural skin.',
          treatment:
            'Allergen avoidance counseling, barrier repair emollients, and short topical course.',
          outcome: 'Complete clearance of erythema and itch by week 4 with restored skin barrier.',
        },
        durationText: '4 weeks',
        ageBand: '25-35',
        gender: 'female',
        identifiersRemoved: true,
        images: [
          {
            key: savedBefore1.storageKey,
            caption: 'Week 0 baseline',
            alt: 'Anonymized baseline diagram showing localized redness area',
            kind: 'before',
            mime: 'image/png',
            size: savedBefore1.size,
          },
          {
            key: savedAfter1.storageKey,
            caption: 'Week 4 follow-up',
            alt: 'Anonymized follow-up diagram showing cleared barrier recovery',
            kind: 'after',
            mime: 'image/png',
            size: savedAfter1.size,
          },
        ],
        consent: {
          obtained: true,
          date: consentDate,
          recordedBy: doctorUser.name,
          recordedById: doctorUser._id,
        },
        status: 'Published',
        submittedAt: consentDate,
        approvedBy: adminUser._id,
        approvedAt: now,
        publishedAt: now,
      },
      {
        doctorId: doctorUser._id,
        title: 'Post-Infectious Airway Rehabilitation',
        tags: ['Respiratory', 'Rehab'],
        story: {
          problem: 'Lingering post-viral bronchial hyperreactivity and nocturnal cough.',
          treatment:
            'Targeted nebulization protocol, spacer technique training, and breathing exercises.',
          outcome: 'Full restoration of exercise tolerance and undisturbed sleep in 6 weeks.',
        },
        durationText: '6 weeks',
        ageBand: '40-50',
        gender: 'male',
        identifiersRemoved: true,
        images: [
          {
            key: savedBefore2.storageKey,
            caption: 'Initial airway assessment',
            alt: 'Anonymized baseline respiratory recovery diagram',
            kind: 'before',
            mime: 'image/png',
            size: savedBefore2.size,
          },
          {
            key: savedAfter2.storageKey,
            caption: '6-week outcome',
            alt: 'Anonymized 6-week respiratory recovery diagram',
            kind: 'after',
            mime: 'image/png',
            size: savedAfter2.size,
          },
        ],
        consent: {
          obtained: true,
          date: consentDate,
          recordedBy: doctorUser.name,
          recordedById: doctorUser._id,
        },
        status: 'Published',
        submittedAt: consentDate,
        approvedBy: adminUser._id,
        approvedAt: now,
        publishedAt: now,
      },
      {
        doctorId: doctorUser._id,
        title: 'Chronic Tension Headache Preventive Care',
        tags: ['Neurology', 'Preventive'],
        story: {
          problem: 'Frequent bilateral tension headaches affecting workday productivity.',
          treatment:
            'Trigger diary, ergonomic posture correction, and structured preventive regimen.',
          outcome: 'Headache frequency reduced from 14 days/month to 2 mild episodes/month.',
        },
        durationText: '8 weeks',
        ageBand: '30-40',
        gender: 'female',
        identifiersRemoved: true,
        images: [],
        consent: {
          obtained: true,
          date: consentDate,
          recordedBy: doctorUser.name,
          recordedById: doctorUser._id,
        },
        status: 'Pending approval',
        submittedAt: now,
      },
    ]);
    showcaseCasesCreated = 3;
  }

  return {
    ...foundations,
    patientsCreated,
    visitsCreated,
    invoicesCreated,
    paymentsCreated,
    installmentPlansCreated,
    showcaseCasesCreated,
  };
}
