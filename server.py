import os, sys, tempfile, subprocess, json, urllib.request
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, JSONResponse

from huggingface_hub import snapshot_download
if not os.path.exists('model-bn/onnx/vocoder.onnx'):
    snapshot_download('sulabhkatiyar/indic-tiny-tts-bengali', local_dir='model-bn', ignore_patterns=['*.safetensors','samples/*','assets/*'])
if not os.path.exists('stt-bn/onnx/model_int8.onnx'):
    snapshot_download('Noobbbbb/whisper-small-bn-ctc-lite', local_dir='stt-bn', allow_patterns=['onnx/*'])
sys.path.insert(0, 'model-bn')
sys.path.insert(0, 'stt-bn/onnx')
from indic_tiny_tts import TinyTTSOnnx
from onnx_inference import WhisperCTCOnnx

app = FastAPI(title='Dorbar Panda Voice Agent')
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])
tts = TinyTTSOnnx.from_pretrained('model-bn')
stt = WhisperCTCOnnx('stt-bn/onnx', threads=4)

SYSTEM = """You are Panda, Dorbar Production personal AI chatbot. Reply in the same language and script style as the user: Bangla script, Roman Bangla, English, or Hindi. Be warm, playful, direct and helpful. Answer the actual question first. Never give canned template replies. Never say you are a prototype or that real AI is not connected. Keep normal chat replies short unless detail is asked. Use the user name naturally when known. Treat the user according to likely gender only through respectful tone and grammar, never announce an inference. Do not use em dash or en dash."""

def gemini_chat(message, history=None, name='', gender='unknown'):
    key = os.environ.get('GEMINI_API_KEY','')
    if not key:
        return None
    model = os.environ.get('GEMINI_MODEL','gemini-3.5-flash-lite')
    contents = []
    for h in (history or [])[-12:]:
        role = 'model' if h.get('role') == 'assistant' else 'user'
        contents.append({'role': role, 'parts': [{'text': str(h.get('content',''))[:2000]}]})
    contents.append({'role':'user','parts':[{'text':message}]})
    body = {
        'systemInstruction': {'parts':[{'text': SYSTEM + f' User name: {name}. Likely gender: {gender}.'}]},
        'contents': contents,
        'generationConfig': {'temperature':0.8,'maxOutputTokens':700}
    }
    req = urllib.request.Request(
        f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
        data=json.dumps(body).encode(), headers={'Content-Type':'application/json','x-goog-api-key':key})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    return ''.join(p.get('text','') for p in data['candidates'][0]['content']['parts']).strip()

def speak(text, voice='male'):
    wav = tts.synthesize(text, voice=voice, speed=1.08 if voice=='male' else 1.1, seed=7)
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        path = f.name
    tts.save_wav(wav, path)
    pitch = '0.94' if voice=='male' else '1.03'
    out = subprocess.check_output(['ffmpeg','-v','error','-i',path,'-af',f'rubberband=pitch={pitch},highpass=f=70,bass=g=4:f=140,treble=g=3:f=6500,acompressor=threshold=-18dB:ratio=3:attack=5:release=120,loudnorm=I=-16:TP=-1.5:LRA=7','-ar','44100','-f','mp3','-'])
    os.unlink(path)
    return out

@app.get('/health')
def health():
    return {'ok': True, 'gemini': bool(os.environ.get('GEMINI_API_KEY')), 'stt':'bangla-ctc', 'tts':'indic-tiny-bn'}

@app.post('/chat')
async def chat(payload: dict):
    reply = gemini_chat(payload.get('message',''), payload.get('history'), payload.get('name',''), payload.get('gender','unknown'))
    if not reply:
        return JSONResponse({'error':'GEMINI_API_KEY not set'}, status_code=503)
    return {'reply': reply}

@app.post('/tts')
async def tts_endpoint(payload: dict):
    return Response(speak(payload.get('text',''), payload.get('voice','male')), media_type='audio/mpeg')

@app.post('/voice')
async def voice(audio: UploadFile = File(...), voice: str = Form('male'), name: str = Form(''), gender: str = Form('unknown'), history: str = Form('[]')):
    suffix = os.path.splitext(audio.filename or 'voice.m4a')[1] or '.m4a'
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
        f.write(await audio.read()); path = f.name
    try:
        raw = subprocess.check_output(['ffmpeg','-v','error','-i',path,'-ac','1','-ar','16000','-f','f32le','-'])
        import numpy as np
        transcript = stt.transcribe_array(np.frombuffer(raw, dtype=np.float32))
    finally:
        os.unlink(path)
    reply = gemini_chat(transcript, json.loads(history or '[]'), name, gender)
    if not reply:
        return JSONResponse({'transcript':transcript,'error':'GEMINI_API_KEY not set'}, status_code=503)
    return {'transcript': transcript, 'reply': reply, 'audio_base64': __import__('base64').b64encode(speak(reply, voice)).decode()}
