import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

/**
 * Resolve a path relative to the automation project root if not already absolute.
 * @param {string} targetPath
 * @returns {string}
 */
export function resolveProjectPath(targetPath) {
  return path.isAbsolute(targetPath)
    ? targetPath
    : path.resolve(PROJECT_ROOT, targetPath);
}

/**
 * Extract numeric years from strings like "5+ years", "3 years", "Hands-on experience".
 * @param {string | number | null | undefined} value
 * @returns {number | null}
 */
export function parseYearsFromText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value) return null;
  const str = String(value).trim().toLowerCase();
  const match = str.match(/(\d+(?:\.\d+)?)/);
  if (match) return Number(match[1]);
  if (str.includes('hands-on') || str === 'yes') return 2;
  return null;
}

const SKILL_ALIAS_GROUPS = [
  ['html', 'html5'],
  ['css', 'css3'],
  ['javascript', 'js', 'es6', 'es6+'],
  ['typescript', 'ts'],
  ['react', 'reactjs', 'react.js'],
  ['next', 'nextjs', 'next.js'],
  ['node', 'nodejs', 'node.js'],
  ['express', 'expressjs', 'express.js'],
  ['rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'rest api development', 'rest'],
  ['api integration', 'apis'],
  ['redux toolkit', 'redux'],
  ['react query', 'tanstack query'],
  ['react router'],
  ['react hooks', 'hooks'],
  ['react context api', 'context api', 'react context'],
  ['responsive web design', 'responsive design', 'rwd'],
  ['mongodb', 'mongo'],
  ['mongodb aggregation', 'aggregation'],
  ['postgresql', 'postgres', 'sql'],
  ['graphql'],
  ['aws', 'aws ec2', 'ec2', 'aws s3', 's3', 'aws lambda', 'lambda', 'aws api gateway', 'api gateway'],
  ['azure', 'microsoft azure', 'azure blob', 'azure blob storage'],
  ['ci/cd', 'cicd', 'ci cd', 'github actions'],
  ['socket.io', 'socketio', 'websockets', 'websocket'],
  ['tailwind', 'tailwind css', 'tailwindcss'],
  ['material-ui', 'material ui', 'mui'],
  ['oauth', 'oauth2', 'oauth 2.0'],
  ['jwt', 'json web token'],
  ['jest', 'unit testing', 'react testing library'],
  ['git', 'github'],
  ['docker'],
  ['kubernetes', 'k8s'],
  ['bootstrap'],
  ['vite'],
  ['mongoose'],
  ['postman'],
  ['swagger', 'openapi'],
  ['redis', 'redis caching'],
  ['kafka'],
  ['databricks'],
  ['microservices', 'microservice'],
  ['production support'],
  ['application deployment', 'deployment'],
  ['push notifications'],
  ['frontend development', 'front-end development', 'front end development'],
  ['full stack development', 'fullstack development', 'full-stack development', 'full stack', 'fullstack'],
  ['backend development', 'back-end development', 'back end development'],
  ['web development', 'software development'],
  ['mern', 'mern stack'],
];

const SKILL_ALIAS_LOOKUP = new Map();
for (const group of SKILL_ALIAS_GROUPS) {
  for (const member of group) {
    SKILL_ALIAS_LOOKUP.set(member, group);
  }
}

/**
 * Build a comprehensive skill-to-years map from Naukri job-application.json and config.json overrides.
 * @param {object} rawProfile
 * @param {object} overrides
 * @param {number} defaultYears
 * @returns {Record<string, number>}
 */
export function buildSkillYearsMap(rawProfile, overrides = {}, defaultYears = 5) {
  const map = {};
  const setSkill = (name, years) => {
    const norm = String(name).trim().toLowerCase();
    if (!norm || !Number.isFinite(years)) return;
    map[norm] = years;
    const group = SKILL_ALIAS_LOOKUP.get(norm) ?? [];
    for (const alias of group) {
      map[alias] = years;
    }
  };

  const categoryDefaults = {
    programming_languages: defaultYears,
    frontend: defaultYears,
    backend: 3,
    databases_and_caching: 3,
    cloud_and_devops: 2,
    real_time_and_notifications: 2,
    testing_and_documentation: 3,
    tools_and_other_skills: defaultYears,
  };

  // 1. Seed every skill listed in technical_skills from Naukri job-application.json
  const techSkills = rawProfile.technical_skills ?? {};
  for (const [category, list] of Object.entries(techSkills)) {
    if (!Array.isArray(list)) continue;
    const yrs = categoryDefaults[category] ?? 3;
    for (const skill of list) {
      setSkill(skill, yrs);
    }
  }

  // 2. Seed primary specializations (e.g. Frontend Development, Full Stack Development, REST API Development)
  const specializations = rawProfile.professional_experience?.primary_specialization ?? [];
  for (const spec of specializations) {
    const lower = String(spec).toLowerCase();
    const yrs = lower.includes('rest') || lower.includes('backend') ? 3 : defaultYears;
    setSkill(spec, yrs);
  }

  // Extra resume skills commonly asked by Naukri bots
  for (const extra of ['Tailwind CSS', 'SCSS', 'SASS', 'Material-UI', 'Webpack', 'Babel', 'Kubernetes', 'Databricks', 'Microservices']) {
    const yrs = extra === 'Kubernetes' || extra === 'Databricks' || extra === 'Microservices' ? 2 : defaultYears;
    setSkill(extra, yrs);
  }

  // 3. Apply common_naukri_screening_answers experience_in_*
  const commonAnswers = rawProfile.common_naukri_screening_answers ?? {};
  for (const [key, val] of Object.entries(commonAnswers)) {
    const match = key.match(/^(?:relevant_)?experience_in_(.+)$/i);
    if (!match) continue;
    const rawSkill = match[1].replace(/_/g, ' ');
    const yrs = parseYearsFromText(val);
    if (yrs !== null) {
      setSkill(rawSkill, yrs);
    }
  }

  // 4. Apply professional_experience.relevant_experience (higher priority than generic answers)
  const relevantExp = rawProfile.professional_experience?.relevant_experience ?? {};
  for (const [skill, val] of Object.entries(relevantExp)) {
    const yrs = parseYearsFromText(val);
    if (yrs !== null) {
      setSkill(skill, yrs);
    }
  }

  // 5. Apply explicit config.json overrides last (highest priority)
  for (const [skill, yrs] of Object.entries(overrides.skill_years ?? {})) {
    if (Number.isFinite(Number(yrs))) {
      setSkill(skill, Number(yrs));
    }
  }

  return map;
}
/**
 * Load key=value pairs from a .env file into process.env without overwriting existing variables.
 * @param {string} envPath
 */
export function loadEnvFile(envPath = path.join(PROJECT_ROOT, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

/**
 * Load JSON from disk with contextual error reporting.
 * @param {string} filePath
 * @returns {any}
 */
function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Load automation config and merge it with the Naukri profile JSON.
 * @param {string} [configPath]
 * @returns {{ config: object, profile: object }}
 */
export function loadAutomationContext(configPath = path.join(PROJECT_ROOT, 'config.json')) {
  const envPath = path.join(PROJECT_ROOT, '.env');
  loadEnvFile(envPath);

  const resolvedConfigPath = resolveProjectPath(configPath);
  const rawConfig = readJsonFile(resolvedConfigPath);

  let profilePath = resolveProjectPath(rawConfig.profilePath);
  if (!fs.existsSync(profilePath)) {
    const fallbackLocal = resolveProjectPath('./Naukri job-application.json');
    const fallbackResume = resolveProjectPath('../Resume/Naukri job-application.json');
    if (fs.existsSync(fallbackLocal)) profilePath = fallbackLocal;
    else if (fs.existsSync(fallbackResume)) profilePath = fallbackResume;
  }
  const resumePath = resolveProjectPath(rawConfig.resumePath);

  if (!fs.existsSync(profilePath)) {
    throw new Error(`Profile JSON not found at: ${profilePath}`);
  }
  if (!fs.existsSync(resumePath)) {
    throw new Error(`Resume PDF not found at: ${resumePath}`);
  }

  const rawProfile = readJsonFile(profilePath);
  const overrides = rawConfig.profileOverrides ?? {};
  const customQaRaw = rawConfig.screeningAnswers?.custom_qa ?? {};
  const customQa = {};
  for (const [q, a] of Object.entries(customQaRaw)) {
    const normQ = String(q).trim().toLowerCase().replace(/\s+/g, ' ').replace(/[?:.!]+$/, '');
    if (normQ && a !== null && a !== undefined) {
      customQa[normQ] = String(a);
    }
  }

  const config = {
    ...rawConfig,
    profilePath,
    resumePath,
    userDataDir: resolveProjectPath(rawConfig.userDataDir ?? './.chrome-profile'),
    appliedLogPath: resolveProjectPath(rawConfig.appliedLogPath ?? './data/applied-jobs.json'),
    appliedCsvPath: resolveProjectPath(rawConfig.appliedCsvPath ?? './data/applied-jobs.csv'),
    learnedAnswersPath: resolveProjectPath(rawConfig.learnedAnswersPath ?? './data/learned-answers.json'),
    maxApplicationsPerRun: Number(rawConfig.maxApplicationsPerRun ?? 15),
    maxPagesPerQuery: Number(rawConfig.maxPagesPerQuery ?? 2),
    minDelayMs: Number(rawConfig.minDelayMs ?? 3000),
    maxDelayMs: Number(rawConfig.maxDelayMs ?? 6500),
    experienceYears: Number(rawConfig.experienceYears ?? 5),
    freshnessDays: Number(rawConfig.freshnessDays ?? 7),
    skipExternalApply: rawConfig.skipExternalApply !== false,
    pauseOnUnknownQuestion: rawConfig.pauseOnUnknownQuestion === true,
    defaultUnknownSkillYears: rawConfig.defaultUnknownSkillYears !== undefined && rawConfig.defaultUnknownSkillYears !== null
      ? Number(rawConfig.defaultUnknownSkillYears)
      : null,
    requiredAnyKeywords: (rawConfig.requiredAnyKeywords ?? []).map((s) => s.toLowerCase()),
    excludeTitleKeywords: (rawConfig.excludeTitleKeywords ?? []).map((s) => s.toLowerCase()),
    telegram: {
      enabled: rawConfig.telegram?.enabled !== false,
      botToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
      chatId: (process.env.TELEGRAM_CHAT_ID ?? '').trim(),
      envPath,
      notifyOnApplied: rawConfig.telegram?.notifyOnApplied !== false,
      notifyOnExternal: rawConfig.telegram?.notifyOnExternal !== false,
      notifyOnDryRun: rawConfig.telegram?.notifyOnDryRun !== false,
      notifyOnSummary: rawConfig.telegram?.notifyOnSummary !== false,
    },
  };

  const profile = {
    ...rawProfile,
    resolved: {
      fullName: rawProfile.personal_details?.full_name ?? 'Deepika',
      totalExperienceYears: config.experienceYears,
      currentLocation: overrides.current_location
        ?? rawProfile.common_naukri_screening_answers?.current_location
        ?? rawProfile.personal_details?.current_location
        ?? 'Noida',
      preferredLocation: overrides.preferred_location
        ?? rawProfile.relocation_and_location_preferences?.preferred_region
        ?? rawProfile.common_naukri_screening_answers?.preferred_location
        ?? 'Delhi NCR',
      preferredLocationsList: (rawProfile.relocation_and_location_preferences?.preferred_locations ?? [])
        .slice()
        .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
        .map((item) => item.city),
      currentCtcLpa: Number(
        overrides.current_ctc_lpa
        ?? parseYearsFromText(rawProfile.salary_details?.current_ctc)
        ?? 13,
      ),
      expectedCtcLpa: Number(
        overrides.expected_ctc_lpa
        ?? parseYearsFromText(rawProfile.salary_details?.expected_ctc)
        ?? 20,
      ),
      expectedCtcRange: overrides.expected_ctc_range
        ?? rawProfile.salary_details?.expected_ctc
        ?? '18-25 LPA',
      noticePeriodDays: Number(
        overrides.notice_period_days
        ?? rawProfile.notice_period_and_joining?.notice_period_days
        ?? 0,
      ),
      noticePeriodLabel: overrides.notice_period
        ?? rawProfile.notice_period_and_joining?.notice_period
        ?? 'Immediate',
      graduationYear: Number(
        overrides.graduation_year
        ?? rawProfile.additional_screening_questions?.graduation_year
        ?? 2022,
      ),
      highestQualification: overrides.highest_qualification
        ?? rawProfile.additional_screening_questions?.highest_qualification
        ?? 'Bachelor of Computer Application (BCA)',
      reasonForJobChange: overrides.reason_for_job_change
        ?? rawProfile.additional_screening_questions?.reason_for_job_change
        ?? '',
      whyShouldWeHireYou: overrides.why_should_we_hire_you
        ?? rawProfile.additional_screening_questions?.why_should_we_hire_you
        ?? '',
      currentCompany: overrides.current_company
        ?? rawProfile.additional_screening_questions?.current_company
        ?? null,
      lastCompany: overrides.last_company ?? 'NeoSoft Technology',
      currentDesignation: overrides.current_designation ?? 'Senior Software Engineer',
      currentlyEmployed: overrides.currently_employed
        ?? (rawProfile.additional_screening_questions?.current_employment_status !== null
          && rawProfile.additional_screening_questions?.current_employment_status !== undefined),
      preferredWorkModes: rawProfile.job_preferences?.preferred_work_modes ?? ['On-site', 'Hybrid', 'Remote'],
      employmentType: rawProfile.job_preferences?.preferred_employment_type
        ?? rawProfile.personal_details?.employment_type
        ?? 'Full-time',
      industryExperience: rawProfile.professional_experience?.industry_experience ?? [],
      interviewAvailability: rawProfile.interview_availability ?? {},
      relocationPreferences: rawProfile.relocation_and_location_preferences ?? {},
      jobPreferences: rawProfile.job_preferences ?? {},
      additionalQuestions: rawProfile.additional_screening_questions ?? {},
      salaryDetails: rawProfile.salary_details ?? {},
      commonScreeningAnswers: rawProfile.common_naukri_screening_answers ?? {},
      defaultUnknownSkillYears: rawConfig.defaultUnknownSkillYears !== undefined && rawConfig.defaultUnknownSkillYears !== null
        ? Number(rawConfig.defaultUnknownSkillYears)
        : null,
      customQa,
      skillYears: buildSkillYearsMap(rawProfile, overrides, config.experienceYears),
    },
  };

  return { config, profile };
}
