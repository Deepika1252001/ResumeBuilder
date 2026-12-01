/**
 * Parse an experience range string from a Naukri job card (e.g., "3-7 Yrs", "0-2 Yrs", "5+ Yrs").
 * @param {string} text
 * @returns {{ min: number, max: number } | null}
 */
export function parseExperienceRange(text) {
  if (!text) return null;
  const cleaned = text.toLowerCase().replace(/\s+/g, ' ');
  const rangeMatch = cleaned.match(/(\d+)\s*[-–to]+\s*(\d+)\s*(?:yrs?|years?)?/);
  if (rangeMatch) {
    return { min: Number(rangeMatch[1]), max: Number(rangeMatch[2]) };
  }
  const singleMatch = cleaned.match(/(\d+)\s*\+?\s*(?:yrs?|years?)/);
  if (singleMatch) {
    const val = Number(singleMatch[1]);
    return { min: val, max: val + 5 };
  }
  return null;
}

/**
 * Evaluate whether a scraped Naukri job card matches the candidate's profile and filters.
 * @param {{ title: string, company?: string, location?: string, experience?: string, snippet?: string, tags?: string[] }} job
 * @param {object} config
 * @param {object} profile
 * @returns {{ matched: boolean, score: number, reason: string }}
 */
export function evaluateJobMatch(job, config, profile) {
  const title = (job.title ?? '').trim();
  const titleLower = title.toLowerCase();
  const combinedText = [
    title,
    job.snippet ?? '',
    ...(job.tags ?? []),
  ]
    .join(' ')
    .toLowerCase();

  if (!titleLower) {
    return { matched: false, score: 0, reason: 'Missing job title' };
  }

  for (const excluded of config.excludeTitleKeywords ?? []) {
    if (titleLower.includes(excluded)) {
      return {
        matched: false,
        score: 0,
        reason: `Excluded title keyword: "${excluded.trim()}"`,
      };
    }
  }

  const requiredKeywords = config.requiredAnyKeywords ?? [];
  const matchedKeywords = requiredKeywords.filter((kw) => combinedText.includes(kw));
  if (requiredKeywords.length > 0 && matchedKeywords.length === 0) {
    return {
      matched: false,
      score: 0,
      reason: 'No target role/skill keywords matched title or tags',
    };
  }

  const candidateYears = profile.resolved?.totalExperienceYears ?? config.experienceYears ?? 5;
  const expRange = parseExperienceRange(job.experience ?? '');
  if (expRange) {
    // Allow slight flexibility (+/- 1 year on min, +2 on max) so 4-8 or 3-6 Yrs jobs match cleanly.
    if (candidateYears + 1 < expRange.min) {
      return {
        matched: false,
        score: 0,
        reason: `Requires ${expRange.min}-${expRange.max} yrs (candidate has ${candidateYears})`,
      };
    }
    if (expRange.max > 0 && candidateYears - 2 > expRange.max) {
      return {
        matched: false,
        score: 0,
        reason: `Max experience ${expRange.max} yrs is below candidate (${candidateYears} yrs)`,
      };
    }
  }

  let score = matchedKeywords.length * 10;
  const preferredTitles = (profile.personal_details?.preferred_job_titles ?? []).map((t) => t.toLowerCase());
  if (preferredTitles.some((pt) => titleLower.includes(pt) || pt.includes(titleLower))) {
    score += 30;
  }

  const locationLower = (job.location ?? '').toLowerCase();
  const preferredLocations = (profile.resolved?.preferredLocationsList ?? []).map((c) => c.toLowerCase());
  const locIndex = preferredLocations.findIndex((city) => locationLower.includes(city));
  if (locIndex !== -1) {
    score += Math.max(5, 25 - locIndex * 3);
  }
  if (locationLower.includes('remote') || locationLower.includes('hybrid')) {
    score += 10;
  }

  return {
    matched: true,
    score,
    reason: `Matched keywords: ${matchedKeywords.slice(0, 5).join(', ') || 'preferred role'}`,
  };
}
