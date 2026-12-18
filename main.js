/*
 QUOTEFORGE TELEGRAM BOT - MULTI-ADMIN VERSION
 Copy this file into main.js. Keep credentials in .env, never in this file.

 Install:
   npm install node-telegram-bot-api axios sharp fluent-ffmpeg ffmpeg-static dotenv

 .env required:
   TELEGRAM_TOKEN=...
   OTP_BOT_TOKEN=...
   GROQ_API_KEY=...
   CHANNEL_USERNAME=@quoteforgedaily
   CHANNEL_LINK=https://t.me/quoteforgedaily
   ADMIN_ID=6328132651
   ADMIN_IDS=6328132651,7343089962
   ADMIN_PASSWORD=...
   ADMIN_ALERT_PHONE=...
   EAZI_SMS_API_KEY=...
   EAZI_SMS_SENDER_ID=...
   SMS_ALERTS_ENABLED=true
   CHANNEL_STICKER_FILE_ID=optional_telegram_animated_sticker_file_id

 Group promotion: add QuoteForge to a public group, then add its @username in the admin dashboard.
 Candidate groups are checked and require your approval before a one-time promotion.

 For the animated sticker, obtain a real sticker file_id from Telegram and put it
 in CHANNEL_STICKER_FILE_ID. Text characters themselves cannot animate in Telegram.
*/

require('dotenv').config();

const TelegramBotModule = require('node-telegram-bot-api');
const TelegramBot = TelegramBotModule.default || TelegramBotModule.TelegramBot || TelegramBotModule;
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const axios = require('axios');

if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath);

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const OTP_BOT_TOKEN = process.env.OTP_BOT_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const CHANNEL_USERNAME = process.env.CHANNEL_USERNAME || '@quoteforgedaily';
const CHANNEL_LINK = process.env.CHANNEL_LINK || 'https://t.me/quoteforgedaily';
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
const ADMIN_IDS = new Set(
  (process.env.ADMIN_IDS || String(ADMIN_ID))
    .split(',')
    .map(x => Number(x.trim()))
    .filter(x => Number.isSafeInteger(x) && x > 0)
);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_ALERT_PHONE = process.env.ADMIN_ALERT_PHONE || '';
const EAZI_SMS_API_KEY = process.env.EAZI_SMS_API_KEY || '';
const EAZI_SMS_SENDER_ID = process.env.EAZI_SMS_SENDER_ID || '';
const SMS_ALERTS_ENABLED = String(process.env.SMS_ALERTS_ENABLED || '').toLowerCase() === 'true';
const SMS_ALERTS_READY = SMS_ALERTS_ENABLED && Boolean(ADMIN_ALERT_PHONE && EAZI_SMS_API_KEY && EAZI_SMS_SENDER_ID);
const CHANNEL_STICKER_FILE_ID = process.env.CHANNEL_STICKER_FILE_ID || '';
const isAdmin = id => ADMIN_IDS.has(Number(id));

if (!TELEGRAM_TOKEN || !OTP_BOT_TOKEN || !GROQ_API_KEY || !ADMIN_IDS.size || !ADMIN_PASSWORD) {
  console.error('Missing .env settings. Check bot tokens, GROQ_API_KEY, ADMIN_IDS and ADMIN_PASSWORD.');
  process.exit(1);
}

const bot = new TelegramBot(TELEGRAM_TOKEN, {
  polling: true,
  request: { agentOptions: { keepAlive: true, family: 4 } }
});
const otpBot = new TelegramBot(OTP_BOT_TOKEN, { polling: true });

const dataFolder = path.join(__dirname, 'data');
const mediaFolder = path.join(dataFolder, 'media');
const outputFolder = path.join(dataFolder, 'output');
const usersFile = path.join(dataFolder, 'users.json');
const advertsFile = path.join(dataFolder, 'adverts.json');
const paymentsFile = path.join(dataFolder, 'payments.json');
const autoPostFile = path.join(dataFolder, 'autopost.json');
const groupsFile = path.join(dataFolder, 'promotion-groups.json');
const groupCampaignsFile = path.join(dataFolder, 'group-campaigns.json');
const PAYMENT_NAME = 'GERALD ANYANE ASARE';
const PAYMENT_NUMBER = '0592805414';

for (const folder of [dataFolder, mediaFolder, outputFolder]) fs.mkdirSync(folder, { recursive: true });
for (const file of [usersFile, advertsFile, paymentsFile, autoPostFile, groupsFile, groupCampaignsFile]) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]', 'utf8');
}

const pendingMedia = new Map();
const adminState = new Map();
const processingUsers = new Set();
const paymentState = new Map();
const adminAuth = new Set();
const recentAlerts = new Map();
let groupCampaignBusy = false;

function readJSON(file, fallback = []) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.error(`Could not read ${path.basename(file)}:`, e.message); return fallback; }
}
function writeJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8'); }
const getUsers = () => readJSON(usersFile);
const saveUsers = x => writeJSON(usersFile, x);
const getAds = () => readJSON(advertsFile);
const saveAds = x => writeJSON(advertsFile, x);
const getPayments = () => readJSON(paymentsFile);
const savePayments = x => writeJSON(paymentsFile, x);
function getAutoPost() {
  return readJSON(autoPostFile, [{ enabled: false, intervalMinutes: 7, lastPostedAt: 0 }])[0] ||
    { enabled: false, intervalMinutes: 7, lastPostedAt: 0 };
}
const saveAutoPost = x => writeJSON(autoPostFile, [x]);
const getPromotionGroups = () => readJSON(groupsFile);
const savePromotionGroups = x => writeJSON(groupsFile, x);
const getGroupCampaigns = () => readJSON(groupCampaignsFile);
const saveGroupCampaigns = x => writeJSON(groupCampaignsFile, x);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function groupPromotionKeyboard() {
  return { inline_keyboard: [
    [{ text: '➕ Add public group', callback_data: 'admin_group_add' }],
    [{ text: '📋 Review pending groups', callback_data: 'admin_group_pending' }],
    [{ text: '✅ Approved groups', callback_data: 'admin_group_list' }],
    [{ text: '📨 Create promotion', callback_data: 'admin_group_campaign' }],
    [{ text: '📜 Promotion history', callback_data: 'admin_group_history' }],
    [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]
  ] };
}

function parsePublicGroupUsername(input) {
  const value = String(input || '').trim();
  const match = value.match(/^(?:https?:\/\/(?:www\.)?t\.me\/)?@?([A-Za-z0-9_]{5,32})\/?$/i);
  return match ? `@${match[1]}` : null;
}

async function inspectPromotionGroup(username) {
  const chat = await bot.getChat(username);
  if (!['group', 'supergroup'].includes(chat.type)) {
    throw new Error('That link is not a group. Channels are not eligible.');
  }
  // Require Telegram to explicitly confirm that ordinary members may chat.
  if (chat.permissions?.can_send_messages !== true) {
    throw new Error('This group does not explicitly allow ordinary members to send messages, or Telegram did not provide that permission.');
  }
  const me = await bot.getMe();
  const member = await bot.getChatMember(chat.id, me.id);
  if (!['member', 'administrator', 'creator'].includes(member.status)) {
    throw new Error('QuoteForge is not in that group yet. A group administrator must add it first.');
  }
  if (member.status === 'member' && member.can_send_messages === false) {
    throw new Error('QuoteForge is restricted from sending messages in this group.');
  }
  return {
    chatId: chat.id,
    title: chat.title || username,
    username: chat.username ? `@${chat.username}` : username,
    type: chat.type,
    status: 'pending',
    addedAt: Date.now(),
    lastCheckedAt: Date.now()
  };
}

async function canQuoteForgePost(group) {
  try {
    const chat = await bot.getChat(group.chatId);
    if (!['group', 'supergroup'].includes(chat.type)) return false;
    // Do not post in announcement-only or otherwise read-only groups.
    if (chat.permissions?.can_send_messages !== true) return false;
    const me = await bot.getMe();
    const member = await bot.getChatMember(group.chatId, me.id);
    if (!['member', 'administrator', 'creator'].includes(member.status)) return false;
    if (member.status === 'member' && member.can_send_messages === false) return false;
    return true;
  } catch (error) {
    console.error(`Group permission check failed for ${group.chatId}:`, error.message);
    return false;
  }
}

