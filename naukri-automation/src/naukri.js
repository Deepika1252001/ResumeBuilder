import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright-core';
import { evaluateJobMatch } from './matcher.js';
import { pickMatchingOption, resolveScreeningAnswer } from './screening.js';

function randomDelayMs(minMs, maxMs) {
  return Math.floor(minMs + Math.random() * Math.max(0, maxMs - minMs));
}

async function humanPause(config, multiplier = 1) {
  const ms = randomDelayMs(config.minDelayMs, config.maxDelayMs) * multiplier;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Build a Naukri search URL for a given role, location, experience, and freshness.
 * @param {{ role: string, location: string, experienceYears: number, freshnessDays: number }} params
 * @returns {string}
 */
export function buildNaukriSearchUrl({ role, location, experienceYears, freshnessDays }) {
  const slugify = (text) =>
    text
      .toLowerCase()
      .replace(/\.js\b/g, 'js')
      .replace(/[./]+/g, ' ')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');

  const roleSlug = slugify(role);
  const locSlug = slugify(location);
  const pathPart = locSlug ? `${roleSlug}-jobs-in-${locSlug}` : `${roleSlug}-jobs`;
  const url = new URL(`https://www.naukri.com/${pathPart}`);
  if (Number.isFinite(experienceYears)) {
    url.searchParams.set('experience', String(experienceYears));
  }
  if (Number.isFinite(freshnessDays) && freshnessDays > 0) {
    url.searchParams.set('jobAge', String(freshnessDays));
  }
  return url.toString();
}

/**
 * Launch Chrome/Edge using a persistent context so Naukri login cookies stay saved.
 * @param {object} config
 * @returns {Promise<import('playwright-core').BrowserContext>}
 */
export async function launchPersistentBrowser(config) {
  const channels = [config.browserChannel || 'chrome', config.fallbackBrowserChannel || 'msedge'];
  let lastError;

  for (const channel of channels) {
    try {
      return await chromium.launchPersistentContext(config.userDataDir, {
        channel,
        headless: Boolean(config.headless),
        viewport: null,
        args: ['--start-maximized'],
      });
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Could not launch Chrome or Edge. Original error: ${lastError?.message ?? lastError}`,
  );
}

/**
 * Check if the current Naukri session is authenticated.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<boolean>}
 */
async function isLoggedIn(page) {
  await page.goto('https://www.naukri.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(2000);

  const loginBtnVisible = await page
    .locator('a#login_Layer, a[href*="/nlogin/login"], button:has-text("Login")')
    .first()
    .isVisible()
    .catch(() => false);

  const profileVisible = await page
    .locator('.nI-gNb-drawer, .view-profile-wrapper, a[href*="/mnjuser/profile"]')
    .first()
    .isVisible()
    .catch(() => false);

  return profileVisible || !loginBtnVisible;
}

/**
 * Pause if a CAPTCHA / anti-bot verification page appears so the user can handle it manually.
 * @param {import('playwright-core').Page} page
 */
async function checkForVerificationGate(page) {
  const gateDetected = await page
    .evaluate(() => {
      const text = (document.body?.innerText || '').toLowerCase();
      return (
        text.includes('verify you are human')
        || text.includes('are you a robot')
        || Boolean(document.querySelector('iframe[src*="recaptcha"], iframe[src*="turnstile"], .g-recaptcha'))
      );
    })
    .catch(() => false);

  if (!gateDetected) return;

  console.log('\n[ACTION REQUIRED] Verification/CAPTCHA detected in the browser window.');
  console.log('Please complete the verification directly in Chrome, then press Enter here to continue...');
  if (input.isTTY) {
    const rl = readline.createInterface({ input, output });
    await rl.question('');
    rl.close();
  } else {
    throw new Error('Verification gate encountered in non-interactive mode.');
  }
}

/**
 * Guide the user through manual login on Naukri if not already authenticated.
 * @param {import('playwright-core').Page} page
 */
export async function ensureLoggedIn(page) {
  const loggedIn = await isLoggedIn(page);
  if (loggedIn) {
    console.log('[OK] Naukri session is already logged in.');
    return;
  }

  console.log('\n[LOGIN REQUIRED] Opening Naukri login page...');
  await page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
  console.log('Please log in to your Naukri account in the opened browser window.');
  console.log('Waiting up to 5 minutes for login to complete...');

  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(2500);
    const url = page.url();
    const profileReady = await page
      .locator('.nI-gNb-drawer, .view-profile-wrapper, a[href*="/mnjuser/profile"]')
      .first()
      .isVisible()
      .catch(() => false);

    if (profileReady || (url.includes('naukri.com') && !url.includes('nlogin'))) {
      console.log('[OK] Login detected and saved to persistent Chrome profile.');
      return;
    }
  }

  throw new Error('Timed out waiting for manual Naukri login.');
}

/**
 * Scrape job cards from the currently loaded Naukri search results page.
 * @param {import('playwright-core').Page} page
 */
async function extractJobCards(page) {
  await page.waitForSelector('.srp-jobtuple-wrapper, article.jobTuple, [data-job-id]', {
    timeout: 15000,
  }).catch(() => null);

  return page.evaluate(() => {
    const cards = Array.from(
      document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, div.cust-job-tuple'),
    );

    return cards
      .map((card) => {
        const titleAnchor = card.querySelector('a.title, a[href*="/job-listings-"]');
        const url = titleAnchor?.getAttribute('href') ?? '';
        const title = titleAnchor?.textContent?.trim() ?? '';
        const company = card.querySelector('a.comp-name, .comp-name, a.subTitle')?.textContent?.trim() ?? '';
        const experience = card.querySelector('.expwdth, .exp, [class*="exp"]')?.textContent?.trim() ?? '';
        const location = card.querySelector('.locWdth, .loc, [class*="loc"]')?.textContent?.trim() ?? '';
        const snippet = card.querySelector('.job-desc, .job-description')?.textContent?.trim() ?? '';
        const tags = Array.from(card.querySelectorAll('.tags-gt li, ul.tags li, .dot-gt'))
          .map((el) => el.textContent?.trim())
          .filter(Boolean);

        const attrId = card.getAttribute('data-job-id') || card.closest('[data-job-id]')?.getAttribute('data-job-id');
        const urlIdMatch = url.match(/-(\d{6,})(?:\?|$)/);
        const jobId = attrId || urlIdMatch?.[1] || '';

        return { jobId, title, company, experience, location, snippet, tags, url };
      })
      .filter((item) => item.title && item.url);
  });
}

async function promptForUnknownAnswer(questionText) {
  if (!input.isTTY) return null;
  const rl = readline.createInterface({ input, output });
  const answer = await rl.question(
    `\n[QUESTION] "${questionText}"\nType your answer (or press Enter / type "skip" to skip this job): `,
  );
  rl.close();
  const trimmed = answer.trim();
  if (!trimmed || trimmed.toLowerCase() === 'skip') return null;
  return trimmed;
}

/**
 * Attempt to answer Naukri's screening chatbot / drawer questions after clicking Apply.
 * @param {import('playwright-core').Page} jobPage
 * @param {object} profile
 * @param {object} config
 * @param {import('./storage.js').LearnedAnswersStore} [learnedStore]
 * @returns {Promise<{ completed: boolean, reason: string }>}
 */
async function handleScreeningChatbot(jobPage, profile, config, learnedStore) {
  const maxSteps = 15;
  let lastQuestion = '';
  let sameQuestionRetries = 0;

  for (let step = 0; step < maxSteps; step++) {
    await jobPage.waitForTimeout(1500);

    const appliedConfirmation = await jobPage
      .evaluate(() => {
        const text = (document.body?.innerText || '').toLowerCase();
        return (
          text.includes('you have successfully applied')
          || text.includes('successfully applied')
          || text.includes('application submitted')
          || Boolean(document.querySelector('#already-applied, .applied-message'))
        );
      })
      .catch(() => false);

    if (appliedConfirmation) {
      return { completed: true, reason: 'Application submitted' };
    }

    const drawer = jobPage.locator('.chatbot_Drawer, [class*="chatbot_Drawer"], [id*="apply-drawer"], .apply-modal').first();
    const drawerVisible = await drawer.isVisible().catch(() => false);
    if (!drawerVisible) {
      return { completed: true, reason: 'No screening drawer shown; apply completed' };
    }

    const extractBotQuestion = async () =>
      drawer
        .evaluate((root) => {
          const selectors = [
            '.botMsg',
            '.botItem .msg',
            '.botItem',
            '[class*="botMsg"]',
            '[class*="botText"]',
            '[class*="question"]',
            'legend',
            '.question-title',
            'p',
          ];
          const texts = [];
          for (const sel of selectors) {
            for (const el of root.querySelectorAll(sel)) {
              if (el.closest('.userItem, .userMsg, .ssrc__radio-btn-container, select, button')) continue;
              const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
              if (txt && txt.length >= 3) texts.push(txt);
            }
          }
          return texts.length > 0 ? texts[texts.length - 1] : '';
        })
        .catch(() => '');

    let questionText = await extractBotQuestion();
    for (let waitAttempt = 0; !questionText && waitAttempt < 4; waitAttempt++) {
      await jobPage.waitForTimeout(800);
      questionText = await extractBotQuestion();
    }

    if (!questionText) {
      return { completed: false, reason: 'Chatbot drawer visible but question text unreadable' };
    }

    if (questionText === lastQuestion) {
      sameQuestionRetries += 1;
      if (sameQuestionRetries >= 2) {
        return { completed: false, reason: `Stuck repeating question: "${questionText}"` };
      }
    } else {
      lastQuestion = questionText;
      sameQuestionRetries = 0;
    }

    const radioLocator = drawer.locator('.ssrc__radio-btn-container label, input[type="radio"] + label, [role="radio"]');
    const radioLabels = await radioLocator.allTextContents().catch(() => []);
    const chipLocator = drawer.locator('.chatbot_Chip, [class*="chip"]:not(input), [class*="option"] button');
    const chipLabels = (await chipLocator.allTextContents().catch(() => []))
      .map((s) => s.trim())
      .filter((s) => s && !/^(save|send|submit|next|skip|close)$/i.test(s));
    const selectLocator = drawer.locator('select').first();
    const hasSelect = await selectLocator.isVisible().catch(() => false);
    const selectOptions = hasSelect
      ? await selectLocator.locator('option').allTextContents().catch(() => [])
      : [];

    const options = radioLabels.length > 0
      ? radioLabels
      : (chipLabels.length > 0 ? chipLabels : selectOptions);
    const textInput = drawer.locator('input[type="text"], input[type="number"], input:not([type]), textarea, [contenteditable="true"]').last();
    const hasTextInput = await textInput.isVisible().catch(() => false);
    const inputType = hasTextInput
      ? await textInput.getAttribute('type').catch(() => 'text')
      : 'choice';

    let resolution = resolveScreeningAnswer(questionText, profile, {
      inputType: inputType ?? 'text',
      options,
      learnedStore,
    });

    if (!resolution.matched) {
      if (config.pauseOnUnknownQuestion) {
        const manual = await promptForUnknownAnswer(questionText);
        if (manual) {
          learnedStore?.set(questionText, manual);
          resolution = { matched: true, answer: manual, optionCandidates: [manual], reason: 'User input (saved for future jobs)' };
        }
      }
      if (!resolution.matched) {
        return { completed: false, reason: `Unanswered screening question: "${questionText}"` };
      }
    }

    if (radioLabels.length > 0) {
      const picked = pickMatchingOption(radioLabels, resolution.optionCandidates ?? [resolution.answer]);
      if (!picked) {
        return { completed: false, reason: `No matching radio option for "${questionText}"` };
      }
      await radioLocator.filter({ hasText: picked }).first().click();
    } else if (chipLabels.length > 0) {
      const picked = pickMatchingOption(chipLabels, resolution.optionCandidates ?? [resolution.answer]);
      if (!picked) {
        return { completed: false, reason: `No matching option chip for "${questionText}"` };
      }
      await chipLocator.filter({ hasText: picked }).first().click();
    } else if (hasSelect) {
      const picked = pickMatchingOption(selectOptions, resolution.optionCandidates ?? [resolution.answer]);
      if (!picked) {
        return { completed: false, reason: `No matching dropdown option for "${questionText}"` };
      }
      await selectLocator.selectOption({ label: picked });
    } else if (hasTextInput) {
      await textInput.fill(String(resolution.answer));
    } else {
      return { completed: false, reason: `Unsupported input widget for "${questionText}"` };
    }

    const saveBtn = drawer
      .locator('.sendMsg, button:has-text("Save"), button:has-text("Send"), button:has-text("Submit"), button:has-text("Next")')
      .first();
    if (await saveBtn.isVisible().catch(() => false)) {
      await saveBtn.click();
    } else if (hasTextInput) {
      await textInput.press('Enter');
    }
  }

  return { completed: false, reason: 'Exceeded maximum screening question steps' };
}

/**
 * Resolve the actual external company career page URL when Naukri shows "Apply on company site".
 * @param {import('playwright-core').BrowserContext} context
 * @param {import('playwright-core').Page} jobPage
 * @param {import('playwright-core').Locator} externalBtn
 * @returns {Promise<string | null>}
 */
async function resolveCompanyCareerUrl(context, jobPage, externalBtn) {
  const directAttr = await externalBtn
    .evaluate((el) => {
      const anchor = el.closest('a') ?? el.querySelector('a');
      return (
        el.getAttribute('href')
        || anchor?.getAttribute('href')
        || el.getAttribute('data-url')
        || el.getAttribute('data-href')
        || null
      );
    })
    .catch(() => null);

  if (directAttr && /^https?:\/\//i.test(directAttr) && !directAttr.includes('naukri.com')) {
    return directAttr;
  }

  const originalUrl = jobPage.url();
  const popupPromise = context.waitForEvent('page', { timeout: 7000 }).catch(() => null);

  await externalBtn.click().catch(() => {});
  const popup = await popupPromise;

  if (popup) {
    try {
      await popup.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      if (popup.url().includes('naukri.com') || popup.url() === 'about:blank') {
        await popup
          .waitForURL((u) => Boolean(u.hostname) && !u.hostname.includes('naukri.com'), { timeout: 5000 })
          .catch(() => {});
      }
      const resolvedUrl = popup.url();
      if (resolvedUrl && resolvedUrl !== 'about:blank' && !resolvedUrl.includes('naukri.com')) {
        return resolvedUrl;
      }
    } finally {
      await popup.close().catch(() => {});
    }
  }

  // Fallback if the click navigated the current tab instead of opening a popup
  await jobPage
    .waitForURL((u) => Boolean(u.hostname) && !u.hostname.includes('naukri.com'), { timeout: 3500 })
    .catch(() => {});

  const currentUrl = jobPage.url();
  if (currentUrl && currentUrl !== originalUrl && !currentUrl.includes('naukri.com')) {
    return currentUrl;
  }
  return null;
}

/**
 * Inspect a single job detail page and either dry-run log it or apply to it.
 * @returns {Promise<{ status: 'APPLIED' | 'DRY_RUN' | 'SKIPPED_EXTERNAL' | 'SKIPPED_ALREADY_APPLIED' | 'FAILED_QUESTION' | 'ERROR', externalUrl?: string | null }>}
 */
async function processJobPage(context, job, matchResult, { config, profile, log, learnedStore, notifier, dryRun }) {
  const jobPage = await context.newPage();
  try {
    await jobPage.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await jobPage.waitForTimeout(2000);
    await checkForVerificationGate(jobPage);

    const alreadyApplied = await jobPage
      .locator('#already-applied, button:has-text("Already Applied"), span:has-text("Already Applied")')
      .first()
      .isVisible()
      .catch(() => false);

    if (alreadyApplied) {
      log.record({ ...job, status: 'SKIPPED_ALREADY_APPLIED', reason: 'Already applied on Naukri' });
      console.log(`  [SKIP] Already applied: ${job.title} @ ${job.company}`);
      return { status: 'SKIPPED_ALREADY_APPLIED' };
    }

    const externalBtn = jobPage
      .locator('#company-site-button, button:has-text("Apply on company site"), a:has-text("Apply on company site")')
      .first();
    const isExternal = await externalBtn.isVisible().catch(() => false);

    if (isExternal && config.skipExternalApply) {
      const companyUrl = await resolveCompanyCareerUrl(context, jobPage, externalBtn);
      log.record({
        ...job,
        companyUrl: companyUrl ?? '',
        status: 'SKIPPED_EXTERNAL',
        reason: companyUrl ? 'External company career site resolved' : 'External company site application',
      });
      console.log(`  [SKIP] External site: ${job.title} @ ${job.company}${companyUrl ? ` -> ${companyUrl}` : ''}`);
      if (dryRun) {
        await notifier?.notifyDryRun(
          { ...job, url: companyUrl || job.url },
          'Company Career Site (Manual Apply)',
          matchResult.reason,
        );
      } else {
        await notifier?.notifyExternal(job, companyUrl);
      }
      return { status: 'SKIPPED_EXTERNAL', externalUrl: companyUrl };
    }

    const applyBtn = jobPage
      .locator('#apply-button, button.apply-button, button:has-text("Apply"):not(:has-text("company site"))')
      .first();
    const canApplyOnNaukri = await applyBtn.isVisible().catch(() => false);

    if (!canApplyOnNaukri) {
      log.record({ ...job, status: 'ERROR', reason: 'Apply button not found on job page' });
      console.log(`  [WARN] Apply button not found: ${job.title} @ ${job.company}`);
      return { status: 'ERROR' };
    }

    if (dryRun) {
      log.record({
        ...job,
        status: 'DRY_RUN',
        reason: `Score ${matchResult.score} | ${matchResult.reason} | Naukri Apply available`,
      });
      console.log(`  [DRY-RUN MATCH] ${job.title} @ ${job.company} (${job.location}) — ${matchResult.reason}`);
      await notifier?.notifyDryRun(job, 'Naukri Apply Available', matchResult.reason);
      return { status: 'DRY_RUN' };
    }

    await applyBtn.click();
    const outcome = await handleScreeningChatbot(jobPage, profile, config, learnedStore);
    if (outcome.completed) {
      log.record({ ...job, status: 'APPLIED', reason: outcome.reason });
      console.log(`  [APPLIED] ${job.title} @ ${job.company} — ${outcome.reason}`);
      await notifier?.notifyApplied(job, outcome.reason);
      return { status: 'APPLIED' };
    }

    log.record({ ...job, status: 'FAILED_QUESTION', reason: outcome.reason });
    console.log(`  [SKIPPED] ${job.title} @ ${job.company} — ${outcome.reason}`);
    return { status: 'FAILED_QUESTION' };
  } catch (err) {
    log.record({ ...job, status: 'ERROR', reason: err.message });
    console.log(`  [ERROR] ${job.title} @ ${job.company} — ${err.message}`);
    return { status: 'ERROR' };
  } finally {
    await jobPage.close().catch(() => {});
  }
}

/**
 * Execute the full Naukri job search & application workflow.
 * @param {{ config: object, profile: object, log: import('./storage.js').ApplicationLog, notifier?: import('./telegram.js').TelegramNotifier, mode: 'login' | 'dry-run' | 'apply', roleFilter?: string, locationFilter?: string, limitOverride?: number }} opts
 */
export async function runNaukriAutomation({
  config,
  profile,
  log,
  learnedStore,
  notifier,
  mode,
  roleFilter,
  locationFilter,
  limitOverride,
}) {
  const dryRun = mode === 'dry-run';
  const limit = limitOverride ?? config.maxApplicationsPerRun;
  const roles = roleFilter ? [roleFilter] : config.searchRoles;
  const locations = locationFilter ? [locationFilter] : config.searchLocations;

  const context = await launchPersistentBrowser(config);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await ensureLoggedIn(page);

    if (mode === 'login') {
      console.log('Login session verified and saved. You can now run dry-run or apply.');
      return { processed: 0, appliedOrMatched: 0 };
    }

    if (notifier?.isConfigured()) {
      const ready = await notifier.ensureChatId();
      if (!ready) {
        console.log('[WARN] Telegram chat_id not found yet. Send /start to @NaukriHackBot and run: npm.cmd run telegram-setup');
      }
    }

    let actionCount = 0;
    const stats = {
      mode,
      evaluated: 0,
      applied: 0,
      dryRunMatched: 0,
      appliedJobs: [],
      externalJobs: [],
      skippedAlreadyApplied: 0,
      failedQuestions: 0,
      errors: 0,
    };

    for (const role of roles) {
      for (const location of locations) {
        if (actionCount >= limit) break;

        const searchUrl = buildNaukriSearchUrl({
          role,
          location,
          experienceYears: config.experienceYears,
          freshnessDays: config.freshnessDays,
        });

        console.log(`\n[SEARCH] Role="${role}" | Location="${location}"`);
        console.log(`         ${searchUrl}`);
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await checkForVerificationGate(page);

        for (let pageNo = 1; pageNo <= config.maxPagesPerQuery; pageNo++) {
          if (actionCount >= limit) break;

          const cards = await extractJobCards(page);
          console.log(`  Found ${cards.length} job cards on page ${pageNo}.`);

          for (const card of cards) {
            if (actionCount >= limit) break;
            stats.evaluated += 1;

            if (log.hasProcessed(card, { includeDryRuns: dryRun })) {
              continue;
            }

            const match = evaluateJobMatch(card, config, profile);
            if (!match.matched) {
              continue;
            }

            const result = await processJobPage(context, card, match, {
              config,
              profile,
              log,
              learnedStore,
              notifier,
              dryRun,
            });

            if (result.status === 'APPLIED') {
              actionCount += 1;
              stats.applied += 1;
              stats.appliedJobs.push(card);
            } else if (result.status === 'DRY_RUN') {
              actionCount += 1;
              stats.dryRunMatched += 1;
            } else if (result.status === 'SKIPPED_EXTERNAL') {
              stats.externalJobs.push({
                ...card,
                companyUrl: result.externalUrl || '',
                url: result.externalUrl || card.url,
              });
            } else if (result.status === 'SKIPPED_ALREADY_APPLIED') {
              stats.skippedAlreadyApplied += 1;
            } else if (result.status === 'FAILED_QUESTION') {
              stats.failedQuestions += 1;
            } else if (result.status === 'ERROR') {
              stats.errors += 1;
            }

            await humanPause(config);
          }

          if (pageNo < config.maxPagesPerQuery && actionCount < limit) {
            const nextBtn = page.locator('a:has-text("Next"), a[class*="next"]').first();
            const hasNext = await nextBtn.isVisible().catch(() => false);
            if (!hasNext) break;
            await nextBtn.click();
            await page.waitForTimeout(2500);
          }
        }
      }
      if (actionCount >= limit) break;
    }

    if (notifier?.isConfigured()) {
      const summaryRes = await notifier.notifySummary(stats);
      if (!summaryRes.ok && !summaryRes.skipped) {
        console.log(`[WARN] Telegram summary not sent: ${summaryRes.error}`);
      }
    }

    console.log(`\n[DONE] Mode=${mode} | Evaluated=${stats.evaluated} | ${dryRun ? 'Matched' : 'Applied'}=${actionCount}/${limit} | External=${stats.externalJobs.length}`);
    console.log(`Log saved to:\n  - ${config.appliedLogPath}\n  - ${config.appliedCsvPath}`);
    return { processed: stats.evaluated, appliedOrMatched: actionCount };
  } finally {
    await context.close().catch(() => {});
  }
}
