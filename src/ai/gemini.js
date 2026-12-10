// Gemini (Google AI Studio) – translation, explanation and follow-up questions.
import { GoogleGenAI } from '@google/genai';
import {
  SYSTEM, FOLLOWUP_SYSTEM, TRANSLATE_SYSTEM, ACRONYM_SYSTEM, jsonSchema, AnswerSchema, translateSchema, TranslateSchema, acronymSchema, AcronymSchema,
  PHOTO_SYSTEM, photoSchema, PhotoSchema, TRANSCRIBE_SYSTEM,
} from './explain.js';

export const geminiAvailable = () => Boolean(process.env.GEMINI_API_KEY);

/**
 * Models to try, in order. On the free tier a model is often "experiencing high demand"
 * (503) or out of quota (429), so the next one is tried instead of waiting.
 * GEMINI_MODELS overrides the list (comma-separated); GEMINI_MODEL puts one model first.
 */
export function modelChain() {
  const list = (process.env.GEMINI_MODELS || 'gemini-flash-latest,gemini-flash-lite-latest,gemini-2.5-flash,gemini-2.5-flash-lite')
    .split(',').map((m) => m.trim()).filter(Boolean);
  const first = process.env.GEMINI_MODEL;
  return first ? [first, ...list.filter((m) => m !== first)] : list;
}

let client;
const getClient = () => (client ??= new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  // one attempt of at most 40 s per model – the fallback below replaces the SDK's long retries
  httpOptions: { timeout: 40000, retryOptions: { attempts: 1 } },
}));

const RETRYABLE = new Set([404, 429, 500, 503, 504]);
const MISSING_FOR = 6 * 3600e3; // a model Google answered 404 for is skipped for a while
const missing = new Map(); // model → until when it is skipped
let discovered = []; // models the key can use (models.list), newest first – a fallback when the whole chain is gone
const isTimeout = (err) => err?.name === 'AbortError' || /timeout|timed out|aborted/i.test(err?.message || '');
/** How useful an error is to the user: a busy / out-of-quota model says "try again", a missing one does not. */
const weight = (err) => (Number(err?.status) === 404 ? 0 : isTimeout(err) ? 2 : Number(err?.status) === 429 ? 3 : 1);

/**
 * Runs `call(model)` on each model in turn until one answers. Models that answered 404 ("not found" – retired or
 * renamed by Google) are skipped for a few hours; if every model of the chain is gone, the models the key can use
 * (found on start-up) are tried. When all fail, the error reported is a busy / quota one rather than a 404,
 * so the app can say "busy, trying again" instead of "model not found".
 */
export async function withFallback(call, models = modelChain()) {
  const now = Date.now();
  let list = models.filter((m) => !(missing.get(m) > now));
  if (!list.length) list = discovered.filter((m) => !models.includes(m)).slice(0, 3);
  if (!list.length) list = models;
  let best;
  for (const model of list) {
    try {
      return await call(model);
    } catch (err) {
      const status = Number(err?.status);
      if (!RETRYABLE.has(status) && !isTimeout(err)) throw err;
      if (status === 404) missing.set(model, Date.now() + MISSING_FOR);
      if (!best || weight(err) >= weight(best)) best = err;
      console.warn(`gemini: ${model} unavailable (${status || 'timeout'}), trying the next model`);
    }
  }
  throw best;
}
/** For tests. */
export const resetModelState = () => { missing.clear(); discovered = []; };

/**
 * Asks Google which models the key can use (on start-up and twice a day): the chain's models that are not there
 * are skipped at once instead of failing a user's request first, and the newest Flash models become a fallback.
 */
export async function discoverModels(list = () => getClient().models.list({ config: { pageSize: 200 } })) {
  if (!geminiAvailable()) return null;
  try {
    const names = [];
    for await (const m of await list()) {
      const name = String(m?.name || '').replace(/^models\//, '');
      if (name && /gemini/.test(name) && (!m.supportedActions || m.supportedActions.includes('generateContent'))) names.push(name);
    }
    if (!names.length) return null;
    const until = Date.now() + MISSING_FOR;
    const chain = modelChain();
    // an alias (…-latest) may not be listed: only models with a version number are judged by the list
    for (const m of chain) if (!/latest$/.test(m) && !names.includes(m)) { missing.set(m, until); console.warn(`gemini: ${m} is not offered to this key – skipped`); }
    discovered = names.filter((n) => /flash/.test(n) && !/(tts|image|audio|live|embed|preview|exp)/.test(n))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    return names;
  } catch (err) {
    console.warn('gemini: could not list models', err?.status || err?.message);
    return null;
  }
}

// Gemini's schema dialect has no additionalProperties
const geminiSchema = (s) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'additionalProperties' ? undefined : v)));
const schema = geminiSchema(jsonSchema);

