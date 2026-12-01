import fs from 'node:fs';
import path from 'node:path';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const MAX_MESSAGE_LEN = 3900;

/**
 * Escape HTML special characters for Telegram HTML parse mode.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Persist or update a key=value line inside a .env file.
 * @param {string} envPath
 * @param {string} key
 * @param {string} value
 */
export function upsertEnvVar(envPath, key, value) {
  const line = `${key}=${value}`;
  if (!fs.existsSync(envPath)) {
    fs.mkdirSync(path.dirname(envPath), { recursive: true });
    fs.writeFileSync(envPath, `${line}\n`, 'utf8');
    return;
  }

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  let replaced = false;
  const updated = lines.map((existing) => {
    if (existing.trim().startsWith(`${key}=`)) {
      replaced = true;
      return line;
    }
    return existing;
  });

  if (!replaced) {
    if (updated.length > 0 && updated[updated.length - 1] === '') {
      updated[updated.length - 1] = line;
    } else {
      updated.push(line);
    }
  }

  const content = `${updated.join('\n').replace(/\n+$/, '')}\n`;
  fs.writeFileSync(envPath, content, 'utf8');
}

/**
 * Format a Telegram message for a Naukri-applied job.
 * @param {object} job
 * @param {string} [reason]
 * @returns {string}
 */
export function formatAppliedMessage(job, reason = '') {
  const lines = [
    '✅ <b>Applied on Naukri</b>',
    `<b>Role:</b> ${escapeHtml(job.title)}`,
    `<b>Company:</b> ${escapeHtml(job.company || 'N/A')}`,
    `<b>Location:</b> ${escapeHtml(job.location || 'N/A')}`,
    `<b>Experience:</b> ${escapeHtml(job.experience || 'N/A')}`,
  ];
  if (reason) {
    lines.push(`<b>Note:</b> ${escapeHtml(reason)}`);
  }
  if (job.url) {
    lines.push(`<a href="${escapeHtml(job.url)}">Open Naukri Listing</a>`);
  }
  return lines.join('\n');
}

/**
 * Format a Telegram message for an external company-site job using the company career page URL.
 * @param {object} job
 * @param {string | null} [externalUrl]
 * @returns {string}
 */
export function formatExternalJobMessage(job, externalUrl = null) {
  const targetUrl = externalUrl || job.companyUrl || job.url;
  const isCareerUrl = Boolean((externalUrl || job.companyUrl) && targetUrl !== job.url);
  const lines = [
    '🌐 <b>Company Career Site Apply</b>',
    `<b>Role:</b> ${escapeHtml(job.title)}`,
    `<b>Company:</b> ${escapeHtml(job.company || 'N/A')}`,
    `<b>Location:</b> ${escapeHtml(job.location || 'N/A')}`,
    `<b>Experience:</b> ${escapeHtml(job.experience || 'N/A')}`,
  ];
  if (targetUrl) {
    lines.push(
      isCareerUrl
        ? `<a href="${escapeHtml(targetUrl)}">Open Company Career Page</a>`
        : `<a href="${escapeHtml(targetUrl)}">Open Job Link (Career URL unavailable)</a>`,
    );
  }
  return lines.join('\n');
}

/**
 * Format a Telegram message for a dry-run job match.
 * @param {object} job
 * @param {string} applyType
 * @param {string} reason
 * @returns {string}
 */
export function formatDryRunMessage(job, applyType, reason) {
  const lines = [
    `🧪 <b>[DRY-RUN] ${escapeHtml(applyType)}</b>`,
    `<b>Role:</b> ${escapeHtml(job.title)}`,
    `<b>Company:</b> ${escapeHtml(job.company || 'N/A')}`,
    `<b>Location:</b> ${escapeHtml(job.location || 'N/A')}`,
    `<b>Experience:</b> ${escapeHtml(job.experience || 'N/A')}`,
    `<b>Match:</b> ${escapeHtml(reason)}`,
  ];
  if (job.url) {
    lines.push(`<a href="${escapeHtml(job.url)}">Open Naukri Listing</a>`);
  }
  return lines.join('\n');
}

/**
 * Format an end-of-run summary message for Telegram.
 * @param {object} stats
 * @returns {string}
 */
export function formatRunSummary(stats) {
  const lines = [
    `📊 <b>Naukri Automation Summary (${escapeHtml(stats.mode.toUpperCase())})</b>`,
    `• Evaluated cards: <b>${stats.evaluated}</b>`,
    `• Applied on Naukri: <b>${stats.applied}</b>`,
    `• Company site (manual apply): <b>${stats.externalJobs.length}</b>`,
    `• Already applied skipped: <b>${stats.skippedAlreadyApplied}</b>`,
    `• Unanswered question / failed: <b>${stats.failedQuestions}</b>`,
  ];

  if (stats.dryRunMatched > 0) {
    lines.push(`• Dry-run Naukri matches: <b>${stats.dryRunMatched}</b>`);
  }
  if (stats.errors > 0) {
    lines.push(`• Errors: <b>${stats.errors}</b>`);
  }

  if (stats.appliedJobs.length > 0) {
    lines.push('', '<b>Applied Jobs:</b>');
    for (const j of stats.appliedJobs.slice(0, 10)) {
      lines.push(`• <a href="${escapeHtml(j.url)}">${escapeHtml(j.title)}</a> — ${escapeHtml(j.company || 'N/A')}`);
    }
    if (stats.appliedJobs.length > 10) {
      lines.push(`…and ${stats.appliedJobs.length - 10} more (see applied-jobs.csv)`);
    }
  }

  if (stats.externalJobs.length > 0) {
    lines.push('', '<b>Company Career Site Jobs to Apply:</b>');
    for (const j of stats.externalJobs.slice(0, 10)) {
      const targetUrl = j.companyUrl || j.externalUrl || j.url;
      lines.push(`• <a href="${escapeHtml(targetUrl)}">${escapeHtml(j.title)}</a> — ${escapeHtml(j.company || 'N/A')}`);
    }
    if (stats.externalJobs.length > 10) {
      lines.push(`…and ${stats.externalJobs.length - 10} more (see applied-jobs.csv)`);
    }
  }

  const text = lines.join('\n');
  return text.length > MAX_MESSAGE_LEN
    ? `${text.slice(0, MAX_MESSAGE_LEN - 20)}\n…(truncated)`
    : text;
}

