#!/usr/bin/env node

/**
 * ==========================================================================
 * 📚 Antigravity LN Translator & Telegram Sender CLI
 * ==========================================================================
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { EPub } = require('epub2');
const prompts = require('prompts');
const { convert } = require('html-to-text');

// ANSI Terminal Colors
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',

  // Foreground Colors
  black: '\x1b[30m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',

  // Custom HSL equivalents
  violet: '\x1b[1m\x1b[38;5;99m',
  orange: '\x1b[1m\x1b[38;5;208m',
  gold: '\x1b[1m\x1b[38;5;214m',
  slate: '\x1b[38;5;244m',

  // Background Colors
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m'
};

// Paths & Directories
const LNS_DIR = path.join(__dirname, 'LNs');
const TRANSLATED_DIR = path.join(__dirname, 'translated');
const STATE_FILE = path.join(__dirname, 'translation_state.json');

// Global Application Variables
let config = {
  geminiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
  tgToken: process.env.TELEGRAM_BOT_TOKEN,
  tgChatId: process.env.TELEGRAM_CHAT_ID,
  geminiModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash'
};

let isTranslationActive = false;
let isCancellationRequested = false;

// Ensure directories exist
if (!fs.existsSync(LNS_DIR)) fs.mkdirSync(LNS_DIR);
if (!fs.existsSync(TRANSLATED_DIR)) fs.mkdirSync(TRANSLATED_DIR);

/* ==========================================================================
   🔑 Helpers & Loaders
   ========================================================================== */

// Promise-based EPub Loader
function loadEpub(filePath) {
  return new Promise((resolve, reject) => {
    const epub = new EPub(filePath);
    epub.on('end', () => resolve(epub));
    epub.on('error', (err) => reject(err));
    epub.parse();
  });
}

// Promise-based Chapter Content Extractor
function getChapterHtml(epub, chapterId) {
  return new Promise((resolve, reject) => {
    epub.getChapter(chapterId, (err, text) => {
      if (err) reject(err);
      else resolve(text);
    });
  });
}

// Load or Initialize State tracking file
function loadState() {
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch (e) {
      console.log(`${C.red}⚠️ Error reading state file. Starting fresh.${C.reset}`);
      return {};
    }
  }
  return {};
}

// Save State tracking file
function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

// Clear Terminal screen
function clear() {
  process.stdout.write('\x1Bc');
}

// Display Beautiful CLI Banner
function showBanner() {
  console.log(`${C.violet}======================================================================${C.reset}`);
  console.log(`${C.violet}${C.bold}               📚 ANTIGRAVITY LIGHT NOVEL TRANSLATOR CLI             ${C.reset}`);
  console.log(`${C.violet}======================================================================${C.reset}`);

  // Show active environment status
  let geminiStatusLabel = `Gemini Translate API:`;
  let geminiStatus = config.geminiKey ? `${C.green}CONNECTED 🟢 (${config.geminiModel})${C.reset}` : `${C.red}NOT CONFIGURED 🔴 (Add GEMINI_API_KEY to .env)${C.reset}`;

  if (config.geminiKey === 'AGENT') {
    geminiStatusLabel = `OpenCode Agent Bridge:`;
    geminiStatus = `${C.green}CONNECTED 🟢 (headless-agent)${C.reset}`;
  }

  const tgStatus = (config.tgToken && config.tgChatId) ? `${C.green}CONNECTED 🟢${C.reset}` : `${C.red}NOT CONFIGURED 🔴 (Add Bot credentials to .env)${C.reset}`;

  console.log(`📡 ${C.bold}${geminiStatusLabel}${C.reset} ${geminiStatus}`);
  console.log(`💬 ${C.bold}Telegram Broadcast:${C.reset}   ${tgStatus}`);
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);
}

/* ==========================================================================
   🧠 Translation Engine (Google Gemini Pro/Flash API in Chunks)
   ========================================================================== */

// Beautiful sleek custom ANSI progress bar
function drawProgressBar(current, total, label = '') {
  const width = 30; // bar width in characters
  const percentage = Math.round((current / total) * 100);
  const filledLength = Math.round((width * current) / total);
  const emptyLength = width - filledLength;

  const filled = '█'.repeat(filledLength);
  const empty = '░'.repeat(emptyLength);

  const bar = `${C.violet}[${filled}${C.slate}${empty}${C.violet}]${C.reset}`;

  process.stdout.write(`\r${bar} ${C.bold}${percentage}%${C.reset} | ${C.cyan}Chunk ${current}/${total}${C.reset} ${label ? `| ${label}` : ''}`);
}

function extractTranslation(text) {
  // Regex to extract text inside <translation>...</translation> tags (case-insensitive, dotAll)
  const match = text.match(/<translation>([\s\S]*?)<\/translation>/i);
  if (match && match[1]) {
    return match[1].trim();
  }

  // Backup: if no tags found, try to clean the text by removing <thoughts>...</thoughts> if present
  let cleaned = text.replace(/<thoughts>[\s\S]*?<\/thoughts>/gi, '');

  // Clean common markdown block markings
  cleaned = cleaned.replace(/```xml/gi, '').replace(/```/g, '').trim();
  return cleaned;
}

async function translateWithAgentMailbox(chapterTitle, paragraphs, onProgress = null, feedbackNotes = null) {
  const MAX_ATTEMPTS = 3;
  const TIMEOUT_MS = 35000; // 35 seconds timeout per chunk

  let translatedParas = [];
  let overallSuccess = false;
  const allGeneratedFiles = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    console.log(`\n🤖 ${C.green}${C.bold}[OpenCode Agentic Bridge - Attempt ${attempt}/${MAX_ATTEMPTS}]${C.reset}`);

    // Generate 100% unique request and response filenames for this specific attempt
    const uniqueId = `ch_${Date.now()}_${Math.floor(Math.random() * 10000)}_att${attempt}`;
    const requestPath = path.resolve(__dirname, `translate_request_${uniqueId}.json`);
    const responsePath = path.resolve(__dirname, `translate_response_${uniqueId}.json`);

    allGeneratedFiles.push(requestPath, responsePath);

    const payload = {
      chapterTitle,
      paragraphs
    };
    if (feedbackNotes) {
      payload.feedbackNotes = feedbackNotes;
    }

    fs.writeFileSync(requestPath, JSON.stringify(payload, null, 2), 'utf8');

    const { spawn } = require('child_process');

    console.log(`📥 Created unique request file: ${path.basename(requestPath)} with ${paragraphs.length} paragraphs.`);
    console.log(`📡 Spawning headless OpenCode Agent programmatically...`);
    console.log(`⏳ Watching workspace for agent response (timeout: 35s)...`);

    const atmosphericGuidelines = `
CRITICAL LITERARY & HORROR TRANSLATION GUIDELINES:
- Capture the dark, spine-chilling, suspenseful, and mysterious ATMOSPHERE of the original text. Maintain intense psychological tension and visceral dread.
- Translate into rich, highly descriptive, and atmospheric literary Fusha Arabic (العربية الفصحى) optimized for premier horror light novels.
- Avoid flat, robotic, or dry literal word-for-word translations. Use creative literary vocabulary to convey fear, shadows, coldness, wind, heartbeats, and eerie sound effects.
- Keep punctuation styles (like suspension dots '...' or exclamation marks '!') to preserve character emotion and dialogue flow.
- Ensure that names (e.g., Gao Ru Xue, He San) are translated consistently and naturally into Arabic script (e.g. غاو رو شيوي, خه سن).
`;

    let promptMsg = `You MUST read the text paragraphs in "${requestPath}", translate them into elegant, natural literary Fusha Arabic (العربية الفصحى) optimized for light novels. 

${atmosphericGuidelines}

Write the final list of translated paragraphs to "${responsePath}" as a JSON object { "translatedParas": [...] } containing exactly the translated paragraphs in order, and then exit. IMPORTANT: You MUST output the translated paragraphs strictly in Arabic language. Do NOT leave any sentences in English, do NOT output English commentary, and do NOT translate back to English. Output only pure, natural, professional literary Arabic.`;
    if (feedbackNotes) {
      promptMsg = `You MUST read the text paragraphs and user feedback notes in "${requestPath}". Revise and refine the translation for these paragraphs based on the user feedback notes: "${feedbackNotes}". Correct all specific words, names, styling, or tone exactly as requested.

${atmosphericGuidelines}

Write the refined translated paragraphs to "${responsePath}" as a JSON object { "translatedParas": [...] } containing exactly the translated paragraphs in order, and then exit. IMPORTANT: The output translated paragraphs MUST be written strictly in elegant, professional literary Fusha Arabic (العربية الفصحى). Do NOT output English commentary, do NOT leave any sentences in English, and do NOT translate back to English. Output only pure Arabic.`;
    }

    const args = [
      "run",
      "--dangerously-skip-permissions",
      "--pure",
      promptMsg
    ];

    const child = spawn("opencode", args, {
      stdio: 'ignore',
      shell: false,
      env: process.env
    });

    let childKilled = false;
    const killChild = () => {
      if (childKilled) return;
      childKilled = true;
      try {
        child.kill('SIGKILL');
      } catch (e) { }
    };

    child.on('error', (err) => {
      console.log(`⚠️ Attempt ${attempt} failed to spawn OpenCode: ${err.message}`);
    });

    if (onProgress && attempt === 1) {
      try {
        await onProgress(0, 1);
      } catch (e) { }
    }

    const startTime = Date.now();
    let success = false;

    while (Date.now() - startTime < TIMEOUT_MS) {
      if (isCancellationRequested) {
        success = false;
        break;
      }
      if (fs.existsSync(responsePath)) {
        try {
          const responseData = JSON.parse(fs.readFileSync(responsePath, 'utf8'));
          if (responseData && responseData.translatedParas && responseData.translatedParas.length > 0) {
            translatedParas = responseData.translatedParas;
            success = true;
            break;
          }
        } catch (e) {
          // File might still be writing, wait a bit
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
      }

      await new Promise(r => setTimeout(r, 1000));
    }

    // Always terminate the child process after the attempt
    killChild();

    if (isCancellationRequested) {
      break;
    }

    if (success) {
      overallSuccess = true;
      break;
    } else {
      console.log(`\n⚠️ ${C.orange}Attempt ${attempt} timed out or failed to output translated content.${C.reset}`);
      if (attempt < MAX_ATTEMPTS) {
        console.log(`🔄 Retrying with attempt ${attempt + 1}...`);
        await new Promise(r => setTimeout(r, 2000)); // Sleep 2 seconds before retry
      }
    }
  }

  // Clean up all uniquely generated request/response files
  for (const filePath of allGeneratedFiles) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (e) { }
  }

  if (isCancellationRequested) {
    throw new Error('TRANSLATION_CANCELLED');
  }

  if (!overallSuccess) {
    throw new Error(`Headless OpenCode Agent failed to translate paragraphs after ${MAX_ATTEMPTS} attempts.`);
  }

  if (onProgress) {
    try {
      await onProgress(1, 1);
    } catch (e) { }
  }

  console.log(`\n✅ ${C.green}Successfully received ${translatedParas.length} paragraphs from OpenCode!${C.reset}`);
  return translatedParas;
}

