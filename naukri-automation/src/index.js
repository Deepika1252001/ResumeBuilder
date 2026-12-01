import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { loadAutomationContext } from './config.js';
import { runNaukriAutomation } from './naukri.js';
import { ApplicationLog, LearnedAnswersStore } from './storage.js';
import { TelegramNotifier } from './telegram.js';

function parseArgs(argv) {
  const args = {
    mode: null,
    role: undefined,
    location: undefined,
    limit: undefined,
    help: false,
  };

  for (const token of argv) {
    if (token === '--login') args.mode = 'login';
    else if (token === '--telegram-setup') args.mode = 'telegram-setup';
    else if (token === '--dry-run') args.mode = 'dry-run';
    else if (token === '--apply') args.mode = 'apply';
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token.startsWith('--role=')) args.role = token.slice('--role='.length);
    else if (token.startsWith('--location=')) args.location = token.slice('--location='.length);
    else if (token.startsWith('--limit=')) {
      const parsed = Number(token.slice('--limit='.length));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --limit value: ${token}`);
      }
      args.limit = parsed;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

function printUsage() {
  console.log(`
Naukri Job Application Automation

Usage:
  node src/index.js --login                      Open Chrome to log into Naukri and save session
  node src/index.js --telegram-setup             Verify @NaukriHackBot and save your Telegram chat ID
  node src/index.js --dry-run [options]          Search & evaluate matching jobs without applying
  node src/index.js --apply [options]            Apply to matching Naukri-hosted jobs

Options:
  --role="Frontend Developer"    Override search roles for this run
  --location="Noida"             Override search locations for this run
  --limit=10                     Override maxApplicationsPerRun
  --help                         Show this help message
`);
}

async function runTelegramSetup(notifier) {
  if (!notifier.botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is missing in .env');
  }

  const me = await notifier.getBotInfo();
  if (!me?.ok) {
    throw new Error(`Telegram bot token verification failed: ${me?.description ?? 'unknown error'}`);
  }
  console.log(`[OK] Verified Telegram bot: @${me.result.username} (${me.result.first_name})`);

  let ready = await notifier.ensureChatId();
  if (!ready) {
    console.log(`\nOpen https://t.me/${me.result.username} in Telegram and send /start (or any message).`);
    if (input.isTTY) {
      const rl = readline.createInterface({ input, output });
      await rl.question('Once you have sent /start in Telegram, press Enter here to connect...');
      rl.close();
      ready = await notifier.ensureChatId();
    }
  }

  if (!ready) {
    throw new Error(`No chat found yet. Please send /start to @${me.result.username} and run npm.cmd run telegram-setup again.`);
  }

  console.log(`[OK] Saved TELEGRAM_CHAT_ID=${notifier.chatId} to ${notifier.envPath}`);
  const testRes = await notifier.sendMessage(
    '✅ <b>NaukriHackBot connected!</b>\nYou will receive updates here for applied Naukri jobs and external company-site jobs.',
  );
  if (!testRes.ok) {
    throw new Error(`Connected chat ID, but test message failed: ${testRes.error}`);
  }
  console.log('[OK] Sent confirmation message to your Telegram chat.');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.mode) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const { config, profile } = loadAutomationContext();
  const notifier = new TelegramNotifier(config.telegram);

  if (args.mode === 'telegram-setup') {
    await runTelegramSetup(notifier);
    return;
  }

  const log = new ApplicationLog(config.appliedLogPath, config.appliedCsvPath);
  const learnedStore = new LearnedAnswersStore(config.learnedAnswersPath);

  console.log(`Candidate: ${profile.resolved.fullName} | Exp: ${profile.resolved.totalExperienceYears} yrs | Current Location: ${profile.resolved.currentLocation}`);
  console.log(`Mode: ${args.mode.toUpperCase()} | Skip external sites: ${config.skipExternalApply} | Telegram: ${notifier.isConfigured() ? 'enabled' : 'disabled'}`);

  await runNaukriAutomation({
    config,
    profile,
    log,
    learnedStore,
    notifier,
    mode: args.mode,
    roleFilter: args.role,
    locationFilter: args.location,
    limitOverride: args.limit,
  });
}

main().catch((err) => {
  console.error(`\n[FATAL] ${err.message}`);
  process.exitCode = 1;
});
