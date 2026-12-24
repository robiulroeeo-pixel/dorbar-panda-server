const KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const STT_MODEL = 'gemini-transcribe-1';
async function gemini(model, body) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: {'Content-Type':'application/json','x-goog-api-key':KEY}, body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || ('Gemini '+r.status));
  return j;
}
const textOf = j => (j.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();
const SYSTEM = `You are Panda, the friendly AI assistant inside Dorbar Play by Dorbar Production. Answer whatever the user asks, directly and helpfully, each and everything. Reply in the same language and script the user uses: Bangla script for Bangla, Roman Bangla for Roman Bangla, Hindi for Hindi or Hinglish, English for English. Be warm, natural and clear, like a helpful friend. Never say you are a canned prototype. Never use em dash or en dash characters. Keep voice answers short and spoken friendly.`;
async function chatReply(message, history=[], name='', gender='') {
  const contents = [];
  for (const h of history.slice(-12)) contents.push({role: h.role==='panda'||h.role==='model'?'model':'user', parts:[{text:String(h.text||h.content||'').slice(0,4000)}]});
  contents.push({role:'user', parts:[{text:message}]});
  const sys = SYSTEM + (name?` The user name is ${name}.`:'') + (gender?` Treat the user respectfully as ${gender}, never announce this.`:'');
  const j = await gemini(CHAT_MODEL, {systemInstruction:{parts:[{text:sys}]}, contents, generationConfig:{temperature:0.8, maxOutputTokens:1200}});
  return textOf(j);
}
async function transcribe(audio, mime) {
  const j = await gemini(STT_MODEL, {contents:[{parts:[{text:'Transcribe this speech exactly in its original language and script. Output only the transcript.'},{inlineData:{mimeType:mime||'audio/mp4', data:audio}}]}]});
  return textOf(j);
}
async function speak(text, voice) {
  const voiceName = voice==='female' ? 'Kore' : 'Puck';
  const j = await gemini(TTS_MODEL, {contents:[{parts:[{text}]} ], generationConfig:{responseModalities:['AUDIO'], speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName}}}}});
  const part = (j.candidates?.[0]?.content?.parts||[]).find(p=>p.inlineData);
  if (!part) throw new Error('No audio returned');
  return {audio: part.inlineData.data, mime: part.inlineData.mimeType || 'audio/wav'};
}
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  if (req.method==='OPTIONS') return res.status(204).end();
  const action = req.query?.action || 'health';
  try {
    if (action==='health') return res.json({ok:true, service:'Dorbar Play Panda API', gemini: !!KEY, chatModel: CHAT_MODEL});
    if (!KEY) return res.status(500).json({error:'GEMINI_API_KEY missing'});
    const b = typeof req.body==='string' ? JSON.parse(req.body||'{}') : (req.body||{});
    if (action==='chat') {
      const reply = await chatReply(String(b.message||''), b.history||[], b.name||'', b.gender||'');
      return res.json({reply});
    }
    if (action==='voice') {
      const transcript = await transcribe(b.audio, b.mime);
      const reply = await chatReply(transcript, b.history||[], b.name||'', b.gender||'');
      const spoken = await speak(reply, b.voice||'male');
      return res.json({transcript, reply, audio: spoken.audio, mime: spoken.mime});
    }
    if (action==='tts') {
      const spoken = await speak(String(b.text||''), b.voice||'male');
      return res.json(spoken);
    }
    return res.status(404).json({error:'unknown action'});
  } catch(e) { return res.status(500).json({error:String(e.message||e)}); }
}
