import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '24mb' }));

// Security headers across API responses
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// In-memory sliding-window rate limiter for AI routes (50 requests per 60s per IP)
const AI_WINDOW_MS = 60_000;
const AI_MAX_REQ = 50;
const aiRateMap = new Map<string, number[]>();

function isAiRateLimited(ipKey: string): boolean {
  const now = Date.now();
  const timestamps = (aiRateMap.get(ipKey) || []).filter(
    (ts) => now - ts < AI_WINDOW_MS
  );
  if (timestamps.length >= AI_MAX_REQ) {
    aiRateMap.set(ipKey, timestamps);
    return true;
  }
  timestamps.push(now);
  aiRateMap.set(ipKey, timestamps);
  if (aiRateMap.size > 500) {
    for (const [k, list] of aiRateMap.entries()) {
      if (list.every((ts) => now - ts >= AI_WINDOW_MS)) {
        aiRateMap.delete(k);
      }
    }
  }
  return false;
}

const ALLOWED_OCR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_OCR_MODES = new Set(['text', 'table', 'translate']);
const SAFE_LANG_REGEX = /^[a-zA-Z0-9\s\-+(),/]{1,48}$/;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseImagePayload(
  rawData: string,
  declaredMime?: string
): { mimeType: string; data: string } | null {
  const trimmed = rawData.trim();
  let mimeType =
    declaredMime && declaredMime !== 'image/jpg'
      ? declaredMime
      : declaredMime === 'image/jpg'
      ? 'image/jpeg'
      : 'image/jpeg';

  let data = trimmed;
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) return null;
    const extractedMime = match[1].toLowerCase().trim();
    mimeType = extractedMime === 'image/jpg' ? 'image/jpeg' : extractedMime;
    data = match[2].trim();
  } else if (trimmed.includes(',')) {
    data = trimmed.split(',')[1].trim();
  }

  if (!ALLOWED_OCR_MIMES.has(mimeType)) {
    mimeType = 'image/jpeg';
  }
  if (!data || data.length > 16_000_000) {
    return null;
  }
  return { mimeType, data };
}

function sanitizeJsonControlChars(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (ch.charCodeAt(0) < 0x20) {
        out += ' ';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

function closeOpenJsonBrackets(prefix: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '{') stack.push('}');
      else if (ch === '[') stack.push(']');
      else if ((ch === '}' || ch === ']') && stack.length > 0) stack.pop();
    }
  }
  let cleaned = prefix.replace(/,\s*$/, '');
  if (inString) {
    cleaned = cleaned.replace(/\\+$/, '') + '"';
  }
  cleaned = cleaned.replace(/,\s*$/, '');
  while (stack.length > 0) {
    cleaned += stack.pop();
  }
  return cleaned;
}

function recoverTruncatedJson<T>(rawObjectText: string): T | null {
  let tries = 0;
  for (let pos = rawObjectText.length; pos > 2 && tries < 60; pos--) {
    const ch = rawObjectText[pos - 1];
    if (ch !== '}' && ch !== ']' && ch !== '"') continue;
    tries++;
    const slice = rawObjectText.slice(0, pos);
    const closed = closeOpenJsonBrackets(slice).replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(closed) as T;
    } catch {
      // continue scanning earlier safe token boundary
    }
  }
  return null;
}

function parseGeminiJson<T>(rawText: string | undefined, fallback?: T): T {
  const text = (rawText ?? '').trim();
  if (!text) {
    if (fallback !== undefined) return fallback;
    throw new Error('Model returned an empty response.');
  }

  const stripped = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = stripped.indexOf('{');
  const candidate = firstBrace >= 0 ? stripped.slice(firstBrace) : stripped;
  const sanitized = sanitizeJsonControlChars(candidate).replace(
    /,\s*([}\]])/g,
    '$1'
  );

  // 1. Direct parse & brace-trimmed parse
  const attempts: string[] = [text, stripped, sanitized];
  const lastBrace = sanitized.lastIndexOf('}');
  if (lastBrace > 0) {
    attempts.push(sanitized.slice(0, lastBrace + 1));
  }

  for (const item of attempts) {
    try {
      return JSON.parse(item) as T;
    } catch {
      // continue
    }
  }

  // 2. Recover gracefully if MAX_TOKENS truncated the JSON mid-array/object
  if (sanitized.startsWith('{')) {
    const recovered = recoverTruncatedJson<T>(sanitized);
    if (recovered !== null) {
      return recovered;
    }
  }

  if (fallback !== undefined) return fallback;
  console.error(
    'Unparseable Gemini JSON snippet:',
    JSON.stringify({
      length: text.length,
      head: text.slice(0, 160),
      tail: text.slice(-160),
    })
  );
  throw new Error('Failed to parse structured JSON response from AI.');
}

function classifyGeminiHttpError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  const lower = raw.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return {
      status: 401,
      code: 'API_KEY_INVALID',
      message:
        'Gemini API key permission denied or invalid. Please check GEMINI_API_KEY in AI Studio Settings > Secrets, or switch to Private Offline OCR.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message:
        'AI request quota temporarily reached. Wait a few seconds and retry, or use Private Offline OCR.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 500,
      code: 'MODEL_UNAVAILABLE',
      message: `AI model configuration error: ${raw}`,
    };
  }
  if (lower.includes('safety') || lower.includes('blocked')) {
    return {
      status: 422,
      code: 'SAFETY_BLOCKED',
      message: 'This image was blocked by safety filters. Try cropping or using Private Offline OCR.',
    };
  }
  return {
    status: 500,
    code: 'AI_ERROR',
    message: `AI processing error: ${raw}. You can retry or switch to Private Offline OCR.`,
  };
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isTransient =
      msg.includes('503') ||
      msg.includes('500') ||
      msg.includes('unavailable') ||
      msg.includes('timeout') ||
      msg.includes('fetch failed') ||
      msg.includes('econnreset');
    if (!isTransient) throw err;
    await new Promise((r) => setTimeout(r, 700));
    return await fn();
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, aiConfigured: Boolean(getGeminiClient()) });
});

