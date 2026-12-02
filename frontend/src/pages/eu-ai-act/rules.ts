/* The EU AI Act (Regulation (EU) 2024/1689) as fixed rules: which risk tier a use case falls in, and what that asks of
   the provider or the deployer. Code decides, never a model, so the same answers always give the same result. This is a
   guide to the questions to ask, not legal advice. */

export type Role = 'provider' | 'deployer';
export type Tier = 'prohibited' | 'high' | 'limited' | 'minimal';

export interface Question {
  id: string;
  text: string;
  article: string;
}

export interface Group {
  id: 'prohibited' | 'annex3' | 'exception' | 'product' | 'transparency' | 'gpai';
  title: string;
  help: string;
  questions: Question[];
}

export const GROUPS: Group[] = [
  {
    id: 'prohibited',
    title: 'Practices that are banned',
    help: 'Article 5. If any of these is true, the system may not be placed on the EU market or used.',
    questions: [
      {
        id: 'manipulation',
        text: 'Uses subliminal, manipulative or deceptive techniques that distort behaviour and cause significant harm',
        article: 'Art. 5(1)(a)',
      },
      {
        id: 'exploit_vulnerable',
        text: "Exploits people's age, disability or social or economic situation to distort their behaviour and cause harm",
        article: 'Art. 5(1)(b)',
      },
      {
        id: 'social_scoring',
        text: 'Scores people on their social behaviour or personal traits, leading to unfavourable treatment (social scoring)',
        article: 'Art. 5(1)(c)',
      },
      {
        id: 'crime_prediction',
        text: 'Predicts that a person will commit a crime from profiling or personality traits alone',
        article: 'Art. 5(1)(d)',
      },
      {
        id: 'face_scraping',
        text: 'Builds facial recognition databases by untargeted scraping of images from the internet or CCTV',
        article: 'Art. 5(1)(e)',
      },
      {
        id: 'emotion_work_school',
        text: 'Infers the emotions of people at work or in education (other than for medical or safety reasons)',
        article: 'Art. 5(1)(f)',
      },
      {
        id: 'biometric_sensitive',
        text: 'Uses biometric data to infer race, political opinions, trade union membership, religion, sex life or sexual orientation',
        article: 'Art. 5(1)(g)',
      },
      {
        id: 'realtime_rbi',
        text: 'Identifies people remotely in real time in public spaces for law enforcement',
        article: 'Art. 5(1)(h)',
      },
    ],
  },
  {
    id: 'annex3',
    title: 'High-risk areas',
    help: 'Annex III. A system used for one of these is high-risk, unless the exception below applies.',
    questions: [
      {
        id: 'biometrics',
        text: 'Remote biometric identification, biometric categorisation, or emotion recognition (where allowed)',
        article: 'Annex III(1)',
      },
      {
        id: 'critical_infra',
        text: 'A safety component in running critical infrastructure: traffic, water, gas, heating, electricity, digital infrastructure',
        article: 'Annex III(2)',
      },
      {
        id: 'education',
        text: 'Education: admission, assessing learning outcomes, the level of education, or spotting cheating in tests',
        article: 'Annex III(3)',
      },
      {
        id: 'employment',
        text: 'Work: recruiting or screening candidates, promotion or dismissal, allocating tasks, or monitoring performance',
        article: 'Annex III(4)',
      },
      {
        id: 'essential_services',
        text: 'Essential services: public benefits, credit scoring, life or health insurance pricing, or emergency call priority',
        article: 'Annex III(5)',
      },
      {
        id: 'law_enforcement',
        text: 'Law enforcement: assessing evidence, risk of offending or of becoming a victim, profiling in investigations',
        article: 'Annex III(6)',
      },
      {
        id: 'migration',
        text: 'Migration, asylum or border control: risk assessment or examining applications',
        article: 'Annex III(7)',
      },
      {
        id: 'justice',
        text: 'Justice or democracy: helping courts apply the law to facts, or influencing elections or voting',
        article: 'Annex III(8)',
      },
    ],
  },
  {
    id: 'exception',
    title: 'The exception for high-risk areas',
    help: 'Article 6(3). Only matters if a high-risk area above is ticked.',
    questions: [
      {
        id: 'narrow_task',
        text: 'It only does a narrow procedural or preparatory task, or improves work a person already finished, and does not replace their judgement',
        article: 'Art. 6(3)',
      },
      {
        id: 'profiling',
        text: 'It profiles people: it evaluates aspects of their life, such as work, money, health, preferences or behaviour',
        article: 'Art. 6(3)',
      },
    ],
  },
  {
    id: 'product',
    title: 'Products',
    help: 'Article 6(1) and Annex I.',
    questions: [
      {
        id: 'product_safety',
        text: 'It is a safety component of, or is itself, a product under EU safety law needing third-party assessment (machinery, toys, medical devices, lifts, vehicles, radio equipment…)',
        article: 'Art. 6(1), Annex I',
      },
    ],
  },
  {
    id: 'transparency',
    title: 'Telling people',
    help: 'Article 50. These apply on top of any tier.',
    questions: [
      { id: 'interacts', text: 'It talks to people directly: a chatbot or a voice assistant', article: 'Art. 50(1)' },
      { id: 'synthetic', text: 'It generates or edits images, audio, video or text', article: 'Art. 50(2)' },
      {
        id: 'emotion_or_categorisation',
        text: 'It recognises emotions or categorises people from biometric data (where allowed)',
        article: 'Art. 50(3)',
      },
      {
        id: 'deepfake',
        text: 'It produces deepfakes: realistic images, audio or video of real people, places or events',
        article: 'Art. 50(4)',
      },
      {
        id: 'public_text',
        text: 'It writes text published to inform the public on matters of public interest',
        article: 'Art. 50(4)',
      },
    ],
  },
  {
    id: 'gpai',
    title: 'General-purpose models',
    help: 'Chapter V. For whoever trains and offers the model itself, not for those who only use one.',
    questions: [
      {
        id: 'gpai_provider',
        text: 'You place a general-purpose AI model on the market (you trained it and offer it to others)',
        article: 'Art. 53',
      },
      {
        id: 'gpai_systemic',
        text: 'That model has systemic risk: trained with more than 10²⁵ floating-point operations, or designated by the Commission',
        article: 'Art. 51, 55',
      },
    ],
  },
];