export async function explainWithGemini({ letter, igeret, replyLanguage, title }) {
  if (!geminiAvailable()) throw new Error('AI_NOT_CONFIGURED');
  const langLine = replyLanguage ? `שפת המענה: ${replyLanguage}.` : 'שפת המענה: השפה שבה נכתב המכתב.';
  const response = await withFallback((model) => getClient().models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text: `${title}:\n"""\n${igeret}\n"""\n\n${langLine}\n\nהמכתב שנכתב לרבי:\n"""\n${letter}\n"""` }] }],
    config: { systemInstruction: SYSTEM, responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0.4 },
  }));
  const text = response.text;
  if (!text) throw new Error(response.promptFeedback?.blockReason ? 'AI_REFUSED' : 'AI_EMPTY');
  return AnswerSchema.parse(JSON.parse(text));
}

export async function followUpWithGemini({ context, history, question }) {
  if (!geminiAvailable()) throw new Error('AI_NOT_CONFIGURED');
  const contents = [
    { role: 'user', parts: [{ text: context }] },
    { role: 'model', parts: [{ text: 'הבנתי. אשמח לענות על שאלות על הניתוח.' }] },
  ];
  for (const h of history) contents.push({ role: 'user', parts: [{ text: h.q }] }, { role: 'model', parts: [{ text: h.a }] });
  contents.push({ role: 'user', parts: [{ text: question }] });
  const response = await withFallback((model) => getClient().models.generateContent({
    model, contents, config: { systemInstruction: FOLLOWUP_SYSTEM, temperature: 0.5 },
  }));
  if (!response.text) throw new Error(response.promptFeedback?.blockReason ? 'AI_REFUSED' : 'AI_EMPTY');
  return response.text.trim();
}

/** A JSON answer from the first model that is available. */
export async function generateJson({ system, text, schema: responseSchema, temperature = 0.2 }) {
  if (!geminiAvailable()) throw new Error('AI_NOT_CONFIGURED');
  const response = await withFallback((model) => getClient().models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text }] }],
    config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: geminiSchema(responseSchema), temperature },
  }));
  if (!response.text) throw new Error(response.promptFeedback?.blockReason ? 'AI_REFUSED' : 'AI_EMPTY');
  return JSON.parse(response.text);
}

/** Translates `items` (strings) to `language` (ISO 639-1), keeping their order. */
export async function translateWithGemini({ language, items, system = TRANSLATE_SYSTEM }) {
  const out = await generateJson({ system, text: `שפת היעד: ${language}\n\n${JSON.stringify({ items })}`, schema: translateSchema });
  return TranslateSchema.parse(out).items;
}

/** Expands abbreviations as used on the page. */
export async function acronymsWithGemini({ context, words }) {
  const out = await generateJson({
    system: ACRONYM_SYSTEM, schema: acronymSchema,
    text: `הקטע:\n"""\n${context}\n"""\n\nראשי התיבות לפענוח: ${JSON.stringify(words)}`,
  });
  return AcronymSchema.parse(out).items;
}

/** The numbers on a photographed Igrot Kodesh page (volume, page, letter numbers) – not its text. */
export async function readPhotoWithGemini({ data, mimeType }) {
  if (!geminiAvailable()) throw new Error('AI_NOT_CONFIGURED');
  const response = await withFallback((model) => getClient().models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ inlineData: { data, mimeType } }, { text: 'מה המספרים בעמוד?' }] }],
    config: { systemInstruction: PHOTO_SYSTEM, responseMimeType: 'application/json', responseJsonSchema: geminiSchema(photoSchema), temperature: 0 },
  }));
  if (!response.text) throw new Error(response.promptFeedback?.blockReason ? 'AI_REFUSED' : 'AI_EMPTY');
  return PhotoSchema.parse(JSON.parse(response.text));
}

/** Speech to text: a letter dictated by voice. */
export async function transcribeWithGemini({ data, mimeType }) {
  if (!geminiAvailable()) throw new Error('AI_NOT_CONFIGURED');
  const response = await withFallback((model) => getClient().models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ inlineData: { data, mimeType } }, { text: 'תמלל.' }] }],
    config: { systemInstruction: TRANSCRIBE_SYSTEM, temperature: 0 },
  }));
  if (response.promptFeedback?.blockReason) throw new Error('AI_REFUSED');
  return (response.text || '').trim();
}