async function callGeminiAPI(prompt, apiKey, model, systemInstruction) {
  const keysList = apiKey.split(',').map(k => k.trim()).filter(Boolean);
  let keyIdx = 0;
  let response;
  let success = false;
  let attempts = 0;
  const maxAttempts = 5;
  let currentModel = model;

  while (!success && attempts < maxAttempts) {
    attempts++;
    const currentApiKey = keysList[keyIdx % keysList.length] || apiKey;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent?key=${currentApiKey}`;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: prompt }]
          }],
          systemInstruction: {
            parts: [{ text: systemInstruction }]
          },
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 3072
          }
        })
      });

      if (response.ok) {
        success = true;
      } else {
        const errText = await response.text();
        let parsedErr;
        try {
          parsedErr = JSON.parse(errText);
        } catch (e) { }

        const status = response.status;

        if (status === 429 || status === 503) {
          if (status === 429 && keysList.length > 1) {
            keyIdx++;
            attempts--; // do not count key rotation as an attempt
            continue;
          }

          let waitSec = Math.pow(2, attempts) * 3; // exponential backoff
          if (parsedErr && parsedErr.error && parsedErr.error.message && parsedErr.error.message.includes('please retry in')) {
            const match = parsedErr.error.message.match(/retry in ([\d.]+)(s|ms)/i);
            if (match) {
              const parsedWait = parseFloat(match[1]);
              waitSec = match[2].toLowerCase() === 'ms' ? parsedWait / 1000 : parsedWait;
            }
          }

          if (currentModel !== 'gemini-2.0-flash' && attempts >= 1) {
            currentModel = 'gemini-2.0-flash';
          }
          await new Promise(r => setTimeout(r, waitSec * 1000));
        } else {
          throw new Error(`Gemini API returned error status ${status}: ${errText}`);
        }
      }
    } catch (err) {
      if (attempts >= maxAttempts) throw err;
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  if (!success || !response) {
    throw new Error(`Failed to contact Gemini after ${maxAttempts} attempts.`);
  }

  const data = await response.json();
  if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts[0]) {
    return data.candidates[0].content.parts[0].text.trim();
  }
  throw new Error('Empty response from Gemini API');
}

async function translateChunkWithAgenticLoop(chunkText, apiKey, model, idx, totalChunks) {
  const atmosphericGuidelines = `
CRITICAL LITERARY & HORROR TRANSLATION GUIDELINES:
- Capture the dark, spine-chilling, suspenseful, and mysterious ATMOSPHERE of the original text. Maintain intense psychological tension and visceral dread.
- Translate into rich, highly descriptive, and atmospheric literary Fusha Arabic (العربية الفصحى) optimized for premier horror light novels.
- Avoid flat, robotic, or dry literal word-for-word translations. Use creative literary vocabulary to convey fear, shadows, coldness, wind, heartbeats, and eerie sound effects.
- Keep punctuation styles (like suspension dots '...' or exclamation marks '!') to preserve character emotion and dialogue flow.
- Ensure that names (e.g., Gao Ru Xue, He San) are translated consistently and naturally into Arabic script (e.g. غاو رو شيوي, خه سن).
`;

  // Step 1: Draft
  drawProgressBar(idx, totalChunks, `Agent Draft (Chunk ${idx + 1}/${totalChunks})...`);
  const draftPrompt = `You are a professional literary translator. Translate the following English web novel text into natural, flowing Fusha Arabic (العربية الفصحى) optimized for horror novels. Maintain the light novel's tone and styling.

${atmosphericGuidelines}

English Source:
------------------------------------------
${chunkText}
------------------------------------------

Draft Translation:`;
  const draftText = await callGeminiAPI(draftPrompt, apiKey, model, "You are a professional literary translator.");

  // Step 2: Self-Critique & Reflection
  drawProgressBar(idx, totalChunks, `Agent Critique (Chunk ${idx + 1}/${totalChunks})...`);
  const critiquePrompt = `You are an expert editor. Critique the following Arabic translation draft against the original English source text. Check if it maintains the mysterious horror atmosphere.

${atmosphericGuidelines}

Identify:
1. Robotic or overly literal translations.
2. Inconsistent naming, character voices, or pronouns.
3. Flow, tone, and readability issues.

English Source:
------------------------------------------
${chunkText}
------------------------------------------

Arabic Draft:
------------------------------------------
${draftText}
------------------------------------------

Provide a brief, actionable list of corrections and refinements in English.`;
  const critiqueText = await callGeminiAPI(critiquePrompt, apiKey, model, "You are an expert editor.");

  // Step 3: Final Polishing & Refinement
  drawProgressBar(idx, totalChunks, `Agent Polish (Chunk ${idx + 1}/${totalChunks})...`);
  const refinePrompt = `You are a master literary translator specializing in web novels. Refine the original Arabic draft based on the editor's critique to produce the absolute highest quality, atmospheric Fusha Arabic translation.

${atmosphericGuidelines}

YOUR STRICT OUTPUT FORMAT:
You MUST structure your entire response using clear XML tags:
- Wrap your final thoughts, changes made, and reflections inside a <thoughts>...</thoughts> block.
- Wrap the FINAL, polished Fusha Arabic translation paragraphs inside a <translation>...</translation> block.

English Source:
------------------------------------------
${chunkText}
------------------------------------------

Original Arabic Draft:
------------------------------------------
${draftText}
------------------------------------------

Critique / Editorial Feedback:
------------------------------------------
${critiqueText}
------------------------------------------

Output the refined masterpiece:`;
  const finalResponse = await callGeminiAPI(refinePrompt, apiKey, model, "You are a master literary translator.");
  return extractTranslation(finalResponse);
}

async function translateChapterInChunksWithGemini(chapterTitle, paragraphs, apiKey, model = 'gemini-1.5-flash', onProgress = null, bookTitle = '', chapterIndex = null) {
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Please configure GEMINI_API_KEY in your .env file.');
  }

  // Group paragraphs into chunks of 12 for the absolute perfect balance of context and token limits!
  const chunkSize = 12;
  let chunks = [];
  for (let i = 0; i < paragraphs.length; i += chunkSize) {
    chunks.push(paragraphs.slice(i, i + chunkSize));
  }

  const guardName = apiKey === 'AGENT' ? 'OpenCode' : 'Gemini';
  console.log(`📡 ${C.bold}${guardName} Rate Guard:${C.reset} Splitting chapter into ${chunks.length} chunks of ~${chunkSize} paragraphs.`);

  let translatedParas = [];

  for (let idx = 0; idx < chunks.length; idx++) {
    if (isCancellationRequested) {
      throw new Error('TRANSLATION_CANCELLED');
    }
    const chunkParas = chunks[idx];
    const chunkText = chunkParas.join('\n\n');

    let cleanTranslationText;

    if (apiKey === 'AGENT') {
      const chunkTranslated = await translateWithAgentMailbox(
        `${chapterTitle} (Chunk ${idx + 1}/${chunks.length})`,
        chunkParas,
        async (completed, total) => {
          if (onProgress) {
            try {
              // Report incremental progress: complete index + completed status (0 or 1)
              await onProgress(idx + completed, chunks.length);
            } catch (e) { }
          }
        }
      );
      cleanTranslationText = chunkTranslated.join('\n\n');
    } else {
      cleanTranslationText = await translateChunkWithAgenticLoop(chunkText, apiKey, model, idx, chunks.length);
    }

    let chunkTranslatedParas = [];
    const hasDoubleNewlines = /\n\s*\n/.test(cleanTranslationText);

    if (hasDoubleNewlines) {
      chunkTranslatedParas = cleanTranslationText
        .split(/\n\s*\n/)
        .map(p => p.replace(/\s+/g, ' ').trim())
        .filter(p => p.length > 0);
    } else {
      chunkTranslatedParas = cleanTranslationText
        .split('\n')
        .map(p => p.trim())
        .filter(p => p.length > 0);
    }

    translatedParas = translatedParas.concat(chunkTranslatedParas);

    // Send this chunk immediately to Telegram if Telegram credentials are set!
    if (config.tgToken && config.tgChatId) {
      console.log(`\n📢 ${C.cyan}[Immediate Telegram Broadcast] Sending Chunk ${idx + 1}/${chunks.length}...${C.reset}`);
      try {
        await broadcastToTelegram(
          `${chapterTitle} (Part ${idx + 1}/${chunks.length})`,
          chunkTranslatedParas,
          bookTitle,
          chapterIndex
        );
      } catch (e) {
        console.log(`\n⚠️ ${C.orange}Failed to send chunk to Telegram: ${e.message}${C.reset}`);
      }
    }

    drawProgressBar(idx + 1, chunks.length, `Chunk ${idx + 1} completed`);

    if (onProgress) {
      try {
        await onProgress(idx + 1, chunks.length);
      } catch (e) { }
    }

    // Introduce a delay to respect Google free-tier RPM rate limits (3.5 seconds rate limit spacing)
    if (idx < chunks.length - 1) {
      await new Promise(r => setTimeout(r, 3500));
    }
  }

  console.log('\n'); // New line after progress bar finishes
  return translatedParas;
}

/* ==========================================================================
   📢 Telegram Sender
   ========================================================================== */

async function broadcastToTelegram(chapterTitle, paragraphs, bookTitle = '', chapterIndex = null) {
  if (!config.tgToken || !config.tgChatId) {
    throw new Error('Telegram credentials are missing. Please add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to your .env file.');
  }

  const MAX_LIMIT = 3800; // Leave buffer for formatting
  const chatUrl = `https://api.telegram.org/bot${config.tgToken}/sendMessage`;

  // Group paragraphs into chunks of under 4000 characters
  let chunks = [];
  let currentChunk = '';

  for (const para of paragraphs) {
    if ((currentChunk + '\n\n' + para).length > MAX_LIMIT) {
      chunks.push(currentChunk.trim());
      currentChunk = para;
    } else {
      currentChunk = currentChunk ? currentChunk + '\n\n' + para : para;
    }
  }
  if (currentChunk) chunks.push(currentChunk.trim());

  console.log(`📤 ${C.cyan}Splitting chapter into ${chunks.length} parts for Telegram broadcast...${C.reset}`);

  for (let idx = 0; idx < chunks.length; idx++) {
    const partNum = chunks.length > 1 ? ` [Part ${idx + 1}/${chunks.length}]` : '';

    let header = '';
    if (bookTitle) {
      header += `📚 <b>${bookTitle}</b>\n`;
    }

    let chLabel = chapterTitle;
    if (chapterIndex !== null) {
      const hasPrefix = /^(chapter|ch\b|part|vol\b)/i.test(chapterTitle);
      if (!hasPrefix) {
        chLabel = `Ch ${chapterIndex + 1}: ${chapterTitle}`;
      }
    }

    header += `📖 <b>${chLabel}</b>${partNum}\n` +
      `⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯\n\n`;

    const textToSend = header + chunks[idx];

    process.stdout.write(`📡 Sending part ${idx + 1}/${chunks.length} to Telegram... `);

    const response = await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.tgChatId,
        text: textToSend,
        parse_mode: 'HTML'
      })
    });

    if (!response.ok) {
      const err = await response.text();
      console.log(`${C.red}FAILED ❌${C.reset}`);
      throw new Error(`Telegram server error: ${err}`);
    }

    console.log(`${C.green}SENT 🟢${C.reset}`);

    // Slight delay between chunks to avoid Telegram spam rate limits
    if (idx < chunks.length - 1) {
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

/* ==========================================================================
   ⚡ CLI Application Workflows
   ========================================================================== */

async function selectEpubFile() {
  const files = fs.readdirSync(LNS_DIR).filter(file => file.toLowerCase().endsWith('.epub'));

  if (files.length === 0) {
    console.log(`\n${C.orange}❌ No EPUB files found in LNs/ folder.${C.reset}`);
    console.log(`Please copy your EPUB books into the following folder first:`);
    console.log(`${C.dim}${LNS_DIR}${C.reset}\n`);
    await prompts({
      type: 'text',
      name: 'exit',
      message: 'Press Enter to exit...'
    });
    process.exit(0);
  }

  if (files.length === 1) {
    return files[0];
  }

  const choices = files.map(file => ({ title: file, value: file }));
  const response = await prompts({
    type: 'select',
    name: 'file',
    message: 'Select the Light Novel book to translate:',
    choices: choices
  });

  return response.file;
}

// Synchronize EPub spine layout with translation_state.json tracking file
async function syncBookState(bookFilename) {
  const state = loadState();

  if (!state[bookFilename]) {
    state[bookFilename] = {
      title: '',
      chapters: []
    };
  }

  const bookState = state[bookFilename];

  // Fix for existing state file with generic names (e.g. Chapter 1 for titlepage)
  if (bookState.chapters.length > 0) {
    let needsRefix = bookState.chapters.some(c => c.id === 'titlepage' && c.title === 'Chapter 1');
    if (needsRefix) {
      console.log(`🔧 ${C.dim}Migrating chapter titles to match EPub structure...${C.reset}`);
      const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
      bookState.chapters.forEach((ch) => {
        const item = epub.spine.contents[ch.index];
        if (item) {
          let label = item.title || `Spine Part ${ch.index + 1}`;
          if (item.id === 'titlepage') {
            label = 'Cover / Title Page';
          }
          ch.title = label.trim();
        }
      });
      saveState(state);
    }
    return bookState;
  }

  console.log(`⏳ ${C.dim}Parsing book structure and extracting chapters list...${C.reset}`);

  try {
    const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
    bookState.title = epub.metadata.title || bookFilename.replace(/\.epub$/i, '');

    // In EPub, epub.spine.contents contains the internal file contents array
    const contents = epub.spine.contents;

    bookState.chapters = contents.map((item, idx) => {
      // Find matching toc item label for beautiful display titles
      let label = item.title || `Spine Part ${idx + 1}`;
      if (item.id === 'titlepage') {
        label = 'Cover / Title Page';
      }

      const findTocItem = (tocItems) => {
        for (const t of tocItems) {
          if (t.href && t.href.includes(item.id)) return t.label;
          if (t.subitems && t.subitems.length > 0) {
            const sub = findTocItem(t.subitems);
            if (sub) return sub;
          }
        }
        return null;
      };

      const matchedLabel = findTocItem(epub.toc);
      if (matchedLabel) {
        label = matchedLabel;
      }

      return {
        index: idx,
        id: item.id,
        title: label.trim(),
        status: 'pending', // 'pending' | 'translated' | 'sent'
        translatedAt: null,
        telegramSent: false,
        filePath: null
      };
    });

    saveState(state);
    console.log(`✅ ${C.green}Synchronized ${bookState.chapters.length} chapters successfully.${C.reset}`);
    return bookState;
  } catch (error) {
    console.error(`${C.red}Failed to read EPUB book structure: ${error.message}${C.reset}`);
    process.exit(1);
  }
}

// Display table list of chapters with status indicators
async function viewTranslationStatus(bookState) {
  clear();
  showBanner();

  console.log(`📖 ${C.bold}Book Title:${C.reset} ${C.violet}${bookState.title}${C.reset}`);
  console.log(`📊 ${C.bold}Chapter List Statuses:${C.reset}`);
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);

  const stats = { pending: 0, translated: 0, sent: 0 };

  bookState.chapters.forEach(ch => {
    let statusIcon = '⚪';
    let statusText = 'Pending';

    if (ch.status === 'sent') {
      statusIcon = '🔵';
      statusText = 'Translated & Broadcasted';
      stats.sent++;
      stats.translated++;
    } else if (ch.status === 'translated') {
      statusIcon = '🟢';
      statusText = 'Translated Locally';
      stats.translated++;
    } else {
      stats.pending++;
    }

    console.log(` ${statusIcon}  [Ch ${ch.index + 1}]  ${C.bold}${ch.title.substring(0, 35).padEnd(35)}${C.reset} ${C.dim}(${statusText})${C.reset}`);
  });

  const total = bookState.chapters.length;
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);
  console.log(`📈 Summary: ${C.green}🟢 Translated: ${stats.translated}/${total}${C.reset} | ${C.cyan}🔵 Broadcasted: ${stats.sent}/${total}${C.reset} | ⚪ Pending: ${stats.pending}/${total}`);
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);

  await prompts({
    type: 'text',
    name: 'continue',
    message: 'Press Enter to return to main menu...'
  });
}