export interface Duty {
  title: string;
  detail: string;
  article: string;
}

export interface Assessment {
  tier: Tier;
  reasons: string[];
  duties: Duty[];
  transparency: Duty[];
  gpai: Duty[];
  applies_from: string;
}

const PROHIBITED = GROUPS[0].questions.map((q) => q.id);
const ANNEX3 = GROUPS[1].questions.map((q) => q.id);

const ALWAYS: Duty = {
  title: 'AI literacy',
  detail: 'Make sure the staff who build or use the system understand it well enough for their role.',
  article: 'Art. 4',
};

const HIGH_PROVIDER: Duty[] = [
  {
    title: 'Risk management system',
    detail: 'Identify, assess and reduce the risks, for the whole life of the system.',
    article: 'Art. 9',
  },
  {
    title: 'Data governance',
    detail: 'Training, validation and test data that are relevant, representative and checked for bias.',
    article: 'Art. 10',
  },
  {
    title: 'Technical documentation',
    detail: 'Written before it is placed on the market, and kept up to date.',
    article: 'Art. 11, Annex IV',
  },
  {
    title: 'Automatic logs',
    detail: 'Record events over its lifetime, so what it did can be traced.',
    article: 'Art. 12',
  },
  {
    title: 'Instructions for deployers',
    detail: 'Clear information on what it is for, how well it works and its limits.',
    article: 'Art. 13',
  },
  {
    title: 'Human oversight',
    detail: 'Designed so people can understand, monitor, override and stop it.',
    article: 'Art. 14',
  },
  {
    title: 'Accuracy, robustness and cybersecurity',
    detail: 'An appropriate level, declared, and kept throughout its life.',
    article: 'Art. 15',
  },
  {
    title: 'Quality management system',
    detail: 'Written policies and procedures covering how it is built and maintained.',
    article: 'Art. 17',
  },
  {
    title: 'Conformity assessment and CE marking',
    detail: 'Assessed before it goes on the market, with an EU declaration of conformity.',
    article: 'Art. 43, 47, 48',
  },
  {
    title: 'Registration',
    detail: 'Registered in the EU database before it is placed on the market.',
    article: 'Art. 49',
  },
  {
    title: 'Post-market monitoring and incidents',
    detail: 'Monitor it in use, and report serious incidents to the authorities.',
    article: 'Art. 72, 73',
  },
];

