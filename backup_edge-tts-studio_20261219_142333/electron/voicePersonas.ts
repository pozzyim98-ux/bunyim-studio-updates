import type { ClonedVoiceProfile } from './types';

export interface HumanVoicePersona {
  id: string; // e.g. 'persona:male-hero-deep'
  label: string;
  gender: 'Male' | 'Female';
  baseEdgeVoice: 'km-KH-PisethNeural' | 'km-KH-SreymomNeural';
  pitchOffsetHz: number;
  formantShift: number;
  warmthDb: number;
  presenceDb: number;
  rateOffset: number;
}

export const HUMAN_VOICE_PERSONAS: HumanVoicePersona[] = [
  {
    id: 'persona:male-hero-deep',
    label: 'បុរស សំឡេងធំកក់ក្តៅ (Hero Deep)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: -16,
    formantShift: 0.91,
    warmthDb: 3.8,
    presenceDb: 1.5,
    rateOffset: -2,
  },
  {
    id: 'persona:male-young-lead',
    label: 'បុរស ក្មេងសង្ហា (Young Lead)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: 10,
    formantShift: 1.05,
    warmthDb: -0.8,
    presenceDb: 2.5,
    rateOffset: 4,
  },
  {
    id: 'persona:male-elder-boss',
    label: 'បុរស ចាស់ទុំ/មេដឹកនាំ (Elder Boss)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: -26,
    formantShift: 0.87,
    warmthDb: 4.5,
    presenceDb: -1.5,
    rateOffset: -6,
  },
  {
    id: 'persona:male-funny-fast',
    label: 'បុរស កំប្លែង/រហ័សរហួន (Comic)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: 18,
    formantShift: 1.08,
    warmthDb: -1.5,
    presenceDb: 3.2,
    rateOffset: 10,
  },
  {
    id: 'persona:male-narrator',
    label: 'អ្នកនិទានរឿងភាពយន្ត (Narrator)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: -10,
    formantShift: 0.94,
    warmthDb: 3.2,
    presenceDb: 2.8,
    rateOffset: -4,
  },
  {
    id: 'persona:female-warm-romance',
    label: 'នារី ទន់ភ្លន់រ៉ូមែនទិក (Warm Lead)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: -10,
    formantShift: 0.96,
    warmthDb: 3.0,
    presenceDb: 1.2,
    rateOffset: -2,
  },
  {
    id: 'persona:female-young-cute',
    label: 'នារី ក្មេងស្រស់ស្រាយ (Young Cute)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: 18,
    formantShift: 1.08,
    warmthDb: -1.2,
    presenceDb: 3.0,
    rateOffset: 6,
  },
  {
    id: 'persona:female-strong-queen',
    label: 'នារី ម៉ឺងម៉ាត់/ម្ចាស់ក្សត្រី (Empress)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: -20,
    formantShift: 0.91,
    warmthDb: 3.5,
    presenceDb: 2.2,
    rateOffset: -3,
  },
  {
    id: 'persona:female-suspense',
    label: 'នារី អាថ៌កំបាំង/ទុក្ខព្រួយ (Drama)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: -6,
    formantShift: 0.98,
    warmthDb: 2.5,
    presenceDb: -2.0,
    rateOffset: -6,
  },
  {
    id: 'persona:male-villain-dark',
    label: 'តួអាក្រក់ ប្រុស (Villain Dark)',
    gender: 'Male',
    baseEdgeVoice: 'km-KH-PisethNeural',
    pitchOffsetHz: -24,
    formantShift: 0.86,
    warmthDb: 4.8,
    presenceDb: 3.4,
    rateOffset: -4,
  },
  {
    id: 'persona:female-villain-sharp',
    label: 'តួអាក្រក់ ស្រី (Villain Sharp)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: -14,
    formantShift: 0.90,
    warmthDb: 1.5,
    presenceDb: 4.0,
    rateOffset: 3,
  },
  {
    id: 'persona:child-bright',
    label: 'កុមារ / សំឡេងក្មេង (Child)',
    gender: 'Female',
    baseEdgeVoice: 'km-KH-SreymomNeural',
    pitchOffsetHz: 30,
    formantShift: 1.14,
    warmthDb: -2.0,
    presenceDb: 3.5,
    rateOffset: 8,
  },
];

export function resolvePersonaProfile(
  voiceOrId: string
): ClonedVoiceProfile | undefined {
  const found = HUMAN_VOICE_PERSONAS.find((p) => p.id === voiceOrId);
  if (!found) return undefined;
  return {
    id: found.id,
    name: found.label,
    gender: found.gender,
    baseEdgeVoice: found.baseEdgeVoice,
    pitchHz: found.gender === 'Male' ? 135 : 225,
    pitchOffsetHz: found.pitchOffsetHz,
    formantShift: found.formantShift,
    warmthDb: found.warmthDb,
    presenceDb: found.presenceDb,
    rateOffset: found.rateOffset,
    humanize: true,
    refAudioPath: '',
    sourceLabel: 'Built-in Human Persona',
    createdAt: '',
  };
}