// Translate a specific chapter
async function executeChapterTranslation(bookFilename, bookState, chapterIndex, onProgress = null) {
  const ch = bookState.chapters[chapterIndex];
  if (!ch) return false;

  if (isTranslationActive) {
    console.log(`⚠️ ${C.orange}A translation is already active. Blocking concurrent run.${C.reset}`);
    return false;
  }
  isTranslationActive = true;

  try {
    const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
    const rawHtml = await getChapterHtml(epub, ch.id);

    // Clean XHTML down to plain paragraphs
    const cleanText = convert(rawHtml, {
      wordwrap: false,
      selectors: [
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'img', format: 'skip' }
      ]
    });

    // Extract non-empty paragraphs
    const paragraphs = cleanText
      .split('\n')
      .map(p => p.trim())
      .filter(p => p.length > 0 && !p.startsWith('[') && !p.endsWith(']'));

    if (paragraphs.length === 0) {
      console.log(`⚠️ ${C.orange}Spine item "${ch.title}" contains no readable text paragraphs (e.g. cover page or image-only).${C.reset}`);
      console.log(`⏭️ ${C.dim}Automatically marking as skipped...${C.reset}`);

      ch.status = 'sent'; // Mark as sent/skipped so it won't be processed again
      ch.translatedAt = new Date().toISOString();
      ch.telegramSent = true;

      const state = loadState();
      state[bookFilename] = bookState;
      saveState(state);

      return 'skipped';
    }

    const engineName = config.geminiKey === 'AGENT' ? 'OpenCode Agent' : 'Gemini';
    console.log(`📖 Extracted ${paragraphs.length} paragraphs. Running chunked context-aware ${engineName} translation...`);

    if (onProgress) {
      try {
        await onProgress(0, Math.ceil(paragraphs.length / 12));
      } catch (e) { }
    }

    const translatedParas = await translateChapterInChunksWithGemini(
      ch.title,
      paragraphs,
      config.geminiKey,
      config.geminiModel,
      onProgress,
      bookState.title,
      ch.index
    );

    // Create folder for book translations
    const bookFolderSafeName = bookFilename.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const bookFolder = path.join(TRANSLATED_DIR, bookFolderSafeName);
    if (!fs.existsSync(bookFolder)) fs.mkdirSync(bookFolder);

    // Save local translated file
    const localFileName = `chapter_${ch.index + 1}_ar.txt`;
    const localFilePath = path.join(bookFolder, localFileName);

    fs.writeFileSync(localFilePath, translatedParas.join('\n\n'), 'utf8');

    // Update State
    ch.status = 'sent';
    ch.telegramSent = true;
    ch.translatedAt = new Date().toISOString();
    ch.filePath = localFilePath;

    const state = loadState();
    state[bookFilename] = bookState;
    saveState(state);

    console.log(`\n🎉 ${C.green}Translation and Telegram Broadcast Completed! saved locally to:${C.reset}`);
    console.log(`${C.dim}${localFilePath}${C.reset}`);
    return true;
  } catch (error) {
    if (error.message === 'TRANSLATION_CANCELLED') {
      console.log(`\n🛑 ${C.red}${C.bold}[Cancellation] Ongoing translation successfully aborted!${C.reset}`);
      await sendTelegramDirect(`🛑 <b>Translation Cancelled!</b>\nThe ongoing translation of Ch ${ch.index + 1} has been aborted successfully.`, inlineButtonsKeyboard);
    } else {
      console.error(`\n❌ ${C.red}Translation failed: ${error.message}${C.reset}`);
    }
    return false;
  } finally {
    isTranslationActive = false;
    isCancellationRequested = false;
  }
}

// Send local translated chapter text to Telegram broadcast channel
async function executeTelegramBroadcast(bookFilename, bookState, chapterIndex) {
  const ch = bookState.chapters[chapterIndex];
  if (!ch) return false;

  if (ch.telegramSent) {
    console.log(`\n🎉 ${C.green}Chapter "${ch.title}" was already successfully broadcasted to Telegram chunk-by-chunk!${C.reset}`);
    return true;
  }

  if (ch.status === 'pending' || !ch.filePath || !fs.existsSync(ch.filePath)) {
    console.log(`${C.red}❌ Chapter must be translated locally first!${C.reset}`);
    return false;
  }

  console.log(`\n📢 ${C.cyan}Broadcasting chapter to Telegram: "${ch.title}"${C.reset}`);

  try {
    const translatedText = fs.readFileSync(ch.filePath, 'utf8');
    const paragraphs = translatedText.split('\n\n').map(p => p.trim()).filter(p => p.length > 0);

    await broadcastToTelegram(ch.title, paragraphs, bookState.title, ch.index);

    // Update State
    ch.status = 'sent';
    ch.telegramSent = true;

    const state = loadState();
    state[bookFilename] = bookState;
    saveState(state);

    console.log(`\n🎉 ${C.green}Broadcast completed successfully for chapter "${ch.title}"!${C.reset}`);
    return true;
  } catch (error) {
    console.error(`\n❌ ${C.red}Telegram Broadcast failed: ${error.message}${C.reset}`);
    return false;
  }
}

// Redo translation for a specific chunk with feedback notes
async function executeChunkReTranslation(bookFilename, bookState, chapterIndex, chunkIndex, feedbackNotes, onProgress = null) {
  const ch = bookState.chapters[chapterIndex];
  if (!ch) return false;

  if (!ch.filePath || !fs.existsSync(ch.filePath)) {
    console.log(`❌ Chapter has not been translated locally yet!`);
    return false;
  }

  if (isTranslationActive) {
    console.log(`⚠️ ${C.orange}A translation is already active. Blocking concurrent run.${C.reset}`);
    return false;
  }
  isTranslationActive = true;

  try {
    const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
    const rawHtml = await getChapterHtml(epub, ch.id);

    // Clean XHTML down to plain paragraphs
    const cleanText = convert(rawHtml, {
      wordwrap: false,
      selectors: [
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'img', format: 'skip' }
      ]
    });

    const originalParagraphs = cleanText
      .split('\n')
      .map(p => p.trim())
      .filter(p => p.length > 0 && !p.startsWith('[') && !p.endsWith(']'));

    const chunkSize = 12;
    const totalChunks = Math.ceil(originalParagraphs.length / chunkSize);

    if (chunkIndex < 0 || chunkIndex >= totalChunks) {
      console.log(`❌ Invalid chunk index. Chapter has only ${totalChunks} chunks.`);
      return false;
    }

    const chunkStart = chunkIndex * chunkSize;
    const chunkEnd = chunkStart + chunkSize;
    const chunkParas = originalParagraphs.slice(chunkStart, chunkEnd);

    console.log(`\n🔄 ${C.violet}Refining Chunk ${chunkIndex + 1}/${totalChunks} of Chapter "${ch.title}" with feedback...${C.reset}`);
    console.log(`📝 Feedback Notes: "${C.cyan}${feedbackNotes}${C.reset}"`);

    // Call translateWithAgentMailbox with feedback notes!
    const newTranslatedParas = await translateWithAgentMailbox(
      `${ch.title} (Chunk ${chunkIndex + 1}/${totalChunks} - Refined)`,
      chunkParas,
      onProgress,
      feedbackNotes
    );

    // Read existing translated file
    const translatedText = fs.readFileSync(ch.filePath, 'utf8');
    const translatedParas = translatedText.split('\n\n').map(p => p.trim()).filter(p => p.length > 0);

    // Replace the specific slice
    const localStart = chunkIndex * chunkSize;
    translatedParas.splice(localStart, chunkSize, ...newTranslatedParas);

    // Save back
    fs.writeFileSync(ch.filePath, translatedParas.join('\n\n'), 'utf8');

    // Broadcast refined chunk to Telegram
    if (config.tgToken && config.tgChatId) {
      console.log(`\n📢 Broadcasting refined chunk to Telegram...`);
      await broadcastToTelegram(
        `${ch.title} (Part ${chunkIndex + 1}/${totalChunks} - REFINED)`,
        newTranslatedParas,
        bookState.title,
        ch.index
      );
    }

    console.log(`\n🎉 ${C.green}Chunk translation refined and updated successfully!${C.reset}`);
    return true;
  } catch (error) {
    if (error.message === 'TRANSLATION_CANCELLED') {
      console.log(`\n🛑 ${C.red}${C.bold}[Cancellation] Ongoing chunk refinement successfully aborted!${C.reset}`);
      await sendTelegramDirect(`🛑 <b>Refinement Cancelled!</b>\nThe ongoing chunk refinement of Ch ${ch.index + 1} has been aborted successfully.`, inlineButtonsKeyboard);
    } else {
      console.error(`\n❌ Refinement failed: ${error.message}`);
    }
    return false;
  } finally {
    isTranslationActive = false;
    isCancellationRequested = false;
  }
}

