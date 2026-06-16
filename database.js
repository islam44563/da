import sqlite3 from 'sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Check if Supabase credentials are provided
const useSupabase = !!(process.env.SUPABASE_URL && process.env.SUPABASE_KEY);
let supabase = null;
let sqliteDb = null;

if (useSupabase) {
  console.log('[Database] Supabase URL & Key detected. Connecting to Supabase...');
  supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
} else {
  console.log('[Database] Supabase configuration missing. Falling back to local SQLite...');
  const dbPath = join(__dirname, 'shipping_tracker.db');
  sqliteDb = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('Error connecting to SQLite:', err.message);
  });
}

// ----------------------------------------------------
// 1. SQLite Database Schema Initialization
// ----------------------------------------------------
export function initDatabase() {
  if (useSupabase) {
    console.log('[Database] Using Supabase. Ensure supabase_schema.sql is executed in the Supabase console.');
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    sqliteDb.serialize(() => {
      sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          whatsapp_msg_id TEXT UNIQUE,
          sender_name TEXT,
          sender_phone TEXT,
          group_name TEXT,
          message_text TEXT,
          has_images INTEGER DEFAULT 0,
          timestamp TEXT,
          processed INTEGER DEFAULT 0,
          branch_name TEXT,
          representative_name TEXT,
          delivered_count INTEGER DEFAULT 0,
          returned_count INTEGER DEFAULT 0,
          raw_ocr_text TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
      `, (err) => { if (err) return reject(err); });

      sqliteDb.run(`
        CREATE TABLE IF NOT EXISTS tracking_numbers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          message_id INTEGER,
          tracking_number TEXT,
          type TEXT CHECK(type IN ('delivered', 'returned')),
          detected_via TEXT CHECK(detected_via IN ('text', 'ocr')),
          created_at TEXT DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE,
          UNIQUE(message_id, tracking_number)
        )
      `, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  });
}

// SQLite Helper Wrapper
const sqliteQuery = {
  run(sql, params = []) {
    return new Promise((resolve, reject) => {
      sqliteDb.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve(this);
      });
    });
  },
  get(sql, params = []) {
    return new Promise((resolve, reject) => {
      sqliteDb.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });
  },
  all(sql, params = []) {
    return new Promise((resolve, reject) => {
      sqliteDb.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
  }
};

// ----------------------------------------------------
// 2. High-Level Database Repository Pattern Methods
// ----------------------------------------------------
export const dbRepository = {
  // Save Parsed Message & Tracking Codes
  async saveParsedMessage(msgData, trackingCodes) {
    if (useSupabase) {
      // 1. Insert message
      const { data: insertedMsg, error: msgErr } = await supabase
        .from('messages')
        .insert({
          whatsapp_msg_id: msgData.whatsappMsgId,
          sender_name: msgData.senderName,
          sender_phone: msgData.senderPhone,
          group_name: msgData.groupName,
          message_text: msgData.messageText,
          has_images: !!msgData.hasImages,
          timestamp: msgData.timestamp,
          processed: true,
          branch_name: msgData.branchName,
          representative_name: msgData.representativeName,
          delivered_count: msgData.deliveredCount,
          returned_count: msgData.returnedCount,
          raw_ocr_text: msgData.rawOcrText
        })
        .select()
        .single();

      if (msgErr) {
        // If message already exists, fetch it
        if (msgErr.code === '23505') { // Postgres Unique violation
          const { data: existingMsg } = await supabase
            .from('messages')
            .select()
            .eq('whatsapp_msg_id', msgData.whatsappMsgId)
            .single();
          return existingMsg;
        }
        throw msgErr;
      }

      // 2. Insert tracking numbers
      if (trackingCodes.length > 0) {
        const trackingPayload = trackingCodes.map(item => ({
          message_id: insertedMsg.id,
          tracking_number: item.code,
          type: item.type, // 'delivered' or 'returned'
          detected_via: item.detectedVia // 'text' or 'ocr'
        }));

        const { error: trackErr } = await supabase
          .from('tracking_numbers')
          .insert(trackingPayload);
        
        if (trackErr && trackErr.code !== '23505') {
          console.error('[Supabase] Error saving tracking numbers:', trackErr);
        }
      }

      return {
        ...insertedMsg,
        delivered_codes: trackingCodes.filter(t => t.type === 'delivered').map(t => t.code),
        returned_codes: trackingCodes.filter(t => t.type === 'returned').map(t => t.code)
      };

    } else {
      // SQLite execution
      const insertMsgSql = `
        INSERT INTO messages (
          whatsapp_msg_id, sender_name, sender_phone, group_name, message_text,
          has_images, timestamp, processed, branch_name, representative_name,
          delivered_count, returned_count, raw_ocr_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;

      const result = await sqliteQuery.run(insertMsgSql, [
        msgData.whatsappMsgId, msgData.senderName, msgData.senderPhone, msgData.groupName, msgData.messageText,
        msgData.hasImages ? 1 : 0, msgData.timestamp, 1, msgData.branchName, msgData.representativeName,
        msgData.deliveredCount, msgData.returnedCount, msgData.rawOcrText
      ]);

      const dbMessageId = result.lastID;

      if (trackingCodes.length > 0) {
        const insertTrackingSql = `
          INSERT OR IGNORE INTO tracking_numbers (message_id, tracking_number, type, detected_via)
          VALUES (?, ?, ?, ?)
        `;
        for (const item of trackingCodes) {
          await sqliteQuery.run(insertTrackingSql, [dbMessageId, item.code, item.type, item.detectedVia]);
        }
      }

      // Fetch inserted record
      const record = await sqliteQuery.get('SELECT * FROM messages WHERE id = ?', [dbMessageId]);
      return {
        ...record,
        delivered_codes: trackingCodes.filter(t => t.type === 'delivered').map(t => t.code),
        returned_codes: trackingCodes.filter(t => t.type === 'returned').map(t => t.code)
      };
    }
  },

  // Get Stats for Dashboard
  async getStats() {
    const todayStr = new Date().toISOString().split('T')[0];

    if (useSupabase) {
      // Get today's stats
      // Standard Supabase query or using RPC. We can execute basic range selects:
      const startOfDay = `${todayStr}T00:00:00.000Z`;
      const endOfDay = `${todayStr}T23:59:59.999Z`;

      const { data: todayMsgs } = await supabase
        .from('messages')
        .select('delivered_count, returned_count')
        .gte('timestamp', startOfDay)
        .lte('timestamp', endOfDay);

      const todayStats = (todayMsgs || []).reduce((acc, curr) => {
        acc.delivered += curr.delivered_count || 0;
        acc.returned += curr.returned_count || 0;
        acc.count++;
        return acc;
      }, { delivered: 0, returned: 0, count: 0 });

      // Get all-time stats
      const { data: allMsgs } = await supabase
        .from('messages')
        .select('delivered_count, returned_count');

      const allStats = (allMsgs || []).reduce((acc, curr) => {
        acc.delivered += curr.delivered_count || 0;
        acc.returned += curr.returned_count || 0;
        acc.count++;
        return acc;
      }, { delivered: 0, returned: 0, count: 0 });

      // Get branch performance
      const { data: branchData } = await supabase
        .from('messages')
        .select('branch_name, delivered_count, returned_count');
      
      const branchMap = {};
      (branchData || []).forEach(item => {
        const bName = item.branch_name || 'غير محدد';
        if (!branchMap[bName]) branchMap[bName] = { branch: bName, shipments: 0, returns: 0 };
        branchMap[bName].shipments += item.delivered_count || 0;
        branchMap[bName].returns += item.returned_count || 0;
      });
      const branches = Object.values(branchMap).sort((a, b) => b.shipments - a.shipments);

      // Get rep performance
      const { data: repData } = await supabase
        .from('messages')
        .select('representative_name, sender_phone, delivered_count, returned_count');
      
      const repMap = {};
      (repData || []).forEach(item => {
        const repName = item.representative_name || 'غير معروف';
        const key = `${repName}_${item.sender_phone || ''}`;
        if (!repMap[key]) {
          repMap[key] = { representative: repName, phone: item.sender_phone || '-', shipments: 0, returns: 0 };
        }
        repMap[key].shipments += item.delivered_count || 0;
        repMap[key].returns += item.returned_count || 0;
      });
      const representatives = Object.values(repMap).sort((a, b) => b.shipments - a.shipments);

      return {
        today: {
          delivered: todayStats.delivered,
          returned: todayStats.returned,
          transactions: todayStats.count
        },
        allTime: {
          delivered: allStats.delivered,
          returned: allStats.returned,
          transactions: allStats.count
        },
        branches,
        representatives
      };

    } else {
      // SQLite query execution
      const statsToday = await sqliteQuery.get(`
        SELECT 
          SUM(delivered_count) as totalDelivered,
          SUM(returned_count) as totalReturned,
          COUNT(id) as totalTransactions
        FROM messages 
        WHERE date(timestamp) = date(?)
      `, [todayStr]);

      const statsAll = await sqliteQuery.get(`
        SELECT 
          SUM(delivered_count) as totalDelivered,
          SUM(returned_count) as totalReturned,
          COUNT(id) as totalTransactions
        FROM messages
      `);

      const branches = await sqliteQuery.all(`
        SELECT 
          branch_name as branch,
          SUM(delivered_count) as shipments,
          SUM(returned_count) as returns
        FROM messages
        GROUP BY branch_name
        ORDER BY shipments DESC
      `);

      const representatives = await sqliteQuery.all(`
        SELECT 
          representative_name as representative,
          sender_phone as phone,
          SUM(delivered_count) as shipments,
          SUM(returned_count) as returns
        FROM messages
        GROUP BY representative_name, sender_phone
        ORDER BY shipments DESC
      `);

      return {
        today: {
          delivered: statsToday.totalDelivered || 0,
          returned: statsToday.totalReturned || 0,
          transactions: statsToday.totalTransactions || 0
        },
        allTime: {
          delivered: statsAll.totalDelivered || 0,
          returned: statsAll.totalReturned || 0,
          transactions: statsAll.totalTransactions || 0
        },
        branches,
        representatives
      };
    }
  },

  // Get Transactions (Log feed)
  async getTransactions({ page = 1, limit = 20, search = '', branch = '', representative = '' }) {
    const offset = (page - 1) * limit;

    if (useSupabase) {
      let query = supabase
        .from('messages')
        .select('*', { count: 'exact' });

      // Apply filters
      if (search) {
        query = query.or(`message_text.ilike.%${search}%,sender_name.ilike.%${search}%,branch_name.ilike.%${search}%`);
      }
      if (branch) {
        query = query.eq('branch_name', branch);
      }
      if (representative) {
        query = query.eq('representative_name', representative);
      }

      const { data: msgs, count, error } = await query
        .order('timestamp', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) throw error;

      // Map tracking codes
      const data = [];
      for (const msg of (msgs || [])) {
        const { data: codes } = await supabase
          .from('tracking_numbers')
          .select('tracking_number, type')
          .eq('message_id', msg.id);

        data.push({
          ...msg,
          delivered_codes: (codes || []).filter(c => c.type === 'delivered').map(c => c.tracking_number),
          returned_codes: (codes || []).filter(c => c.type === 'returned').map(c => c.tracking_number)
        });
      }

      return {
        data,
        pagination: {
          page,
          limit,
          total: count || 0,
          pages: Math.ceil((count || 0) / limit)
        }
      };

    } else {
      // SQLite execution
      let queryConditions = [];
      let queryParams = [];

      if (search) {
        queryConditions.push('(message_text LIKE ? OR sender_name LIKE ? OR branch_name LIKE ?)');
        queryParams.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (branch) {
        queryConditions.push('branch_name = ?');
        queryParams.push(branch);
      }
      if (representative) {
        queryConditions.push('representative_name = ?');
        queryParams.push(representative);
      }

      const whereClause = queryConditions.length > 0 ? `WHERE ${queryConditions.join(' AND ')}` : '';

      const countResult = await sqliteQuery.get(`
        SELECT COUNT(id) as total FROM messages ${whereClause}
      `, queryParams);

      const records = await sqliteQuery.all(`
        SELECT m.*,
          (SELECT GROUP_CONCAT(tracking_number) FROM tracking_numbers WHERE message_id = m.id AND type = 'delivered') as delivered_codes,
          (SELECT GROUP_CONCAT(tracking_number) FROM tracking_numbers WHERE message_id = m.id AND type = 'returned') as returned_codes
        FROM messages m
        ${whereClause}
        ORDER BY m.timestamp DESC
        LIMIT ? OFFSET ?
      `, [...queryParams, limit, offset]);

      const data = records.map(r => ({
        ...r,
        delivered_codes: r.delivered_codes ? r.delivered_codes.split(',') : [],
        returned_codes: r.returned_codes ? r.returned_codes.split(',') : []
      }));

      return {
        data,
        pagination: {
          page,
          limit,
          total: countResult.total,
          pages: Math.ceil(countResult.total / limit)
        }
      };
    }
  },

  // Search single Tracking Code
  async searchTrackingNumber(code) {
    if (useSupabase) {
      const { data: trackRow, error } = await supabase
        .from('tracking_numbers')
        .select(`
          tracking_number, type, detected_via, created_at,
          messages (
            sender_name, sender_phone, group_name, timestamp, branch_name, representative_name, message_text
          )
        `)
        .eq('tracking_number', code.trim())
        .maybeSingle();

      if (error) throw error;
      if (!trackRow) return null;

      const m = trackRow.messages;
      return {
        tracking_number: trackRow.tracking_number,
        type: trackRow.type,
        detected_via: trackRow.detected_via,
        detected_at: trackRow.created_at,
        sender_name: m.sender_name,
        sender_phone: m.sender_phone,
        group_name: m.group_name,
        timestamp: m.timestamp,
        branch_name: m.branch_name,
        representative_name: m.representative_name,
        message_text: m.message_text
      };

    } else {
      // SQLite execution
      const match = await sqliteQuery.get(`
        SELECT t.tracking_number, t.type, t.detected_via, t.created_at as detected_at,
          m.sender_name, m.sender_phone, m.group_name, m.timestamp, m.branch_name, m.representative_name, m.message_text
        FROM tracking_numbers t
        JOIN messages m ON t.message_id = m.id
        WHERE t.tracking_number = ?
      `, [code.trim()]);
      
      return match || null;
    }
  }
};

export default sqliteDb;