function campaignControlKeyboard(id, status = 'sending') {
  if (status === 'paused') return { inline_keyboard: [[
    { text: '▶️ Resume', callback_data: `admin_group_resume_${id}` },
    { text: '⏹ Stop', callback_data: `admin_group_stop_${id}` }
  ]] };
  return { inline_keyboard: [[
    { text: '⏸ Pause', callback_data: `admin_group_pause_${id}` },
    { text: '⏹ Stop', callback_data: `admin_group_stop_${id}` }
  ]] };
}

async function runGroupPromotion(campaignId, adminChatId) {
  if (groupCampaignBusy) return bot.sendMessage(adminChatId, 'A group promotion is already running.');
  let campaigns = getGroupCampaigns();
  let campaign = campaigns.find(x => x.id === campaignId);
  if (!campaign || !['approved', 'paused'].includes(campaign.status)) {
    return bot.sendMessage(adminChatId, 'This campaign is not ready to run.');
  }

  groupCampaignBusy = true;
  campaign.status = 'sending';
  campaign.startedAt = campaign.startedAt || Date.now();
  campaign.updatedAt = Date.now();
  campaign.sentTo = Array.isArray(campaign.sentTo) ? campaign.sentTo : [];
  campaign.results = Array.isArray(campaign.results) ? campaign.results : [];
  saveGroupCampaigns(campaigns);

  const targetIds = Array.isArray(campaign.targetGroupIds)
    ? campaign.targetGroupIds.slice(0, 10)
    : getPromotionGroups().filter(g => g.status === 'approved').slice(0, 10).map(g => g.chatId);
  campaign.targetGroupIds = targetIds;
  saveGroupCampaigns(campaigns);

  await bot.sendMessage(adminChatId,
    `📨 Campaign ${campaignId} is running. It will contact up to ${targetIds.length} approved groups once. You can pause or stop it here.`,
    { reply_markup: campaignControlKeyboard(campaignId) });

  try {
    for (const groupId of targetIds) {
      campaigns = getGroupCampaigns();
      campaign = campaigns.find(x => x.id === campaignId);
      if (!campaign || campaign.status !== 'sending') break;
      if (campaign.sentTo.includes(groupId)) continue; // persistent duplicate protection

      const groups = getPromotionGroups();
      const group = groups.find(g => Number(g.chatId) === Number(groupId) && g.status === 'approved');
      if (!group) {
        const log = getGroupCampaigns();
        const current = log.find(x => x.id === campaignId);
        if (current) {
          current.results = Array.isArray(current.results) ? current.results : [];
          current.results.push({ chatId: groupId, status: 'skipped', reason: 'Group is no longer approved', at: Date.now() });
          current.skippedCount = (current.skippedCount || 0) + 1;
          saveGroupCampaigns(log);
        }
        continue;
      }

      try {
        if (!await canQuoteForgePost(group)) {
          const latestGroups = getPromotionGroups();
          const record = latestGroups.find(g => Number(g.chatId) === Number(groupId));
          if (record) { record.status = 'needs_attention'; record.lastError = 'Group is not currently eligible for posting'; savePromotionGroups(latestGroups); }
          const log = getGroupCampaigns();
          const current = log.find(x => x.id === campaignId);
          if (current) {
            current.results = Array.isArray(current.results) ? current.results : [];
            current.results.push({ chatId: groupId, status: 'skipped', reason: 'Permission check failed', at: Date.now() });
            current.skippedCount = (current.skippedCount || 0) + 1;
            saveGroupCampaigns(log);
          }
        } else {
          const beforeSend = getGroupCampaigns().find(x => x.id === campaignId);
          if (!beforeSend || beforeSend.status !== 'sending') break;
          await bot.sendMessage(groupId, campaign.text, { disable_web_page_preview: true });
          const latestCampaigns = getGroupCampaigns();
          const latestCampaign = latestCampaigns.find(x => x.id === campaignId);
          if (latestCampaign) {
            latestCampaign.sentTo = Array.isArray(latestCampaign.sentTo) ? latestCampaign.sentTo : [];
            if (!latestCampaign.sentTo.includes(groupId)) {
              latestCampaign.sentTo.push(groupId);
              latestCampaign.sentCount = (latestCampaign.sentCount || 0) + 1;
            }
            latestCampaign.results = Array.isArray(latestCampaign.results) ? latestCampaign.results : [];
            latestCampaign.results.push({ chatId: groupId, status: 'sent', at: Date.now() });
            latestCampaign.updatedAt = Date.now();
            saveGroupCampaigns(latestCampaigns);
          }
        }
      } catch (error) {
        const log = getGroupCampaigns();
        const current = log.find(x => x.id === campaignId);
        if (current) {
          current.results = Array.isArray(current.results) ? current.results : [];
          current.results.push({ chatId: groupId, status: 'failed', reason: String(error.message || error).slice(0, 250), at: Date.now() });
          current.failedCount = (current.failedCount || 0) + 1;
          saveGroupCampaigns(log);
        }
        const latestGroups = getPromotionGroups();
        const record = latestGroups.find(g => Number(g.chatId) === Number(groupId));
        if (record) { record.lastError = String(error.message || error).slice(0, 250); record.lastAttemptAt = Date.now(); savePromotionGroups(latestGroups); }
      }
      // Reload before persisting so a concurrent pause/stop click is not overwritten.
      const persistedCampaigns = getGroupCampaigns();
      const persistedCampaign = persistedCampaigns.find(x => x.id === campaignId);
      if (persistedCampaign) {
        persistedCampaign.updatedAt = Date.now();
        saveGroupCampaigns(persistedCampaigns);
      }
      await sleep(2500);
    }

    campaigns = getGroupCampaigns();
    campaign = campaigns.find(x => x.id === campaignId);
    if (campaign) {
      if (campaign.status === 'sending') {
        campaign.status = 'completed';
        campaign.finishedAt = Date.now();
      }
      campaign.updatedAt = Date.now();
      saveGroupCampaigns(campaigns);
      await bot.sendMessage(adminChatId,
        `Promotion ${campaign.status}.\nSent: ${campaign.sentCount || 0}\nFailed: ${campaign.failedCount || 0}\nSkipped: ${campaign.skippedCount || 0}\nAlready sent groups will not receive this campaign again.`,
        { reply_markup: campaign.status === 'paused' ? campaignControlKeyboard(campaignId, 'paused') : groupPromotionKeyboard() });
      void sendAlert(`Group promotion ${campaign.status}`, `Campaign ${campaignId}: ${campaign.sentCount || 0} sent, ${campaign.failedCount || 0} failed, ${campaign.skippedCount || 0} skipped`);
    }
  } finally {
    groupCampaignBusy = false;
  }
}
const hasPremium = user => Number(user?.premiumUntil || 0) > Date.now();