// Main Command Menu Loop
async function main() {
  clear();
  showBanner();

  // 1. Select Book
  const bookFilename = await selectEpubFile();
  if (!bookFilename) return;

  // 2. Synchronize EPub spine layout tracking
  const bookState = await syncBookState(bookFilename);

  // 3. Command Menu loop
  let exitMenu = false;
  while (!exitMenu) {
    clear();
    showBanner();

    console.log(`📖 ${C.bold}Active Novel:${C.reset} ${C.violet}${bookState.title}${C.reset}`);

    // Find next pending chapter index
    const nextPendingIdx = bookState.chapters.findIndex(c => c.status === 'pending');
    const nextBroadcastIdx = bookState.chapters.findIndex(c => c.status === 'translated');

    const menuChoices = [
      { title: '📊 View full chapters translation grid', value: 'view' },
      {
        title: nextPendingIdx !== -1
          ? `⚡ Translate next pending chapter (Ch ${nextPendingIdx + 1}: ${bookState.chapters[nextPendingIdx].title})`
          : '⚡ Translate next pending chapter (All done!)',
        value: 'translate_next',
        disabled: nextPendingIdx === -1
      },
      {
        title: nextBroadcastIdx !== -1
          ? `📢 Broadcast next translated chapter to Telegram (Ch ${nextBroadcastIdx + 1}: ${bookState.chapters[nextBroadcastIdx].title})`
          : '📢 Broadcast next translated chapter to Telegram (None ready)',
        value: 'broadcast_next',
        disabled: nextBroadcastIdx === -1
      },
      {
        title: (nextPendingIdx !== -1)
          ? `🚀 Translate & Send next chapter in one-click`
          : '🚀 Translate & Send next chapter (All done!)',
        value: 'translate_send_next',
        disabled: nextPendingIdx === -1
      },
      { title: '🎯 Select specific chapter to translate', value: 'translate_manual' },
      { title: '📪 Select specific translated chapter to send to Telegram', value: 'broadcast_manual' },
      { title: '🔄 Redo a specific chunk translation with feedback notes', value: 'redo_chunk' },
      { title: '📡 Start Telegram Bot Remote Control Daemon', value: 'remote_daemon' },
      { title: '⚙️  Reset tracking progress for this book', value: 'reset' },
      { title: '❌ Exit CLI tool', value: 'exit' }
    ];

    const response = await prompts({
      type: 'select',
      name: 'action',
      message: 'Choose an action to perform:',
      choices: menuChoices
    });

    if (!response.action || response.action === 'exit') {
      exitMenu = true;
      console.log(`\n👋 ${C.bold}Goodbye Reader! Enjoy your novel.${C.reset}\n`);
      break;
    }

    switch (response.action) {
      case 'view':
        await viewTranslationStatus(bookState);
        break;

      case 'translate_next': {
        let currentIndex = nextPendingIdx;
        let done = false;
        while (currentIndex !== -1 && !done) {
          const result = await executeChapterTranslation(bookFilename, bookState, currentIndex);
          if (result === true) {
            console.log(`📢 ${C.cyan}Automatically broadcasting translated chapter to Telegram...${C.reset}`);
            await executeTelegramBroadcast(bookFilename, bookState, currentIndex);
            done = true;
          } else if (result === 'skipped') {
            currentIndex = bookState.chapters.findIndex(c => c.status === 'pending');
          } else {
            done = true;
          }
        }
        await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        break;
      }

      case 'broadcast_next':
        if (nextBroadcastIdx !== -1) {
          await executeTelegramBroadcast(bookFilename, bookState, nextBroadcastIdx);
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        }
        break;

      case 'translate_send_next': {
        let currentIndex = nextPendingIdx;
        let done = false;
        while (currentIndex !== -1 && !done) {
          const result = await executeChapterTranslation(bookFilename, bookState, currentIndex);
          if (result === true) {
            // slight delay before sending
            await new Promise(r => setTimeout(r, 1000));
            await executeTelegramBroadcast(bookFilename, bookState, currentIndex);
            done = true;
          } else if (result === 'skipped') {
            currentIndex = bookState.chapters.findIndex(c => c.status === 'pending');
          } else {
            done = true;
          }
        }
        await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        break;
      }

      case 'translate_manual': {
        const chaptersChoices = bookState.chapters.map(c => {
          let statusText = '⚪ Pending';
          if (c.status === 'translated') statusText = '🟢 Translated';
          if (c.status === 'sent') statusText = '🔵 Sent';
          return {
            title: `[Ch ${c.index + 1}] ${c.title} (${statusText})`,
            value: c.index
          };
        });
        const chSelection = await prompts({
          type: 'autocomplete',
          name: 'index',
          message: 'Select a specific chapter to translate:',
          choices: chaptersChoices
        });
        if (chSelection.index !== undefined) {
          const success = await executeChapterTranslation(bookFilename, bookState, chSelection.index);
          if (success === true) {
            console.log(`📢 ${C.cyan}Automatically broadcasting translated chapter to Telegram...${C.reset}`);
            await executeTelegramBroadcast(bookFilename, bookState, chSelection.index);
          }
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        }
        break;
      }

      case 'broadcast_manual': {
        const readyChapters = bookState.chapters.filter(c => c.status === 'translated');
        if (readyChapters.length === 0) {
          console.log(`\n${C.orange}❌ No translated chapters ready to broadcast. Translate some chapters first!${C.reset}`);
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
          break;
        }
        const broadcastChoices = readyChapters.map(c => ({
          title: `[Ch ${c.index + 1}] ${c.title}`,
          value: c.index
        }));
        const chSelection = await prompts({
          type: 'select',
          name: 'index',
          message: 'Select which translated chapter to send to Telegram:',
          choices: broadcastChoices
        });
        if (chSelection.index !== undefined) {
          await executeTelegramBroadcast(bookFilename, bookState, chSelection.index);
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        }
        break;
      }

      case 'reset': {
        const confirmReset = await prompts({
          type: 'confirm',
          name: 'yes',
          message: `${C.orange}${C.bold}⚠️ Are you absolutely sure you want to reset all translation tracking states for this book? This will not delete your local files.${C.reset}`,
          initial: false
        });
        if (confirmReset.yes) {
          bookState.chapters.forEach(c => {
            c.status = 'pending';
            c.translatedAt = null;
            c.telegramSent = false;
            c.filePath = null;
          });
          const state = loadState();
          state[bookFilename] = bookState;
          saveState(state);
          console.log(`\n✅ ${C.green}Tracking progress reset successfully!${C.reset}`);
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
        }
        break;
      }

      case 'redo_chunk': {
        const translatedChapters = bookState.chapters.filter(c => c.status === 'sent' || c.status === 'translated');
        if (translatedChapters.length === 0) {
          console.log(`\n${C.orange}❌ No chapters have been translated yet. Translate a chapter first!${C.reset}`);
          await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
          break;
        }

        const chSelection = await prompts({
          type: 'autocomplete',
          name: 'index',
          message: 'Select which chapter to refine:',
          choices: translatedChapters.map(c => ({
            title: `[Ch ${c.index + 1}] ${c.title}`,
            value: c.index
          }))
        });

        if (chSelection.index !== undefined) {
          const ch = bookState.chapters[chSelection.index];
          // We need to know how many chunks this chapter has.
          const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
          const rawHtml = await getChapterHtml(epub, ch.id);
          const cleanText = convert(rawHtml, {
            wordwrap: false,
            selectors: [
              { selector: 'a', options: { ignoreHref: true } },
              { selector: 'img', format: 'skip' }
            ]
          });
          const paragraphs = cleanText
            .split('\n')
            .map(p => p.trim())
            .filter(p => p.length > 0 && !p.startsWith('[') && !p.endsWith(']'));

          const chunkSize = 12;
          const totalChunks = Math.ceil(paragraphs.length / chunkSize);

          const chunkSelection = await prompts({
            type: 'select',
            name: 'chunkIndex',
            message: `Select chunk to refine (total chunks: ${totalChunks}):`,
            choices: Array.from({ length: totalChunks }, (_, i) => ({
              title: `Chunk ${i + 1} (~paragraphs ${i * chunkSize + 1} to ${Math.min((i + 1) * chunkSize, paragraphs.length)})`,
              value: i
            }))
          });

          if (chunkSelection.chunkIndex !== undefined) {
            const feedbackInput = await prompts({
              type: 'text',
              name: 'notes',
              message: 'Enter feedback/critique notes for the translator (e.g. correct names, change tone):'
            });

            if (feedbackInput.notes !== undefined && feedbackInput.notes.trim().length > 0) {
              await executeChunkReTranslation(
                bookFilename,
                bookState,
                chSelection.index,
                chunkSelection.chunkIndex,
                feedbackInput.notes
              );
            } else {
              console.log(`❌ Feedback notes cannot be empty!`);
            }
            await prompts({ type: 'text', name: 'wait', message: 'Press Enter to continue...' });
          }
        }
        break;
      }

      case 'remote_daemon':
        await startTelegramRemoteDaemon(bookFilename, bookState);
        break;
    }
  }
}

/* ==========================================================================
   📡 Telegram Bot Remote Control Daemon
   ========================================================================== */

function makeTextProgressBar(completed, total, width = 12) {
  const percentage = (completed / total) * 100;
  const completedWidth = Math.round((completed / total) * width);
  const remainingWidth = width - completedWidth;

  const bar = '█'.repeat(completedWidth) + '░'.repeat(remainingWidth);
  return `[${bar}] ${percentage.toFixed(0)}% (${completed}/${total} chunks)`;
}

async function updateTelegramMessageDirect(messageId, text, keyboard = null) {
  if (!messageId) return;
  const chatUrl = `https://api.telegram.org/bot${config.tgToken}/editMessageText`;
  const payload = {
    chat_id: config.tgChatId,
    message_id: messageId,
    text: text,
    parse_mode: 'HTML'
  };

  if (keyboard) {
    payload.reply_markup = {
      inline_keyboard: keyboard
    };
  }

  try {
    await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    console.error(`Failed to edit message: ${e.message}`);
  }
}

