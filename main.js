/*
 QUOTEFORGE TELEGRAM BOT - REBUILT SINGLE-FILE VERSION
 Copy this file into main.js, then configure .env and install dependencies.

 IMPORTANT:
 - Revoke/regenerate any bot tokens or API keys previously pasted in chat.
 - Never publish your .env file or commit it to GitHub.
 - Add the bot as an administrator in @quoteforgedaily if membership checks fail.
 - The OTP bot must be opened by users and /start pressed before it can DM them.

 Install:
   npm install node-telegram-bot-api axios sharp fluent-ffmpeg ffmpeg-static dotenv

 Run:
   node main.js

 Create .env:
   TELEGRAM_TOKEN=YOUR_NEW_MAIN_BOT_TOKEN
   OTP_BOT_TOKEN=YOUR_NEW_OTP_BOT_TOKEN
   GROQ_API_KEY=YOUR_NEW_GROQ_API_KEY
   CHANNEL_USERNAME=@quoteforgedaily
   CHANNEL_LINK=https://t.me/quoteforgedaily
   ADMIN_ID=YOUR_TELEGRAM_NUMERIC_ID
*/

require('dotenv').config();

const TelegramBotModule = require('node-telegram-bot-api');
const TelegramBot =
  TelegramBotModule.default ||
  TelegramBotModule.TelegramBot ||
  TelegramBotModule;

const fs = require('fs');
const path = require('path');
const os = require('os');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const axios = require('axios');

ffmpeg.setFfmpegPath(ffmpegPath);

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const OTP_BOT_TOKEN = process.env.OTP_BOT_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const CHANNEL_USERNAME = process.env.CHANNEL_USERNAME || '@quoteforgedaily';
const CHANNEL_LINK = process.env.CHANNEL_LINK || 'https://t.me/quoteforgedaily';
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!TELEGRAM_TOKEN || !OTP_BOT_TOKEN || !GROQ_API_KEY || !ADMIN_ID || !ADMIN_PASSWORD) {
  console.error('Missing required .env configuration. Check tokens, API key, ADMIN_ID and ADMIN_PASSWORD.');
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
const PAYMENT_NAME = 'GERALD ANYANE ASARE';
const PAYMENT_NUMBER = '0592805414';

for (const folder of [dataFolder, mediaFolder, outputFolder]) {
  fs.mkdirSync(folder, { recursive: true });
}
for (const file of [usersFile, advertsFile, paymentsFile, autoPostFile]) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]', 'utf8');
}

const pendingMedia = new Map();
const adminState = new Map();
const processingUsers = new Set();
const paymentState = new Map();
const adminAuth = new Set();

function readJSON(file, fallback = []) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`Could not read ${path.basename(file)}:`, error.message);
    return fallback;
  }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}
function getUsers() { return readJSON(usersFile); }
function saveUsers(users) { writeJSON(usersFile, users); }
function getAds() { return readJSON(advertsFile); }
function saveAds(ads) { writeJSON(advertsFile, ads); }
function getPayments() { return readJSON(paymentsFile); }
function savePayments(items) { writeJSON(paymentsFile, items); }
function getAutoPost() { return readJSON(autoPostFile, { enabled: false, intervalMinutes: 7, lastPostedAt: 0 })[0] || { enabled: false, intervalMinutes: 7, lastPostedAt: 0 }; }
function saveAutoPost(settings) { writeJSON(autoPostFile, [settings]); }
function hasPremium(user) { return Number(user?.premiumUntil || 0) > Date.now(); }
function premiumPlansKeyboard() { return { inline_keyboard: [
  [{ text: '💎 Monthly Premium - GH₵20', callback_data: 'premium_monthly' }],
  [{ text: '👑 Yearly Premium - GH₵180', callback_data: 'premium_yearly' }],
  [{ text: '🔙 Main Menu', callback_data: 'ui_home' }]
] }; }

function escapeHTML(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
function getDarkness(value) {
  const n = Number(value);
  if (![0, 0.2, 0.4, 0.6].includes(n)) throw new Error('Invalid darkness level.');
  return n;
}
function makeCaption(content) {
  return `<b>📝 "${escapeHTML(content.text)}"</b>\n` +
    `— <i>${escapeHTML(content.author || 'QuoteForge')}</i>\n\n` +
    `📱 <b>Caption:</b>\n${escapeHTML(content.caption || '')}\n\n` +
    `🏷️ <b>Hashtags:</b>\n${escapeHTML(content.hashtags || '#QuoteForge')}`;
}
function wrapText(text, maxLength = 32) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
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
    textSVG += `<text x="540" y="${startY + i * 45}" text-anchor="middle"
      font-family="Arial, sans-serif" font-size="32" font-weight="300"
      fill="white" stroke="black" stroke-width="0.8" paint-order="stroke">
      ${escapeHTML(displayed)}</text>`;
  });
  textSVG += `<text x="540" y="${startY + lines.length * 45 + 48}"
    text-anchor="middle" font-family="Arial, sans-serif" font-size="24"
    fill="white" stroke="black" stroke-width="0.8" paint-order="stroke">
    — ${escapeHTML(content.author || 'QuoteForge')}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">${textSVG}</svg>`;
}

