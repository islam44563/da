import pkg from 'whatsapp-web.js';
const { Client, LocalAuth } = pkg;
import qrcode from 'qrcode';
import Tesseract from 'tesseract.js';
import db, { dbRepository } from './database.js';
import { parseWhatsAppMessage, extractTrackingNumbers } from './parser.js';

let client = null;
let botStatus = {
  status: 'initializing', // 'initializing', 'qr_ready', 'connected', 'error', 'mock_mode'
  qrCode: null,
  error: null
};

// Listeners for UI notification
let statusChangeCallback = null;
let newMessageCallback = null;

export function onBotStatusChange(callback) {
  statusChangeCallback = callback;
}

export function onNewMessage(callback) {
  newMessageCallback = callback;
}

function updateStatus(status, qrCode = null, error = null) {
  botStatus = { status, qrCode, error };
  console.log(`[WhatsApp Bot] Status: ${status}`, error ? `| Error: ${error.message}` : '');
  if (statusChangeCallback) {
    statusChangeCallback(botStatus);
  }
}

// Perform OCR on image buffer
export async function performOCR(imageBuffer) {
  try {
    console.log('[OCR] Processing image...');
    // We recognize both English (for tracking numbers) and Arabic (for context)
    const { data: { text } } = await Tesseract.recognize(imageBuffer, 'eng+ara');
    console.log('[OCR] Extraction complete. Raw text length:', text.length);
    return text;
  } catch (err) {
    console.error('[OCR] Error during character recognition:', err);
    return '';
  }
}

// Process and save incoming message/transaction
export async function processAndSaveMessage({
  whatsappMsgId,
  senderName,
  senderPhone,
  groupName,
  messageText,
  hasImages,
  timestamp,
  imageBuffer = null
}) {
  try {
    let ocrText = '';
    let combinedTextForParsing = messageText || '';

    // 1. If images are present, perform OCR
    if (hasImages && imageBuffer) {
      ocrText = await performOCR(imageBuffer);
      combinedTextForParsing += '\n' + ocrText;
    }

    // 2. Parse text with NLP engine
    const parsedData = parseWhatsAppMessage(combinedTextForParsing, senderName, senderPhone);
    
    // Extract tracking codes from both text and OCR text
    const textTrackingCodes = extractTrackingNumbers(messageText || '');
    const ocrTrackingCodes = extractTrackingNumbers(ocrText);
    
    // Combine tracking numbers for insertion
    const trackingCodes = [];
    for (const code of textTrackingCodes) {
      const type = parsedData.returnedTracking.includes(code) ? 'returned' : 'delivered';
      trackingCodes.push({ code, type, detectedVia: 'text' });
    }
    for (const code of ocrTrackingCodes) {
      if (!textTrackingCodes.includes(code)) {
        const type = parsedData.returnedTracking.includes(code) ? 'returned' : 'delivered';
        trackingCodes.push({ code, type, detectedVia: 'ocr' });
      }
    }

    // 3. Save message transaction using Repository Pattern (Supabase / SQLite)
    const msgData = {
      whatsappMsgId,
      senderName,
      senderPhone,
      groupName,
      messageText,
      hasImages: hasImages ? 1 : 0,
      timestamp,
      branchName: parsedData.branchName,
      representativeName: parsedData.representativeName,
      deliveredCount: parsedData.deliveredCount,
      returnedCount: parsedData.returnedCount,
      rawOcrText: ocrText
    };

    const savedRecord = await dbRepository.saveParsedMessage(msgData, trackingCodes);

    if (newMessageCallback) {
      newMessageCallback(savedRecord);
    }

    console.log(`[Database] Logged transaction for ${parsedData.branchName} by ${senderName}.`);
    return savedRecord;
  } catch (err) {
    console.error('[Database] Error saving WhatsApp transaction:', err);
    throw err;
  }
}

    console.log(`[Database] Logged transaction for ${parsedData.branchName} by ${senderName}.`);
    return savedRecord;
  } catch (err) {
    console.error('[Database] Error saving WhatsApp transaction:', err);
    throw err;
  }
}

export function getBotStatus() {
  return botStatus;
}

export function initializeWhatsAppBot() {
  console.log('[WhatsApp Bot] Launching listener...');
  
  try {
    client = new Client({
      authStrategy: new LocalAuth({
        dataPath: './.wwebjs_auth'
      }),
      puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
      }
    });

    client.on('qr', async (qr) => {
      console.log('[WhatsApp Bot] QR code received. Scan to authenticate.');
      try {
        const qrImage = await qrcode.toDataURL(qr);
        updateStatus('qr_ready', qrImage);
      } catch (err) {
        console.error('[WhatsApp Bot] Failed to generate QR data URL:', err);
      }
    });

    client.on('ready', () => {
      console.log('[WhatsApp Bot] Client is ready and connected!');
      updateStatus('connected');
    });

    client.on('disconnected', (reason) => {
      console.log('[WhatsApp Bot] Client disconnected:', reason);
      updateStatus('disconnected');
    });

    client.on('auth_failure', (msg) => {
      console.error('[WhatsApp Bot] Auth failure:', msg);
      updateStatus('error', null, new Error(msg));
    });

    client.on('message', async (msg) => {
      try {
        const chat = await msg.getChat();
        
        // We only care about Group chats (representing shipping channels)
        // Feel free to remove chat.isGroup if testing in private chats
        if (!chat.isGroup) return;

        const groupName = chat.name;
        const sender = await msg.getContact();
        const senderName = sender.pushname || sender.name || 'مجهول';
        const senderPhone = sender.number;
        const hasMedia = msg.hasMedia;

        let imageBuffer = null;
        if (hasMedia) {
          const media = await msg.downloadMedia();
          if (media && media.mimetype.startsWith('image/')) {
            imageBuffer = Buffer.from(media.data, 'base64');
          }
        }

        const msgTimestamp = new Date(msg.timestamp * 1000).toISOString();

        await processAndSaveMessage({
          whatsappMsgId: msg.id.id,
          senderName,
          senderPhone,
          groupName,
          messageText: msg.body,
          hasImages: hasMedia && imageBuffer ? 1 : 0,
          timestamp: msgTimestamp,
          imageBuffer
        });

      } catch (err) {
        console.error('[WhatsApp Bot] Error handling incoming message:', err);
      }
    });

    client.initialize().catch((err) => {
      console.error('[WhatsApp Bot] Puppeteer execution error:', err.message);
      switchToMockMode(err);
    });

  } catch (err) {
    console.error('[WhatsApp Bot] Initialization failed:', err);
    switchToMockMode(err);
  }
}

function switchToMockMode(error) {
  console.warn('[WhatsApp Bot] Running in Simulator/Mock Mode due to environment constraints.');
  updateStatus('mock_mode', null, error);
}

// Simulator function to trigger mock messages from dashboard
export async function simulateIncomingMessage({
  senderName,
  senderPhone,
  groupName,
  messageText,
  hasImage,
  imageFileBase64 = null
}) {
  const whatsappMsgId = 'mock_msg_' + Math.random().toString(36).substr(2, 9);
  const timestamp = new Date().toISOString();
  
  let imageBuffer = null;
  if (hasImage && imageFileBase64) {
    // strip out data:image/png;base64, if present
    const cleanBase64 = imageFileBase64.replace(/^data:image\/\w+;base64,/, '');
    imageBuffer = Buffer.from(cleanBase64, 'base64');
  }

  return await processAndSaveMessage({
    whatsappMsgId,
    senderName,
    senderPhone,
    groupName,
    messageText,
    hasImages: hasImage ? 1 : 0,
    timestamp,
    imageBuffer
  });
}