async function sendTelegramDirect(text, keyboard = null) {
  const chatUrl = `https://api.telegram.org/bot${config.tgToken}/sendMessage`;
  const payload = {
    chat_id: config.tgChatId,
    text: text,
    parse_mode: 'HTML'
  };

  if (keyboard) {
    if (Array.isArray(keyboard)) {
      payload.reply_markup = {
        inline_keyboard: keyboard
      };
    } else {
      payload.reply_markup = keyboard;
    }
  }

  try {
    const res = await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const data = await res.json();
      return data.result ? data.result.message_id : null;
    } else {
      const errText = await res.text();
      console.error(`⚠️ Telegram API Error (${res.status}): ${errText}`);
    }
  } catch (e) {
    console.error(`Failed to send status update: ${e.message}`);
  }
  return null;
}

async function startTelegramRemoteDaemon(bookFilename, bookState) {
  clear();
  showBanner();

  // Register native bot autocomplete command menu with Telegram API
  try {
    const registerUrl = `https://api.telegram.org/bot${config.tgToken}/setMyCommands`;
    await fetch(registerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'start', description: 'Show main control panel' },
          { command: 'help', description: 'Show detailed command help' },
          { command: 'status', description: 'Show active novel translation status' },
          { command: 'list', description: 'Browse chapters list and trigger actions' },
          { command: 'latest', description: 'Re-send the last successfully sent chapter' },
          { command: 'redo', description: 'Refine a specific chapter chunk with feedback notes' },
          { command: 'jump', description: 'Jump progress directly to a chapter number' },
          { command: 'reset_chapter', description: 'Reset a specific chapter back to pending' },
          { command: 'reset', description: 'Reset ALL translation progress tracking' }
        ]
      })
    });
    console.log(`🤖 Registered Telegram native menu commands successfully!`);
  } catch (e) {
    // Ignore silently
  }

  console.log(`📡 ${C.bold}Telegram Bot Remote Control: ACTIVE 🟢${C.reset}`);
  console.log(`📖 Active Novel: ${C.violet}${bookState.title}${C.reset}`);
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);
  console.log(`📬 Listening for authorized commands from user ID: ${C.cyan}${config.tgChatId}${C.reset}`);
  console.log(`📲 ${C.bold}Available Phone Controls (Slash Commands & Interactive Buttons):${C.reset}`);
  console.log(`   • ${C.green}/next${C.reset}   - Translate & Send next pending chapter`);
  console.log(`   • ${C.green}/status${C.reset} - View translation progress stats`);
  console.log(`   • ${C.green}/help${C.reset}   - View list of available commands`);
  console.log(`${C.dim}----------------------------------------------------------------------${C.reset}`);
  console.log(`⏳ Monitoring Telegram updates... (Press ${C.red}Ctrl+C${C.reset} to return to main menu)\n`);

  let lastUpdateId = 0;

  // Fetch existing updates once to clear history and avoid re-processing old commands
  try {
    const res = await fetch(`https://api.telegram.org/bot${config.tgToken}/getUpdates?offset=-1`);
    if (res.ok) {
      const data = await res.json();
      if (data.ok && data.result.length > 0) {
        lastUpdateId = data.result[0].update_id;
      }
    }
  } catch (e) {
    // Ignore initial error
  }

  let running = true;
  const controller = new AbortController();

  const sigintHandler = () => {
    running = false;
    controller.abort();
    console.log(`\n🛑 ${C.orange}Stopping remote control daemon...${C.reset}`);
  };

  process.on('SIGINT', sigintHandler);

  const inlineButtonsKeyboard = [
    [
      { text: '🚀 Translate Next', callback_data: '/next' },
      { text: '📊 Novel Status', callback_data: '/status' }
    ],
    [
      { text: '📖 View Chapters List', callback_data: '/list' },
      { text: '🔄 Refine Chunk', callback_data: '/ui_redo_prompt' }
    ],
    [
      { text: '🔄 Re-send Latest', callback_data: '/latest' },
      { text: '🗺️ Jump to Ch', callback_data: '/ui_jump_prompt' }
    ],
    [
      { text: '🔄 Reset Ch', callback_data: '/ui_reset_chapter_prompt' },
      { text: '⚠️ Reset Progress', callback_data: '/reset' }
    ],
    [
      { text: '❓ Help Info', callback_data: '/help' },
      { text: '🛑 Cancel Translation', callback_data: '/cancel_translation' }
    ]
  ];

  while (running) {
    try {
      const pollUrl = `https://api.telegram.org/bot${config.tgToken}/getUpdates?offset=${lastUpdateId + 1}&timeout=5`;
      const res = await fetch(pollUrl, { signal: controller.signal });
      if (!res.ok) {
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }

      const data = await res.json();
      if (data.ok && data.result.length > 0) {
        for (const update of data.result) {
          lastUpdateId = update.update_id;

          let text = '';
          let fromId = '';
          let callbackQueryId = null;

          if (update.message && update.message.text) {
            text = update.message.text.trim();
            fromId = update.message.from.id.toString();
          } else if (update.callback_query) {
            text = update.callback_query.data.trim();
            fromId = update.callback_query.from.id.toString();
            callbackQueryId = update.callback_query.id;
          } else {
            continue;
          }

          // STRICT SECURITY: Only process commands from the authorized chat ID!
          if (fromId !== config.tgChatId.toString()) {
            console.log(`⚠️ ${C.orange}Blocked unauthorized command from user ID ${fromId}${C.reset}`);
            continue;
          }

          // PROCESS FORCE REPLY MESSAGE FOR CHUNK RE-TRANSLATION!
          if (update.message && update.message.reply_to_message && update.message.reply_to_message.text) {
            const parentText = update.message.reply_to_message.text;

            // UI JUMP PROMPT
            if (parentText.includes("Jump Progress") && parentText.includes("chapter number")) {
              const targetIdx = parseInt(update.message.text.trim()) - 1;
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                for (let i = 0; i < bookState.chapters.length; i++) {
                  if (i < targetIdx) {
                    bookState.chapters[i].status = 'sent';
                    bookState.chapters[i].telegramSent = true;
                  } else {
                    bookState.chapters[i].status = 'pending';
                    bookState.chapters[i].telegramSent = false;
                  }
                }
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🗺️ <b>Jump Successful!</b>\nActive target set to: <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b>\nChapters 1–${targetIdx} marked as completed.`, inlineButtonsKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
              continue;
            }

            // UI RESET CHAPTER PROMPT
            if (parentText.includes("Reset Chapter") && parentText.includes("chapter number")) {
              const targetIdx = parseInt(update.message.text.trim()) - 1;
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                bookState.chapters[targetIdx].status = 'pending';
                bookState.chapters[targetIdx].telegramSent = false;
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🔄 <b>Chapter Reset Successful!</b>\nChapter <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b> is now pending translation again.`, inlineButtonsKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
              continue;
            }

            // UI REDO PROMPT
            if (parentText.includes("Refine Chunk with Feedback") && parentText.includes("Format")) {
              const replyText = update.message.text.trim();
              const parts = replyText.split(/\s+/);
              if (parts.length >= 3) {
                const chapterNum = parseInt(parts[0]);
                const chunkNum = parseInt(parts[1]);

                if (isNaN(chapterNum) || isNaN(chunkNum)) {
                  await sendTelegramDirect(`❌ <b>Invalid Numbers!</b>\nChapter and chunk must be valid numbers.\n\nExample:\n<code>20 3 change Gao to Guo</code>`, inlineButtonsKeyboard);
                  continue;
                }

                const feedbackStartIdx = replyText.indexOf(parts[2]);
                const feedback = replyText.substring(feedbackStartIdx).trim();

                const chapterIndex = chapterNum - 1;
                const chunkIndex = chunkNum - 1;

                const ch = bookState.chapters[chapterIndex];
                if (!ch) {
                  await sendTelegramDirect(`❌ Invalid chapter number. Novel has only ${bookState.chapters.length} chapters.`, inlineButtonsKeyboard);
                  continue;
                }

                if (!ch.filePath || !fs.existsSync(ch.filePath)) {
                  await sendTelegramDirect(`❌ Chapter <b>Ch ${chapterNum}</b> has not been translated yet. Translate it first!`, inlineButtonsKeyboard);
                  continue;
                }

                const initialProgressText = `⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n📝 Notes: "${feedback}"`;
                const statusMsgId = await sendTelegramDirect(initialProgressText);

                const cancelKeyboard = [[{ text: '🛑 Cancel Refinement', callback_data: '/cancel_translation' }]];
                const onProgress = async (completed, total) => {
                  const progressText = `⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n` +
                    makeTextProgressBar(completed, total) + `\n📝 Notes: "${feedback}"`;
                  await updateTelegramMessageDirect(statusMsgId, progressText, cancelKeyboard);
                };

                (async () => {
                  const success = await executeChunkReTranslation(
                    bookFilename,
                    bookState,
                    chapterIndex,
                    chunkIndex,
                    feedback,
                    onProgress
                  );

                  if (success) {
                    await updateTelegramMessageDirect(statusMsgId, `🎉 <b>Refined Chunk ${chunkNum} completed & broadcasted successfully!</b>`, inlineButtonsKeyboard);
                  } else {
                    if (!isCancellationRequested) {
                      await updateTelegramMessageDirect(statusMsgId, `❌ <b>Refinement failed</b> for Chapter ${chapterNum} (Chunk ${chunkNum}).`, inlineButtonsKeyboard);
                    }
                  }
                })().catch(err => {
                  console.error("Error in background refinement:", err);
                });
              } else {
                await sendTelegramDirect(`❌ <b>Format error or missing feedback!</b>\nPlease reply in this format:\n<code>[chapter] [chunk] [feedback_notes]</code>\n\nExample:\n<code>20 3 change names</code>`, inlineButtonsKeyboard);
              }
              continue;
            }

            // UI SEARCH TELEPORT HANDLERS
            if (parentText.includes("Chapters List Teleport")) {
              const targetCh = parseInt(update.message.text.trim());
              if (targetCh > 0 && targetCh <= bookState.chapters.length) {
                const targetPage = Math.ceil(targetCh / 10);
                const pageSize = 10;
                const totalChapters = bookState.chapters.length;
                const totalPages = Math.ceil(totalChapters / pageSize);
                const startIdx = (targetPage - 1) * pageSize;
                const endIdx = Math.min(startIdx + pageSize, totalChapters);
                const pageChapters = bookState.chapters.slice(startIdx, endIdx);

                let listText = `📖 <b>Chapters List (Page ${targetPage}/${totalPages})</b>\n\n`;
                const listKeyboard = [];

                pageChapters.forEach(c => {
                  let statusEmoji = '⚪';
                  let statusLabel = 'Pending';
                  if (c.status === 'sent') { statusEmoji = '🔵'; statusLabel = 'Sent'; }
                  if (c.status === 'translated') { statusEmoji = '🟢'; statusLabel = 'Translated'; }
                  listText += `${statusEmoji} <b>Ch ${c.index + 1}</b>: ${c.title} <i>(${statusLabel})</i>\n`;

                  if (c.status === 'pending') {
                    listKeyboard.push([{ text: `⚡ Ch ${c.index + 1}: Translate`, callback_data: `/translate_specific_${c.index}` }]);
                  } else {
                    listKeyboard.push([{ text: `🔄 Ch ${c.index + 1}: Refine Chunks`, callback_data: `/refine_chapter_${c.index}` }]);
                  }
                });

                const paginationRow = [];
                if (targetPage > 1) paginationRow.push({ text: '◀️ Prev', callback_data: `/list ${targetPage - 1}` });
                paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_list' });
                if (targetPage < totalPages) paginationRow.push({ text: 'Next ▶️', callback_data: `/list ${targetPage + 1}` });
                if (paginationRow.length > 0) listKeyboard.push(paginationRow);
                listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

                await sendTelegramDirect(listText, listKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
              continue;
            }

            if (parentText.includes("Jump Target Teleport")) {
              const targetCh = parseInt(update.message.text.trim());
              if (targetCh > 0 && targetCh <= bookState.chapters.length) {
                const targetPage = Math.ceil(targetCh / 10);
                const pageSize = 10;
                const totalChapters = bookState.chapters.length;
                const totalPages = Math.ceil(totalChapters / pageSize);
                const startIdx = (targetPage - 1) * pageSize;
                const endIdx = Math.min(startIdx + pageSize, totalChapters);
                const pageChapters = bookState.chapters.slice(startIdx, endIdx);

                let listText = `🗺️ <b>Jump Progress: Select Chapter</b>\n` +
                  `Tapping a chapter will set it as your next target and mark all preceding chapters as completed.\n\n`;
                const listKeyboard = [];

                pageChapters.forEach(c => {
                  listKeyboard.push([{
                    text: `📍 Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                    callback_data: `/ui_jump_to_index_${c.index}`
                  }]);
                });

                const paginationRow = [];
                if (targetPage > 1) paginationRow.push({ text: '◀️ Prev', callback_data: `/ui_jump_list ${targetPage - 1}` });
                paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_jump' });
                if (targetPage < totalPages) paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_jump_list ${targetPage + 1}` });
                if (paginationRow.length > 0) listKeyboard.push(paginationRow);
                listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

                await sendTelegramDirect(listText, listKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
              continue;
            }

            if (parentText.includes("Reset Target Teleport")) {
              const targetCh = parseInt(update.message.text.trim());
              if (targetCh > 0 && targetCh <= bookState.chapters.length) {
                const targetPage = Math.ceil(targetCh / 10);
                const pageSize = 10;
                const totalChapters = bookState.chapters.length;
                const totalPages = Math.ceil(totalChapters / pageSize);
                const startIdx = (targetPage - 1) * pageSize;
                const endIdx = Math.min(startIdx + pageSize, totalChapters);
                const pageChapters = bookState.chapters.slice(startIdx, endIdx);

                let listText = `🔄 <b>Reset Chapter: Select Target</b>\n` +
                  `Tapping a chapter will reset its status back to Pending so you can translate it again.\n\n`;
                const listKeyboard = [];

                pageChapters.forEach(c => {
                  let statusSymbol = c.status === 'pending' ? '⚪' : (c.status === 'translated' ? '🟢' : '🔵');
                  listKeyboard.push([{
                    text: `${statusSymbol} Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                    callback_data: `/ui_reset_to_index_${c.index}`
                  }]);
                });

                const paginationRow = [];
                if (targetPage > 1) paginationRow.push({ text: '◀️ Prev', callback_data: `/ui_reset_list ${targetPage - 1}` });
                paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_reset' });
                if (targetPage < totalPages) paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_reset_list ${targetPage + 1}` });
                if (paginationRow.length > 0) listKeyboard.push(paginationRow);
                listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

                await sendTelegramDirect(listText, listKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
              continue;
            }

            // RE-TRANSLATION / FEEDBACK
            if (parentText.includes("Feedback for Ch") && parentText.includes("Chunk")) {
              if (isTranslationActive) {
                await sendTelegramDirect(`⚠️ <b>Translation in progress!</b>\nPlease wait for the current chapter to finish before starting refinement.`);
                continue;
              }
              const match = parentText.match(/Feedback for Ch\s+(\d+)\s+\(Chunk\s+(\d+)\)/i);
              if (match) {
                const chapterNum = parseInt(match[1]);
                const chunkNum = parseInt(match[2]);
                const feedback = update.message.text.trim();

                if (feedback.length > 0) {
                  const chapterIndex = chapterNum - 1;
                  const chunkIndex = chunkNum - 1;

                  const ch = bookState.chapters[chapterIndex];
                  if (ch) {
                    const statusMsgId = await sendTelegramDirect(`⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n📝 Notes: "${feedback}"`);

                    const cancelKeyboard = [[{ text: '🛑 Cancel Refinement', callback_data: '/cancel_translation' }]];
                    const onProgress = async (completed, total) => {
                      const progressText = `⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n` +
                        makeTextProgressBar(completed, total) + `\n📝 Notes: "${feedback}"`;
                      await updateTelegramMessageDirect(statusMsgId, progressText, cancelKeyboard);
                    };

                    (async () => {
                      const success = await executeChunkReTranslation(
                        bookFilename,
                        bookState,
                        chapterIndex,
                        chunkIndex,
                        feedback,
                        onProgress
                      );

                      if (success) {
                        await updateTelegramMessageDirect(statusMsgId, `🎉 <b>Refined Chunk ${chunkNum} completed & broadcasted successfully!</b>`, inlineButtonsKeyboard);
                      } else {
                        if (!isCancellationRequested) {
                          await updateTelegramMessageDirect(statusMsgId, `❌ <b>Refinement failed</b> for Chapter ${chapterNum} (Chunk ${chunkNum}).`, inlineButtonsKeyboard);
                        }
                      }
                    })().catch(err => {
                      console.error("Error in background redo:", err);
                    });
                  }
                } else {
                  await sendTelegramDirect(`❌ Feedback notes cannot be empty.`);
                }
                continue;
              }
            }
          }

          console.log(`📲 Received command: "${C.green}${text}${C.reset}" from phone.`);

          if (text === '/cancel' || text === '/cancel_translation') {
            if (isTranslationActive) {
              isCancellationRequested = true;
              await sendTelegramDirect(`⏳ <b>Cancelling ongoing translation...</b>\nAborting active OpenCode Agent processes and cleaning files...`);
            } else {
              await sendTelegramDirect(`❌ <b>No active translations</b> are currently running to cancel.`, inlineButtonsKeyboard);
            }
            if (callbackQueryId) {
              try {
                await fetch(`https://api.telegram.org/bot${config.tgToken}/answerCallbackQuery`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ callback_query_id: callbackQueryId })
                });
              } catch (e) { }
            }
            continue;
          }

          // BLOCK CONCURRENT WORKFLOW MUTATIONS IF TRANSLATION IS RUNNING!
          const isMutation = text === '/next' || text.startsWith('/translate_specific_') || text === '/reset_confirm' || text === '/latest' || text.startsWith('/redo');
          if (isTranslationActive && isMutation) {
            if (callbackQueryId) {
              try {
                await fetch(`https://api.telegram.org/bot${config.tgToken}/answerCallbackQuery`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    callback_query_id: callbackQueryId,
                    text: "⚠️ Translation in progress! Please wait.",
                    show_alert: true
                  })
                });
              } catch (e) { }
            } else {
              await sendTelegramDirect(`⚠️ <b>Translation in progress!</b>\nPlease wait for the current chapter to finish before starting another action.`);
            }
            continue;
          }

          if (callbackQueryId) {
            // Answer callback query so the loading spinner stops instantly on their phone
            try {
              await fetch(`https://api.telegram.org/bot${config.tgToken}/answerCallbackQuery`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ callback_query_id: callbackQueryId })
              });
            } catch (e) {
              // Ignore
            }
          }

          if (text === '/start' || text === '/help') {
            const helpText = `📚 <b>Novel Bot Remote Control Panel</b>\n\n` +
              `📲 <b>Interactive Controls:</b>\n` +
              `• Tap <b>🚀 Translate Next</b> to process the next pending chapter\n` +
              `• Tap <b>📊 Novel Status</b> to view stats & active book info\n` +
              `• Tap <b>📖 View Chapters List</b> to navigate and translate specific chapters\n\n` +
              `⌨️ <b>Keyboard Commands:</b>\n` +
              `• <code>/list [page]</code> - Browse chapters and translate selected targets\n` +
              `• <code>/jump [chapter_num]</code> - Jump progress directly to a chapter\n` +
              `• <code>/reset_chapter [chapter_num]</code> - Reset a chapter to pending\n` +
              `• <code>/latest</code> - Re-send the last successfully sent chapter\n` +
              `• <code>/redo [chapter] [chunk] [feedback]</code> - Refine chunk with notes\n` +
              `• <code>/reset</code> - Reset ALL translation progress tracking`;
            await sendTelegramDirect(helpText, inlineButtonsKeyboard);
          }
          else if (text === '/status') {
            const total = bookState.chapters.length;
            const completed = bookState.chapters.filter(c => c.status === 'sent').length;
            const percentage = ((completed / total) * 100).toFixed(1);

            const nextPending = bookState.chapters.find(c => c.status === 'pending');
            const nextTitle = nextPending ? nextPending.title : 'None (All Done!)';

            const statusText = `📊 <b>Novel Translation Progress</b>\n\n` +
              `<b>Novel:</b> ${bookState.title}\n` +
              `<b>Progress:</b> ${completed}/${total} chapters (${percentage}%)\n` +
              `<b>Next Target:</b> Ch ${bookState.chapters.findIndex(c => c.status === 'pending') + 1}: ${nextTitle}`;
            await sendTelegramDirect(statusText, inlineButtonsKeyboard);
          }
          else if (text === '/latest') {
            const sentChapters = bookState.chapters.filter(c => c.status === 'sent');
            if (sentChapters.length > 0) {
              const lastSent = sentChapters[sentChapters.length - 1];
              await sendTelegramDirect(`🔄 Re-sending the latest sent chapter: <b>${lastSent.title}</b>...`);
              await executeTelegramBroadcast(bookFilename, bookState, lastSent.index);
            } else {
              await sendTelegramDirect(`❌ No sent chapters found to re-send.`, inlineButtonsKeyboard);
            }
          }
          else if (text === '/ui_redo_prompt') {
            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            const pageChapters = bookState.chapters.slice(0, Math.min(pageSize, totalChapters));

            let listText = `📖 <b>Chapters List (Page 1/${totalPages})</b>\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              let statusEmoji = '⚪';
              let statusLabel = 'Pending';
              if (c.status === 'sent') { statusEmoji = '🔵'; statusLabel = 'Sent'; }
              if (c.status === 'translated') { statusEmoji = '🟢'; statusLabel = 'Translated'; }
              listText += `${statusEmoji} <b>Ch ${c.index + 1}</b>: ${c.title} <i>(${statusLabel})</i>\n`;

              if (c.status === 'pending') {
                listKeyboard.push([{ text: `⚡ Ch ${c.index + 1}: Translate`, callback_data: `/translate_specific_${c.index}` }]);
              } else {
                listKeyboard.push([{ text: `🔄 Ch ${c.index + 1}: Refine Chunks`, callback_data: `/refine_chapter_${c.index}` }]);
              }
            });

            const paginationRow = [];
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_list' });
            if (totalPages > 1) {
              paginationRow.push({ text: 'Next ▶️', callback_data: `/list 2` });
            }
            listKeyboard.push(paginationRow);
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text === '/ui_jump_prompt') {
            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            const pageChapters = bookState.chapters.slice(0, Math.min(pageSize, totalChapters));

            let listText = `🗺️ <b>Jump Progress: Select Chapter</b>\n` +
              `Tapping a chapter will set it as your next target and mark all preceding chapters as completed.\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              listKeyboard.push([{
                text: `📍 Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                callback_data: `/ui_jump_to_index_${c.index}`
              }]);
            });

            const paginationRow = [];
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_jump' });
            if (totalPages > 1) {
              paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_jump_list 2` });
            }
            listKeyboard.push(paginationRow);
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text.startsWith('/ui_jump_list')) {
            const listMatch = text.match(/^\/ui_jump_list\s+(\d+)$/i);
            let page = listMatch ? parseInt(listMatch[1]) : 1;
            if (page < 1) page = 1;

            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            if (page > totalPages) page = totalPages;

            const startIdx = (page - 1) * pageSize;
            const endIdx = Math.min(startIdx + pageSize, totalChapters);
            const pageChapters = bookState.chapters.slice(startIdx, endIdx);

            let listText = `🗺️ <b>Jump Progress: Select Chapter</b>\n` +
              `Tapping a chapter will set it as your next target and mark all preceding chapters as completed.\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              listKeyboard.push([{
                text: `📍 Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                callback_data: `/ui_jump_to_index_${c.index}`
              }]);
            });

            const paginationRow = [];
            if (page > 1) paginationRow.push({ text: '◀️ Prev', callback_data: `/ui_jump_list ${page - 1}` });
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_jump' });
            if (page < totalPages) paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_jump_list ${page + 1}` });
            if (paginationRow.length > 0) listKeyboard.push(paginationRow);
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text.startsWith('/ui_jump_to_index_')) {
            const idxMatch = text.match(/^\/ui_jump_to_index_(\d+)$/i);
            if (idxMatch) {
              const targetIdx = parseInt(idxMatch[1]);
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                for (let i = 0; i < bookState.chapters.length; i++) {
                  if (i < targetIdx) {
                    bookState.chapters[i].status = 'sent';
                    bookState.chapters[i].telegramSent = true;
                  } else {
                    bookState.chapters[i].status = 'pending';
                    bookState.chapters[i].telegramSent = false;
                  }
                }
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🗺️ <b>Jump Successful!</b>\nActive target set to: <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b>\nChapters 1–${targetIdx} marked as completed.`, inlineButtonsKeyboard);
              }
            }
          }
          else if (text === '/ui_reset_chapter_prompt') {
            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            const pageChapters = bookState.chapters.slice(0, Math.min(pageSize, totalChapters));

            let listText = `🔄 <b>Reset Chapter: Select Target</b>\n` +
              `Tapping a chapter will reset its status back to Pending so you can translate it again.\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              let statusSymbol = c.status === 'pending' ? '⚪' : (c.status === 'translated' ? '🟢' : '🔵');
              listKeyboard.push([{
                text: `${statusSymbol} Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                callback_data: `/ui_reset_to_index_${c.index}`
              }]);
            });

            const paginationRow = [];
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_reset' });
            if (totalPages > 1) {
              paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_reset_list 2` });
            }
            listKeyboard.push(paginationRow);
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text.startsWith('/ui_reset_list')) {
            const listMatch = text.match(/^\/ui_reset_list\s+(\d+)$/i);
            let page = listMatch ? parseInt(listMatch[1]) : 1;
            if (page < 1) page = 1;

            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            if (page > totalPages) page = totalPages;

            const startIdx = (page - 1) * pageSize;
            const endIdx = Math.min(startIdx + pageSize, totalChapters);
            const pageChapters = bookState.chapters.slice(startIdx, endIdx);

            let listText = `🔄 <b>Reset Chapter: Select Target</b>\n` +
              `Tapping a chapter will reset its status back to Pending so you can translate it again.\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              let statusSymbol = c.status === 'pending' ? '⚪' : (c.status === 'translated' ? '🟢' : '🔵');
              listKeyboard.push([{
                text: `${statusSymbol} Ch ${c.index + 1}: ${c.title.substring(0, 30)}`,
                callback_data: `/ui_reset_to_index_${c.index}`
              }]);
            });

            const paginationRow = [];
            if (page > 1) paginationRow.push({ text: '◀️ Prev', callback_data: `/ui_reset_list ${page - 1}` });
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_reset' });
            if (page < totalPages) paginationRow.push({ text: 'Next ▶️', callback_data: `/ui_reset_list ${page + 1}` });
            if (paginationRow.length > 0) listKeyboard.push(paginationRow);
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text.startsWith('/ui_reset_to_index_')) {
            const idxMatch = text.match(/^\/ui_reset_to_index_(\d+)$/i);
            if (idxMatch) {
              const targetIdx = parseInt(idxMatch[1]);
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                bookState.chapters[targetIdx].status = 'pending';
                bookState.chapters[targetIdx].telegramSent = false;
                bookState.chapters[targetIdx].translatedAt = null;
                bookState.chapters[targetIdx].filePath = null;
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🔄 <b>Chapter Reset Successful!</b>\nChapter <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b> is now pending translation again.`, inlineButtonsKeyboard);
              }
            }
          }
          else if (text === '/ui_search_list') {
            const forceReplyMarkup = {
              force_reply: true,
              selective: true
            };
            await sendTelegramDirect(`🔍 <b>Chapters List Teleport:</b>\n\nReply to this message with the chapter number you want to go to (e.g., 500):`, forceReplyMarkup);
          }
          else if (text === '/ui_search_jump') {
            const forceReplyMarkup = {
              force_reply: true,
              selective: true
            };
            await sendTelegramDirect(`🔍 <b>Jump Target Teleport:</b>\n\nReply to this message with the chapter number you want to go to (e.g., 500):`, forceReplyMarkup);
          }
          else if (text === '/ui_search_reset') {
            const forceReplyMarkup = {
              force_reply: true,
              selective: true
            };
            await sendTelegramDirect(`🔍 <b>Reset Target Teleport:</b>\n\nReply to this message with the chapter number you want to go to (e.g., 500):`, forceReplyMarkup);
          }
          else if (text === '/reset') {
            const resetConfirmKeyboard = [
              [
                { text: '⚠️ YES, RESET ALL', callback_data: '/reset_confirm' },
                { text: '❌ CANCEL', callback_data: '/help' }
              ]
            ];
            await sendTelegramDirect(`⚠️ <b>Are you absolutely sure you want to reset all translation progress?</b>\nThis will mark all chapters as pending again.`, resetConfirmKeyboard);
          }
          else if (text === '/reset_confirm') {
            bookState.chapters.forEach(c => {
              c.status = 'pending';
              c.translatedAt = null;
              c.telegramSent = false;
              c.filePath = null;
            });
            const state = loadState();
            state[bookFilename] = bookState;
            saveState(state);
            await sendTelegramDirect(`✅ <b>All translation progress has been reset successfully!</b>`, inlineButtonsKeyboard);
          }
          else if (text.startsWith('/jump')) {
            const match = text.match(/^\/jump\s+(\d+)$/i);
            if (match) {
              const targetIdx = parseInt(match[1]) - 1;
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                for (let i = 0; i < bookState.chapters.length; i++) {
                  if (i < targetIdx) {
                    bookState.chapters[i].status = 'sent';
                    bookState.chapters[i].telegramSent = true;
                  } else {
                    bookState.chapters[i].status = 'pending';
                    bookState.chapters[i].telegramSent = false;
                  }
                }
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🗺️ <b>Jump Successful!</b>\nActive target set to: <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b>\nChapters 1–${targetIdx} marked as completed.`, inlineButtonsKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
            } else {
              await sendTelegramDirect(`ℹ️ Usage: <code>/jump [chapter_number]</code>\nExample: <code>/jump 12</code>`, inlineButtonsKeyboard);
            }
          }
          else if (text.startsWith('/reset_chapter')) {
            const match = text.match(/^\/reset_chapter\s+(\d+)$/i);
            if (match) {
              const targetIdx = parseInt(match[1]) - 1;
              if (targetIdx >= 0 && targetIdx < bookState.chapters.length) {
                bookState.chapters[targetIdx].status = 'pending';
                bookState.chapters[targetIdx].telegramSent = false;
                const state = loadState();
                state[bookFilename] = bookState;
                saveState(state);
                await sendTelegramDirect(`🔄 <b>Chapter Reset Successful!</b>\nChapter <b>Ch ${targetIdx + 1}: ${bookState.chapters[targetIdx].title}</b> is now pending translation again.`, inlineButtonsKeyboard);
              } else {
                await sendTelegramDirect(`❌ Invalid chapter number. Must be between 1 and ${bookState.chapters.length}.`, inlineButtonsKeyboard);
              }
            } else {
              await sendTelegramDirect(`ℹ️ Usage: <code>/reset_chapter [chapter_number]</code>\nExample: <code>/reset_chapter 5</code>`, inlineButtonsKeyboard);
            }
          }
          else if (text.startsWith('/list') || text === '/chapters') {
            const listMatch = text.match(/^\/list\s+(\d+)$/i);
            let page = listMatch ? parseInt(listMatch[1]) : 1;
            if (page < 1) page = 1;

            const pageSize = 10;
            const totalChapters = bookState.chapters.length;
            const totalPages = Math.ceil(totalChapters / pageSize);
            if (page > totalPages) page = totalPages;

            const startIdx = (page - 1) * pageSize;
            const endIdx = Math.min(startIdx + pageSize, totalChapters);
            const pageChapters = bookState.chapters.slice(startIdx, endIdx);

            let listText = `📖 <b>Chapters List (Page ${page}/${totalPages})</b>\n\n`;
            const listKeyboard = [];

            pageChapters.forEach(c => {
              let statusEmoji = '⚪';
              let statusLabel = 'Pending';
              if (c.status === 'sent') { statusEmoji = '🔵'; statusLabel = 'Sent'; }
              if (c.status === 'translated') { statusEmoji = '🟢'; statusLabel = 'Translated'; }
              listText += `${statusEmoji} <b>Ch ${c.index + 1}</b>: ${c.title} <i>(${statusLabel})</i>\n`;

              // Add a translate button if it is pending, otherwise add a refine button
              if (c.status === 'pending') {
                listKeyboard.push([{ text: `⚡ Ch ${c.index + 1}: Translate`, callback_data: `/translate_specific_${c.index}` }]);
              } else {
                listKeyboard.push([{ text: `🔄 Ch ${c.index + 1}: Refine Chunks`, callback_data: `/refine_chapter_${c.index}` }]);
              }
            });

            // Add pagination buttons
            const paginationRow = [];
            if (page > 1) {
              paginationRow.push({ text: '◀️ Prev', callback_data: `/list ${page - 1}` });
            }
            paginationRow.push({ text: '🔍 Go to Ch', callback_data: '/ui_search_list' });
            if (page < totalPages) {
              paginationRow.push({ text: 'Next ▶️', callback_data: `/list ${page + 1}` });
            }
            if (paginationRow.length > 0) {
              listKeyboard.push(paginationRow);
            }
            listKeyboard.push([{ text: '🔙 Back to Menu', callback_data: '/help' }]);

            await sendTelegramDirect(listText, listKeyboard);
          }
          else if (text.startsWith('/translate_specific_')) {
            const specMatch = text.match(/^\/translate_specific_(\d+)$/i);
            if (specMatch) {
              const specIdx = parseInt(specMatch[1]);
              const ch = bookState.chapters[specIdx];
              if (ch) {
                const initialProgressText = `⏳ <b>Translating Specific Chapter: "${ch.title}"</b>... (Please wait)`;
                const statusMsgId = await sendTelegramDirect(initialProgressText);

                const cancelKeyboard = [[{ text: '🛑 Cancel Translation', callback_data: '/cancel_translation' }]];
                const onProgress = async (completed, total) => {
                  const text = `⏳ <b>Translating: "${ch.title}"</b>... (Please wait)\n` +
                    makeTextProgressBar(completed, total);
                  await updateTelegramMessageDirect(statusMsgId, text, cancelKeyboard);
                };

                (async () => {
                  const success = await executeChapterTranslation(bookFilename, bookState, specIdx, onProgress);
                  if (success === true) {
                    await updateTelegramMessageDirect(statusMsgId, `✅ <b>Translation completed!</b> Broadcasting to Telegram...`);
                    await new Promise(r => setTimeout(r, 1000));
                    const broadcastSuccess = await executeTelegramBroadcast(bookFilename, bookState, specIdx);
                    if (broadcastSuccess) {
                      await sendTelegramDirect(`🎉 <b>Specific Chapter Ch ${ch.index + 1} successfully broadcasted!</b>`, inlineButtonsKeyboard);
                    } else {
                      await sendTelegramDirect(`❌ Failed to broadcast chapter to Telegram.`, inlineButtonsKeyboard);
                    }
                  } else {
                    if (!isCancellationRequested) {
                      await updateTelegramMessageDirect(statusMsgId, `❌ <b>Translation failed</b> for specific chapter "${ch.title}".`, inlineButtonsKeyboard);
                    }
                  }
                })().catch(err => {
                  console.error("Error in background specific translation:", err);
                });
              }
            }
          }
          else if (text === '/next') {
            const nextPendingIdx = bookState.chapters.findIndex(c => c.status === 'pending');
            if (nextPendingIdx === -1) {
              await sendTelegramDirect(`🏁 All chapters have been translated and sent!`, inlineButtonsKeyboard);
            } else {
              const ch = bookState.chapters[nextPendingIdx];

              // Send initial status message
              const initialProgressText = `⏳ <b>Translating: "${ch.title}"</b>... (Please wait)`;
              const statusMsgId = await sendTelegramDirect(initialProgressText);

              // Dynamic progress reporter callback
              const cancelKeyboard = [[{ text: '🛑 Cancel Translation', callback_data: '/cancel_translation' }]];
              const onProgress = async (completed, total) => {
                const text = `⏳ <b>Translating: "${ch.title}"</b>... (Please wait)\n` +
                  makeTextProgressBar(completed, total);
                await updateTelegramMessageDirect(statusMsgId, text, cancelKeyboard);
              };

              (async () => {
                const success = await executeChapterTranslation(bookFilename, bookState, nextPendingIdx, onProgress);
                if (success === true) {
                  await updateTelegramMessageDirect(statusMsgId, `✅ <b>Translation completed!</b> Broadcasting to Telegram...`);
                  await new Promise(r => setTimeout(r, 1000));
                  const broadcastSuccess = await executeTelegramBroadcast(bookFilename, bookState, nextPendingIdx);
                  if (broadcastSuccess) {
                    // After broadcasting, send a follow-up buttons panel so they can tap "Translate Next" again!
                    await sendTelegramDirect(`🎉 <b>Chapter successfully broadcasted!</b>\nWhat would you like to do next?`, inlineButtonsKeyboard);
                  } else {
                    await sendTelegramDirect(`❌ Failed to broadcast translated chapter to Telegram.`, inlineButtonsKeyboard);
                  }
                } else if (success === 'skipped') {
                  await updateTelegramMessageDirect(statusMsgId, `⏭️ <b>Cover/empty page skipped.</b> Fetching next actual chapter...`);
                  let skippedIdx = nextPendingIdx;
                  let nextActualIdx = bookState.chapters.findIndex((c, idx) => idx > skippedIdx && c.status === 'pending');
                  if (nextActualIdx !== -1) {
                    const chNext = bookState.chapters[nextActualIdx];
                    const initialProgressText2 = `⏳ <b>Translating: "${chNext.title}"</b>...`;
                    const statusMsgId2 = await sendTelegramDirect(initialProgressText2);

                    const cancelKeyboard2 = [[{ text: '🛑 Cancel Translation', callback_data: '/cancel_translation' }]];
                    const onProgress2 = async (completed, total) => {
                      const text = `⏳ <b>Translating: "${chNext.title}"</b>...\n` +
                        makeTextProgressBar(completed, total);
                      await updateTelegramMessageDirect(statusMsgId2, text, cancelKeyboard2);
                    };

                    const success2 = await executeChapterTranslation(bookFilename, bookState, nextActualIdx, onProgress2);
                    if (success2 === true) {
                      await updateTelegramMessageDirect(statusMsgId2, `✅ <b>Translation completed!</b> Broadcasting to Telegram...`);
                      await executeTelegramBroadcast(bookFilename, bookState, nextActualIdx);
                      await sendTelegramDirect(`🎉 <b>Chapter successfully broadcasted!</b>`, inlineButtonsKeyboard);
                    } else {
                      if (!isCancellationRequested) {
                        await updateTelegramMessageDirect(statusMsgId2, `❌ Translation failed.`, inlineButtonsKeyboard);
                      }
                    }
                  } else {
                    await sendTelegramDirect(`🏁 No more pending chapters!`, inlineButtonsKeyboard);
                  }
                } else {
                  if (!isCancellationRequested) {
                    await updateTelegramMessageDirect(statusMsgId, `❌ <b>Translation failed</b> for chapter "${ch.title}".`, inlineButtonsKeyboard);
                  }
                }
              })().catch(err => {
                console.error("Error in background next translation:", err);
              });
            }
          }
          else if (text.startsWith('/redo')) {
            const redoMatch = text.match(/^\/redo\s+(\d+)\s+(\d+)(?:\s+(.+))?$/i);
            if (redoMatch) {
              const chapterNum = parseInt(redoMatch[1]);
              const chunkNum = parseInt(redoMatch[2]);
              const feedback = redoMatch[3] ? redoMatch[3].trim() : '';

              if (!feedback) {
                await sendTelegramDirect(`⚠️ <b>Feedback notes are required!</b>\nUsage: <code>/redo [chapter] [chunk] [feedback_notes]</code>\nExample: <code>/redo 20 2 change 'قاو' to 'غاو'</code>`, inlineButtonsKeyboard);
                continue;
              }

              const chapterIndex = chapterNum - 1;
              const chunkIndex = chunkNum - 1;

              const ch = bookState.chapters[chapterIndex];
              if (!ch) {
                await sendTelegramDirect(`❌ Invalid chapter number. Novel has only ${bookState.chapters.length} chapters.`);
                continue;
              }

              if (!ch.filePath || !fs.existsSync(ch.filePath)) {
                await sendTelegramDirect(`❌ Chapter <b>Ch ${chapterNum}</b> has not been translated yet. Translate it first!`);
                continue;
              }

              const initialProgressText = `⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n📝 Notes: "${feedback}"`;
              const statusMsgId = await sendTelegramDirect(initialProgressText);

              const cancelKeyboard = [[{ text: '🛑 Cancel Refinement', callback_data: '/cancel_translation' }]];
              const onProgress = async (completed, total) => {
                const progressText = `⏳ <b>Refining: Ch ${chapterNum} (Chunk ${chunkNum})</b>...\n` +
                  makeTextProgressBar(completed, total) + `\n📝 Notes: "${feedback}"`;
                await updateTelegramMessageDirect(statusMsgId, progressText, cancelKeyboard);
              };

              (async () => {
                const success = await executeChunkReTranslation(
                  bookFilename,
                  bookState,
                  chapterIndex,
                  chunkIndex,
                  feedback,
                  onProgress
                );

                if (success) {
                  await updateTelegramMessageDirect(statusMsgId, `🎉 <b>Refined Chunk ${chunkNum} completed & broadcasted successfully!</b>`, inlineButtonsKeyboard);
                } else {
                  if (!isCancellationRequested) {
                    await updateTelegramMessageDirect(statusMsgId, `❌ <b>Refinement failed</b> for Chapter ${chapterNum} (Chunk ${chunkNum}).`, inlineButtonsKeyboard);
                  }
                }
              })().catch(err => {
                console.error("Error in background slash redo:", err);
              });
            } else {
              await sendTelegramDirect(`ℹ️ <b>Refine Chunk with Feedback:</b>\nUsage: <code>/redo [chapter] [chunk] [feedback_notes]</code>\nExample: <code>/redo 20 2 change 'قاو' to 'غاو'</code>`, inlineButtonsKeyboard);
            }
          }
          else if (text.startsWith('/refine_chapter_')) {
            const chMatch = text.match(/^\/refine_chapter_(\d+)$/i);
            if (chMatch) {
              const chIdx = parseInt(chMatch[1]);
              const ch = bookState.chapters[chIdx];
              if (ch) {
                try {
                  const epub = await loadEpub(path.join(LNS_DIR, bookFilename));
                  const rawHtml = await getChapterHtml(epub, ch.id);
                  const cleanText = convert(rawHtml, {
                    wordwrap: false,
                    selectors: [
                      { selector: 'a', options: { ignoreHref: true } },
                      { selector: 'img', format: 'skip' }
                    ]
                  });
                  const paragraphs = cleanText
                    .split('\n')
                    .map(p => p.trim())
                    .filter(p => p.length > 0 && !p.startsWith('[') && !p.endsWith(']'));

                  const chunkSize = 12;
                  const totalChunks = Math.ceil(paragraphs.length / chunkSize);

                  let refineText = `🔄 <b>Refine Chapter: Ch ${chIdx + 1} - ${ch.title}</b>\n`;
                  refineText += `Original paragraphs: ${paragraphs.length} (${totalChunks} chunks)\n\n`;
                  refineText += `Select which chunk you would like to refine:`;

                  const refineKeyboard = [];
                  for (let i = 0; i < totalChunks; i++) {
                    refineKeyboard.push([{
                      text: `🧩 Chunk ${i + 1} (Paras ${i * chunkSize + 1}-${Math.min((i + 1) * chunkSize, paragraphs.length)})`,
                      callback_data: `/refine_select_${chIdx}_${i}`
                    }]);
                  }
                  refineKeyboard.push([{ text: '🔙 Back to List', callback_data: '/list' }]);

                  await sendTelegramDirect(refineText, refineKeyboard);
                } catch (err) {
                  await sendTelegramDirect(`❌ Failed to count chunks for chapter: ${err.message}`, inlineButtonsKeyboard);
                }
              }
            }
          }
          else if (text.startsWith('/refine_select_')) {
            const selectMatch = text.match(/^\/refine_select_(\d+)_(\d+)$/i);
            if (selectMatch) {
              const chIdx = parseInt(selectMatch[1]);
              const chunkIdx = parseInt(selectMatch[2]);
              const ch = bookState.chapters[chIdx];
              if (ch) {
                const promptMsg = `✍️ <b>Feedback for Ch ${chIdx + 1} (Chunk ${chunkIdx + 1}):</b>\n\n` +
                  `Chapter: ${ch.title}\n` +
                  `Please <b>reply to this message</b> with what you did not like so the agent can take it into consideration.`;

                const forceReplyMarkup = {
                  force_reply: true,
                  selective: true
                };

                await sendTelegramDirect(promptMsg, forceReplyMarkup);
              }
            }
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        // gracefully stopped
      } else {
        console.error(`Error in remote polling: ${e.message}`);
      }
    }

    if (running) {
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  process.removeListener('SIGINT', sigintHandler);
}

// Handle script initialization
if (require.main === module) {
  main().catch(err => {
    console.error(`\nFatal CLI Error:`, err);
    process.exit(1);
  });
}
