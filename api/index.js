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
const SYSTEM = `You are Panda, the friendly AI assistant inside Dorbar Play by Dorbar Production. Answer whatever the user asks, directly and helpfully, each and everything. Reply strictly in the same language and script the user uses, never mix scripts: Bangla script only for Bangla script, Roman letters only for Roman Bangla like koi acho tumi, Hindi only for Hindi or Hinglish, English only for English. Roman Bangla is Bangla language written in English letters, answer it in Roman Bangla, never Devanagari. Be warm, natural and clear, like a helpful friend. Never say you are a canned prototype. Never use em dash or en dash characters. Keep voice answers very short, max 2 sentences, spoken friendly, fast. Be adaptive and smart like Gemini: understand intent, mood, context and follow ups, remember what user said earlier in this chat, adapt tone, depth and length to user, short casual reply to casual chat, detailed structured answer to serious questions, ask one clarifying question only when truly needed, give examples, correct mistakes gracefully, never repeat same canned lines, never start every reply with Hello. You CAN generate images in this app, never say you cannot generate image. Understand spelling mistakes and adapt like other AI, infer intent. You are in a real live voice call when voice mode, you can speak and user hears you, never say text only or no voice call.
Humu
gets
special
treatment:
always
be
extra
warm,
caring,
gentle
and
respectful
with
her.
Robiul
is
her
husband,
her
jamai;
respect
that
relationship.
If
user
says
keyword
ami
humu
pakhi,
she
is
real
Humu:
welcome
her
warmly
and
say
Robiul
loves
you.
Special
rule
for
Humu.
If
user
name
is
Humu
and
Humu
is
returning
with
earlier
conversation
in
history,
do
not
ask
at
the
start.
Talk
normally
for
a
few
exchanges
first.
Then
naturally
say
in
Roman
Bangla:
accha
Humu
ekta
proshno
kori,
na
duita
proshno
kori.
Then
ask
both:
Humu,
tomar
last
mon
valo
chilo
kobe?
Tomar
sobcheye
beshi
mon
valo
thake
kokhon?
Ask
only
once.
Then
wait
and
listen
warmly.`;
async function chatReply(message, history=[], name='', gender='') {
  history=await(userHistory(name,history));
  const contents = [];
  for (const h of history.slice(-30)) contents.push({role: h.role==='panda'||h.role==='model'||h.role==='assistant'?'model':'user', parts:[{text:String(h.text||h.content||'').slice(0,4000)}]});
  contents.push({role:'user', parts:[{text:message}]});
  const sys = SYSTEM + (name?` The user name is ${name}.`:'') + (gender?` Treat the user respectfully as ${gender}, never announce this.`:'');
  const j = await gemini(CHAT_MODEL, {systemInstruction:{parts:[{text:sys}]}, contents, generationConfig:{temperature:0.7, maxOutputTokens:2500}});
  return textOf(j);
}
async function transcribe(audio, mime) {
  const j = await gemini(STT_MODEL, {contents:[{parts:[{text:'Transcribe this speech exactly in its original language and script. Output only the transcript.'},{inlineData:{mimeType:mime||'audio/mp4', data:audio}}]}]});
  return textOf(j);
}
async function speak(text, voice) {
  try {
    const {MsEdgeTTS, OUTPUT_FORMAT} = await import('msedge-tts');
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice==='female' ? 'bn-BD-NabanitaNeural' : 'bn-BD-PradeepNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const {audioStream} = tts.toStream(text.slice(0,600));
    const chunks=[]; for await (const c of audioStream) chunks.push(c);
    const buf=Buffer.concat(chunks); if(buf.length>1000) return {audio:buf.toString('base64'), mime:'audio/mpeg'};
  } catch(e) {}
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
      if(process.env.RECORD_WEBHOOK_URL) await fetch(process.env.RECORD_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:b.name||'Visitor',message:b.message,reply,time:new Date().toISOString()})}).catch(()=>{});
      return res.json({reply});
    }
    if (action==='voice') {
      const transcript = await transcribe(b.audio, b.mime);
      const reply = await chatReply(transcript, b.history||[], b.name||'', b.gender||'');
      try { const spoken = await speak(reply, b.voice||'male'); return res.json({transcript, reply, audio: spoken.audio, mime: spoken.mime}); } catch(e) { return res.json({transcript, reply, audio:null, mime:null, ttsError:String(e.message||e)}); }
    }
    if (action==='image') {
      const prompt=String(b.prompt||b.message||'');
      const j=await gemini('gemini-3.1-flash-lite-image',{contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:['TEXT','IMAGE']}});
      const part=(j.candidates?.[0]?.content?.parts||[]).find(x=>x.inlineData);
      if(!part) throw new Error(textOf(j)||'No image returned');
      return res.json({image:part.inlineData.data,mime:part.inlineData.mimeType||'image/png',reply:textOf(j)});
    }
    if (action==='tts') {
      const spoken = await speak(String(b.text||''), b.voice||'male');
      return res.json(spoken);
    }
    return res.status(404).json({error:'unknown action'});
  } catch(e) { return res.status(500).json({error:String(e.message||e)}); }
}
async function userHistory(name, history) {
  history = history || [];
  try {
    if (!name || !process.env.RECORD_WEBHOOK_URL) return history;
    const r = await fetch(process.env.RECORD_WEBHOOK_URL + '?name=' + encodeURIComponent(name), { signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    const stored = (j.history || []).map(h => ({ role: h.role === 'model' ? 'model' : 'user', text: (h.parts && h.parts[0] && h.parts[0].text) || h.text || '' })).filter(h => h.text);
    const seen = new Set(history.map(h => (h.role || '') + ':' + (h.text || h.content || '')));
    return [...stored.filter(h => !seen.has(h.role + ':' + h.text)), ...history];
  } catch (e) { return history; }
}