const HIGH_DEPLOYER: Duty[] = [
  { title: 'Use it as instructed', detail: "Follow the provider's instructions for use.", article: 'Art. 26(1)' },
  {
    title: 'Human oversight',
    detail: 'Give oversight to people with the competence, training and authority for it.',
    article: 'Art. 26(2)',
  },
  {
    title: 'Input data',
    detail: 'Where you control the input data, make sure it is relevant and representative.',
    article: 'Art. 26(4)',
  },
  {
    title: 'Monitor and keep logs',
    detail: 'Monitor it in use and keep its logs for at least six months.',
    article: 'Art. 26(5), 26(6)',
  },
  {
    title: 'Tell workers',
    detail: "Inform workers' representatives and the workers affected before using it at work.",
    article: 'Art. 26(7)',
  },
  {
    title: 'Tell people affected',
    detail: 'Tell people when it is used to make or help make decisions about them.',
    article: 'Art. 26(11)',
  },
  {
    title: 'Fundamental rights impact assessment',
    detail: 'Required for public bodies, and for credit scoring and life or health insurance pricing.',
    article: 'Art. 27',
  },
  {
    title: 'Right to an explanation',
    detail: 'People affected by a decision based on it can ask for a clear explanation.',
    article: 'Art. 86',
  },
];

const TRANSPARENCY: Record<string, Duty> = {
  interacts: {
    title: 'Say it is an AI',
    detail: 'Design it so people are told they are dealing with an AI, unless that is obvious.',
    article: 'Art. 50(1) (provider)',
  },
  synthetic: {
    title: 'Mark what it makes',
    detail: 'Mark outputs in a machine-readable way as artificially generated or manipulated.',
    article: 'Art. 50(2) (provider)',
  },
  emotion_or_categorisation: {
    title: 'Tell the people exposed',
    detail: 'Inform the people it is used on, and handle their data under the GDPR.',
    article: 'Art. 50(3) (deployer)',
  },
  deepfake: {
    title: 'Disclose deepfakes',
    detail: 'Disclose that the content was artificially generated or manipulated.',
    article: 'Art. 50(4) (deployer)',
  },
  public_text: {
    title: 'Disclose AI-written public text',
    detail: 'Disclose it, unless a person reviewed it and takes editorial responsibility.',
    article: 'Art. 50(4) (deployer)',
  },
};

const GPAI: Duty[] = [
  {
    title: 'Technical documentation',
    detail: 'Document the model, its training and testing, for the AI Office.',
    article: 'Art. 53(1)(a)',
  },
  {
    title: 'Information for those building on it',
    detail: 'Give downstream providers what they need to meet their own duties.',
    article: 'Art. 53(1)(b)',
  },
  {
    title: 'Copyright policy',
    detail: 'A policy to comply with EU copyright law, including opt-outs from text and data mining.',
    article: 'Art. 53(1)(c)',
  },
  {
    title: 'Training content summary',
    detail: 'Publish a sufficiently detailed summary of the content used for training.',
    article: 'Art. 53(1)(d)',
  },
];

const GPAI_SYSTEMIC: Duty[] = [
  {
    title: 'Model evaluations',
    detail: 'Evaluate the model, including adversarial testing.',
    article: 'Art. 55(1)(a)',
  },
  {
    title: 'Systemic risks',
    detail: 'Assess and reduce possible systemic risks at EU level.',
    article: 'Art. 55(1)(b)',
  },
  {
    title: 'Serious incidents',
    detail: 'Track and report serious incidents to the AI Office.',
    article: 'Art. 55(1)(c)',
  },
  { title: 'Cybersecurity', detail: 'Protect the model and its physical infrastructure.', article: 'Art. 55(1)(d)' },
];

