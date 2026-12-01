/**
 * Screening question resolution engine backed by Naukri job-application.json and learned answers.
 */

const YES_NO_PATTERNS = [
  /willing to relocate/i,
  /relocat(e|ion)/i,
  /work from office|\bwfo\b|on-?site/i,
  /hybrid/i,
  /face to face|f2f|in-person interview/i,
  /virtual interview|video interview/i,
  /immediate(ly)?\s*(join|available)/i,
  /available to join/i,
  /shift|night shift|rotational/i,
  /travel/i,
  /passport/i,
  /work authorization|authorized to work|legally authorized/i,
  /background check|bgv/i,
  /full[- ]?time|permanent/i,
  /comfortable with/i,
  /do you have experience/i,
  /have you worked/i,
  /are you proficient/i,
];

const EXCLUDED_UNSUPPORTED_SKILLS = [
  /\breact\s+native\b/i,
  /\bspring\s+boot\b/i,
  /\bangular\b/i,
  /\bvue(\.js|js)?\b/i,
  /\bpython\b/i,
  /\bdjango\b/i,
  /\bflask\b/i,
  /\b\.net\b/i,
  /\bc#\b/i,
  /\bsap\b/i,
  /\bsalesforce\b/i,
  /\bflutter\b/i,
  /\bgolang\b/i,
  /\bruby\b/i,
  /\bphp\b/i,
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find the best matching skill entry from the profile's dynamic skillYears map.
 * Matches longest skill phrases first using token boundaries so e.g. "Node.js" does not match "js".
 * @param {string} questionLower
 * @param {Record<string, number>} skillYears
 * @returns {{ skill: string, years: number } | null}
 */
export function matchSkillInQuestion(questionLower, skillYears = {}) {
  if (EXCLUDED_UNSUPPORTED_SKILLS.some((re) => re.test(questionLower))) {
    return null;
  }

  const entries = Object.entries(skillYears)
    .filter(([k]) => k && k.length > 0)
    .sort((a, b) => b[0].length - a[0].length);

  for (const [skill, years] of entries) {
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegex(skill)}(?![a-z0-9])`, 'i');
    if (pattern.test(questionLower)) {
      return { skill, years: Number(years) };
    }
  }
  return null;
}

/**
 * Pick the best matching option from a list of radio/dropdown labels.
 * @param {string[]} options
 * @param {string[]} candidates
 * @returns {string | null}
 */
export function pickMatchingOption(options, candidates) {
  if (!options?.length) return null;
  const normalizedOptions = options.map((opt) => ({
    raw: opt,
    norm: opt.trim().toLowerCase(),
  }));

  for (const candidate of candidates) {
    const candNorm = String(candidate).trim().toLowerCase();
    const exact = normalizedOptions.find((o) => o.norm === candNorm);
    if (exact) return exact.raw;
  }

  for (const candidate of candidates) {
    const candNorm = String(candidate).trim().toLowerCase();
    const partial = normalizedOptions.find(
      (o) => o.norm.includes(candNorm) || candNorm.includes(o.norm),
    );
    if (partial) return partial.raw;
  }

  return null;
}

/**
 * Resolve a Naukri screening question into an answer string and candidate option labels.
 * @param {string} questionText
 * @param {object} profile
 * @param {{ inputType?: string, options?: string[], learnedStore?: { get: (q: string) => string | null } }} [context]
 * @returns {{ matched: boolean, answer?: string, optionCandidates?: string[], reason?: string }}
 */
export function resolveScreeningAnswer(questionText, profile, context = {}) {
  const q = (questionText ?? '').trim();
  const qLower = q.toLowerCase();
  const r = profile.resolved;
  const inputType = context.inputType ?? 'text';
  const options = context.options ?? [];

  if (!q) {
    return { matched: false, reason: 'Empty question text' };
  }

  // 0. Check custom_qa from config.json and previously learned answers
  const normalizedQ = qLower.replace(/\s+/g, ' ').replace(/[?:.!]+$/, '');
  const customAnswer = r.customQa?.[normalizedQ];
  if (customAnswer !== undefined && customAnswer !== null) {
    return {
      matched: true,
      answer: String(customAnswer),
      optionCandidates: [String(customAnswer)],
      reason: 'Configured in config.json (screeningAnswers.custom_qa)',
    };
  }

  const learned = context.learnedStore?.get(q);
  if (learned !== null && learned !== undefined) {
    return {
      matched: true,
      answer: learned,
      optionCandidates: [learned],
      reason: 'Previously learned answer',
    };
  }

  // 1. Notice period
  if (/notice\s*period|serving notice|how soon|earliest.*join|days.*join/i.test(qLower)) {
    if (options.length > 0) {
      const picked = pickMatchingOption(options, [
        'Immediate',
        'Immediately',
        '0 Days',
        '0-15 Days',
        '15 Days or less',
        'Less than 15 days',
        'No',
      ]);
      if (picked) {
        return { matched: true, answer: picked, optionCandidates: [picked], reason: 'Notice period option' };
      }
    }
    if (/serving notice/i.test(qLower)) {
      return { matched: true, answer: 'No', optionCandidates: ['No'], reason: 'Not serving notice period' };
    }
    const wantsDays = /days|numeric|number/i.test(qLower) || inputType === 'number';
    return {
      matched: true,
      answer: wantsDays ? String(r.noticePeriodDays) : r.noticePeriodLabel,
      optionCandidates: ['Immediate', '0', '0 Days', '15 Days or less'],
      reason: 'Notice period',
    };
  }

  // 1.5. Name and CTC negotiability (check before numeric CTC rule)
  if (/(full|your|candidate)\s*name\b/i.test(qLower)) {
    return { matched: true, answer: r.fullName || 'Deepika', reason: 'Full name from profile' };
  }

  if (/negotiable/i.test(qLower)) {
    const neg = r.salaryDetails?.expected_ctc_negotiable !== false ? 'Yes' : 'No';
    return { matched: true, answer: neg, optionCandidates: [neg], reason: 'Salary negotiability from profile' };
  }

  // 2. Current / Expected CTC
  if (/current.*(ctc|salary|package|compensation)/i.test(qLower)) {
    const wantsRupees = /rupees|inr|annual.*number|exact|without/i.test(qLower) && !/lpa|lakhs/i.test(qLower);
    const val = wantsRupees ? String(r.currentCtcLpa * 100000) : String(r.currentCtcLpa);
    return {
      matched: true,
      answer: val,
      optionCandidates: [`${r.currentCtcLpa} LPA`, `${r.currentCtcLpa}`, '10-15 Lakhs'],
      reason: 'Current CTC',
    };
  }

  if (/expected.*(ctc|salary|package|compensation)/i.test(qLower)) {
    const wantsRupees = /rupees|inr|annual.*number|exact|without/i.test(qLower) && !/lpa|lakhs/i.test(qLower);
    const val = wantsRupees ? String(r.expectedCtcLpa * 100000) : String(r.expectedCtcLpa);
    return {
      matched: true,
      answer: val,
      optionCandidates: [r.expectedCtcRange, `${r.expectedCtcLpa} LPA`, `${r.expectedCtcLpa}`, '15-20 Lakhs', '20-25 Lakhs'],
      reason: 'Expected CTC',
    };
  }

  // 3. Location questions
  if (/current\s*(city|location)|where.*located|residing/i.test(qLower)) {
    return {
      matched: true,
      answer: r.currentLocation,
      optionCandidates: [r.currentLocation, 'Delhi / NCR', 'Noida', 'Haridwar'],
      reason: 'Current location',
    };
  }

  if (/preferred\s*(city|location|work location)/i.test(qLower)) {
    return {
      matched: true,
      answer: r.preferredLocation,
      optionCandidates: ['Delhi / NCR', 'Delhi NCR', 'Noida', 'Gurugram', 'Delhi', 'Bengaluru'],
      reason: 'Preferred location',
    };
  }

  // 4. Employment status, company, designation, offer in hand
  if (/currently\s*(working|employed)|are you employed/i.test(qLower)) {
    const ans = r.currentlyEmployed ? 'Yes' : 'No';
    return { matched: true, answer: ans, optionCandidates: [ans], reason: 'Current employment status' };
  }

  if (/(current|present|last|previous)\s*(company|employer|organization|organisation)/i.test(qLower)) {
    const company = r.currentCompany || r.lastCompany || 'NeoSoft Technology';
    return { matched: true, answer: company, optionCandidates: [company], reason: 'Company name' };
  }

  if (/(current|present|last|previous)\s*(designation|role|title|position)/i.test(qLower)) {
    const role = r.currentDesignation || 'Senior Software Engineer';
    return { matched: true, answer: role, optionCandidates: [role], reason: 'Designation' };
  }

  if (/holding.*offer|offer in hand|any.*offer/i.test(qLower)) {
    return { matched: true, answer: 'No', optionCandidates: ['No'], reason: 'Offer in hand' };
  }

  // 5. Education / graduation year / university / CGPA
  if (/graduation\s*year|year of passing|pass\s*out/i.test(qLower)) {
    return {
      matched: true,
      answer: String(r.graduationYear),
      optionCandidates: [String(r.graduationYear)],
      reason: 'Graduation year',
    };
  }

  if (/highest\s*(qualification|education|degree)/i.test(qLower)) {
    return {
      matched: true,
      answer: r.highestQualification,
      optionCandidates: ['BCA', 'Bachelor of Computer Application', 'Graduate', "Bachelor's"],
      reason: 'Highest qualification',
    };
  }

  // 6. Open-ended descriptive questions
  if (/reason.*(change|switch|leaving)/i.test(qLower)) {
    return {
      matched: true,
      answer: r.reasonForJobChange || 'Looking for better career growth and challenging full-stack engineering projects.',
      reason: 'Reason for job change',
    };
  }

  if (/why\s*(should we hire|are you a good fit|interested)/i.test(qLower)) {
    return {
      matched: true,
      answer: r.whyShouldWeHireYou || '5+ years of full-stack experience in React.js, Next.js, Node.js, TypeScript, and MongoDB.',
      reason: 'Why should we hire you',
    };
  }

  if (/key\s*skills|primary\s*skills|tech\s*stack/i.test(qLower)) {
    return {
      matched: true,
      answer: 'React.js, Next.js, TypeScript, JavaScript, HTML5, CSS3, Node.js, Express.js, MongoDB, AWS',
      reason: 'Primary skills',
    };
  }

  if (/preferred\s*(work\s*mode|working\s*mode|mode of work)/i.test(qLower)) {
    const picked = pickMatchingOption(options, [...(r.preferredWorkModes ?? []), 'Hybrid', 'Remote', 'On-site']);
    return {
      matched: true,
      answer: picked || (r.preferredWorkModes ?? ['On-site', 'Hybrid', 'Remote']).join(', '),
      optionCandidates: r.preferredWorkModes ?? ['On-site', 'Hybrid', 'Remote'],
      reason: 'Preferred work mode',
    };
  }

  if (/employment\s*type|job\s*type|full[- ]?time\s*or\s*part[- ]?time/i.test(qLower)) {
    return {
      matched: true,
      answer: r.employmentType || 'Full-time',
      optionCandidates: [r.employmentType || 'Full-time', 'Permanent', 'Full-time'],
      reason: 'Employment type',
    };
  }

  if (/industry\s*(experience|domain)|domain\s*experience|worked in.*(e-?commerce|fintech|real estate|travel|ai)/i.test(qLower)) {
    return {
      matched: true,
      answer: options.length > 0 ? (pickMatchingOption(options, ['Yes', ...(r.industryExperience ?? [])]) || 'Yes') : (r.industryExperience ?? []).join(', ') || 'E-Commerce, Fintech, Real Estate, Travel, AI',
      optionCandidates: ['Yes', ...(r.industryExperience ?? [])],
      reason: 'Industry experience from profile',
    };
  }

  // 7. Skill rating questions (out of 5 or 10)
  if (/rate\s*(yourself|your)/i.test(qLower)) {
    const outOfTen = /out of\s*10|scale of\s*(?:1\s*(?:to|-)\s*)?10/i.test(qLower);
    const val = outOfTen ? '8' : '4';
    return { matched: true, answer: val, optionCandidates: [val], reason: 'Skill self-rating' };
  }

  // 8. Dynamic skill experience lookup from Naukri job-application.json
  const matchedSkill = matchSkillInQuestion(qLower, r.skillYears);
  if (matchedSkill) {
    const { skill, years } = matchedSkill;
    if (options.length > 0 && options.every((o) => /^(yes|no)$/i.test(o.trim()))) {
      return { matched: true, answer: 'Yes', optionCandidates: ['Yes'], reason: `Skill ${skill} (Yes/No)` };
    }
    const isYesNoQuestion = /^(do you|have you|are you|can you|did you|will you)\b/i.test(qLower)
      && !/how many|years|\byrs?\b/i.test(qLower);
    const asksYears = !isYesNoQuestion && (
      /how many|years|\byrs?\b|\bexp\b|experience in|experience with|experience on/i.test(qLower)
      || inputType === 'number'
    );
    if (asksYears) {
      return {
        matched: true,
        answer: String(years),
        optionCandidates: [`${years} years`, `${years}+ years`, `${years}`, '3-5 years', '5+ years'],
        reason: `Relevant experience in ${skill} (from profile)`,
      };
    }
    return { matched: true, answer: 'Yes', optionCandidates: ['Yes'], reason: `Skill ${skill}` };
  }

  // 9. Total / relevant overall experience
  if (/total\s*(work\s*)?(experience|exp)|overall\s*experience|relevant\s*experience/i.test(qLower)) {
    return {
      matched: true,
      answer: String(r.totalExperienceYears),
      optionCandidates: [`${r.totalExperienceYears} years`, `${r.totalExperienceYears}+ years`, `${r.totalExperienceYears}`, '5-7 years'],
      reason: 'Total experience',
    };
  }

  // 10. Dynamic fallback match against any custom key in common_naukri_screening_answers / additional_screening_questions
  for (const sourceObj of [r.commonScreeningAnswers ?? {}, r.additionalQuestions ?? {}]) {
    for (const [rawKey, rawVal] of Object.entries(sourceObj)) {
      if (rawVal === null || rawVal === undefined) continue;
      const tokens = rawKey
        .toLowerCase()
        .replace(/^(relevant_)?experience_in_/, '')
        .split('_')
        .filter((t) => t.length > 2 && !['for', 'the', 'and', 'with'].includes(t));
      if (tokens.length >= 2 && tokens.every((tok) => qLower.includes(tok))) {
        const answerStr = typeof rawVal === 'boolean' ? (rawVal ? 'Yes' : 'No') : String(rawVal);
        return {
          matched: true,
          answer: answerStr,
          optionCandidates: [answerStr],
          reason: `Matched profile key "${rawKey}"`,
        };
      }
    }
  }

  // 11. Unlisted skill fallback using config.json defaultUnknownSkillYears (avoids interactive pause & false "Yes")
  if (r.defaultUnknownSkillYears !== null && r.defaultUnknownSkillYears !== undefined) {
    const isYesNoSkill = /^(do you|have you|are you)\b/i.test(qLower)
      && /experience|worked|knowledge|proficient/i.test(qLower)
      && !/how many|years|\byrs?\b/i.test(qLower);
    if (isYesNoSkill) {
      const ans = Number(r.defaultUnknownSkillYears) > 0 ? 'Yes' : 'No';
      return {
        matched: true,
        answer: ans,
        optionCandidates: [ans],
        reason: 'Unlisted skill Yes/No default (config.json)',
      };
    }
    if (/how many|years|\byrs?\b|experience\s+(in|with|on)/i.test(qLower)) {
      const yrsStr = String(r.defaultUnknownSkillYears);
      return {
        matched: true,
        answer: yrsStr,
        optionCandidates: [yrsStr, `${yrsStr} years`, 'None', 'No'],
        reason: 'Default years for unlisted skill (config.json)',
      };
    }
  }

  // 12. Standard Yes/No screening confirmations & preferred cities
  const cityNames = (r.preferredLocationsList ?? []).map((c) => c.toLowerCase()).filter(Boolean);
  if (
    YES_NO_PATTERNS.some((re) => re.test(qLower))
    || cityNames.some((city) => qLower.includes(city) && /(relocat|work|comfort|commut|locat|available)/i.test(qLower))
  ) {
    return {
      matched: true,
      answer: 'Yes',
      optionCandidates: ['Yes', 'True', 'Available'],
      reason: 'Affirmative screening confirmation',
    };
  }

  return { matched: false, reason: 'Unrecognized screening question' };
}