function mainMenuKeyboard() {
  return { inline_keyboard: [
    [
      { text: '✨ Create Quote', callback_data: 'ui_create' },
      { text: '👤 My Profile', callback_data: 'ui_profile' }
    ],
    [
      { text: '💎 Premium', callback_data: 'ui_premium' },
      { text: '⚙️ Settings', callback_data: 'ui_settings' }
    ],
    [
      { text: '📖 How to Use', callback_data: 'ui_help' },
      { text: '🆘 Support', callback_data: 'ui_support' }
    ]
  ] };
}
function sendMainMenu(chatId, messageId = null) {
  const text = '<b>⚡ QUOTEFORGE</b>\n<i>Your ideas. Beautifully forged.</i>\n\nChoose an option below to get started.';
  const options = { parse_mode: 'HTML', reply_markup: mainMenuKeyboard() };
  if (messageId) {
    return bot.editMessageText(text, { ...options, chat_id: chatId, message_id: messageId })
      .catch(() => bot.sendMessage(chatId, text, options));
  }
  return bot.sendMessage(chatId, text, options);
}
async function isUserInChannel(chatId) {
  try {
    const member = await bot.getChatMember(CHANNEL_USERNAME, chatId);
    return ['creator', 'administrator', 'member'].includes(member.status);
  } catch (error) {
    console.error('Channel membership check failed:', error.message);
    return false;
  }
}
function joinKeyboard() {
  return { inline_keyboard: [
    [{ text: '📢 Join Channel', url: CHANNEL_LINK }],
    [{ text: '✅ Check Join', callback_data: 'check_join' }]
  ] };
}
function darknessKeyboard(chatId) {
  return { inline_keyboard: [
    [
      { text: '0% Original', callback_data: `gen_0_${chatId}` },
      { text: '20% Light', callback_data: `gen_0.2_${chatId}` }
    ],
    [
      { text: '40% Medium', callback_data: `gen_0.4_${chatId}` },
      { text: '60% Dark', callback_data: `gen_0.6_${chatId}` }
    ],
    [{ text: '❌ Cancel', callback_data: `cancel_${chatId}` }]
  ] };
}