/** When each part applies, under the Regulation as adopted. The Commission proposed in November 2025 to move the
 * high-risk dates later; check the current text before relying on a date. */
export const DATES: { from: string; what: string }[] = [
  { from: '2 February 2025', what: 'Banned practices, and AI literacy' },
  { from: '2 August 2025', what: 'General-purpose AI models' },
  { from: '2 August 2026', what: 'High-risk systems in Annex III, and the transparency duties' },
  { from: '2 August 2027', what: 'High-risk systems that are products, or parts of products, under Annex I' },
];

const labelOf = (id: string) => GROUPS.flatMap((g) => g.questions).find((q) => q.id === id)?.text ?? id;

/** The tier, the reasons for it, and the duties that follow for this role. */
export function assess(answers: Record<string, boolean>, role: Role): Assessment {
  const yes = (id: string) => !!answers[id];
  const transparency = Object.keys(TRANSPARENCY)
    .filter(yes)
    .map((id) => TRANSPARENCY[id]);
  const gpai = yes('gpai_provider') ? [...GPAI, ...(yes('gpai_systemic') ? GPAI_SYSTEMIC : [])] : [];

  const banned = PROHIBITED.filter(yes);
  if (banned.length) {
    return {
      tier: 'prohibited',
      reasons: banned.map(labelOf),
      duties: [
        {
          title: 'Do not place it on the market or use it',
          detail: 'A banned practice cannot be made compliant.',
          article: 'Art. 5',
        },
      ],
      transparency: [],
      gpai,
      applies_from: '2 February 2025',
    };
  }
  const areas = ANNEX3.filter(yes);
  const excepted = areas.length > 0 && yes('narrow_task') && !yes('profiling');
  const reasons: string[] = [];
  let tier: Tier = 'minimal';
  let applies = '';
  if (areas.length && !excepted) {
    tier = 'high';
    reasons.push(...areas.map(labelOf));
    if (yes('profiling') && yes('narrow_task'))
      reasons.push('It profiles people, so the narrow-task exception does not apply.');
    applies = '2 August 2026';
  }
  if (yes('product_safety')) {
    tier = 'high';
    reasons.push(labelOf('product_safety'));
    applies = applies || '2 August 2027'; // the Annex III duties, when they also apply, start earlier
  }
  const duties: Duty[] = [ALWAYS];
  if (tier === 'high') {
    duties.push(...(role === 'provider' ? HIGH_PROVIDER : HIGH_DEPLOYER));
  } else {
    if (excepted) {
      reasons.push('A high-risk area, but only a narrow task with no profiling: not high-risk under Article 6(3).');
      if (role === 'provider')
        duties.push({
          title: 'Record why it is not high-risk',
          detail: 'Document the assessment before placing it on the market, and register the system.',
          article: 'Art. 6(4), 49(2)',
        });
    }
    if (transparency.length) {
      tier = 'limited';
      reasons.push('It must tell people about the AI involved.');
    } else if (!excepted) {
      reasons.push('None of the banned practices, high-risk areas or transparency cases apply.');
    }
    applies = transparency.length ? '2 August 2026' : '2 February 2025';
  }
  return { tier, reasons, duties, transparency, gpai, applies_from: applies };
}

/** Worked examples to start from. */
export const EXAMPLES: { name: string; role: Role; answers: string[] }[] = [
  { name: 'Screening job applications', role: 'deployer', answers: ['employment', 'profiling'] },
  { name: 'Customer service chatbot', role: 'deployer', answers: ['interacts'] },
  { name: 'Credit scoring', role: 'provider', answers: ['essential_services', 'profiling'] },
  { name: 'Marketing image generator', role: 'provider', answers: ['synthetic'] },
  { name: 'Internal document search', role: 'deployer', answers: [] },
  { name: 'Emotion tracking of staff', role: 'deployer', answers: ['emotion_work_school'] },
];

export const TIER_LABEL: Record<Tier, string> = {
  prohibited: 'Prohibited',
  high: 'High-risk',
  limited: 'Limited risk: transparency duties',
  minimal: 'Minimal risk',
};