function escapeHTML(value = '') {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function adminKeyboard() {
  return { inline_keyboard: [
    [{ text: '➕ Add Advert', callback_data: 'admin_ad_new', style: 'primary' }],
    [{ text: '📋 Manage Adverts', callback_data: 'admin_ad_list' }],
    [{ text: '📣 Broadcast to Channel', callback_data: 'admin_broadcast' }],
    [{ text: '👥 Group Promotion', callback_data: 'admin_groups' }],
    [{ text: '💳 Pending Payments', callback_data: 'admin_payments' }],
    [{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }],
    [{ text: '📲 Test SMS', callback_data: 'admin_test_sms', style: 'success' }],
    [{ text: '🚪 Logout', callback_data: 'admin_logout', style: 'danger' }]
  ] };
}
function sendAdminDashboard(chatId) {
  return bot.sendMessage(chatId, '<b>👑 QUOTEFORGE ADMIN DASHBOARD</b>\nChoose an action:', {
    parse_mode: 'HTML', reply_markup: adminKeyboard()
  });
}
function mainMenuKeyboard() {
  return { inline_keyboard: [
    [{ text: '✨ Create Quote', callback_data: 'ui_create' }, { text: '👤 My Profile', callback_data: 'ui_profile' }],
    [{ text: '💎 Premium', callback_data: 'ui_premium' }, { text: '⚙️ Settings', callback_data: 'ui_settings' }],
    [{ text: '📖 How to Use', callback_data: 'ui_help' }, { text: '🆘 Support', callback_data: 'ui_support' }]
  ] };
}
function sendMainMenu(chatId, messageId = null) {
  const text = '<b>⚡ QUOTEFORGE</b>\n<i>Your ideas. Beautifully forged.</i>\n\nChoose an option below to get started.';
  const options = { parse_mode: 'HTML', reply_markup: mainMenuKeyboard() };
  if (messageId) return bot.editMessageText(text, { ...options, chat_id: chatId, message_id: messageId })
    .catch(() => bot.sendMessage(chatId, text, options));
  return bot.sendMessage(chatId, text, options);
}
function premiumPlansKeyboard() {
  return { inline_keyboard: [
    [{ text: '💎 Monthly Premium - GH₵20', callback_data: 'premium_monthly', style: 'primary' }],
    [{ text: '👑 Yearly Premium - GH₵180', callback_data: 'premium_yearly', style: 'success' }],
    [{ text: '🔙 Main Menu', callback_data: 'ui_home' }]
  ] };
}
function joinKeyboard() {
  return { inline_keyboard: [
    [{ text: '📢 Join Channel', url: CHANNEL_LINK }],
    [{ text: '✅ Check Join', callback_data: 'check_join', style: 'success' }]
  ] };
}
async function isUserInChannel(chatId) {
  try {
    const member = await bot.getChatMember(CHANNEL_USERNAME, chatId);
    return ['creator', 'administrator', 'member'].includes(member.status);
  } catch (e) { console.error('Channel membership check failed:', e.message); return false; }
}
function getDarkness(value) {
  const n = Number(value);
  if (![0, 0.2, 0.4, 0.6].includes(n)) throw new Error('Invalid darkness level.');
  return n;
}
function darknessKeyboard(chatId) {
  return { inline_keyboard: [
    [{ text: '0% Original', callback_data: `gen_0_${chatId}` }, { text: '20% Light', callback_data: `gen_0.2_${chatId}` }],
    [{ text: '40% Medium', callback_data: `gen_0.4_${chatId}` }, { text: '60% Dark', callback_data: `gen_0.6_${chatId}` }],
    [{ text: '❌ Cancel', callback_data: `cancel_${chatId}`, style: 'danger' }]
  ] };
}
function wrapText(text, maxLength = 32) {
  const lines = []; let line = '';
  for (const word of String(text).split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= maxLength) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}
function makeQuoteSVG(content) {
  const lines = wrapText(content.text, 32);
  const startY = 500 - (lines.length * 45) / 2;
  let textSVG = '';
  lines.forEach((line, i) => {
    const displayed = `${i === 0 ? '"' : ''}${line}${i === lines.length - 1 ? '"' : ''}`;
    textSVG += `<text x="540" y="${startY + i * 45}" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" fill="white" stroke="black" stroke-width=".8" paint-order="stroke">${escapeHTML(displayed)}</text>`;
  });
  textSVG += `<text x="540" y="${startY + lines.length * 45 + 48}" text-anchor="middle" font-family="Arial,sans-serif" font-size="24" fill="white" stroke="black" stroke-width=".8" paint-order="stroke">— ${escapeHTML(content.author || 'QuoteForge')}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">${textSVG}</svg>`;
}
function makeCaption(content) {
  return `<b>📝 "${escapeHTML(content.text)}"</b>\n— <i>${escapeHTML(content.author || 'QuoteForge')}</i>\n\n📱 <b>Caption:</b>\n${escapeHTML(content.caption || '')}\n\n🏷️ <b>Hashtags:</b>\n${escapeHTML(content.hashtags || '#QuoteForge')}`;
}
async function generateImage(content, backgroundPath = null, darkness = 0) {
  const outputPath = path.join(outputFolder, `quote_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  const svg = Buffer.from(makeQuoteSVG(content));
  if (backgroundPath && fs.existsSync(backgroundPath)) {
    await sharp(backgroundPath).resize(1080, 1080, { fit: 'cover' }).composite([
      { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080"><rect width="1080" height="1080" fill="black" opacity="${darkness}"/></svg>`) },
      { input: svg }
    ]).jpeg({ quality: 90 }).toFile(outputPath);
  } else {
    const bg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#172554"/><stop offset="100%" stop-color="#111827"/></linearGradient></defs><rect width="1080" height="1080" fill="url(#g)"/></svg>');
    await sharp(bg).composite([{ input: svg }]).jpeg({ quality: 90 }).toFile(outputPath);
  }
  return outputPath;
}
async function generateVideo(content, videoPath, darkness = 0) {
  const outputPath = path.join(outputFolder, `quote_video_${Date.now()}.mp4`);
  const overlayPath = path.join(outputFolder, `overlay_${Date.now()}.svg`);
  fs.writeFileSync(overlayPath, makeQuoteSVG(content), 'utf8');
  await new Promise((resolve, reject) => {
    ffmpeg(videoPath).input(overlayPath)
      .complexFilter([
        { filter: 'scale', options: '1080:1080:force_original_aspect_ratio=decrease', inputs: '0:v', outputs: 'scaled' },
        { filter: 'pad', options: '1080:1080:(ow-iw)/2:(oh-ih)/2', inputs: 'scaled', outputs: 'padded' },
        { filter: 'drawbox', options: `x=0:y=0:w=iw:h=ih:color=black@${darkness}:t=fill`, inputs: 'padded', outputs: 'darkened' },
        { filter: 'overlay', options: '0:0', inputs: ['darkened', '1:v'], outputs: 'final' }
      ])
      .outputOptions(['-map [final]', '-map 0:a?', '-c:v libx264', '-preset veryfast', '-crf 23', '-c:a aac', '-shortest'])
      .save(outputPath)
      .on('end', () => { try { fs.unlinkSync(overlayPath); } catch {} resolve(); })
      .on('error', e => { try { fs.unlinkSync(overlayPath); } catch {} reject(e); });
  });
  return outputPath;
}
async function generateContent(userInput) {
  const dash = userInput.match(/^(.+?)\s[-—]\s(.+)$/);
  const quote = dash ? dash[1].trim().replace(/^["']|["']$/g, '') : userInput;
  const author = dash ? dash[2].trim() : 'QuoteForge';
  const prompt = dash
    ? `Write a short social media caption and 5-8 hashtags for this quote: "${quote}" by ${author}. Return exactly:\nCAPTION: ...\nHASHTAGS: ...`
    : `Create a short original motivational quote about ${userInput}. Return only the quote, no explanation.`;
  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: prompt }], temperature: dash ? 0.7 : 0.8
    }, { headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' }, timeout: 60000 });
    const result = String(response.data.choices?.[0]?.message?.content || '').trim();
    if (!result) throw new Error('AI returned an empty response.');
    if (!dash) return { text: result.replace(/^["']|["']$/g, ''), author, caption: 'Share this thought with someone who needs it.', hashtags: '#Motivation #QuoteForge #Inspiration' };
    const cm = result.match(/CAPTION:\s*([\s\S]*?)(?=HASHTAGS:|$)/i);
    const hm = result.match(/HASHTAGS:\s*([\s\S]*)/i);
    return { text: quote, author, caption: cm?.[1]?.trim() || 'Share this quote with someone who needs it.', hashtags: hm?.[1]?.trim() || '#QuoteForge #Motivation' };
  } catch (e) {
    console.error('Groq error:', e.response?.data || e.message);
    return dash
      ? { text: quote, author, caption: 'Stay focused and keep moving forward.', hashtags: '#Motivation #Success #QuoteForge' }
      : { text: 'Keep believing in yourself. Every small step forward matters.', author, caption: 'Keep going, one step at a time.', hashtags: '#Motivation #Success #QuoteForge' };
  }
}
async function downloadTelegramFile(fileId, folder) { return bot.downloadFile(fileId, folder); }
async function sendGeneratedMedia(chatId, content, media, darkness) {
  let downloaded = null, output = null;
  try {
    if (media) downloaded = await downloadTelegramFile(media.fileId, mediaFolder);
    if (media?.type === 'video' && downloaded) {
      output = await generateVideo(content, downloaded, darkness);
      await bot.sendVideo(chatId, output, { caption: makeCaption(content), parse_mode: 'HTML' });
    } else {
      output = await generateImage(content, downloaded, darkness);
      await bot.sendPhoto(chatId, output, { caption: makeCaption(content), parse_mode: 'HTML' });
    }
  } finally {
    for (const file of [downloaded, output]) if (file && fs.existsSync(file)) { try { fs.unlinkSync(file); } catch {} }
  }
}

async function sendSmsRaw(message) {
  if (!SMS_ALERTS_READY) throw new Error('SMS is not configured. Check SMS_ALERTS_ENABLED, phone, API key and sender ID in .env.');
  const response = await axios.get('https://dashboard.eazismspro.com/sms/api', {
    params: { action: 'send-sms', api_key: EAZI_SMS_API_KEY, to: ADMIN_ALERT_PHONE, from: EAZI_SMS_SENDER_ID, sms: message },
    timeout: 20000
  });
  const payload = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
  if (/error|failed|invalid|insufficient|unauthori[sz]ed/i.test(payload)) {
    throw new Error(`SMS provider rejected the request: ${payload.slice(0, 180)}`);
  }
  return response.data;
}
async function sendAlert(event, details = '') {
  if (!SMS_ALERTS_READY) return;
  const detailText = String(details || '').replace(/\s+/g, ' ').slice(0, 90);
  const key = `${event}:${detailText}`;
  const now = Date.now();
  if (now - (recentAlerts.get(key) || 0) < 120000) return;
  recentAlerts.set(key, now);
  try { await sendSmsRaw((`QuoteForge: ${event}${detailText ? ` | ${detailText}` : ''}`).slice(0, 155)); }
  catch (e) { console.error('SMS alert failed:', e.response?.data || e.message); }
}
async function postChannelSticker() {
  if (!CHANNEL_STICKER_FILE_ID) return;
  try { await bot.sendSticker(CHANNEL_USERNAME, CHANNEL_STICKER_FILE_ID); }
  catch (e) { console.error('Channel sticker could not be posted:', e.message); }
}
async function publishChannelPost(text) {
  await bot.sendMessage(CHANNEL_USERNAME, text);
  await postChannelSticker();
}

bot.onText(/^\/start(?:@\w+)?$/, async msg => {
  const chatId = msg.chat.id;
  if (msg.chat.type !== 'private') return;
  if (!await isUserInChannel(chatId)) return bot.sendMessage(chatId, '👋 Welcome to QuoteForge!\n\nJoin our channel to continue.', { reply_markup: joinKeyboard() });
  const users = getUsers();
  let user = users.find(u => u.chatId === chatId);
  if (user?.isVerified) return sendMainMenu(chatId);
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  if (user) { user.otp = otp; user.otpCreatedAt = Date.now(); }
  else {
    user = { chatId, otp, otpCreatedAt: Date.now(), joinedAt: new Date().toISOString().slice(0, 10), quoteCount: 0, isVerified: false };
    users.push(user);
    void sendAlert('New user registered', `Telegram ID ${chatId}`);
  }
  saveUsers(users);
  await bot.sendMessage(chatId, '🔐 Verification started.\n\nOpen @QuoteForgeSecurityBot and press /start, then return here. Your 6-digit code will be sent privately by the OTP bot.');
  otpBot.sendMessage(chatId, `🔐 Your QuoteForge verification code: <b>${otp}</b>\n\nIt expires in 10 minutes.`, { parse_mode: 'HTML' })
    .catch(() => { console.log('OTP delivery failed; user must start the OTP bot first.'); void sendAlert('OTP delivery failed', `User ${chatId}`); });
});
bot.onText(/^\/menu$/, msg => sendMainMenu(msg.chat.id));
bot.onText(/^\/profile$/, msg => {
  const u = getUsers().find(x => x.chatId === msg.chat.id) || {};
  return bot.sendMessage(msg.chat.id, `<b>👤 YOUR PROFILE</b>\n\nVerification: ${u.isVerified ? '✅ Verified' : '🔒 Not verified'}\nPlan: ${hasPremium(u) ? '💎 Premium' : '🆓 Free'}\nQuotes created: ${u.quoteCount || 0}\nJoined: ${u.joinedAt || 'Recently'}`, { parse_mode: 'HTML' });
});
bot.onText(/^\/premium$/, msg => {
  const u = getUsers().find(x => x.chatId === msg.chat.id) || {};
  const expiry = hasPremium(u) ? new Date(u.premiumUntil).toLocaleDateString() : 'Not active';
  return bot.sendMessage(msg.chat.id, `<b>💎 QUOTEFORGE PREMIUM</b>\n\nMonthly: <b>GH₵20 / 30 days</b>\nYearly: <b>GH₵180 / 365 days</b>\n\nPremium includes custom photo/video backgrounds, darkness controls and a Premium profile badge.\n\nYour status: ${hasPremium(u) ? '💎 Active until ' + expiry : '🆓 Free plan'}`, { parse_mode: 'HTML', reply_markup: premiumPlansKeyboard() });
});
bot.onText(/^\/settings$/, msg => bot.sendMessage(msg.chat.id, '<b>⚙️ SETTINGS</b>\n\nUse /menu to navigate QuoteForge.', { parse_mode: 'HTML' }));
bot.onText(/^\/help$/, msg => bot.sendMessage(msg.chat.id, '<b>📖 HOW TO USE</b>\n\n1. Join the channel.\n2. Verify with your OTP.\n3. Send a topic to generate a quote, or send “Quote - Author”.\n4. Upload a photo or video first to use custom media.\n5. Choose background darkness.', { parse_mode: 'HTML' }));

bot.onText(/^\/admin$/, msg => {
  const id = msg.from?.id;
  if (msg.chat.type !== 'private' || !isAdmin(id)) return;
  adminState.set(id, { step: 'password' });
  return bot.sendMessage(id, '🔐 Enter the admin password to unlock the dashboard:');
});

bot.on('callback_query', async query => {
  const chatId = query.message?.chat.id;
  const actorId = query.from?.id;
  const data = query.data || '';
  if (!chatId) return;
  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (data === 'check_join') {
    const joined = await isUserInChannel(chatId);
    return joined
      ? bot.sendMessage(chatId, '✅ Channel membership confirmed. Now press /start to verify.')
      : bot.sendMessage(chatId, '❌ Please join the channel first.', { reply_markup: joinKeyboard() });
  }
  if (data.startsWith('ui_')) {
    if (data === 'ui_home') return sendMainMenu(chatId, query.message.message_id);
    const u = getUsers().find(x => x.chatId === chatId) || {};
    const pages = {
      ui_create: '<b>✨ CREATE A QUOTE</b>\n\nSend a topic to generate a quote. To use your own quote, send it as “Quote - Author”. Upload a photo/video first to use it as a background.',
      ui_profile: `<b>👤 YOUR PROFILE</b>\n\nStatus: ${u.isVerified ? '✅ Verified' : '🔒 Unverified'}\nPlan: ${hasPremium(u) ? '💎 Premium' : '🆓 Free'}\nQuotes made: ${u.quoteCount || 0}`,
      ui_premium: '<b>💎 QUOTEFORGE PREMIUM</b>\n\nMonthly: <b>GH₵20 / 30 days</b>\nYearly: <b>GH₵180 / 365 days</b>\n\n• Custom photo/video backgrounds\n• Background darkness controls\n• Premium profile badge',
      ui_settings: '<b>⚙️ SETTINGS</b>\n\nUse /menu, /profile, /premium or /help.',
      ui_help: '<b>📖 HOW TO USE</b>\n\n1. Join the channel and verify.\n2. Send a topic or “Quote - Author”.\n3. Upload media first for a custom background.\n4. Choose darkness and receive your result.',
      ui_support: '<b>🆘 SUPPORT</b>\n\nContact the QuoteForge administrator through the official channel.'
    };
    return bot.editMessageText(pages[data] || 'QuoteForge', {
      chat_id: chatId, message_id: query.message.message_id, parse_mode: 'HTML',
      reply_markup: data === 'ui_premium' ? premiumPlansKeyboard() : { inline_keyboard: [
        ...(data === 'ui_support' ? [[{ text: '📢 Official Channel', url: CHANNEL_LINK }]] : []),
        [{ text: '🔙 Back', callback_data: 'ui_home' }]
      ] }
    }).catch(() => bot.sendMessage(chatId, pages[data] || 'QuoteForge', { parse_mode: 'HTML' }));
  }

  if (data === 'premium_monthly' || data === 'premium_yearly') {
    const payingUser = getUsers().find(u => u.chatId === chatId && u.isVerified);
    if (!payingUser) return bot.sendMessage(chatId, 'Please complete QuoteForge verification with /start before purchasing Premium.');
    const plan = data === 'premium_monthly' ? 'monthly' : 'yearly';
    paymentState.set(chatId, { plan, step: 'receipt' });
    const amount = plan === 'monthly' ? 'GH₵20' : 'GH₵180';
    const duration = plan === 'monthly' ? '30 days' : '365 days';
    return bot.sendMessage(chatId, `<b>💳 PREMIUM PAYMENT</b>\n\nPlan: <b>${plan.toUpperCase()}</b>\nAmount: <b>${amount}</b>\nDuration: ${duration}\n\nSend your payment to:\nName: <b>${PAYMENT_NAME}</b>\nMoMo number: <code>${PAYMENT_NUMBER}</code>\n\nAfter paying, send a screenshot/photo of the successful receipt here. Then send the transaction reference. Do not send your PIN or OTP.`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'premium_cancel', style: 'danger' }]] } });
  }
  if (data === 'premium_cancel') { paymentState.delete(chatId); return bot.sendMessage(chatId, 'Payment request cancelled.'); }

  const adminCallback = data.startsWith('admin_') || data.startsWith('ad_hours_') ||
    data.startsWith('ad_post_') || data.startsWith('ad_delete_') ||
    data.startsWith('payment_');
  if (adminCallback && (!isAdmin(actorId) || chatId !== actorId || !adminAuth.has(actorId))) {
    return bot.sendMessage(chatId, '🔒 Admin dashboard locked. Use /admin and enter the password.');
  }

  if (data === 'admin_logout') {
    adminAuth.delete(actorId); adminState.delete(actorId);
    return bot.sendMessage(chatId, '🚪 Admin dashboard locked. Use /admin to log in again.');
  }
  if (data === 'admin_dashboard') return sendAdminDashboard(chatId);
  if (data === 'admin_groups') return bot.sendMessage(chatId, '<b>👥 GROUP PROMOTION</b>\nAdd public groups, review them, and approve destinations before sending a promotion.', { parse_mode: 'HTML', reply_markup: groupPromotionKeyboard() });
  if (data === 'admin_group_add') {
    adminState.set(actorId, { step: 'group_add' });
    return bot.sendMessage(chatId, 'Send a public group username or link, for example @ExampleGroup or https://t.me/ExampleGroup. Add QuoteForge to the group first. Private invite links and channels are not supported.');
  }
  if (data === 'admin_group_pending' || data === 'admin_group_list') {
    const groups = getPromotionGroups().filter(g => data === 'admin_group_pending' ? g.status === 'pending' : g.status === 'approved');
    if (!groups.length) return bot.sendMessage(chatId, data === 'admin_group_pending' ? 'No groups are waiting for approval.' : 'No approved groups yet.', { reply_markup: groupPromotionKeyboard() });
    for (const group of groups.slice(0, 30)) {
      const buttons = data === 'admin_group_pending'
        ? [[{ text: '✅ Approve', callback_data: `admin_group_approve_${group.chatId}`, style: 'success' }, { text: '❌ Reject', callback_data: `admin_group_reject_${group.chatId}`, style: 'danger' }]]
        : [[{ text: '🗑 Remove', callback_data: `admin_group_remove_${group.chatId}`, style: 'danger' }]];
      await bot.sendMessage(chatId, `<b>${escapeHTML(group.title)}</b>\n${escapeHTML(group.username || String(group.chatId))}\nStatus: ${escapeHTML(group.status)}`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [...buttons, [{ text: '👥 Group Promotion', callback_data: 'admin_groups' }]] } });
    }
    return;
  }
  if (data.startsWith('admin_group_approve_') || data.startsWith('admin_group_reject_') || data.startsWith('admin_group_remove_')) {
    const action = data.split('_')[2];
    const groupId = Number(data.split('_').pop());
    const groups = getPromotionGroups();
    const group = groups.find(g => Number(g.chatId) === groupId);
    if (!group) return bot.sendMessage(chatId, 'Group record not found.');
    if (action === 'approve') {
      try {
        if (!await canQuoteForgePost(group)) return bot.sendMessage(chatId, 'Cannot approve: QuoteForge cannot currently post in this group.');
      } catch (e) { return bot.sendMessage(chatId, `Cannot approve this group: ${escapeHTML(e.message)}`, { parse_mode: 'HTML' }); }
      group.status = 'approved'; group.approvedAt = Date.now();
    } else if (action === 'reject') group.status = 'rejected';
    else groups.splice(groups.indexOf(group), 1);
    savePromotionGroups(groups);
    return bot.sendMessage(chatId, action === 'approve' ? '✅ Group approved.' : action === 'reject' ? 'Group rejected.' : 'Group removed.', { reply_markup: groupPromotionKeyboard() });
  }
  if (data === 'admin_group_campaign') {
    const approved = getPromotionGroups().filter(g => g.status === 'approved');
    if (!approved.length) return bot.sendMessage(chatId, 'Approve at least one group before creating a promotion.', { reply_markup: groupPromotionKeyboard() });
    adminState.set(actorId, { step: 'group_campaign_text' });
    return bot.sendMessage(chatId, `Your promotion can be sent to ${approved.length} approved group(s). Send the exact text to publish. Keep it relevant and respect each group's rules.`);
  }
  if (data.startsWith('admin_group_campaign_send_')) {
    const id = Number(data.split('_').pop());
    const campaigns = getGroupCampaigns();
    const campaign = campaigns.find(x => x.id === id);
    if (!campaign || campaign.status !== 'pending_approval') return bot.sendMessage(chatId, 'Campaign not found or already reviewed.');
    campaign.status = 'approved'; campaign.approvedBy = actorId; campaign.approvedAt = Date.now(); saveGroupCampaigns(campaigns);
    await bot.sendMessage(chatId, 'Campaign approved. Starting a single pass through approved groups.');
    return runGroupPromotion(id, chatId);
  }
  if (data.startsWith('admin_group_campaign_cancel_')) {
    const id = Number(data.split('_').pop());
    const campaigns = getGroupCampaigns(); const campaign = campaigns.find(x => x.id === id);
    if (campaign && campaign.status === 'pending_approval') campaign.status = 'cancelled';
    saveGroupCampaigns(campaigns);
    return bot.sendMessage(chatId, 'Campaign cancelled.', { reply_markup: groupPromotionKeyboard() });
  }
  if (data.startsWith('admin_group_pause_') || data.startsWith('admin_group_resume_') || data.startsWith('admin_group_stop_')) {
    const action = data.split('_')[2];
    const id = Number(data.split('_').pop());
    const campaigns = getGroupCampaigns();
    const campaign = campaigns.find(x => x.id === id);
    if (!campaign) return bot.sendMessage(chatId, 'Campaign not found.');
    if (action === 'pause' && campaign.status === 'sending') campaign.status = 'paused';
    else if (action === 'resume' && campaign.status === 'paused') campaign.status = 'approved';
    else if (action === 'stop' && ['sending', 'paused', 'approved'].includes(campaign.status)) campaign.status = 'stopped';
    else return bot.sendMessage(chatId, `Campaign status is ${campaign.status}.`);
    saveGroupCampaigns(campaigns);
    if (action === 'resume') {
      await bot.sendMessage(chatId, 'Campaign resumed. Previously successful groups will be skipped.');
      return runGroupPromotion(id, chatId);
    }
    return bot.sendMessage(chatId, action === 'pause' ? '⏸ Campaign paused.' : '⏹ Campaign stopped.', { reply_markup: action === 'pause' ? { inline_keyboard: [[{ text: '▶️ Resume', callback_data: `admin_group_resume_${id}` }, { text: '⏹ Stop', callback_data: `admin_group_stop_${id}`, style: 'danger' }]] } : groupPromotionKeyboard() });
  }
  if (data === 'admin_group_history') {
    const campaigns = getGroupCampaigns().slice(-10).reverse();
    if (!campaigns.length) return bot.sendMessage(chatId, 'No group promotion history yet.', { reply_markup: groupPromotionKeyboard() });
    for (const item of campaigns) {
      const latestResults = (item.results || []).slice(-10).map(r => `${r.status.toUpperCase()} • ${r.chatId}${r.reason ? ` • ${r.reason}` : ''}`).join('\n');
      await bot.sendMessage(chatId, `Campaign ${item.id} • ${item.status}\nSent: ${item.sentCount || 0} | Failed: ${item.failedCount || 0} | Skipped: ${item.skippedCount || 0}\nTargets: ${(item.targetGroupIds || []).length} (maximum 10)\n${String(item.text || '').slice(0, 350)}${latestResults ? `\n\nLatest results:\n${latestResults}` : ''}`);
    }
    return;
  }

  if (data === 'admin_test_sms') {
    if (!SMS_ALERTS_READY) return bot.sendMessage(chatId, '⚠️ SMS is not ready. Check SMS_ALERTS_ENABLED, ADMIN_ALERT_PHONE, EAZI_SMS_API_KEY and EAZI_SMS_SENDER_ID in .env.');
    try {
      await sendSmsRaw('Hi its working');
      return bot.sendMessage(chatId, '✅ Test SMS request sent to your configured phone number. Check your phone for delivery.');
    } catch (e) {
      console.error('Test SMS failed:', e.response?.data || e.message);
      return bot.sendMessage(chatId, `❌ Test SMS failed: ${escapeHTML(e.message)}`, { parse_mode: 'HTML' });
    }
  }
  if (data === 'admin_schedule') {
    const s = getAutoPost();
    return bot.sendMessage(chatId, `🕒 CHANNEL AUTO-POST\n\nStatus: ${s.enabled ? '✅ Enabled' : '⏸ Disabled'}\nFrequency: Every ${Number(s.intervalMinutes || 7)} minutes\n\nQuoteForge will write a fresh post and publish it to ${escapeHTML(CHANNEL_USERNAME)}.`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
      [{ text: '⏱ Set Frequency (minutes)', callback_data: 'admin_schedule_set' }],
      [{ text: s.enabled ? '⏸ Disable Auto-Post' : '▶️ Enable Auto-Post', callback_data: 'admin_schedule_toggle', style: s.enabled ? 'danger' : 'success' }],
      [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]
    ] } });
  }
  if (data === 'admin_schedule_set') {
    adminState.set(actorId, { step: 'schedule_minutes' });
    return bot.sendMessage(chatId, 'Send how many minutes between posts (1 to 1440).');
  }
  if (data === 'admin_schedule_toggle') {
    const s = getAutoPost(); s.enabled = !s.enabled;
    if (s.enabled) s.lastPostedAt = Date.now();
    saveAutoPost(s); void sendAlert(`Channel auto-post ${s.enabled ? 'enabled' : 'disabled'}`);
    return bot.sendMessage(chatId, `Auto-post ${s.enabled ? 'enabled' : 'disabled'}.`, { reply_markup: { inline_keyboard: [[{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] } });
  }
  if (data === 'admin_payments') {
    const pending = getPayments().filter(p => p.status === 'pending');
    if (!pending.length) return bot.sendMessage(chatId, 'There are no pending payment requests.');
    for (const p of pending) {
      await bot.sendMessage(chatId, `🧾 Payment request\nUser: ${p.chatId}\nPlan: ${p.plan}\nAmount: ${p.amount}\nReference: ${escapeHTML(p.reference)}\nSubmitted: ${new Date(p.createdAt).toLocaleString()}`, {
        parse_mode: 'HTML', reply_markup: { inline_keyboard: [[
          { text: '✅ Approve', callback_data: `payment_approve_${p.id}`, style: 'success' },
          { text: '❌ Reject', callback_data: `payment_reject_${p.id}`, style: 'danger' }
        ]] }
      });
      if (p.photoFileId) await bot.sendPhoto(chatId, p.photoFileId, { caption: `Receipt for payment ${p.id}` }).catch(() => {});
    }
    return;
  }
  if (data.startsWith('payment_approve_') || data.startsWith('payment_reject_')) {
    const approve = data.startsWith('payment_approve_');
    const id = Number(data.split('_').pop());
    const payments = getPayments();
    const p = payments.find(x => x.id === id);
    if (!p || p.status !== 'pending') return bot.sendMessage(chatId, 'This payment request is no longer pending.');
    const users = getUsers();
    const user = users.find(x => x.chatId === p.chatId);
    if (approve && !user) return bot.sendMessage(chatId, 'Cannot activate Premium: this user is not registered.');
    p.status = approve ? 'approved' : 'rejected'; p.reviewedAt = Date.now();
    if (approve) {
      const days = p.plan === 'yearly' ? 365 : 30;
      user.premiumUntil = Math.max(Date.now(), Number(user.premiumUntil || 0)) + days * 86400000;
      user.isPremium = true; p.premiumUntil = user.premiumUntil; saveUsers(users);
    }
    savePayments(payments);
    void sendAlert(`Premium payment ${approve ? 'approved' : 'rejected'}`, `Request ${id}, user ${p.chatId}`);
    await bot.sendMessage(p.chatId, approve
      ? `✅ Your ${p.plan} Premium payment has been approved. Premium is active until ${new Date(p.premiumUntil).toLocaleDateString()}.`
      : '❌ Your payment request was not approved. Please contact support if you believe this is an error.').catch(() => {});
    return bot.sendMessage(chatId, `${approve ? 'Approved' : 'Rejected'} payment request ${id}.`);
  }
  if (data === 'admin_ad_new') {
    adminState.set(actorId, { step: 'media' });
    return bot.sendMessage(chatId, 'Send advert text, photo or video now.');
  }
  if (data === 'admin_ad_list') {
    const ads = getAds();
    if (!ads.length) return bot.sendMessage(chatId, 'No adverts saved yet.', { reply_markup: adminKeyboard() });
    for (const ad of ads) await bot.sendMessage(chatId, `${String(ad.type).toUpperCase()} • every ${ad.hours} hour(s)\n${ad.text || '(media advert)'}`, {
      reply_markup: { inline_keyboard: [[
        { text: '🚀 Post Now', callback_data: `ad_post_${ad.id}`, style: 'success' },
        { text: '❌ Delete', callback_data: `ad_delete_${ad.id}`, style: 'danger' }
      ], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] }
    });
    return;
  }
  if (data.startsWith('ad_post_') || data.startsWith('ad_delete_')) {
    const id = Number(data.split('_').pop());
    const ads = getAds(); const ad = ads.find(x => Number(x.id) === id);
    if (!ad) return bot.sendMessage(chatId, 'Advert not found or already removed.');
    if (data.startsWith('ad_post_')) {
      if (ad.type === 'photo') await publishAdvert(ad);
      else if (ad.type === 'video') await publishAdvert(ad);
      else await publishChannelPost(ad.text || 'QuoteForge advert');
      void sendAlert('Advert published manually', `Advert ${id}`);
    } else void sendAlert('Advert deleted', `Advert ${id}`);
    saveAds(ads.filter(x => Number(x.id) !== id));
    return bot.sendMessage(chatId, data.startsWith('ad_post_') ? '🚀 Posted to channel and removed from queue.' : '❌ Advert deleted from queue.');
  }
  if (data === 'admin_broadcast') {
    adminState.set(actorId, { step: 'broadcast' });
    return bot.sendMessage(chatId, `Send text, photo or video to post to ${CHANNEL_USERNAME}.`);
  }
  if (data.startsWith('ad_hours_')) {
    const state = adminState.get(actorId);
    if (!state?.media) return bot.sendMessage(chatId, 'Advert media is missing. Start again with /admin.');
    const hours = Number(data.replace('ad_hours_', ''));
    if (![1, 3, 6, 12, 24].includes(hours)) return;
    const ads = getAds();
    ads.push({ id: Date.now(), type: state.media.type, fileId: state.media.fileId || null, text: state.media.text || null, hours, createdAt: Date.now(), lastSentAt: 0 });
    saveAds(ads); adminState.delete(actorId);
    void sendAlert('Advert added to schedule', `Every ${hours} hour(s)`);
    return bot.sendMessage(chatId, `✅ Advert saved. It will be posted every ${hours} hour(s).`, { reply_markup: adminKeyboard() });
  }
  if (data.startsWith('gen_')) {
    const m = data.match(/^gen_(0|0\.2|0\.4|0\.6)_(\d+)$/);
    if (!m) return;
    if (Number(m[2]) !== chatId) return bot.sendMessage(chatId, 'This button belongs to another user.');
    const content = pendingMedia.get(`${chatId}_content`);
    if (!content) return bot.sendMessage(chatId, 'No quote is waiting. Send a topic again.');
    if (processingUsers.has(chatId)) return bot.sendMessage(chatId, '⏳ Your design is already processing.');
    processingUsers.add(chatId);
    try {
      await bot.sendMessage(chatId, '🎨 Creating your design...');
      await sendGeneratedMedia(chatId, content, pendingMedia.get(chatId) || null, getDarkness(m[1]));
      void sendAlert('Quote design delivered', `User ${chatId}, custom media`);
      pendingMedia.delete(chatId); pendingMedia.delete(`${chatId}_content`);
    } catch (e) {
      console.error('Custom media generation failed:', e); void sendAlert('Quote design failed', `User ${chatId}`);
      await bot.sendMessage(chatId, '⚠️ Could not create your design. Try a smaller image/video or send a new topic.');
    } finally { processingUsers.delete(chatId); }
    return;
  }
  if (data.startsWith('cancel_')) {
    if (Number(data.replace('cancel_', '')) !== chatId) return;
    pendingMedia.delete(chatId); pendingMedia.delete(`${chatId}_content`);
    return bot.sendMessage(chatId, '❌ Cancelled. Send a new topic when ready.');
  }
});