app.post('/api/ocr', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Too many OCR requests. Please wait a moment or switch to Private Offline OCR.',
      });
      return;
    }

    const { imageBase64, mimeType, languageHint, targetLanguage, mode } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      languageHint?: string;
      targetLanguage?: string;
      mode?: 'text' | 'table' | 'translate';
    };

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      res.status(400).json({ error: 'Image data is required for OCR extraction.' });
      return;
    }

    const parsedImage = parseImagePayload(imageBase64, mimeType);
    if (!parsedImage) {
      res.status(413).json({
        error: 'Invalid or oversized image payload (maximum 12 MB binary image).',
      });
      return;
    }

    const resolvedMode = mode && ALLOWED_OCR_MODES.has(mode) ? mode : 'text';
    const safeLangHint =
      languageHint && SAFE_LANG_REGEX.test(languageHint) ? languageHint : 'auto';
    const safeTargetLang =
      targetLanguage && SAFE_LANG_REGEX.test(targetLanguage) ? targetLanguage : 'none';

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error:
          'AI Vision OCR requires a Gemini API key in AI Studio Settings > Secrets. For printed text, use Private Offline OCR.',
      });
      return;
    }

    const instructions = [
      'Perform ultra-accurate OCR on this scanned document or handwritten note image.',
      'Carefully transcribe both printed and handwritten text—including mixed Bengali (বাংলা) and English scripts, Roman/Bengali numbering, bullet points, scientific terms, arrows (->), equations, dates, currency amounts, and IDs.',
      'Preserve natural reading order, headings, paragraphs, and line breaks cleanly.',
      safeLangHint !== 'auto'
        ? `Prioritize script/language: ${safeLangHint}.`
        : 'Detect and transcribe all visible languages accurately (including mixed Bengali + English).',
      resolvedMode === 'table'
        ? 'If tables, receipts, or itemized lists exist, extract them into clean RFC-4180 CSV format in csvData (with a header row); if there is no table, set csvData to empty string.'
        : 'If clear tabular rows exist, also extract csvData; otherwise set csvData to empty string.',
      safeTargetLang !== 'none' && resolvedMode === 'translate'
        ? `Also provide a natural, accurate full translation of the extracted text into ${safeTargetLang} in translatedText.`
        : 'Set translatedText to empty string unless translation was requested.',
      'Suggest a concise 3-6 word document title, best folder category (Notes, Assignments, PDFs, or ID Cards), receiptTotal (only if a fee receipt/bill, else empty string), and up to 6 key structured metadata fields.',
    ];

    const runOcrRequest = async () => {
      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: parsedImage.mimeType,
                  data: parsedImage.data,
                },
              },
              { text: instructions.join(' ') },
            ],
          },
          config: {
            maxOutputTokens: 8192,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                extractedText: {
                  type: Type.STRING,
                  description:
                    'Full transcribed text preserving formatting, Bengali/English characters, and line breaks.',
                },
                csvData: {
                  type: Type.STRING,
                  description:
                    'Valid CSV string if tables or itemized rows exist, else empty string.',
                },
                translatedText: {
                  type: Type.STRING,
                  description:
                    'Full translation into targetLanguage if requested, else empty string.',
                },
                suggestedTitle: {
                  type: Type.STRING,
                  description: 'Short descriptive file title (3-6 words).',
                },
                detectedCategory: {
                  type: Type.STRING,
                  description:
                    'Best matching folder: Notes, Assignments, PDFs, or ID Cards.',
                },
                receiptTotal: {
                  type: Type.STRING,
                  description:
                    'Total invoice/receipt currency amount if applicable, else empty string.',
                },
                keyFields: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      value: { type: Type.STRING },
                    },
                  },
                  description: 'Key structured fields extracted from the document.',
                },
              },
              required: [
                'extractedText',
                'csvData',
                'translatedText',
                'suggestedTitle',
                'detectedCategory',
                'receiptTotal',
                'keyFields',
              ],
            },
          },
        })
      );

      return parseGeminiJson<{
        extractedText?: string;
        csvData?: string;
        translatedText?: string;
        suggestedTitle?: string;
        detectedCategory?: string;
        receiptTotal?: string;
        keyFields?: Array<{ label: string; value: string }>;
      }>(response.text);
    };

    let parsed: Awaited<ReturnType<typeof runOcrRequest>>;
    try {
      parsed = await runOcrRequest();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (!msg.includes('parse structured JSON') && !msg.includes('empty response')) {
        throw firstErr;
      }
      parsed = await runOcrRequest();
    }

    res.json({
      extractedText: parsed.extractedText || '',
      csvData: parsed.csvData || '',
      translatedText: parsed.translatedText || '',
      suggestedTitle: parsed.suggestedTitle || '',
      detectedCategory: parsed.detectedCategory || 'Notes',
      receiptTotal: parsed.receiptTotal || '',
      keyFields: Array.isArray(parsed.keyFields) ? parsed.keyFields : [],
    });
  } catch (err) {
    console.error('OCR error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

function buildStudyLanguageInstruction(language: string): string {
  if (language === 'Bengali') {
    return 'Write ALL summaries, analogies, roadmaps, organized notes, key terms, flashcards, MCQ questions, options, and explanations in clear natural Bengali (বাংলা), keeping essential scientific/technical English terms in parentheses where helpful.';
  }
  if (language === 'English') {
    return 'Write ALL study notes, analogies, summaries, flashcards, and MCQs in crisp academic English.';
  }
  if (language === 'Bilingual') {
    return 'Write clear English explanations paired with natural Bengali (বাংলা) clarifications for key points, analogies, and terms so bilingual students revise effortlessly.';
  }
  return 'Match the primary language(s) of the source material naturally (e.g. Bengali/English mixed or pure English/Bengali as appropriate).';
}

type ServerUniversityProfile = 'lecture' | 'midterm' | 'final' | 'lab_viva';

function normalizeUniversityProfile(raw?: string): ServerUniversityProfile {
  if (raw === 'midterm' || raw === 'admission') return 'midterm';
  if (raw === 'final') return 'final';
  if (raw === 'lab_viva') return 'lab_viva';
  return 'lecture';
}

function buildExamProfileDirective(
  examProfile: ServerUniversityProfile,
  focusInstructions?: string
): string {
  const cleanFocus = (focusInstructions || '').trim().slice(0, 240);
  let base = '';
  if (examProfile === 'midterm') {
    base =
      'UNIVERSITY CONTEXT — MIDTERM / QUIZ: Focus on crisp analytical checks, applied mechanisms, numerical problem-solving, and subtle concept distinctions tested in timed university quizzes and midterms.';
  } else if (examProfile === 'final') {
    base =
      'UNIVERSITY CONTEXT — SEMESTER FINAL EXAM: Emphasize comprehensive cross-topic synthesis, formal theorems/proof logic, boundary/edge cases, and deep compare-and-contrast reasoning.';
  } else if (examProfile === 'lab_viva') {
    base =
      'UNIVERSITY CONTEXT — LAB & ORAL VIVA DEFENSE: Emphasize "Why does X occur?", experimental assumptions, cause-and-effect trade-offs, and practical interpretation.';
  } else {
    base =
      'UNIVERSITY CONTEXT — COURSE & LECTURE MASTERY: Balance foundational university rigor, clear textbook synthesis, theoretical accuracy, and practical examples.';
  }
  return cleanFocus
    ? `${base}\nCUSTOM COURSE FOCUS: Prioritize "${cleanFocus}" wherever relevant.`
    : base;
}

function buildDifficultyDirective(
  difficulty: 'mixed' | 'easy' | 'medium' | 'hard'
): string {
  if (difficulty === 'easy') {
    return [
      'DIFFICULTY LEVEL 1 — FUNDAMENTAL (BASIC UNIVERSITY FOUNDATION):',
      '- Every question MUST have difficulty="easy", questionType="recall", and bloomLevel="Knowledge".',
      '- Test core university definitions, fundamental laws/theorems, primary terminology, and single-concept foundational understanding.',
      '- Keep stems crisp, direct, and unambiguous without double-negative traps. Distractors must be distinct sibling terms.',
    ].join('\n');
  }
  if (difficulty === 'medium') {
    return [
      'DIFFICULTY LEVEL 2 — INTERMEDIATE (APPLIED & CONCEPTUAL UNIVERSITY LEVEL):',
      '- Every question MUST have difficulty="medium", questionType="concept", and bloomLevel="Comprehension" or "Application".',
      '- Focus on mechanisms ("Why/How does X happen?"), comparing two related models/methods, cause-and-effect chains, and direct coursework problem solving.',
      '- Distractors must represent realistic partial misconceptions or reversed relationships.',
    ].join('\n');
  }
  if (difficulty === 'hard') {
    return [
      'DIFFICULTY LEVEL 3 — HARD (UNIVERSITY HONORS / DEEP ANALYTICAL):',
      '- Every question MUST have difficulty="hard" and bloomLevel="Analysis" or "Application".',
      '- Vary questionType across "assertion" (Statement I & II / Assertion-Reason), "exception" ("Which of the following is NOT valid / fails under...?"), and "scenario" (multi-variable synthesis, edge cases, experimental/proof deduction).',
      '- Require combining 2+ concepts. All 4 options must look rigorous and plausible; avoid obvious giveaways or "All/None of the above" shortcuts.',
      '- In explanation, explain both why the right option holds and why the sharpest distractor fails.',
    ].join('\n');
  }
  return [
    'DIFFICULTY LEVEL — MIXED UNIVERSITY EXAM BLUEPRINT:',
    '- Distribute cleanly: ~30% difficulty="easy" (Fundamental / Knowledge), ~40% difficulty="medium" (Intermediate / Comprehension-Application), and ~30% difficulty="hard" (Hard Analytical / Analysis).',
    '- Tag every question accurately with difficulty, questionType, and bloomLevel.',
  ].join('\n');
}

interface RawStudyMcq {
  question?: string;
  options?: string[];
  correctIndex?: number;
  explanation?: string;
  difficulty?: string;
  topic?: string;
  questionType?: string;
  bloomLevel?: string;
  sourceProof?: string;
  hint?: string;
}

function normalizeStudyMcqs(
  rawList: RawStudyMcq[] | undefined,
  fallbackSubject: string,
  requestedDifficulty: 'mixed' | 'easy' | 'medium' | 'hard',
  existingStems: Set<string> = new Set()
) {
  const validStyles = new Set([
    'recall',
    'concept',
    'assertion',
    'exception',
    'scenario',
  ]);
  const validBlooms = new Set([
    'Knowledge',
    'Comprehension',
    'Application',
    'Analysis',
  ]);
  const results: Array<{
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    difficulty: 'easy' | 'medium' | 'hard';
    topic: string;
    questionType: 'recall' | 'concept' | 'assertion' | 'exception' | 'scenario';
    bloomLevel: 'Knowledge' | 'Comprehension' | 'Application' | 'Analysis';
    sourceProof: string;
    hint: string;
  }> = [];

  for (let idx = 0; idx < (rawList?.length || 0); idx++) {
    const q = rawList![idx];
    if (!q || !q.question || !Array.isArray(q.options) || q.options.length < 2) {
      continue;
    }
    const cleanQ = q.question.trim();
    const stemKey = cleanQ.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g, '').slice(0, 90);
    if (!stemKey || existingStems.has(stemKey)) continue;
    existingStems.add(stemKey);

    const opts = q.options.slice(0, 4).map((o) => String(o).trim());
    const safeCorrect =
      typeof q.correctIndex === 'number' &&
      q.correctIndex >= 0 &&
      q.correctIndex < opts.length
        ? q.correctIndex
        : 0;

    let diff: 'easy' | 'medium' | 'hard' =
      q.difficulty === 'easy' || q.difficulty === 'hard' || q.difficulty === 'medium'
        ? q.difficulty
        : requestedDifficulty === 'mixed'
        ? 'medium'
        : requestedDifficulty;
    if (requestedDifficulty !== 'mixed') {
      diff = requestedDifficulty;
    }

    const rawStyle = (q.questionType || '').toLowerCase();
    const defaultStyle =
      diff === 'easy' ? 'recall' : diff === 'hard' ? 'assertion' : 'concept';
    const questionType = (
      validStyles.has(rawStyle) ? rawStyle : defaultStyle
    ) as 'recall' | 'concept' | 'assertion' | 'exception' | 'scenario';

    const rawBloom = (q.bloomLevel || '').trim();
    const defaultBloom =
      diff === 'easy'
        ? 'Knowledge'
        : diff === 'hard'
        ? 'Analysis'
        : 'Comprehension';
    const bloomLevel = (
      validBlooms.has(rawBloom) ? rawBloom : defaultBloom
    ) as 'Knowledge' | 'Comprehension' | 'Application' | 'Analysis';

    const topicStr = (q.topic || fallbackSubject || 'General').trim();
    const cleanHint =
      (q.hint || '').trim() ||
      `Think about the key rule of ${topicStr} in your notes.`;
    const cleanProof = (q.sourceProof || '').trim().slice(0, 200);

    results.push({
      id: `mcq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
      question: cleanQ,
      options: opts,
      correctIndex: safeCorrect,
      explanation: (q.explanation || '').trim(),
      difficulty: diff,
      topic: topicStr,
      questionType,
      bloomLevel,
      sourceProof: cleanProof,
      hint: cleanHint,
    });
  }

  return results;
}

const HUMAN_EDUCATOR_SYSTEM_INSTRUCTION = [
  'You are an extraordinary, deeply respected university professor and empathetic 1-on-1 academic mentor.',
  'Unlike generic AI that dumps robotic bullet lists, you teach with crystal-clear intuition, Feynman-style mental models, concrete worked examples, mathematical/conceptual precision, and warm human clarity.',
  'When source material is provided, anchor facts, terminology, and sourceProof directly in the student’s notes without fabricating unsupported claims.',
  'When evaluating student answers, grade like a fair, thorough university examiner: give partial credit where logic is sound, pinpoint exact missing steps or misconceptions, and show how to write an A+ full-credit answer.',
].join(' ');

app.post('/api/study-pack', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment before generating another study pack.',
      });
      return;
    }

    const {
      text,
      images,
      title,
      language = 'auto',
      questionCount = 10,
      difficulty = 'easy',
      examProfile = 'lecture',
      focusInstructions = '',
    } = req.body as {
      text?: string;
      images?: Array<{ base64: string; mimeType?: string }>;
      title?: string;
      language?: 'auto' | 'English' | 'Bengali' | 'Bilingual';
      questionCount?: number;
      difficulty?: 'mixed' | 'easy' | 'medium' | 'hard';
      examProfile?: string;
      focusInstructions?: string;
    };

    const cleanText = typeof text === 'string' ? text.trim().slice(0, 38000) : '';
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    if (Array.isArray(images)) {
      for (const item of images.slice(0, 6)) {
        if (!item?.base64) continue;
        const parsed = parseImagePayload(item.base64, item.mimeType);
        if (parsed) {
          imageParts.push({
            inlineData: { mimeType: parsed.mimeType, data: parsed.data },
          });
        }
      }
    }

    if (!cleanText && imageParts.length === 0) {
      res.status(400).json({
        error: 'Provide extracted text, a PDF, or scanned page images to build your Study with AI pack.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const totalRequested = Math.max(5, Math.min(100, Number(questionCount) || 10));
    const batchTarget = Math.min(totalRequested, 18);
    const safeDifficulty: 'mixed' | 'easy' | 'medium' | 'hard' =
      difficulty === 'easy' || difficulty === 'medium' || difficulty === 'hard'
        ? difficulty
        : 'mixed';
    const safeProfile = normalizeUniversityProfile(examProfile);
    const safeTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Course Material';
    const langInstruction = buildStudyLanguageInstruction(language);
    const diffInstruction = buildDifficultyDirective(safeDifficulty);
    const profileInstruction = buildExamProfileDirective(safeProfile, focusInstructions);

    const promptText = [
      `Analyze the provided university course material ("${safeTitle}") — including handwritten lecture notes, slides, diagrams, book pages, or extracted PDF text.`,
      langInstruction,
      profileInstruction,
      diffInstruction,
      'Create a university-grade Study with AI Pack with:',
      '1. title & subject: concise academic topic title and university discipline.',
      '2. overview: a crisp, authoritative 2-4 sentence executive briefing explaining the core topic and its significance.',
      '3. feynmanAnalogy: explain the single hardest concept in unforgettable human language using an intuitive analogy or mental model (2-3 sentences, as a great professor explains aloud).',
      '4. masteryRoadmap: exactly 3 progressive action steps ("Step 1: Grasp...", "Step 2: Connect...", "Step 3: Master...") telling the student the smartest order to master this topic.',
      '5. keyTakeaways: 4-6 punchy, high-yield takeaways for rapid revision.',
      '6. organizedNotes: 3-6 logical structured sections. Each section has a clear heading, 3-6 concise bullet points (cleaned up and well-structured, NOT messy raw OCR), and a crisp highlight/memory tip.',
      '7. keyTerms: 4-8 important terms/concepts with clear formal definitions.',
      '8. flashcards: 5-8 active-recall Q/A flashcards (short front prompt + crisp back answer).',
      `9. mcqs: Exactly ${batchTarget} distinct, university-grade multiple-choice questions strictly following the Difficulty Level above and grounded in the source material. Each MCQ must have 4 plausible options, accurate correctIndex (0-3), concise 1-2 sentence explanation (why right + why closest trap fails), topic, difficulty, questionType, bloomLevel ("Knowledge"|"Comprehension"|"Application"|"Analysis"), sourceProof (a concise 6-18 word quote or exact fact reference from the source text/page), and a short 1-sentence conceptual hint (WITHOUT revealing the option letter or answer).`,
      'Keep every field crisp so the complete JSON payload finishes cleanly without truncation.',
      cleanText ? `\n--- SOURCE TEXT ---\n${cleanText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const runStudyPackRequest = async () => {
      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [...imageParts, { text: promptText }],
          },
          config: {
            systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
            maxOutputTokens: 16384,
            thinkingConfig: {
              thinkingLevel:
                safeDifficulty === 'hard' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                subject: { type: Type.STRING },
                language: { type: Type.STRING },
                overview: { type: Type.STRING },
                feynmanAnalogy: { type: Type.STRING },
                masteryRoadmap: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                keyTakeaways: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                organizedNotes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      heading: { type: Type.STRING },
                      bullets: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      highlight: { type: Type.STRING },
                    },
                    required: ['heading', 'bullets'],
                  },
                },
                keyTerms: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      definition: { type: Type.STRING },
                    },
                    required: ['term', 'definition'],
                  },
                },
                flashcards: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      front: { type: Type.STRING },
                      back: { type: Type.STRING },
                    },
                    required: ['front', 'back'],
                  },
                },
                mcqs: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: { type: Type.STRING },
                      options: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      correctIndex: { type: Type.INTEGER },
                      explanation: { type: Type.STRING },
                      difficulty: { type: Type.STRING },
                      topic: { type: Type.STRING },
                      questionType: { type: Type.STRING },
                      bloomLevel: { type: Type.STRING },
                      sourceProof: { type: Type.STRING },
                      hint: { type: Type.STRING },
                    },
                    required: [
                      'question',
                      'options',
                      'correctIndex',
                      'explanation',
                      'difficulty',
                      'topic',
                      'questionType',
                      'bloomLevel',
                      'sourceProof',
                      'hint',
                    ],
                  },
                },
              },
              required: [
                'title',
                'subject',
                'overview',
                'feynmanAnalogy',
                'masteryRoadmap',
                'keyTakeaways',
                'organizedNotes',
                'keyTerms',
                'flashcards',
                'mcqs',
              ],
            },
          },
        })
      );

      return parseGeminiJson<{
        title?: string;
        subject?: string;
        language?: string;
        overview?: string;
        feynmanAnalogy?: string;
        masteryRoadmap?: string[];
        keyTakeaways?: string[];
        organizedNotes?: Array<{ heading: string; bullets: string[]; highlight?: string }>;
        keyTerms?: Array<{ term: string; definition: string }>;
        flashcards?: Array<{ front: string; back: string }>;
        mcqs?: RawStudyMcq[];
      }>(response.text);
    };

    let parsed: Awaited<ReturnType<typeof runStudyPackRequest>>;
    try {
      parsed = await runStudyPackRequest();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (!msg.includes('parse structured JSON') && !msg.includes('empty response')) {
        throw firstErr;
      }
      parsed = await runStudyPackRequest();
    }

    const normalizedMcqs = normalizeStudyMcqs(
      parsed.mcqs,
      parsed.subject || 'General',
      safeDifficulty
    );

    res.json({
      title: parsed.title || safeTitle,
      subject: parsed.subject || 'Course Material',
      language: parsed.language || language,
      examProfile: safeProfile,
      overview: parsed.overview || '',
      feynmanAnalogy: parsed.feynmanAnalogy || '',
      masteryRoadmap: Array.isArray(parsed.masteryRoadmap) ? parsed.masteryRoadmap : [],
      keyTakeaways: Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways : [],
      organizedNotes: Array.isArray(parsed.organizedNotes) ? parsed.organizedNotes : [],
      keyTerms: Array.isArray(parsed.keyTerms) ? parsed.keyTerms : [],
      flashcards: Array.isArray(parsed.flashcards) ? parsed.flashcards : [],
      mcqs: normalizedMcqs,
      activeDifficulty: safeDifficulty,
      generatedAt: Date.now(),
    });
  } catch (err) {
    console.error('Study pack error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/more-mcqs', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit temporarily reached. Please wait a few seconds before loading the next MCQ batch.',
      });
      return;
    }

    const {
      text,
      images,
      customTopic = '',
      title,
      subject,
      language = 'auto',
      batchSize = 15,
      difficulty = 'easy',
      examProfile = 'lecture',
      focusInstructions = '',
      existingQuestions = [],
    } = req.body as {
      text?: string;
      images?: Array<{ base64: string; mimeType?: string }>;
      customTopic?: string;
      title?: string;
      subject?: string;
      language?: 'auto' | 'English' | 'Bengali' | 'Bilingual';
      batchSize?: number;
      difficulty?: 'mixed' | 'easy' | 'medium' | 'hard';
      examProfile?: string;
      focusInstructions?: string;
      existingQuestions?: string[];
    };

    const cleanText = typeof text === 'string' ? text.trim().slice(0, 38000) : '';
    const cleanTopic = typeof customTopic === 'string' ? customTopic.trim().slice(0, 240) : '';
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    if (Array.isArray(images)) {
      for (const item of images.slice(0, 6)) {
        if (!item?.base64) continue;
        const parsed = parseImagePayload(item.base64, item.mimeType);
        if (parsed) {
          imageParts.push({
            inlineData: { mimeType: parsed.mimeType, data: parsed.data },
          });
        }
      }
    }

    if (!cleanText && imageParts.length === 0 && !cleanTopic) {
      res.status(400).json({
        error: 'Source notes, page images, or a custom university topic are required to generate MCQs.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const targetCount = Math.max(4, Math.min(20, Number(batchSize) || 15));
    const safeDifficulty: 'mixed' | 'easy' | 'medium' | 'hard' =
      difficulty === 'easy' || difficulty === 'medium' || difficulty === 'hard'
        ? difficulty
        : 'mixed';
    const safeProfile = normalizeUniversityProfile(examProfile);
    const safeTitle =
      cleanTopic ||
      (typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'University Course');
    const existingList = Array.isArray(existingQuestions)
      ? existingQuestions
          .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          .slice(-90)
      : [];

    const existingStems = new Set(
      existingList.map((q) =>
        q.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g, '').slice(0, 90)
      )
    );

    const promptLines = [
      cleanTopic
        ? `Generate a FRESH, randomized university-level MCQ exam set of ${targetCount} unique questions on the topic: "${cleanTopic}"${cleanText ? ' (anchored in the provided notes too).' : '.'}`
        : `Generate a FRESH batch of exactly ${targetCount} unique university-level MCQs for "${safeTitle}" (${subject || 'Course Material'}).`,
      buildStudyLanguageInstruction(language),
      buildExamProfileDirective(safeProfile, focusInstructions),
      buildDifficultyDirective(safeDifficulty),
      'CRITICAL ANTI-DUPLICATION & DEPTH RULES:',
      '- Explore distinct subtopics, cross-concept comparisons, edge cases, derivations, and analytical angles.',
      '- Do NOT repeat or lightly reword ANY existing questions listed below (even from other difficulty levels).',
      '- Include bloomLevel ("Knowledge"|"Comprehension"|"Application"|"Analysis") and sourceProof (a concise 6-18 word quote or core principle reference).',
      '- Keep each question, option, hint, and explanation crisp so the JSON payload finishes cleanly.',
      existingList.length > 0
        ? `\n--- DO NOT REPEAT THESE EXISTING QUESTIONS ---\n${existingList
            .map((q, i) => `${i + 1}. ${q.slice(0, 140)}`)
            .join('\n')}`
        : '',
      cleanText ? `\n--- SOURCE TEXT ---\n${cleanText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const runBatchRequest = async () => {
      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [...imageParts, { text: promptLines }],
          },
          config: {
            systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
            maxOutputTokens: 16384,
            thinkingConfig: {
              thinkingLevel:
                safeDifficulty === 'hard' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                mcqs: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: { type: Type.STRING },
                      options: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      correctIndex: { type: Type.INTEGER },
                      explanation: { type: Type.STRING },
                      difficulty: { type: Type.STRING },
                      topic: { type: Type.STRING },
                      questionType: { type: Type.STRING },
                      bloomLevel: { type: Type.STRING },
                      sourceProof: { type: Type.STRING },
                      hint: { type: Type.STRING },
                    },
                    required: [
                      'question',
                      'options',
                      'correctIndex',
                      'explanation',
                      'difficulty',
                      'topic',
                      'questionType',
                      'bloomLevel',
                      'sourceProof',
                      'hint',
                    ],
                  },
                },
              },
              required: ['mcqs'],
            },
          },
        })
      );

      return parseGeminiJson<{ mcqs?: RawStudyMcq[] }>(response.text);
    };

    let parsed: { mcqs?: RawStudyMcq[] };
    try {
      parsed = await runBatchRequest();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (!msg.includes('parse structured JSON') && !msg.includes('empty response')) {
        throw firstErr;
      }
      parsed = await runBatchRequest();
    }

    const mcqs = normalizeStudyMcqs(
      parsed.mcqs,
      subject || safeTitle,
      safeDifficulty,
      existingStems
    );

    res.json({ mcqs });
  } catch (err) {
    console.error('More MCQs batch error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/explain-mcq', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a few seconds before asking the AI Tutor.',
      });
      return;
    }

    const {
      question,
      options,
      correctIndex,
      chosenIndex,
      explanation,
      followUpPrompt,
      conversationHistory = [],
      studyContext,
      language = 'auto',
    } = req.body as {
      question?: string;
      options?: string[];
      correctIndex?: number;
      chosenIndex?: number;
      explanation?: string;
      followUpPrompt?: string;
      conversationHistory?: Array<{ role?: string; text?: string }>;
      studyContext?: string;
      language?: string;
    };

    if (!question || !Array.isArray(options) || options.length < 2) {
      res.status(400).json({ error: 'Question and options are required.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const correctOpt = options[correctIndex ?? 0] || options[0];
    const chosenOpt =
      typeof chosenIndex === 'number' && chosenIndex >= 0 && chosenIndex < options.length
        ? options[chosenIndex]
        : null;

    const historyLines = Array.isArray(conversationHistory)
      ? conversationHistory
          .slice(-8)
          .filter((m) => typeof m?.text === 'string' && m.text.trim().length > 0)
          .map(
            (m) =>
              `${m.role === 'student' ? 'Student' : 'Professor'}: ${String(m.text).slice(0, 500)}`
          )
      : [];

    const prompt = [
      buildStudyLanguageInstruction(language),
      `Question: ${question}`,
      'Options:',
      ...options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`),
      `Correct Answer: ${String.fromCharCode(65 + (correctIndex ?? 0))}. ${correctOpt}`,
      chosenOpt ? `Student selected: ${chosenOpt}` : '',
      explanation ? `Base explanation: ${explanation}` : '',
      studyContext ? `\nRelevant course notes:\n${studyContext.slice(0, 5000)}` : '',
      historyLines.length > 0
        ? `\nPrevious conversation:\n${historyLines.join('\n')}`
        : '',
      followUpPrompt?.trim()
        ? `\nStudent's new message: "${followUpPrompt.trim().slice(0, 500)}"\nRespond directly like a brilliant, warm university mentor, resolving any confusion step-by-step and ending with a 1-line check or memory hook.`
        : '\nProvide a crisp 3-part university-grade breakdown:\n1) Core Principle (why the right option holds, with clear intuition/logic)\n2) Why Trap Options Fail (expose the exact misconception in the chosen/closest distractor)\n3) Exam Memory Hook (1-line intuitive rule or Bengali/English trick).',
      'Keep it warm, human, sharp, and readable (~150-230 words).',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 1400,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        },
      })
    );

    const tutorReply = (response.text || '').trim();
    if (!tutorReply) {
      throw new Error('AI Tutor returned an empty response.');
    }

    res.json({ tutorReply });
  } catch (err) {
    console.error('Explain MCQ error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/ask-chapter', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a few seconds before asking the Professor Mentor.',
      });
      return;
    }

    const {
      question,
      title,
      subject,
      studyContext,
      conversationHistory = [],
      examProfile = 'lecture',
      language = 'auto',
    } = req.body as {
      question?: string;
      title?: string;
      subject?: string;
      studyContext?: string;
      conversationHistory?: Array<{ role?: string; text?: string }>;
      examProfile?: string;
      language?: string;
    };

    const cleanQ = typeof question === 'string' ? question.trim().slice(0, 900) : '';
    if (!cleanQ) {
      res.status(400).json({ error: 'Please enter a concept or question to ask the mentor.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const safeProfile = normalizeUniversityProfile(examProfile);
    const historyLines = Array.isArray(conversationHistory)
      ? conversationHistory
          .slice(-8)
          .filter((m) => typeof m?.text === 'string' && m.text.trim().length > 0)
          .map(
            (m) =>
              `${m.role === 'student' ? 'Student' : 'Mentor'}: ${String(m.text).slice(0, 650)}`
          )
      : [];

    const prompt = [
      buildStudyLanguageInstruction(language),
      buildExamProfileDirective(safeProfile),
      `Course / Chapter: ${title || 'Course Material'} (${subject || 'University Course'})`,
      studyContext ? `\nCourse Notes & Context:\n${studyContext.slice(0, 14000)}` : '',
      historyLines.length > 0
        ? `\nPrevious Mentor Conversation:\n${historyLines.join('\n')}`
        : '',
      `\nStudent's Question: "${cleanQ}"`,
      'Respond like an extraordinary 1-on-1 university professor & human mentor:',
      '- answer: Give a structured, deeply helpful response containing:\n  1. Direct Core Answer (clear & authoritative)\n  2. Intuitive Breakdown / Step-by-Step Logic (with a concrete university example, mini-derivation, or analogy)\n  3. Common Pitfall & Exam Tip (what professors look for in grading or viva).',
      '- followUpSuggestions: 3 short, smart clickable follow-up questions (max 10 words each) that push the student to the next insight.',
      'Write naturally without robotic filler (~180-320 words for answer).',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 4096,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              followUpSuggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['answer', 'followUpSuggestions'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      answer?: string;
      followUpSuggestions?: string[];
    }>(response.text);

    const answer = (parsed.answer || '').trim();
    if (!answer) {
      throw new Error('Professor Mentor returned an empty response.');
    }

    res.json({
      answer,
      followUpSuggestions: Array.isArray(parsed.followUpSuggestions)
        ? parsed.followUpSuggestions.slice(0, 3)
        : [],
    });
  } catch (err) {
    console.error('Ask chapter mentor error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/written-exam', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a moment before creating a written exam paper.',
      });
      return;
    }

    const {
      text,
      images,
      customTopic = '',
      title,
      subject,
      language = 'auto',
      difficulty = 'medium',
      examProfile = 'midterm',
      formatMix = 'mixed',
      questionCount = 5,
      existingQuestions = [],
    } = req.body as {
      text?: string;
      images?: Array<{ base64: string; mimeType?: string }>;
      customTopic?: string;
      title?: string;
      subject?: string;
      language?: string;
      difficulty?: 'mixed' | 'easy' | 'medium' | 'hard';
      examProfile?: string;
      formatMix?: 'mixed' | 'short' | 'analytical';
      questionCount?: number;
      existingQuestions?: string[];
    };

    const cleanText = typeof text === 'string' ? text.trim().slice(0, 32000) : '';
    const cleanTopic = typeof customTopic === 'string' ? customTopic.trim().slice(0, 240) : '';
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    if (Array.isArray(images)) {
      for (const item of images.slice(0, 5)) {
        if (!item?.base64) continue;
        const parsed = parseImagePayload(item.base64, item.mimeType);
        if (parsed) {
          imageParts.push({
            inlineData: { mimeType: parsed.mimeType, data: parsed.data },
          });
        }
      }
    }

    if (!cleanText && imageParts.length === 0 && !cleanTopic) {
      res.status(400).json({
        error: 'Provide course notes, page images, or a custom topic to generate a written exam.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const safeCount = Math.max(2, Math.min(12, Number(questionCount) || 5));
    const safeDiff: 'mixed' | 'easy' | 'medium' | 'hard' =
      difficulty === 'easy' ||
      difficulty === 'medium' ||
      difficulty === 'hard' ||
      difficulty === 'mixed'
        ? difficulty
        : 'medium';
    const safeProfile = normalizeUniversityProfile(examProfile);
    const safeTitle =
      cleanTopic ||
      (typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'University Course');

    const formatDirective =
      formatMix === 'short'
        ? 'QUESTION FORMAT: Focus on concise university Short Answer & Concept Check questions (3-5 marks each).'
        : formatMix === 'analytical'
        ? 'QUESTION FORMAT: Focus on deep Analytical, Derivation/Proof, and Problem-Solving university questions (6-10 marks each).'
        : 'QUESTION FORMAT: Mix concise Short Answer questions (3-5 marks) with deeper Analytical / Problem-Solving questions (6-10 marks).';

    const existingList = Array.isArray(existingQuestions)
      ? existingQuestions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(-30)
      : [];

    const prompt = [
      cleanTopic
        ? `Design an authentic university written ("subjective") question paper with ${safeCount} unique questions on: "${cleanTopic}"${cleanText ? ' (using the provided course notes too).' : '.'}`
        : `Design an authentic university written ("subjective") question paper with ${safeCount} unique questions for "${safeTitle}" (${subject || 'University Course'}).`,
      buildStudyLanguageInstruction(language),
      buildExamProfileDirective(safeProfile),
      buildDifficultyDirective(safeDiff),
      formatDirective,
      'For EACH written question, provide:',
      '- question: clear, formal university exam question prompt.',
      '- marks: integer mark allocation (e.g. 3, 4, 5, 8, or 10).',
      '- difficulty: "easy" | "medium" | "hard" matching the requested level.',
      '- topic: concise subtopic label.',
      '- format: "short" | "analytical" | "derivation" | "problem".',
      '- expectedPoints: 3-5 exact grading rubric checkpoints a professor checks for full credit.',
      '- modelAnswer: crisp, complete A+ reference answer.',
      '- hint: 1 short structural clue on how to approach the answer.',
      existingList.length > 0
        ? `\nAvoid repeating:\n${existingList.map((q, i) => `${i + 1}. ${q.slice(0, 120)}`).join('\n')}`
        : '',
      cleanText ? `\n--- COURSE NOTES ---\n${cleanText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 16384,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    marks: { type: Type.INTEGER },
                    difficulty: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    format: { type: Type.STRING },
                    expectedPoints: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    modelAnswer: { type: Type.STRING },
                    hint: { type: Type.STRING },
                  },
                  required: [
                    'question',
                    'marks',
                    'difficulty',
                    'topic',
                    'format',
                    'expectedPoints',
                    'modelAnswer',
                    'hint',
                  ],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      questions?: Array<{
        question?: string;
        marks?: number;
        difficulty?: string;
        topic?: string;
        format?: string;
        expectedPoints?: string[];
        modelAnswer?: string;
        hint?: string;
      }>;
    }>(response.text);

    const validFormats = new Set(['short', 'analytical', 'derivation', 'problem']);
    const questions = (parsed.questions || [])
      .filter((q) => q?.question && q.question.trim().length > 0)
      .slice(0, safeCount)
      .map((q, idx) => {
        const diff: 'easy' | 'medium' | 'hard' =
          safeDiff !== 'mixed'
            ? safeDiff
            : q.difficulty === 'easy' || q.difficulty === 'hard' || q.difficulty === 'medium'
            ? q.difficulty
            : 'medium';
        const fmt = validFormats.has((q.format || '').toLowerCase())
          ? (q.format!.toLowerCase() as 'short' | 'analytical' | 'derivation' | 'problem')
          : diff === 'easy'
          ? 'short'
          : 'analytical';
        const safeMarks = Math.max(2, Math.min(15, Math.round(Number(q.marks) || (fmt === 'short' ? 4 : 8))));
        return {
          id: `wq-${Date.now()}-${idx}`,
          question: q.question!.trim(),
          marks: safeMarks,
          difficulty: diff,
          topic: (q.topic || safeTitle).trim(),
          format: fmt,
          expectedPoints: Array.isArray(q.expectedPoints)
            ? q.expectedPoints.slice(0, 6).map((p) => String(p).trim())
            : [],
          modelAnswer: (q.modelAnswer || '').trim(),
          hint: (q.hint || '').trim(),
        };
      });

    const totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
    res.json({ title: safeTitle, totalMarks, questions });
  } catch (err) {
    console.error('Written exam generation error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/grade-written-exam', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a few seconds before grading the exam script.',
      });
      return;
    }

    const {
      title,
      subject,
      language = 'auto',
      studyContext = '',
      items = [],
    } = req.body as {
      title?: string;
      subject?: string;
      language?: string;
      studyContext?: string;
      items?: Array<{
        questionId: string;
        question: string;
        marks: number;
        format?: string;
        expectedPoints?: string[];
        modelAnswer?: string;
        studentAnswer?: string;
        answerImageBase64?: string;
      }>;
    };

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Exam questions and student answers are required for grading.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    const itemBlocks = items.slice(0, 12).map((item, idx) => {
      let imgTag = '';
      if (item.answerImageBase64) {
        const parsedImg = parseImagePayload(item.answerImageBase64);
        if (parsedImg) {
          imageParts.push({
            inlineData: { mimeType: parsedImg.mimeType, data: parsedImg.data },
          });
          imgTag = `\n[Student also attached handwritten khata Image #${imageParts.length} for Q${idx + 1} — read and evaluate the handwritten solution inside that image too.]`;
        }
      }
      const typed = (item.studentAnswer || '').trim();
      return [
        `=== QUESTION ${idx + 1} (id: "${item.questionId}", Max Marks: ${item.marks}, Format: ${item.format || 'short'}) ===`,
        `Prompt: ${item.question}`,
        item.expectedPoints?.length
          ? `Rubric Checkpoints: ${item.expectedPoints.join(' | ')}`
          : '',
        item.modelAnswer ? `Reference Model Answer: ${item.modelAnswer.slice(0, 800)}` : '',
        `Student's Typed Answer: ${typed || '(No typed answer submitted)'}${imgTag}`,
      ]
        .filter(Boolean)
        .join('\n');
    });

    const prompt = [
      `You are grading a university student's written exam script ("Khata") for "${title || 'Course Exam'}" (${subject || 'University'}).`,
      buildStudyLanguageInstruction(language),
      studyContext ? `\nCourse Reference Material:\n${studyContext.slice(0, 8000)}` : '',
      '\nEvaluate EVERY question fairly, strictly, and constructively (supporting 0.5-mark partial credit where valid reasoning is shown, and 0 marks if blank/completely off-topic):',
      '- questionId: exact question id string provided above.',
      '- marksAwarded: numeric score between 0 and Max Marks (increments of 0.5 allowed).',
      '- verdict: "Full Credit" | "Strong Answer" | "Partial Credit" | "Needs Improvement".',
      '- strengths: 1-3 specific things the student explained/solved correctly.',
      '- deductions: 1-3 specific missing points, conceptual errors, or reasons marks were deducted.',
      '- examinerRemark: 1-2 warm, precise professor sentences summarizing the grade.',
      '- modelAnswer: concise A+ ideal answer.',
      '- improvementTip: 1 concrete tip to score 100% next time.',
      '- Also provide overallVerdict: 2-3 sentences summarizing the whole script performance like a supportive university professor.',
      `\n${itemBlocks.join('\n\n')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 16384,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallVerdict: { type: Type.STRING },
              grades: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    questionId: { type: Type.STRING },
                    marksAwarded: { type: Type.NUMBER },
                    verdict: { type: Type.STRING },
                    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
                    deductions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    examinerRemark: { type: Type.STRING },
                    modelAnswer: { type: Type.STRING },
                    improvementTip: { type: Type.STRING },
                  },
                  required: [
                    'questionId',
                    'marksAwarded',
                    'verdict',
                    'strengths',
                    'deductions',
                    'examinerRemark',
                    'modelAnswer',
                    'improvementTip',
                  ],
                },
              },
            },
            required: ['overallVerdict', 'grades'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      overallVerdict?: string;
      grades?: Array<{
        questionId?: string;
        marksAwarded?: number;
        verdict?: string;
        strengths?: string[];
        deductions?: string[];
        examinerRemark?: string;
        modelAnswer?: string;
        improvementTip?: string;
      }>;
    }>(response.text);

    const validVerdicts = new Set([
      'Full Credit',
      'Strong Answer',
      'Partial Credit',
      'Needs Improvement',
    ]);

    const normalizedGrades = items.map((item, idx) => {
      const match =
        parsed.grades?.find((g) => g.questionId === item.questionId) ||
        parsed.grades?.[idx];
      const maxMarks = Math.max(1, Number(item.marks) || 5);
      const rawScore = Number(match?.marksAwarded ?? 0);
      const hasContent =
        (item.studentAnswer || '').trim().length > 0 || Boolean(item.answerImageBase64);
      const clampedScore = hasContent
        ? Math.max(0, Math.min(maxMarks, Math.round(rawScore * 2) / 2))
        : 0;
      const pct = clampedScore / maxMarks;
      const fallbackVerdict =
        pct >= 0.95
          ? 'Full Credit'
          : pct >= 0.72
          ? 'Strong Answer'
          : pct >= 0.35
          ? 'Partial Credit'
          : 'Needs Improvement';
      const verdict = (
        match?.verdict && validVerdicts.has(match.verdict)
          ? match.verdict
          : fallbackVerdict
      ) as 'Full Credit' | 'Strong Answer' | 'Partial Credit' | 'Needs Improvement';

      return {
        questionId: item.questionId,
        marksAwarded: clampedScore,
        maxMarks,
        verdict,
        strengths: Array.isArray(match?.strengths) ? match!.strengths : [],
        deductions: Array.isArray(match?.deductions)
          ? match!.deductions
          : !hasContent
          ? ['Question was left unattempted.']
          : [],
        examinerRemark:
          (match?.examinerRemark || '').trim() ||
          (hasContent
            ? 'Evaluated against key conceptual checkpoints.'
            : 'No answer submitted for this question.'),
        modelAnswer: (match?.modelAnswer || item.modelAnswer || '').trim(),
        improvementTip:
          (match?.improvementTip || '').trim() ||
          'State core definitions clearly and support with one concrete example.',
      };
    });

    const totalAwarded =
      Math.round(normalizedGrades.reduce((s, g) => s + g.marksAwarded, 0) * 2) / 2;
    const totalMax = normalizedGrades.reduce((s, g) => s + g.maxMarks, 0);
    const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
    const letterGrade =
      percentage >= 80
        ? 'A+'
        : percentage >= 75
        ? 'A'
        : percentage >= 70
        ? 'A-'
        : percentage >= 65
        ? 'B+'
        : percentage >= 60
        ? 'B'
        : percentage >= 55
        ? 'B-'
        : percentage >= 50
        ? 'C+'
        : percentage >= 45
        ? 'C'
        : percentage >= 40
        ? 'D'
        : 'F';

    res.json({
      totalAwarded,
      totalMax,
      percentage,
      letterGrade,
      overallVerdict:
        (parsed.overallVerdict || '').trim() ||
        `Evaluated ${normalizedGrades.length} written response(s): ${totalAwarded}/${totalMax} (${percentage}%).`,
      grades: normalizedGrades,
      gradedAt: Date.now(),
    });
  } catch (err) {
    console.error('Grade written exam error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/viva-questions', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a few seconds before starting another Viva session.',
      });
      return;
    }

    const {
      text,
      images,
      customTopic = '',
      title,
      subject,
      language = 'auto',
      difficulty = 'medium',
      vivaType = 'theory',
      questionCount = 5,
      existingQuestions = [],
    } = req.body as {
      text?: string;
      images?: Array<{ base64: string; mimeType?: string }>;
      customTopic?: string;
      title?: string;
      subject?: string;
      language?: string;
      difficulty?: 'mixed' | 'easy' | 'medium' | 'hard';
      vivaType?: 'theory' | 'lab_practical' | 'rapid_fire';
      questionCount?: number;
      existingQuestions?: string[];
    };

    const cleanText = typeof text === 'string' ? text.trim().slice(0, 32000) : '';
    const cleanTopic = typeof customTopic === 'string' ? customTopic.trim().slice(0, 240) : '';
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    if (Array.isArray(images)) {
      for (const item of images.slice(0, 4)) {
        if (!item?.base64) continue;
        const parsed = parseImagePayload(item.base64, item.mimeType);
        if (parsed) {
          imageParts.push({
            inlineData: { mimeType: parsed.mimeType, data: parsed.data },
          });
        }
      }
    }

    if (!cleanText && imageParts.length === 0 && !cleanTopic) {
      res.status(400).json({
        error: 'Select a course topic, upload notes, or enter a topic to generate Viva questions.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const safeCount = Math.max(2, Math.min(10, Number(questionCount) || 5));
    const safeDiff: 'mixed' | 'easy' | 'medium' | 'hard' =
      difficulty === 'easy' ||
      difficulty === 'medium' ||
      difficulty === 'hard' ||
      difficulty === 'mixed'
        ? difficulty
        : 'medium';
    const safeVivaType: 'theory' | 'lab_practical' | 'rapid_fire' =
      vivaType === 'lab_practical' || vivaType === 'rapid_fire' ? vivaType : 'theory';
    const safeTitle =
      cleanTopic ||
      (typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'University Course');

    const vivaModeDirective =
      safeVivaType === 'lab_practical'
        ? 'VIVA STYLE — LAB & PRACTICAL DEFENSE: Ask practical "How would you implement/debug/verify X?", tracing code/circuit steps, complexity or hardware trade-offs, and failure edge cases (3-5 marks each).'
        : safeVivaType === 'rapid_fire'
        ? 'VIVA STYLE — RAPID-FIRE BOARD: Ask crisp, sharp 1-2 sentence conceptual precision questions testing instant recall and subtle distinctions (2-3 marks each).'
        : 'VIVA STYLE — COURSE THEORY ORAL VIVA: Ask authentic university viva board questions probing deep understanding ("Why does X happen?", "What is the exact difference between A and B?", "When does this fail?") worth 3-5 marks each.';

    const existingList = Array.isArray(existingQuestions)
      ? existingQuestions
          .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          .slice(-25)
      : [];

    const prompt = [
      cleanTopic
        ? `Act as an external University Viva Board Examiner conducting an oral defense of ${safeCount} distinct questions on: "${cleanTopic}"${cleanText ? ' (grounded in the course material provided).' : '.'}`
        : `Act as an external University Viva Board Examiner conducting an oral defense of ${safeCount} distinct questions for "${safeTitle}" (${subject || '1st Year 2nd Semester'}).`,
      buildStudyLanguageInstruction(language),
      buildDifficultyDirective(safeDiff),
      vivaModeDirective,
      'For EACH viva question, provide:',
      '- question: natural spoken-style examiner prompt.',
      '- marks: integer mark allocation (2, 3, 4, or 5).',
      '- difficulty: "easy" | "medium" | "hard".',
      '- topic: short subtopic tag.',
      '- keyPointsToMention: 2-4 exact concepts/keywords the examiner listens for.',
      '- idealVivaAnswer: crisp 3-5 sentence A+ spoken viva answer.',
      '- followUpTrap: one sharp counter-question the examiner asks right after.',
      '- hint: 1-sentence cue to help a nervous student start speaking.',
      existingList.length > 0
        ? `\nAvoid repeating:\n${existingList.map((q, i) => `${i + 1}. ${q.slice(0, 120)}`).join('\n')}`
        : '',
      cleanText ? `\n--- COURSE MATERIAL ---\n${cleanText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 12288,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    marks: { type: Type.INTEGER },
                    difficulty: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    keyPointsToMention: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    idealVivaAnswer: { type: Type.STRING },
                    followUpTrap: { type: Type.STRING },
                    hint: { type: Type.STRING },
                  },
                  required: [
                    'question',
                    'marks',
                    'difficulty',
                    'topic',
                    'keyPointsToMention',
                    'idealVivaAnswer',
                    'followUpTrap',
                    'hint',
                  ],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      questions?: Array<{
        question?: string;
        marks?: number;
        difficulty?: string;
        topic?: string;
        keyPointsToMention?: string[];
        idealVivaAnswer?: string;
        followUpTrap?: string;
        hint?: string;
      }>;
    }>(response.text);

    const questions = (parsed.questions || [])
      .filter((q) => q?.question && q.question.trim().length > 0)
      .slice(0, safeCount)
      .map((q, idx) => {
        const diff: 'easy' | 'medium' | 'hard' =
          safeDiff !== 'mixed'
            ? safeDiff
            : q.difficulty === 'easy' || q.difficulty === 'hard' || q.difficulty === 'medium'
            ? q.difficulty
            : 'medium';
        const safeMarks = Math.max(
          2,
          Math.min(10, Math.round(Number(q.marks) || (safeVivaType === 'rapid_fire' ? 2 : 4)))
        );
        return {
          id: `viva-${Date.now()}-${idx}`,
          question: q.question!.trim(),
          marks: safeMarks,
          difficulty: diff,
          topic: (q.topic || safeTitle).trim(),
          vivaType: safeVivaType,
          keyPointsToMention: Array.isArray(q.keyPointsToMention)
            ? q.keyPointsToMention.slice(0, 5).map((p) => String(p).trim())
            : [],
          idealVivaAnswer: (q.idealVivaAnswer || '').trim(),
          followUpTrap: (q.followUpTrap || '').trim(),
          hint: (q.hint || '').trim(),
        };
      });

    const totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
    res.json({ title: safeTitle, totalMarks, questions });
  } catch (err) {
    console.error('Viva question generation error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/grade-viva', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a few seconds before grading the Viva sheet.',
      });
      return;
    }

    const {
      title,
      subject,
      language = 'auto',
      studyContext = '',
      items = [],
    } = req.body as {
      title?: string;
      subject?: string;
      language?: string;
      studyContext?: string;
      items?: Array<{
        questionId: string;
        question: string;
        marks: number;
        keyPointsToMention?: string[];
        idealVivaAnswer?: string;
        studentAnswer?: string;
        answerImageBase64?: string;
      }>;
    };

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Viva questions and student responses are required for grading.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    const itemBlocks = items.slice(0, 10).map((item, idx) => {
      let imgTag = '';
      if (item.answerImageBase64) {
        const parsedImg = parseImagePayload(item.answerImageBase64);
        if (parsedImg) {
          imageParts.push({
            inlineData: { mimeType: parsedImg.mimeType, data: parsedImg.data },
          });
          imgTag = `\n[Student also drew/wrote Viva Note Image #${imageParts.length} for V${idx + 1} — read and evaluate that diagram/proof too.]`;
        }
      }
      const typed = (item.studentAnswer || '').trim();
      return [
        `=== VIVA Q${idx + 1} (id: "${item.questionId}", Max Marks: ${item.marks}) ===`,
        `Examiner Asked: ${item.question}`,
        item.keyPointsToMention?.length
          ? `Expected Key Points: ${item.keyPointsToMention.join(' | ')}`
          : '',
        item.idealVivaAnswer ? `Ideal Viva Model: ${item.idealVivaAnswer.slice(0, 700)}` : '',
        `Student's Viva Answer: ${typed || '(No typed/spoken answer submitted)'}${imgTag}`,
      ]
        .filter(Boolean)
        .join('\n');
    });

    const prompt = [
      `You are evaluating a university student's Oral/Written Viva Board examination for "${title || 'Course Viva'}" (${subject || '1st Year 2nd Semester'}).`,
      buildStudyLanguageInstruction(language),
      studyContext ? `\nCourse Reference Material:\n${studyContext.slice(0, 8000)}` : '',
      '\nEvaluate EVERY Viva response carefully like a real university Viva Board ("Viva Khata Grading"), rewarding conceptual clarity, technical accuracy, and directness (0.5 increments allowed; 0 if blank/irrelevant):',
      '- questionId: exact question id string.',
      '- marksAwarded: number between 0 and Max Marks.',
      '- verdict: "Distinction" | "Confident" | "Partial" | "Weak".',
      '- clarityScore: integer 1-10 (how direct and structured the answer was).',
      '- depthScore: integer 1-10 (conceptual depth and precision).',
      '- whatWorked: 1-3 specific strengths in the student response.',
      '- missingPoints: 1-3 key concepts or nuances the student missed.',
      '- examinerFeedback: 1-2 crisp viva board examiner remarks.',
      '- idealVivaAnswer: crisp 3-5 sentence A+ spoken viva model answer.',
      '- nextCounterQuestion: 1 realistic follow-up counter-question the examiner would ask next.',
      '- overallBoardRemark: 2-3 sentences summarizing the overall Viva Board performance.',
      `\n${itemBlocks.join('\n\n')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          systemInstruction: HUMAN_EDUCATOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 14336,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallBoardRemark: { type: Type.STRING },
              grades: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    questionId: { type: Type.STRING },
                    marksAwarded: { type: Type.NUMBER },
                    verdict: { type: Type.STRING },
                    clarityScore: { type: Type.INTEGER },
                    depthScore: { type: Type.INTEGER },
                    whatWorked: { type: Type.ARRAY, items: { type: Type.STRING } },
                    missingPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                    examinerFeedback: { type: Type.STRING },
                    idealVivaAnswer: { type: Type.STRING },
                    nextCounterQuestion: { type: Type.STRING },
                  },
                  required: [
                    'questionId',
                    'marksAwarded',
                    'verdict',
                    'clarityScore',
                    'depthScore',
                    'whatWorked',
                    'missingPoints',
                    'examinerFeedback',
                    'idealVivaAnswer',
                    'nextCounterQuestion',
                  ],
                },
              },
            },
            required: ['overallBoardRemark', 'grades'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      overallBoardRemark?: string;
      grades?: Array<{
        questionId?: string;
        marksAwarded?: number;
        verdict?: string;
        clarityScore?: number;
        depthScore?: number;
        whatWorked?: string[];
        missingPoints?: string[];
        examinerFeedback?: string;
        idealVivaAnswer?: string;
        nextCounterQuestion?: string;
      }>;
    }>(response.text);

    const validVerdicts = new Set(['Distinction', 'Confident', 'Partial', 'Weak']);
    const normalizedGrades = items.map((item, idx) => {
      const match =
        parsed.grades?.find((g) => g.questionId === item.questionId) ||
        parsed.grades?.[idx];
      const maxMarks = Math.max(1, Number(item.marks) || 4);
      const rawScore = Number(match?.marksAwarded ?? 0);
      const hasContent =
        (item.studentAnswer || '').trim().length > 0 || Boolean(item.answerImageBase64);
      const clampedScore = hasContent
        ? Math.max(0, Math.min(maxMarks, Math.round(rawScore * 2) / 2))
        : 0;
      const pct = clampedScore / maxMarks;
      const fallbackVerdict =
        pct >= 0.88
          ? 'Distinction'
          : pct >= 0.68
          ? 'Confident'
          : pct >= 0.38
          ? 'Partial'
          : 'Weak';
      const verdict = (
        match?.verdict && validVerdicts.has(match.verdict)
          ? match.verdict
          : fallbackVerdict
      ) as 'Distinction' | 'Confident' | 'Partial' | 'Weak';

      return {
        questionId: item.questionId,
        marksAwarded: clampedScore,
        maxMarks,
        verdict,
        clarityScore: hasContent
          ? Math.max(1, Math.min(10, Math.round(Number(match?.clarityScore) || Math.round(pct * 9 + 1))))
          : 1,
        depthScore: hasContent
          ? Math.max(1, Math.min(10, Math.round(Number(match?.depthScore) || Math.round(pct * 8 + 1))))
          : 1,
        whatWorked: Array.isArray(match?.whatWorked) ? match!.whatWorked : [],
        missingPoints: Array.isArray(match?.missingPoints)
          ? match!.missingPoints
          : !hasContent
          ? ['Question was skipped during Viva.']
          : [],
        examinerFeedback:
          (match?.examinerFeedback || '').trim() ||
          (hasContent
            ? 'Evaluated for viva clarity and conceptual accuracy.'
            : 'No answer provided.'),
        idealVivaAnswer: (match?.idealVivaAnswer || item.idealVivaAnswer || '').trim(),
        nextCounterQuestion:
          (match?.nextCounterQuestion || '').trim() ||
          'Can you give one practical boundary case where this behavior changes?',
      };
    });

    const totalAwarded =
      Math.round(normalizedGrades.reduce((s, g) => s + g.marksAwarded, 0) * 2) / 2;
    const totalMax = normalizedGrades.reduce((s, g) => s + g.maxMarks, 0);
    const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
    const letterGrade =
      percentage >= 80
        ? 'A+'
        : percentage >= 75
        ? 'A'
        : percentage >= 70
        ? 'A-'
        : percentage >= 65
        ? 'B+'
        : percentage >= 60
        ? 'B'
        : percentage >= 55
        ? 'B-'
        : percentage >= 50
        ? 'C+'
        : percentage >= 45
        ? 'C'
        : percentage >= 40
        ? 'D'
        : 'F';

    res.json({
      totalAwarded,
      totalMax,
      percentage,
      letterGrade,
      overallBoardRemark:
        (parsed.overallBoardRemark || '').trim() ||
        `Evaluated ${normalizedGrades.length} Viva response(s): ${totalAwarded}/${totalMax} (${percentage}%).`,
      grades: normalizedGrades,
      gradedAt: Date.now(),
    });
  } catch (err) {
    console.error('Grade viva error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

app.post('/api/study-pack/cheat-sheet', async (req, res) => {
  try {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a moment before creating a cheat sheet.',
      });
      return;
    }

    const {
      text,
      images,
      title,
      subject,
      language = 'auto',
    } = req.body as {
      text?: string;
      images?: Array<{ base64: string; mimeType?: string }>;
      title?: string;
      subject?: string;
      language?: string;
    };

    const cleanText = typeof text === 'string' ? text.trim().slice(0, 32000) : '';
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    if (Array.isArray(images)) {
      for (const item of images.slice(0, 5)) {
        if (!item?.base64) continue;
        const parsed = parseImagePayload(item.base64, item.mimeType);
        if (parsed) {
          imageParts.push({
            inlineData: { mimeType: parsed.mimeType, data: parsed.data },
          });
        }
      }
    }

    if (!cleanText && imageParts.length === 0) {
      res.status(400).json({ error: 'Study text or images are required to build a cheat sheet.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(501).json({
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured in AI Studio Settings > Secrets.',
      });
      return;
    }

    const safeTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Study Material';
    const prompt = [
      `Create a high-yield 1-Page Exam Cheat Sheet for "${safeTitle}" (${subject || 'Study'}).`,
      buildStudyLanguageInstruction(language),
      'Include:',
      '1. mnemonics: 3-5 catchy, memorable mnemonics / acronyms / Bengali+English rhymes (ছন্দ) that help memorize tough facts, lists, or sequences from this material.',
      '2. comparisonTable: If the material compares 2 or more concepts/classes/types/processes, extract a clean side-by-side comparison table (columns + 4-7 concise rows). Otherwise summarize the core properties across subtopics.',
      '3. commonTraps: 4-5 common exam mistakes or confusions examiners use to trick students on this topic.',
      cleanText ? `\n--- SOURCE NOTES ---\n${cleanText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [...imageParts, { text: prompt }] },
        config: {
          maxOutputTokens: 8192,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              mnemonics: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    trick: { type: Type.STRING },
                    meaning: { type: Type.STRING },
                  },
                  required: ['title', 'trick', 'meaning'],
                },
              },
              comparisonTable: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  columns: { type: Type.ARRAY, items: { type: Type.STRING } },
                  rows: {
                    type: Type.ARRAY,
                    items: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
                required: ['title', 'columns', 'rows'],
              },
              commonTraps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['mnemonics', 'commonTraps'],
          },
        },
      })
    );

    const parsed = parseGeminiJson<{
      mnemonics?: Array<{ title: string; trick: string; meaning: string }>;
      comparisonTable?: { title: string; columns: string[]; rows: string[][] };
      commonTraps?: string[];
    }>(response.text);

    res.json({
      mnemonics: Array.isArray(parsed.mnemonics) ? parsed.mnemonics : [],
      comparisonTable:
        parsed.comparisonTable &&
        Array.isArray(parsed.comparisonTable.columns) &&
        parsed.comparisonTable.columns.length > 0 &&
        Array.isArray(parsed.comparisonTable.rows) &&
        parsed.comparisonTable.rows.length > 0
          ? parsed.comparisonTable
          : undefined,
      commonTraps: Array.isArray(parsed.commonTraps) ? parsed.commonTraps : [],
      generatedAt: Date.now(),
    });
  } catch (err) {
    console.error('Cheat sheet error:', err);
    const { status, code, message } = classifyGeminiHttpError(err);
    res.status(status).json({ error: message, code });
  }
});

// Guarantee all unmatched or errored /api/* requests return JSON (never HTML)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
});

app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const rawStatus =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: number }).status) || 400
        : 400;
    const safeStatus = rawStatus === 403 || rawStatus >= 502 ? 500 : rawStatus;
    const message =
      err instanceof Error ? err.message : 'Invalid API request payload.';
    res.status(safeStatus).json({ error: message, code: 'BAD_REQUEST' });
  }
);

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ScanDesk server listening on http://localhost:${PORT}`);
  });
}

startServer();