async function downloadTelegramFile(fileId, folder) {
  return bot.downloadFile(fileId, folder);
}
async function generateImage(content, backgroundPath = null, darkness = 0) {
  const outputPath = path.join(outputFolder, `quote_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  const svgBuffer = Buffer.from(makeQuoteSVG(content));

  if (backgroundPath && fs.existsSync(backgroundPath)) {
    await sharp(backgroundPath)
      .resize(1080, 1080, { fit: 'cover' })
      .composite([
        { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080"><rect width="1080" height="1080" fill="black" opacity="${darkness}"/></svg>`), blend: 'over' },
        { input: svgBuffer, blend: 'over' }
      ])
      .jpeg({ quality: 90 })
      .toFile(outputPath);
  } else {
    const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#172554"/><stop offset="100%" stop-color="#111827"/>
      </linearGradient></defs><rect width="1080" height="1080" fill="url(#g)"/></svg>`);
    await sharp(background)
      .composite([{ input: svgBuffer }])
      .jpeg({ quality: 90 })
      .toFile(outputPath);
  }
  return outputPath;
}
async function generateVideo(content, videoPath, darkness = 0) {
  const outputPath = path.join(outputFolder, `quote_video_${Date.now()}.mp4`);
  const overlayPath = path.join(outputFolder, `overlay_${Date.now()}.svg`);
  fs.writeFileSync(overlayPath, makeQuoteSVG(content), 'utf8');
  const filter = darkness > 0 ? `drawbox=x=0:y=0:w=iw:h=ih:color=black@${darkness}:t=fill,` : '';
  await new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .input(overlayPath)
      .complexFilter([
        { filter: 'scale', options: '1080:1080:force_original_aspect_ratio=decrease', inputs: '0:v', outputs: 'scaled' },
        { filter: 'pad', options: '1080:1080:(ow-iw)/2:(oh-ih)/2', inputs: 'scaled', outputs: 'padded' },
        { filter: 'drawbox', options: `x=0:y=0:w=iw:h=ih:color=black@${darkness}:t=fill`, inputs: 'padded', outputs: 'darkened' },
        { filter: 'overlay', options: '0:0', inputs: ['darkened', '1:v'], outputs: 'final' }
      ])
      .outputOptions(['-map [final]', '-map 0:a?', '-c:v libx264', '-preset veryfast', '-crf 23', '-c:a aac', '-shortest'])
      .save(outputPath)
      .on('end', () => { try { fs.unlinkSync(overlayPath); } catch {} resolve(); })
      .on('error', error => { try { fs.unlinkSync(overlayPath); } catch {} reject(error); });
  });
  return outputPath;
}
async function generateContent(userInput) {
  const dash = userInput.match(/^(.+?)\s[-—]\s(.+)$/);
  let quote = userInput;
  let author = 'QuoteForge';
  let prompt;

  if (dash) {
    quote = dash[1].trim().replace(/^["']|["']$/g, '');
    author = dash[2].trim();
    prompt = `Write a short social media caption and 5-8 hashtags for this quote: "${quote}" by ${author}. Return exactly:\nCAPTION: ...\nHASHTAGS: ...`;
  } else {
    prompt = `Create a short original motivational quote about ${userInput}. Return only the quote, no explanation.`;
  }

  try {
    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: prompt }],
        temperature: dash ? 0.7 : 0.8
      },
      {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        timeout: 60000
      }
    );
    const result = String(response.data.choices?.[0]?.message?.content || '').trim();
    if (!result) throw new Error('AI returned an empty response.');
    if (!dash) return { text: result.replace(/^["']|["']$/g, ''), author: 'QuoteForge', caption: 'Share this thought with someone who needs it.', hashtags: '#Motivation #QuoteForge #Inspiration' };

    const captionMatch = result.match(/CAPTION:\s*([\s\S]*?)(?=HASHTAGS:|$)/i);
    const tagsMatch = result.match(/HASHTAGS:\s*([\s\S]*)/i);
    return {
      text: quote,
      author,
      caption: captionMatch ? captionMatch[1].trim() : 'Share this quote with someone who needs it.',
      hashtags: tagsMatch ? tagsMatch[1].trim() : '#QuoteForge #Motivation'
    };
  } catch (error) {
    console.error('Groq error:', error.response?.data || error.message);
    if (dash) return { text: quote, author, caption: 'Stay focused and keep moving forward.', hashtags: '#Motivation #Success #QuoteForge' };
    return { text: `Keep believing in yourself. Every small step forward matters.`, author: 'QuoteForge', caption: 'Keep going, one step at a time.', hashtags: '#Motivation #Success #QuoteForge' };
  }
}

async function sendGeneratedMedia(chatId, content, media, darkness) {
  let downloaded = null;
  let output = null;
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
    for (const file of [downloaded, output]) {
      if (file && fs.existsSync(file)) {
        try { fs.unlinkSync(file); } catch {}
      }
    }
  }
}

bot.onText(/^\/start(?:@\w+)?$/, async msg => {
  const chatId = msg.chat.id;
  if (msg.chat.type !== 'private') return;
  if (!await isUserInChannel(chatId)) {
    return bot.sendMessage(chatId, '👋 Welcome to QuoteForge!\n\nJoin our channel to continue.', { reply_markup: joinKeyboard() });
  }

  const users = getUsers();
  let user = users.find(u => u.chatId === chatId);
  if (user?.isVerified) return sendMainMenu(chatId);

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  if (user) {
    user.otp = otp;
    user.otpCreatedAt = Date.now();
  } else {
    user = { chatId, otp, otpCreatedAt: Date.now(), joinedAt: new Date().toISOString().slice(0, 10), quoteCount: 0, isVerified: false };
    users.push(user);
  }
  saveUsers(users);

  await bot.sendMessage(chatId, '🔐 Verification started.\n\nOpen @QuoteForgeOTPBot and press /start, then return here. Your 6-digit code will be sent privately by the OTP bot.');
  otpBot.sendMessage(chatId, `🔐 Your QuoteForge verification code: <b>${otp}</b>\n\nIt expires in 10 minutes.`, { parse_mode: 'HTML' })
    .catch(() => console.log('OTP delivery failed; user must start the OTP bot first.'));
});

bot.onText(/^\/menu$/, msg => sendMainMenu(msg.chat.id));
bot.onText(/^\/profile$/, msg => {
  const u = getUsers().find(x => x.chatId === msg.chat.id) || {};
  bot.sendMessage(msg.chat.id,
    `<b>👤 YOUR PROFILE</b>\n\nVerification: ${u.isVerified ? '✅ Verified' : '🔒 Not verified'}\nPlan: ${hasPremium(u) ? '💎 Premium' : '🆓 Free'}\nQuotes created: ${u.quoteCount || 0}\nJoined: ${u.joinedAt || 'Recently'}`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '🔙 Main Menu', callback_data: 'ui_home' }]] } });
});
bot.onText(/^\/premium$/, msg => {
  const u = getUsers().find(x => x.chatId === msg.chat.id) || {};
  const expiry = hasPremium(u) ? new Date(u.premiumUntil).toLocaleDateString() : 'Not active';
  return bot.sendMessage(msg.chat.id, `<b>💎 QUOTEFORGE PREMIUM</b>\n\nMonthly: <b>GH₵20 / 30 days</b>\nYearly: <b>GH₵180 / 365 days</b>\n\nPremium includes custom photo/video backgrounds, darkness controls, and a Premium profile badge.\n\nYour status: ${hasPremium(u) ? '💎 Active until ' + expiry : '🆓 Free plan'}`, { parse_mode: 'HTML', reply_markup: premiumPlansKeyboard() });
});
bot.onText(/^\/settings$/, msg => bot.sendMessage(msg.chat.id,
  '<b>⚙️ SETTINGS</b>\n\nUse /menu to navigate QuoteForge.',
  { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '🔙 Main Menu', callback_data: 'ui_home' }]] } }));
bot.onText(/^\/help$/, msg => bot.sendMessage(msg.chat.id,
  '<b>📖 HOW TO USE</b>\n\n1. Join the channel.\n2. Verify with your OTP.\n3. Send a topic to generate a quote, or send “Quote - Author” to use your own quote.\n4. Upload a photo or video first to use custom media.\n5. Choose background darkness.',
  { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '🔙 Main Menu', callback_data: 'ui_home' }]] } }));

bot.onText(/^\/admin$/, msg => {
  if (msg.chat.id !== ADMIN_ID || msg.chat.type !== 'private') return;
  adminState.set(ADMIN_ID, { step: 'password' });
  return bot.sendMessage(ADMIN_ID, '🔐 Enter the admin password to unlock the dashboard:');
});

function adminDashboardKeyboard() {
  return { inline_keyboard: [
    [{ text: '➕ Add Advert', callback_data: 'admin_ad_new' }],
    [{ text: '📋 Manage Adverts', callback_data: 'admin_ad_list' }],
    [{ text: '📣 Broadcast to Channel', callback_data: 'admin_broadcast' }],
    [{ text: '💳 Pending Payments', callback_data: 'admin_payments' }],
    [{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }],
    [{ text: '🚪 Logout', callback_data: 'admin_logout' }]
  ] };
}
function sendAdminDashboard(chatId) {
  return bot.sendMessage(chatId, '<b>👑 QUOTEFORGE ADMIN DASHBOARD</b>\nChoose an action:', { parse_mode: 'HTML', reply_markup: adminDashboardKeyboard() });
}

bot.on('callback_query', async query => {
  const chatId = query.message?.chat.id;
  if (!chatId) return;
  const data = query.data || '';
  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (data === 'check_join') {
    const joined = await isUserInChannel(chatId);
    if (joined) return bot.sendMessage(chatId, '✅ Channel membership confirmed. Now press /start to verify.');
    return bot.sendMessage(chatId, '❌ Please join the channel first.', { reply_markup: joinKeyboard() });
  }

  if (data.startsWith('ui_')) {
    if (data === 'ui_home') return sendMainMenu(chatId, query.message.message_id);
    const pages = {
      ui_create: '<b>✨ CREATE A QUOTE</b>\n\nSend a topic to generate a quote. To use your own quote, send it as “Quote - Author”. Upload a photo/video first to use it as a background.',
      ui_profile: (() => { const u = getUsers().find(x => x.chatId === chatId) || {}; return `<b>👤 YOUR PROFILE</b>\n\nStatus: ${u.isVerified ? '✅ Verified' : '🔒 Unverified'}\nPlan: ${hasPremium(u) ? '💎 Premium' : '🆓 Free'}\nQuotes made: ${u.quoteCount || 0}`; })(),
      ui_premium: '<b>💎 QUOTEFORGE PREMIUM</b>\n\nMonthly: <b>GH₵20 / 30 days</b>\nYearly: <b>GH₵180 / 365 days</b>\n\n• Custom photo/video backgrounds\n• Background darkness controls\n• Premium profile badge\n• Premium access for your subscription period',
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
    return bot.sendMessage(chatId,
      `<b>💳 PREMIUM PAYMENT</b>\n\nPlan: <b>${plan.toUpperCase()}</b>\nAmount: <b>${amount}</b>\nDuration: ${duration}\n\nSend your payment to:\nName: <b>${PAYMENT_NAME}</b>\nMoMo number: <code>${PAYMENT_NUMBER}</code>\n\nAfter paying, send a screenshot/photo of the successful receipt here. Then send the transaction reference. Do not send your PIN or OTP.`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: 'premium_cancel' }]] } });
  }
  if (data === 'premium_cancel') {
    paymentState.delete(chatId);
    return bot.sendMessage(chatId, 'Payment request cancelled.');
  }
  if (data.startsWith('admin_') || data.startsWith('ad_hours_') || data.startsWith('ad_post_') || data.startsWith('ad_delete_')) {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return bot.sendMessage(chatId, '🔒 Admin dashboard locked. Use /admin and enter the password.');
  }
  if (data === 'admin_logout') { adminAuth.delete(chatId); adminState.delete(chatId); return bot.sendMessage(chatId, '🚪 Admin dashboard locked. Use /admin to log in again.'); }
  if (data === 'admin_dashboard') return sendAdminDashboard(chatId);

  if (data === 'admin_schedule') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    const setting = getAutoPost();
    return bot.sendMessage(chatId, `🕒 CHANNEL AUTO-POST\n\nStatus: ${setting.enabled ? '✅ Enabled' : '⏸ Disabled'}\nFrequency: Every ${Number(setting.intervalMinutes || 7)} minutes\n\nQuoteForge will write a fresh short motivational post itself and publish it to @quoteforgedaily.`, { reply_markup: { inline_keyboard: [
      [{ text: '⏱ Set Frequency (minutes)', callback_data: 'admin_schedule_set' }],
      [{ text: setting.enabled ? '⏸ Disable Auto-Post' : '▶️ Enable Auto-Post', callback_data: 'admin_schedule_toggle' }],
      [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]
    ] } });
  }
  if (data === 'admin_schedule_set') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    adminState.set(chatId, { step: 'schedule_minutes' });
    return bot.sendMessage(chatId, 'Send how many minutes between posts (for example 7). Enter a whole number from 1 to 1440.');
  }
  if (data === 'admin_schedule_toggle') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    const setting = getAutoPost();
    setting.enabled = !setting.enabled;
    if (setting.enabled) setting.lastPostedAt = Date.now();
    saveAutoPost(setting);
    return bot.sendMessage(chatId, `Auto-post ${setting.enabled ? 'enabled' : 'disabled'}.`, { reply_markup: { inline_keyboard: [[{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] } });
  }

  if (data === 'admin_payments') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    const pending = getPayments().filter(p => p.status === 'pending');
    if (!pending.length) return bot.sendMessage(chatId, 'There are no pending payment requests.');
    for (const p of pending) {
      await bot.sendMessage(chatId,
        `🧾 Payment request\nUser: ${p.chatId}\nPlan: ${p.plan}\nAmount: ${p.amount}\nReference: ${escapeHTML(p.reference)}\nSubmitted: ${new Date(p.createdAt).toLocaleString()}`,
        { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[
          { text: '✅ Approve', callback_data: `payment_approve_${p.id}` },
          { text: '❌ Reject', callback_data: `payment_reject_${p.id}` }
        ]] } });
      if (p.photoFileId) await bot.sendPhoto(chatId, p.photoFileId, { caption: `Receipt for payment ${p.id}` }).catch(() => {});
    }
    return;
  }
  if (data.startsWith('payment_approve_') || data.startsWith('payment_reject_')) {
    if (chatId !== ADMIN_ID) return;
    const approve = data.startsWith('payment_approve_');
    const id = Number(data.split('_').pop());
    const payments = getPayments();
    const payment = payments.find(p => p.id === id);
    if (!payment || payment.status !== 'pending') return bot.sendMessage(chatId, 'This payment request is no longer pending.');
    payment.status = approve ? 'approved' : 'rejected';
    payment.reviewedAt = Date.now();
    const users = getUsers();
    const user = users.find(u => u.chatId === payment.chatId);
    if (approve && !user) {
      payment.status = 'pending';
      savePayments(payments);
      return bot.sendMessage(chatId, 'Cannot activate Premium: this Telegram user is not registered. Keep the request pending and contact the user.');
    }
    if (approve && user) {
      const duration = payment.plan === 'yearly' ? 365 : 30;
      const start = Math.max(Date.now(), Number(user.premiumUntil || 0));
      user.premiumUntil = start + duration * 24 * 60 * 60 * 1000;
      user.isPremium = true;
      payment.premiumUntil = user.premiumUntil;
      saveUsers(users);
    }
    savePayments(payments);
    await bot.sendMessage(payment.chatId, approve
      ? `✅ Your ${payment.plan} Premium payment has been approved. Premium is active until ${new Date(payment.premiumUntil).toLocaleDateString()}.`
      : '❌ Your payment request was not approved. Please contact support if you believe this is an error.').catch(() => {});
    return bot.sendMessage(chatId, `${approve ? 'Approved' : 'Rejected'} payment request ${id}.`);
  }

  if (data === 'admin_ad_new') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    adminState.set(chatId, { step: 'media' });
    return bot.sendMessage(chatId, 'Send the advert text, photo or video now. Then choose how often it should be sent.');
  }
  if (data === 'admin_ad_list') {
    if (chatId !== ADMIN_ID || !adminAuth.has(chatId)) return;
    const ads = getAds();
    if (!ads.length) return bot.sendMessage(chatId, 'No adverts saved yet.', { reply_markup: adminDashboardKeyboard() });
    for (const ad of ads) {
      const label = `${ad.type.toUpperCase()} • every ${ad.hours} hour(s)\n${ad.text || '(media advert)'}`;
      await bot.sendMessage(chatId, label, { reply_markup: { inline_keyboard: [[{ text: '🚀 Post Now', callback_data: `ad_post_${ad.id}` }, { text: '❌ Delete', callback_data: `ad_delete_${ad.id}` }], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] } });
    }
    return;
  }
  if (data.startsWith('ad_post_') || data.startsWith('ad_delete_')) {
    const id = Number(data.split('_').pop()); const ads = getAds(); const ad = ads.find(x => Number(x.id) === id);
    if (!ad) return bot.sendMessage(chatId, 'Advert not found or already removed.');
    if (data.startsWith('ad_post_')) {
      if (ad.type === 'photo') await bot.sendPhoto(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
      else if (ad.type === 'video') await bot.sendVideo(CHANNEL_USERNAME, ad.fileId, { caption: ad.text || undefined });
      else await bot.sendMessage(CHANNEL_USERNAME, ad.text || 'QuoteForge advert');
    }
    saveAds(ads.filter(x => Number(x.id) !== id));
    return bot.sendMessage(chatId, data.startsWith('ad_post_') ? '🚀 Posted to channel and removed from queue.' : '❌ Advert deleted from queue.');
  }
  if (data === 'admin_broadcast') {
    adminState.set(chatId, { step: 'broadcast' });
    return bot.sendMessage(chatId, 'Send the text, photo, or video to post immediately to @quoteforgedaily.');
  }

  if (data.startsWith('ad_hours_')) {
    if (chatId !== ADMIN_ID) return;
    const state = adminState.get(chatId);
    if (!state?.media) return bot.sendMessage(chatId, 'Advert media is missing. Start again with /admin.');
    const hours = Number(data.replace('ad_hours_', ''));
    const ads = getAds();
    ads.push({ id: Date.now(), type: state.media.type, fileId: state.media.fileId || null, text: state.media.text || null, hours, createdAt: Date.now(), lastSentAt: 0 });
    saveAds(ads);
    adminState.delete(chatId);
    return bot.sendMessage(chatId, `✅ Advert saved. It will be posted to @quoteforgedaily every ${hours} hour(s).`, { reply_markup: adminDashboardKeyboard() });
  }

  if (data.startsWith('gen_')) {
    const match = data.match(/^gen_(0|0\.2|0\.4|0\.6)_(\d+)$/);
    if (!match) return;
    const targetId = Number(match[2]);
    if (targetId !== chatId) return bot.sendMessage(chatId, 'This button belongs to another user.');
    const content = pendingMedia.get(`${chatId}_content`);
    if (!content) return bot.sendMessage(chatId, 'No quote is waiting. Send a topic again.');
    const darkness = getDarkness(match[1]);
    const media = pendingMedia.get(chatId) || null;
    if (processingUsers.has(chatId)) return bot.sendMessage(chatId, '⏳ Your design is already processing.');
    processingUsers.add(chatId);
    try {
      await bot.sendMessage(chatId, '🎨 Creating your design...');
      await sendGeneratedMedia(chatId, content, media, darkness);
      pendingMedia.delete(chatId);
      pendingMedia.delete(`${chatId}_content`);
    } catch (error) {
      console.error('Custom media generation failed:', error);
      await bot.sendMessage(chatId, '⚠️ Could not create your design. Try a smaller image/video or send a new topic.');
    } finally {
      processingUsers.delete(chatId);
    }
    return;
  }
  if (data.startsWith('cancel_')) {
    const targetId = Number(data.replace('cancel_', ''));
    if (targetId !== chatId) return;
    pendingMedia.delete(chatId);
    pendingMedia.delete(`${chatId}_content`);
    return bot.sendMessage(chatId, '❌ Cancelled. Send a new topic when ready.');
  }
});

bot.on('message', async msg => {
  const chatId = msg.chat.id;
  if (msg.chat.type !== 'private') return;
  if (msg.text && msg.text.startsWith('/')) return;

  const adminPending = adminState.get(chatId);
  if (chatId === ADMIN_ID && adminPending?.step === 'password') {
    adminState.delete(chatId);
    if (msg.text === ADMIN_PASSWORD) { adminAuth.add(chatId); await sendAdminDashboard(chatId); }
    else { adminAuth.delete(chatId); await bot.sendMessage(chatId, '❌ Incorrect password. Access denied.'); }
    return;
  }
  if (chatId === ADMIN_ID && adminPending?.step === 'schedule_minutes') {
    const minutes = Number(String(msg.text || '').trim());
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return bot.sendMessage(chatId, 'Invalid frequency. Enter a whole number from 1 to 1440 minutes.');
    const setting = getAutoPost();
    setting.intervalMinutes = minutes;
    setting.lastPostedAt = Date.now();
    saveAutoPost(setting);
    adminState.delete(chatId);
    return bot.sendMessage(chatId, `✅ Auto-post frequency saved: every ${minutes} minute(s). Enable Auto-Post from the schedule menu.`, { reply_markup: { inline_keyboard: [[{ text: '🕒 Auto-Post Schedule', callback_data: 'admin_schedule' }], [{ text: '🔙 Dashboard', callback_data: 'admin_dashboard' }]] } });
  }
  if (chatId === ADMIN_ID && adminPending?.step === 'broadcast') {
    if (msg.photo) await bot.sendPhoto(CHANNEL_USERNAME, msg.photo[msg.photo.length - 1].file_id, { caption: msg.caption || undefined });
    else if (msg.video) await bot.sendVideo(CHANNEL_USERNAME, msg.video.file_id, { caption: msg.caption || undefined });
    else if (msg.text) await bot.sendMessage(CHANNEL_USERNAME, msg.text);
    else return bot.sendMessage(chatId, 'Send text, photo, or video.');
    adminState.delete(chatId);
    return bot.sendMessage(chatId, '📣 Broadcast posted to @quoteforgedaily.', { reply_markup: adminDashboardKeyboard() });
  }

  const payState = paymentState.get(chatId);
  if (payState) {
    if (payState.step === 'receipt') {
      if (!msg.photo) return bot.sendMessage(chatId, 'Please send a photo/screenshot of the successful payment receipt.');
      payState.photoFileId = msg.photo[msg.photo.length - 1].file_id;
      payState.step = 'reference';
      paymentState.set(chatId, payState);
      return bot.sendMessage(chatId, 'Receipt received. Now send the transaction ID/reference shown on the receipt.');
    }
    if (payState.step === 'reference') {
      if (!msg.text || msg.text.trim().length < 4) return bot.sendMessage(chatId, 'Please send the transaction reference as text.');
      const payments = getPayments();
      const reference = msg.text.trim().slice(0, 100);
      if (payments.some(p => String(p.reference).toLowerCase() === reference.toLowerCase() && p.status !== 'rejected')) {
        return bot.sendMessage(chatId, 'That transaction reference has already been submitted. Please check it and send the correct reference.');
      }
      const id = Date.now();
      const amount = payState.plan === 'monthly' ? 'GH₵20' : 'GH₵180';
      payments.push({ id, chatId, plan: payState.plan, amount, photoFileId: payState.photoFileId, reference, status: 'pending', createdAt: Date.now() });
      savePayments(payments);
      paymentState.delete(chatId);
      await bot.sendMessage(chatId, '✅ Your payment proof has been submitted. Your Premium access will start only after the admin verifies the payment.');
      await bot.sendMessage(ADMIN_ID, `💳 New Premium payment submitted.\nUser: ${chatId}\nPlan: ${payState.plan}\nAmount: ${amount}\nReference: ${escapeHTML(msg.text.trim())}`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Open pending payments', callback_data: 'admin_payments' }]] } }).catch(() => {});
      await bot.sendPhoto(ADMIN_ID, payState.photoFileId, { caption: `Payment receipt from ${chatId}` }).catch(() => {});
      return;
    }
  }

  const state = adminState.get(chatId);
  if (chatId === ADMIN_ID && state) {
    if (state.step === 'media') {
      if (msg.photo) state.media = { type: 'photo', fileId: msg.photo[msg.photo.length - 1].file_id };
      else if (msg.video) state.media = { type: 'video', fileId: msg.video.file_id };
      else if (msg.text) state.media = { type: 'text', text: msg.text.trim() };
      else return bot.sendMessage(chatId, 'Please send advert text, a photo or a video.');
      state.step = 'hours';
      adminState.set(chatId, state);
      return bot.sendMessage(chatId, 'Choose advert frequency:', { reply_markup: { inline_keyboard: [
        [{ text: 'Every 1 hour', callback_data: 'ad_hours_1' }, { text: 'Every 3 hours', callback_data: 'ad_hours_3' }],
        [{ text: 'Every 6 hours', callback_data: 'ad_hours_6' }, { text: 'Every 12 hours', callback_data: 'ad_hours_12' }],
        [{ text: 'Every 24 hours', callback_data: 'ad_hours_24' }]
      ] } });
    }
  }

  if (!await isUserInChannel(chatId)) {
    return bot.sendMessage(chatId, 'Please join our channel first.', { reply_markup: joinKeyboard() });
  }

  const users = getUsers();
  let user = users.find(u => u.chatId === chatId);

  if (msg.text && /^\d{6}$/.test(msg.text.trim())) {
    const code = msg.text.trim();
    if (user && user.otp === code && Date.now() - (user.otpCreatedAt || 0) <= 10 * 60 * 1000) {
      user.isVerified = true;
      delete user.otp;
      delete user.otpCreatedAt;
      saveUsers(users);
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
  const text = msg.text.trim();
  if (!text) return;
  if (/^(hi|hello|hey)$/i.test(text)) return bot.sendMessage(chatId, '👋 Welcome to QuoteForge. Use /menu to open the workspace.');

  if (processingUsers.has(chatId)) return bot.sendMessage(chatId, '⏳ Please wait for your current design to finish.');
  processingUsers.add(chatId);
  try {
    await bot.sendChatAction(chatId, 'typing');
    const content = await generateContent(text);
    user.quoteCount = (user.quoteCount || 0) + 1;
    saveUsers(users);

    const media = pendingMedia.get(chatId);
    if (media) {
      pendingMedia.set(`${chatId}_content`, content);
      return bot.sendMessage(chatId, '✅ Quote ready. Choose background darkness:', { reply_markup: darknessKeyboard(chatId) });
    }

    const imagePath = await generateImage(content, null, 0);
    try {
      await bot.sendPhoto(chatId, imagePath, { caption: makeCaption(content), parse_mode: 'HTML' });
    } finally {
      if (fs.existsSync(imagePath)) fs.unlinkSync(imagePath);
    }
  } catch (error) {
    console.error('Quote generation error:', error);
    await bot.sendMessage(chatId, '⚠️ Quote generation failed. Please try again in a moment.');
  } finally {
    processingUsers.delete(chatId);
  }
});

// Keep the stored Premium flag in sync with the actual expiry timestamp.
setInterval(() => {
  const users = getUsers();
  let changed = false;
  for (const user of users) {
    const active = hasPremium(user);
    if (Boolean(user.isPremium) !== active) {
      user.isPremium = active;
      changed = true;
    }
  }
  if (changed) saveUsers(users);
}, 60 * 60 * 1000);

// AI channel auto-post: write and publish a fresh text post at the configured minute interval.
async function generateChannelPost() {
  const prompt = 'Write one original, engaging Telegram channel post for QuoteForge Daily. Make it a short motivational quote or personal-growth message: a punchy first line, 2-4 concise sentences, and 3-5 relevant hashtags including #QuoteForge. Use natural language and a few tasteful emojis. Do not invent news, facts, or quotations attributed to real people. Return only the ready-to-publish text.';
  const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
    model: 'openai/gpt-oss-20b',
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.85
  }, {
    headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    timeout: 60000
  });
  const post = String(response.data.choices?.[0]?.message?.content || '').trim();
  if (!post) throw new Error('AI returned an empty channel post.');
  return post;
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