async function publishAdvert(ad) {
  if (ad.type === 'photo') await bot.sendPhoto(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
  else if (ad.type === 'video') await bot.sendVideo(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
  else await publishChannelPost(ad.text || 'QuoteForge advert');
  if (ad.type !== 'text') await postChannelSticker();
}

bot.on('message', async msg => {
  const chatId = msg.chat.id;
  const actorId = msg.from?.id;
  if (msg.chat.type !== 'private') return;
  if (msg.text && msg.text.startsWith('/')) return;

  const adminPending = adminState.get(actorId);
  if (isAdmin(actorId) && adminPending?.step === 'password') {
    adminState.delete(actorId);
    if (msg.text === ADMIN_PASSWORD) {
      adminAuth.add(actorId); void sendAlert('Admin login successful', `Admin ${actorId}`);
      return sendAdminDashboard(chatId);
    }
    adminAuth.delete(actorId); void sendAlert('Admin login failed', `Admin ${actorId}`);
    return bot.sendMessage(chatId, '❌ Incorrect password. Access denied.');
  }
  if (isAdmin(actorId) && !adminAuth.has(actorId) && adminPending?.step !== 'password') {
    // Do not let an unauthenticated admin's ordinary messages enter admin workflows.
  }
  if (isAdmin(actorId) && adminAuth.has(actorId) && adminPending?.step === 'schedule_minutes') {
    const minutes = Number(String(msg.text || '').trim());
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return bot.sendMessage(chatId, 'Invalid frequency. Enter a whole number from 1 to 1440.');
    const s = getAutoPost(); s.intervalMinutes = minutes; s.lastPostedAt = Date.now(); saveAutoPost(s);
    adminState.delete(actorId); void sendAlert('Auto-post frequency changed', `Every ${minutes} minute(s)`);
    return bot.sendMessage(chatId, `✅ Auto-post frequency saved: every ${minutes} minute(s).`, { reply_markup: { inline_keyboard: [[{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] } });
  }
  if (isAdmin(actorId) && adminAuth.has(actorId) && adminPending?.step === 'broadcast') {
    if (msg.photo) await bot.sendPhoto(CHANNEL_USERNAME, msg.photo[msg.photo.length - 1].file_id, { caption: msg.caption || undefined });
    else if (msg.video) await bot.sendVideo(CHANNEL_USERNAME, msg.video.file_id, { caption: msg.caption || undefined });
    else if (msg.text) await publishChannelPost(msg.text);
    else return bot.sendMessage(chatId, 'Send text, photo or video.');
    adminState.delete(actorId); void sendAlert('Channel broadcast published');
    return bot.sendMessage(chatId, '📣 Broadcast posted to channel.', { reply_markup: adminKeyboard() });
  }
  if (isAdmin(actorId) && adminAuth.has(actorId) && adminPending?.step === 'group_add') {
    const username = parsePublicGroupUsername(msg.text);
    if (!username) return bot.sendMessage(chatId, 'That does not look like a public group username/link. Send @GroupUsername or https://t.me/GroupUsername.');
    try {
      const candidate = await inspectPromotionGroup(username);
      const groups = getPromotionGroups();
      const existing = groups.find(g => Number(g.chatId) === Number(candidate.chatId));
      if (existing) return bot.sendMessage(chatId, `This group is already on your list (status: ${existing.status}).`, { reply_markup: groupPromotionKeyboard() });
      groups.push(candidate); savePromotionGroups(groups); adminState.delete(actorId);
      return bot.sendMessage(chatId, `Group found: ${escapeHTML(candidate.title)}\n${escapeHTML(candidate.username)}\n\nIt has been added as PENDING. Review and approve it from Group Promotion.`, { parse_mode: 'HTML', reply_markup: groupPromotionKeyboard() });
    } catch (e) {
      return bot.sendMessage(chatId, `Could not add this group: ${escapeHTML(e.message)}\n\nMake sure it is public and QuoteForge has already been added.`, { parse_mode: 'HTML' });
    }
  }
  if (isAdmin(actorId) && adminAuth.has(actorId) && adminPending?.step === 'group_campaign_text') {
    const text = String(msg.text || '').trim();
    if (!text || text.length > 4000) return bot.sendMessage(chatId, 'Send a text promotion between 1 and 4000 characters.');
    const eligible = getPromotionGroups().filter(g => g.status === 'approved');
    if (!eligible.length) { adminState.delete(actorId); return bot.sendMessage(chatId, 'There are no approved groups.'); }
    const campaigns = getGroupCampaigns();
    const id = Date.now();
    campaigns.push({ id, text, status: 'pending_approval', createdAt: Date.now(), targetCount: Math.min(eligible.length, 10), targetGroupIds: eligible.slice(0, 10).map(g => g.chatId), sentTo: [], results: [], sentCount: 0, failedCount: 0, skippedCount: 0 });
    saveGroupCampaigns(campaigns); adminState.delete(actorId);
    return bot.sendMessage(chatId, `<b>Promotion preview</b>\n\n${escapeHTML(text)}\n\nTargets: ${Math.min(eligible.length, 10)} approved group(s) (maximum 10 per campaign)\n\nConfirm to send once to each approved group.`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
      [{ text: '✅ Confirm and send', callback_data: `admin_group_campaign_send_${id}`, style: 'success' }],
      [{ text: '❌ Cancel', callback_data: `admin_group_campaign_cancel_${id}`, style: 'danger' }]
    ] } });
  }

  const payState = paymentState.get(chatId);
  if (payState?.step === 'receipt') {
    if (!msg.photo) return bot.sendMessage(chatId, 'Please send a photo/screenshot of the successful payment receipt.');
    payState.photoFileId = msg.photo[msg.photo.length - 1].file_id; payState.step = 'reference'; paymentState.set(chatId, payState);
    return bot.sendMessage(chatId, 'Receipt received. Now send the transaction ID/reference shown on the receipt.');
  }
  if (payState?.step === 'reference') {
    if (!msg.text || msg.text.trim().length < 4) return bot.sendMessage(chatId, 'Please send the transaction reference as text.');
    const payments = getPayments(); const reference = msg.text.trim().slice(0, 100);
    if (payments.some(p => String(p.reference).toLowerCase() === reference.toLowerCase() && p.status !== 'rejected')) return bot.sendMessage(chatId, 'That transaction reference has already been submitted.');
    const id = Date.now(); const amount = payState.plan === 'monthly' ? 'GH₵20' : 'GH₵180';
    payments.push({ id, chatId, plan: payState.plan, amount, photoFileId: payState.photoFileId, reference, status: 'pending', createdAt: Date.now() });
    savePayments(payments); paymentState.delete(chatId);
    void sendAlert('Premium payment submitted', `${payState.plan} plan, ${amount}, user ${chatId}`);
    await bot.sendMessage(chatId, '✅ Your payment proof has been submitted. Premium access starts only after admin verification.');
    for (const adminId of ADMIN_IDS) {
      await bot.sendMessage(adminId, `💳 New Premium payment submitted.\nUser: ${chatId}\nPlan: ${payState.plan}\nAmount: ${amount}\nReference: ${escapeHTML(reference)}`, {
        parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Open pending payments', callback_data: 'admin_payments' }]] }
      }).catch(() => {});
      await bot.sendPhoto(adminId, payState.photoFileId, { caption: `Payment receipt from ${chatId}` }).catch(() => {});
    }
    return;
  }

  const state = adminState.get(actorId);
  if (isAdmin(actorId) && adminAuth.has(actorId) && state?.step === 'media') {
    if (msg.photo) state.media = { type: 'photo', fileId: msg.photo[msg.photo.length - 1].file_id };
    else if (msg.video) state.media = { type: 'video', fileId: msg.video.file_id };
    else if (msg.text) state.media = { type: 'text', text: msg.text.trim() };
    else return bot.sendMessage(chatId, 'Please send advert text, a photo or a video.');
    state.step = 'hours'; adminState.set(actorId, state);
    return bot.sendMessage(chatId, 'Choose advert frequency:', { reply_markup: { inline_keyboard: [
      [{ text: 'Every 1 hour', callback_data: 'ad_hours_1' }, { text: 'Every 3 hours', callback_data: 'ad_hours_3' }],
      [{ text: 'Every 6 hours', callback_data: 'ad_hours_6' }, { text: 'Every 12 hours', callback_data: 'ad_hours_12' }],
      [{ text: 'Every 24 hours', callback_data: 'ad_hours_24' }]
    ] } });
  }

  if (!await isUserInChannel(chatId)) return bot.sendMessage(chatId, 'Please join our channel first.', { reply_markup: joinKeyboard() });
  const users = getUsers(); let user = users.find(u => u.chatId === chatId);
  if (msg.text && /^\d{6}$/.test(msg.text.trim())) {
    const code = msg.text.trim();
    if (user && user.otp === code && Date.now() - (user.otpCreatedAt || 0) <= 600000) {
      user.isVerified = true; delete user.otp; delete user.otpCreatedAt; saveUsers(users);
      void sendAlert('User verified', `Telegram ID ${chatId}`);
      return bot.sendMessage(chatId, '🎉 Verification successful!\n\nWelcome to QuoteForge.', { reply_markup: mainMenuKeyboard() });
    }
  }
  if (!user?.isVerified) return bot.sendMessage(chatId, '🔐 Please verify first using /start.');
  if (msg.photo) {
    if (!hasPremium(user)) return bot.sendMessage(chatId, '💎 Custom photo backgrounds are a Premium feature. Use /premium to subscribe.');
    pendingMedia.set(chatId, { type: 'photo', fileId: msg.photo[msg.photo.length - 1].file_id });
    pendingMedia.delete(`${chatId}_content`);
    return bot.sendMessage(chatId, '📸 Photo received. Now send a topic or quote.');
  }
  if (msg.video) {
    if (!hasPremium(user)) return bot.sendMessage(chatId, '💎 Custom video backgrounds are a Premium feature. Use /premium to subscribe.');
    pendingMedia.set(chatId, { type: 'video', fileId: msg.video.file_id });
    pendingMedia.delete(`${chatId}_content`);
    return bot.sendMessage(chatId, '🎬 Video received. Now send a topic or quote.');
  }
  if (!msg.text) return;
  const text = msg.text.trim(); if (!text) return;
  if (/^(hi|hello|hey)$/i.test(text)) return bot.sendMessage(chatId, '👋 Welcome to QuoteForge. Use /menu to open the workspace.');
  if (processingUsers.has(chatId)) return bot.sendMessage(chatId, '⏳ Please wait for your current design to finish.');
  processingUsers.add(chatId);
  try {
    await bot.sendChatAction(chatId, 'typing');
    const content = await generateContent(text);
    user.quoteCount = (user.quoteCount || 0) + 1; saveUsers(users);
    const media = pendingMedia.get(chatId);
    if (media) {
      pendingMedia.set(`${chatId}_content`, content);
      return bot.sendMessage(chatId, '✅ Quote ready. Choose background darkness:', { reply_markup: darknessKeyboard(chatId) });
    }
    const imagePath = await generateImage(content);
    try {
      await bot.sendPhoto(chatId, imagePath, { caption: makeCaption(content), parse_mode: 'HTML' });
      void sendAlert('Quote design delivered', `User ${chatId}`);
    } finally { if (fs.existsSync(imagePath)) fs.unlinkSync(imagePath); }
  } catch (e) {
    console.error('Quote generation error:', e); void sendAlert('Quote generation failed', `User ${chatId}`);
    await bot.sendMessage(chatId, '⚠️ Quote generation failed. Please try again in a moment.');
  } finally { processingUsers.delete(chatId); }
});

setInterval(() => {
  const users = getUsers(); let changed = false;
  for (const u of users) {
    const active = hasPremium(u);
    if (Boolean(u.isPremium) !== active) {
      if (u.isPremium && !active) void sendAlert('Premium subscription expired', `User ${u.chatId}`);
      u.isPremium = active; changed = true;
    }
  }
  if (changed) saveUsers(users);
}, 60 * 60 * 1000);

async function generateChannelPost() {
  const prompt = 'Write one original, engaging Telegram channel post for QuoteForge Daily. Make it a short motivational quote or personal-growth message: a punchy first line, 2-4 concise sentences, and 3-5 relevant hashtags including #QuoteForge. Use natural language and a few tasteful emojis. Do not invent news, facts, or quotations attributed to real people. Return only the ready-to-publish text.';
  const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
    model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: prompt }], temperature: 0.85
  }, { headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' }, timeout: 60000 });
  const post = String(response.data.choices?.[0]?.message?.content || '').trim();
  if (!post) throw new Error('AI returned an empty channel post.');
  return `✨ 𝗤𝗨𝗢𝗧𝗘𝗙𝗢𝗥𝗚𝗘 𝗗𝗔𝗜𝗟𝗬 ✨\n\n${post}\n\n🌟━━━━━━━━━━━━━━🌟`;
}
let autoPostBusy = false;
setInterval(async () => {
  const setting = getAutoPost();
  if (!setting.enabled || autoPostBusy) return;
  const intervalMs = Math.max(1, Number(setting.intervalMinutes || 7)) * 60 * 1000;
  if (Date.now() - Number(setting.lastPostedAt || 0) < intervalMs) return;
  autoPostBusy = true;
  try {
    const post = await generateChannelPost();
    await bot.sendMessage(CHANNEL_USERNAME, post);
    setting.lastPostedAt = Date.now();
    saveAutoPost(setting);
    console.log(`AI channel post published. Next post in ${setting.intervalMinutes || 7} minute(s).`);
  } catch (error) {
    console.error('AI channel auto-post failed:', error.message);
  } finally {
    autoPostBusy = false;
  }
}, 15 * 1000);

// Auto-poster: scheduled adverts go to the channel, never to users' inboxes.
setInterval(async () => {
  const ads = getAds();
  if (!ads.length) return;
  const now = Date.now(); let changed = false;
  for (const ad of ads) {
    if (now - (ad.lastSentAt || 0) < Number(ad.hours || 1) * 60 * 60 * 1000) continue;
    try {
      if (ad.type === 'photo') await bot.sendPhoto(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
      else if (ad.type === 'video') await bot.sendVideo(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
      else await bot.sendMessage(CHANNEL_USERNAME, ad.text || 'QuoteForge advert');
      ad.lastSentAt = now; changed = true;
    } catch (error) { console.error(`Channel advert ${ad.id} failed:`, error.message); }
  }
  if (changed) saveAds(ads);
}, 60 * 1000);

bot.on('polling_error', error => console.error('Main bot polling error:', error.message));
bot.on('error', error => console.error('Main bot error:', error.message));
otpBot.on('polling_error', error => console.error('OTP bot polling error:', error.message));
otpBot.on('error', error => console.error('OTP bot error:', error.message));

console.log('🚀 QuoteForge is running...');
