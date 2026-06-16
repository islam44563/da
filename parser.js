// Helper to parse Arabic numbers and phrases to integers
export function parseArabicNumber(text) {
  if (!text) return 0;
  
  // Normalize text (remove extra spaces, standardize Arabic characters)
  const normalized = text.trim().toLowerCase()
    .replace(/ة/g, 'ه')
    .replace(/أ|إ|آ/g, 'ا')
    .replace(/ى/g, 'ي');
    
  // Check for dual/singular phrases
  if (normalized.includes('شحنتين') || normalized.includes('شحنتان') || normalized.includes('مرتجعين') || normalized.includes('مرتجعان')) {
    return 2;
  }
  if (normalized.includes('شحنه') || normalized.includes('شحنه واحده') || normalized.includes('مرتجع') || normalized.includes('مرتجع واحد')) {
    // Make sure it's not preceded by a number (like 3 شحنات)
    const match = normalized.match(/(\d+)\s+(شحنه|مرتجع)/);
    if (match) return parseInt(match[1]);
    return 1;
  }
  
  // Look for Arabic digits or English digits
  const digitMap = {
    '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9
  };
  
  let numberStr = '';
  for (let char of normalized) {
    if (char >= '0' && char <= '9') {
      numberStr += char;
    } else if (digitMap[char] !== undefined) {
      numberStr += digitMap[char];
    }
  }
  
  if (numberStr) {
    return parseInt(numberStr, 10);
  }

  // Look for numbers in word form
  const wordMap = {
    'واحد': 1, 'واحده': 1, 'اثنين': 2, 'اثنان': 2, 'ثلاثه': 3, 'ثلاث': 3, 'اربعه': 4, 'اربع': 4,
    'خمسه': 5, 'خمس': 5, 'سته': 6, 'ست': 6, 'سبعه': 7, 'سبع': 7, 'ثمانيه': 8, 'ثماني': 8,
    'تسعه': 9, 'تسع': 9, 'عشره': 10, 'عشر': 10
  };

  for (let word of Object.keys(wordMap)) {
    if (normalized.includes(word)) {
      return wordMap[word];
    }
  }
  
  return 0;
}

// Extract tracking numbers from any text block (clean or OCR)
export function extractTrackingNumbers(text) {
  if (!text) return [];
  
  // Format matches: DS-YOP-376737661-3118, JE-YKG-338345661-6984, or general format XX-XXX-999999999-9999
  // Allow optional spaces or dashes for robustness with OCR errors, then normalize them.
  // Standard Regex for exact tracking numbers:
  const standardRegex = /\b([A-Z0-9]{2})-?([A-Z0-9]{3})-?(\d{8,11})-?(\d{3,5})\b/gi;
  
  const matches = [];
  let match;
  while ((match = standardRegex.exec(text)) !== null) {
    const prefix1 = match[1].toUpperCase();
    const prefix2 = match[2].toUpperCase();
    const num1 = match[3];
    const num2 = match[4];
    matches.push(`${prefix1}-${prefix2}-${num1}-${num2}`);
  }
  
  // Fallback: If OCR is messy, look for chunks that look like the numbers
  // e.g., "DS YOP 376737661 3118"
  if (matches.length === 0) {
    const messyRegex = /\b(DS|JE)\s*(YOP|YKG)\s*(\d{9})\s*(\d{4})\b/gi;
    let messyMatch;
    while ((messyMatch = messyRegex.exec(text)) !== null) {
      matches.push(`${messyMatch[1].toUpperCase()}-${messyMatch[2].toUpperCase()}-${messyMatch[3]}-${messyMatch[4]}`);
    }
  }

  // Deduplicate matches
  return [...new Set(matches)];
}

