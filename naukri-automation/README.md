# Naukri Job Application Automation

Local Playwright (Node.js) automation that searches Naukri.com for jobs matching Deepika's resume (`../Resume/overleafTemplate.tex` / `../Resume/Deepika_CV .pdf`) and structured screening profile (`../Resume/Naukri job-application.json`), skips external company redirects, answers Naukri's screening chatbot questions, and logs every action to JSON and CSV.

## Prerequisites

- **Node.js 20+** (verified on Node `v24.14.0`)
- **Google Chrome** or **Microsoft Edge** installed locally
- First-time manual login to your Naukri account in the saved Chrome profile

## Quick Start (Single All-in-One Command)

Once you have sent `/start` to `@NaukriHackBot` on Telegram, run **one command** from either `ResumeBuilder\` or `ResumeBuilder\naukri-automation\`:

```powershell
npm.cmd start
```

This single command automatically:
1. Verifies your Telegram connection (`TELEGRAM_CHAT_ID`)
2. Checks your Naukri login (opens Chrome login if needed and saves your session)
3. Searches and matches jobs from your resume & JSON profile
4. Applies to Naukri-hosted jobs and answers screening questions
5. Skips external company-site jobs and sends their links to Telegram for manual apply
6. Saves logs to `data/applied-jobs.json` + `data/applied-jobs.csv` and sends a Telegram summary

### Optional / Advanced Commands

From `naukri-automation/`:

1. **Test matches without applying (`--dry-run`):**
   ```powershell
   npm.cmd run dry-run
   ```
   Or target a single role/location/limit:
   ```powershell
   node src/index.js --dry-run --role="Senior Frontend Developer" --location="Noida" --limit=5
   ```

2. **Log into Naukri only (`--login`) or connect Telegram only (`--telegram-setup`):**
   ```powershell
   npm.cmd run login
   npm.cmd run telegram-setup
   ```

3. **Run live apply with custom flags:**
   ```powershell
   node src/index.js --apply --limit=5
   ```

4. **Run unit tests:**
   ```powershell
   npm.cmd test
   ```

## Configuration & Profile Overrides

Edit `config.json` to customize:
- `maxApplicationsPerRun` (default `15`)
- `searchRoles` and `searchLocations`
- `requiredAnyKeywords` and `excludeTitleKeywords`
- `skipExternalApply` (default `true`)
- `pauseOnUnknownQuestion` (default `true` — asks you in the terminal if Naukri asks a new screening question not covered by your JSON)
- `profileOverrides`: resolves discrepancies between `Resume/Naukri job-application.json` and `Resume/overleafTemplate.tex` (currently defaulted to `Noida`, `13 LPA`, `20 LPA` within `18-25 LPA`, `0` days notice, `2022` graduation year, `React 5 yrs`, `Node.js 3 yrs`).

## Output Logs

Every evaluated/applied job is recorded in:
- `data/applied-jobs.json`
- `data/applied-jobs.csv` (openable in Excel/Sheets)

Already-applied or previously processed jobs are automatically skipped on future `--apply` runs.
