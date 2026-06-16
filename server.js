import express from 'express';
import cors from 'cors';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import db, { dbRepository, initDatabase } from './database.js';
import { 
  initializeWhatsAppBot, 
  getBotStatus, 
  simulateIncomingMessage, 
  onBotStatusChange, 
  onNewMessage 
} from './bot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// List of connected SSE clients
let sseClients = [];

// SSE endpoint for live dashboard updates
app.get('/api/live', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  
  // Send initial status
  res.write(`data: ${JSON.stringify({ type: 'status', data: getBotStatus() })}\n\n`);

  sseClients.push(res);

  req.on('close', () => {
    sseClients = sseClients.filter(client => client !== res);
  });
});

// Broadcast helper
function broadcastToClients(type, data) {
  const payload = JSON.stringify({ type, data });
  sseClients.forEach(client => {
    client.write(`data: ${payload}\n\n`);
  });
}

// Hook bot events to broadcast
onBotStatusChange((statusObj) => {
  broadcastToClients('status', statusObj);
});

onNewMessage((newMsg) => {
  broadcastToClients('message', newMsg);
});

// API Routes

// 1. Bot Connection Status
app.get('/api/status', (req, res) => {
  res.json(getBotStatus());
});

// 2. Dashboard Statistics
app.get('/api/stats', async (req, res) => {
  try {
    const stats = await dbRepository.getStats();
    res.json(stats);
  } catch (err) {
    console.error('Failed to load dashboard statistics:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3. Get Transactions List
app.get('/api/transactions', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const search = req.query.search || '';
    const branch = req.query.branch || '';
    const representative = req.query.representative || '';
    
    const transactions = await dbRepository.getTransactions({
      page,
      limit,
      search,
      branch,
      representative
    });

    res.json(transactions);
  } catch (err) {
    console.error('Failed to load transactions:', err);
    res.status(500).json({ error: err.message });
  }
});

// 4. Search Tracking Number
app.get('/api/search', async (req, res) => {
  try {
    const code = req.query.code || '';
    if (!code) {
      return res.status(400).json({ error: 'Tracking code is required' });
    }

    const match = await dbRepository.searchTrackingNumber(code);

    if (!match) {
      return res.status(404).json({ found: false, message: 'Tracking code not found' });
    }

    res.json({ found: true, data: match });
  } catch (err) {
    console.error('Failed to search tracking code:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5. Mock/Simulation Message Endpoint
app.post('/api/simulate', async (req, res) => {
  try {
    const { senderName, senderPhone, groupName, messageText, hasImage, imageFileBase64 } = req.body;
    
    if (!senderName || !groupName) {
      return res.status(400).json({ error: 'senderName and groupName are required' });
    }

    const savedRecord = await simulateIncomingMessage({
      senderName,
      senderPhone: senderPhone || '1234567890',
      groupName,
      messageText,
      hasImage,
      imageFileBase64
    });

    res.json({ success: true, data: savedRecord });
  } catch (err) {
    console.error('Failed to run message simulation:', err);
    res.status(500).json({ error: err.message });
  }
});

// Serve only the specific frontend files for security (since they are in the root folder)
app.get('/', (req, res) => {
  res.sendFile(join(__dirname, 'index.html'));
});

app.get('/app.js', (req, res) => {
  res.sendFile(join(__dirname, 'app.js'));
});

// Fallback all other non-API routes to index.html
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.includes('.')) {
    return next(); // Protect other server files (.js, .env, .db) from being accessed
  }
  res.sendFile(join(__dirname, 'index.html'));
});

// Initialize and start
async function startServer() {
  try {
    console.log('Initializing database schema...');
    await initDatabase();
    
    app.listen(PORT, () => {
      console.log(`Server listening on HTTP port ${PORT}`);
      // Launch WhatsApp automation agent
      initializeWhatsAppBot();
    });
  } catch (err) {
    console.error('Fatal initialization error:', err);
    process.exit(1);
  }
}

startServer();