// Parse branch names from Arabic delivery messages
export function extractBranchName(text) {
  if (!text) return 'غير محدد';
  
  // Clean text
  let cleaned = text.trim()
    .replace(/ة/g, 'ه')
    .replace(/أ|إ|آ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');

  // Look for text after "تسليم" or "مسلم" or "فرع" or "مكتب" or "مكتبه" or "فوري"
  // Example: "تم تسليم 4 شحنات فوري طما" -> فوري طما
  // Example: "تسليم شحنات مكتبه النيل المنيا" -> مكتبه النيل المنيا
  
  const branchKeywords = [
    /فوري\s+[\u0621-\u064A]+/g,
    /مكتبه?\s+[\u0621-\u064A]+\s+[\u0621-\u064A]+/g,
    /مكتبه?\s+[\u0621-\u064A]+/g,
    /فرع\s+[\u0621-\u064A]+/g,
    /مخزن\s+[\u0621-\u064A]+/g,
  ];

  for (const regex of branchKeywords) {
    const match = cleaned.match(regex);
    if (match) {
      return match[0].trim();
    }
  }

  // Fallback: If it says "تسليم [شحنات/شحنه] [عدد] X" -> extract the words after delivery keywords
  const deliveryWordsMatch = cleaned.match(/(?:تسليم|مسلم|شحنات|شحنه)\s+(?:\d+|شحنات|شحنه)\s*([\u0621-\u064A\s]{3,20})/);
  if (deliveryWordsMatch && deliveryWordsMatch[1]) {
    const branchCandidate = deliveryWordsMatch[1].trim();
    if (branchCandidate.length > 3) {
      return branchCandidate;
    }
  }

  // Let's check if there are specific known branches
  const knownBranches = ['طما', 'المنيا', 'المراغة', 'طهطا', 'سوهاج', 'أسيوط', 'قنا', 'الأقصر', 'أسوان'];
  for (const branch of knownBranches) {
    if (cleaned.includes(branch)) {
      if (cleaned.includes('فوري')) {
        return `فوري ${branch}`;
      }
      if (cleaned.includes('مكتبه')) {
        return `مكتبه ${branch}`;
      }
      return branch;
    }
  }

  return 'غير محدد';
}

// Main parsing function
export function parseWhatsAppMessage(messageText, senderName = 'غير معروف', senderPhone = '') {
  const parsed = {
    branchName: 'غير محدد',
    representativeName: senderName || 'غير معروف',
    deliveredCount: 0,
    returnedCount: 0,
    deliveredTracking: [],
    returnedTracking: [],
    operationType: 'delivery', // 'delivery', 'return', or 'mixed'
  };

  if (!messageText) return parsed;

  const normalizedText = messageText.trim();
  
  // Extract tracking numbers in text
  const trackingNumbers = extractTrackingNumbers(normalizedText);

  // Extract branch name
  parsed.branchName = extractBranchName(normalizedText);

  // Determine delivered vs returned counts
  // Check for delivered keywords
  const deliveryMatch = normalizedText.match(/(?:تم\s+)?(?:تسليم|سلمت|وصلت)\s*(\d+|شحنه|شحنتين|شحنات|شحنتان)?/i);
  const returnMatch = normalizedText.match(/(?:تم\s+)?(?:مرتجع|مرتجعين|مرتجعان|رجوع|مسترجع|رفض)\s*(\d+|شحنه|شحنتين|شحنات|شحنتان)?/i);

  if (deliveryMatch) {
    const numText = deliveryMatch[1] || deliveryMatch[0];
    parsed.deliveredCount = parseArabicNumber(numText) || trackingNumbers.length || 0;
  }
  
  if (returnMatch) {
    const numText = returnMatch[1] || returnMatch[0];
    parsed.returnedCount = parseArabicNumber(numText) || 0;
  }

  // If we couldn't parse delivery count but found tracking numbers, assume they are delivered
  if (parsed.deliveredCount === 0 && parsed.returnedCount === 0 && trackingNumbers.length > 0) {
    if (normalizedText.includes('مرتجع') || normalizedText.includes('رجوع')) {
      parsed.returnedCount = trackingNumbers.length;
      parsed.returnedTracking = trackingNumbers;
      parsed.operationType = 'return';
    } else {
      parsed.deliveredCount = trackingNumbers.length;
      parsed.deliveredTracking = trackingNumbers;
      parsed.operationType = 'delivery';
    }
  } else {
    // Distribute tracking numbers
    if (parsed.returnedCount > 0 && parsed.deliveredCount === 0) {
      parsed.returnedTracking = trackingNumbers;
      parsed.operationType = 'return';
    } else if (parsed.deliveredCount > 0 && parsed.returnedCount === 0) {
      parsed.deliveredTracking = trackingNumbers;
      parsed.operationType = 'delivery';
    } else {
      // Mixed or none: if mixed, assign tracking numbers matching position or assume first part are delivered
      parsed.operationType = 'mixed';
      // For now, map all to delivered unless explicitly stated
      parsed.deliveredTracking = trackingNumbers;
    }
  }

  // Sanity check: Ensure counts match tracking number array lengths if available
  if (parsed.deliveredTracking.length > parsed.deliveredCount) {
    parsed.deliveredCount = parsed.deliveredTracking.length;
  }
  if (parsed.returnedTracking.length > parsed.returnedCount) {
    parsed.returnedCount = parsed.returnedTracking.length;
  }

  return parsed;
}