/**
 * Telegram Bot API client for sending Naukri job updates.
 */
export class TelegramNotifier {
  /**
   * @param {{ enabled?: boolean, botToken?: string, chatId?: string, envPath?: string, notifyOnApplied?: boolean, notifyOnExternal?: boolean, notifyOnDryRun?: boolean, notifyOnSummary?: boolean }} options
   * @param {(url: string, init?: RequestInit) => Promise<Response>} [fetchImpl]
   */
  constructor(options = {}, fetchImpl = globalThis.fetch) {
    this.enabled = Boolean(options.enabled);
    this.botToken = (options.botToken ?? '').trim();
    this.chatId = (options.chatId ?? '').trim();
    this.envPath = options.envPath ?? '';
    this.notifyOnApplied = options.notifyOnApplied !== false;
    this.notifyOnExternal = options.notifyOnExternal !== false;
    this.notifyOnDryRun = options.notifyOnDryRun !== false;
    this.notifyOnSummary = options.notifyOnSummary !== false;
    this.fetch = fetchImpl;
  }

  isConfigured() {
    return this.enabled && Boolean(this.botToken);
  }

  async callApi(method, payload = undefined) {
    if (!this.botToken) {
      return { ok: false, description: 'Missing Telegram bot token' };
    }
    const url = `${TELEGRAM_API_BASE}/bot${this.botToken}/${method}`;
    const init = payload
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : { method: 'GET' };

    const res = await this.fetch(url, init);
    const data = await res.json();
    return data;
  }

  async getBotInfo() {
    return this.callApi('getMe');
  }

  /**
   * Look up the latest chat_id from recent bot updates (after user clicked Start / sent a message).
   * @returns {Promise<{ chatId: string, username?: string, firstName?: string } | null>}
   */
  async discoverChatId() {
    const data = await this.callApi('getUpdates', { limit: 25, allowed_updates: ['message', 'my_chat_member'] });
    if (!data?.ok || !Array.isArray(data.result)) {
      return null;
    }

    for (let i = data.result.length - 1; i >= 0; i--) {
      const upd = data.result[i];
      const chat = upd.message?.chat ?? upd.my_chat_member?.chat;
      if (chat?.id !== undefined && chat?.id !== null) {
        return {
          chatId: String(chat.id),
          username: chat.username,
          firstName: chat.first_name,
        };
      }
    }
    return null;
  }

  /**
   * Ensure chatId is available, auto-discovering and persisting to .env if needed.
   * @returns {Promise<boolean>}
   */
  async ensureChatId() {
    if (!this.isConfigured()) return false;
    if (this.chatId) return true;

    const discovered = await this.discoverChatId().catch(() => null);
    if (!discovered?.chatId) return false;

    this.chatId = discovered.chatId;
    if (this.envPath) {
      upsertEnvVar(this.envPath, 'TELEGRAM_CHAT_ID', this.chatId);
    }
    return true;
  }

  /**
   * Send an HTML message to the configured Telegram chat without throwing on network failures.
   * @param {string} htmlText
   * @returns {Promise<{ ok: boolean, error?: string }>}
   */
  async sendMessage(htmlText) {
    if (!this.isConfigured()) {
      return { ok: false, error: 'Telegram notifications disabled or bot token missing' };
    }
    const ready = await this.ensureChatId();
    if (!ready) {
      return {
        ok: false,
        error: 'Telegram chat_id not set yet. Send /start to @NaukriHackBot and run: npm.cmd run telegram-setup',
      };
    }

    try {
      const result = await this.callApi('sendMessage', {
        chat_id: this.chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (!result?.ok) {
        return { ok: false, error: result?.description ?? 'Telegram API error' };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async notifyApplied(job, reason) {
    if (!this.notifyOnApplied) return { ok: false, skipped: true };
    return this.sendMessage(formatAppliedMessage(job, reason));
  }

  async notifyExternal(job, externalUrl = null) {
    if (!this.notifyOnExternal) return { ok: false, skipped: true };
    return this.sendMessage(formatExternalJobMessage(job, externalUrl));
  }

  async notifyDryRun(job, applyType, reason) {
    if (!this.notifyOnDryRun) return { ok: false, skipped: true };
    return this.sendMessage(formatDryRunMessage(job, applyType, reason));
  }

  async notifySummary(stats) {
    if (!this.notifyOnSummary) return { ok: false, skipped: true };
    return this.sendMessage(formatRunSummary(stats));
  }
}
