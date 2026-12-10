"""
Kuota CX · Agente de Voz IA Open-Source (LiveKit Agents + Silero VAD + Faster-Whisper STT + Kokoro TTS + LLM local/remoto).

Pre-califica leads de captación/activación KYC de Kuota Perú en español y, cuando el emprendedor
solicita hablar con un asesor o cerrar su alta, notifica al backend de Kuota CX para transferir en caliente
o enviar automáticamente un WhatsApp con el link de activación / cobro 360pay.
"""
import asyncio
import logging
import os
import httpx

from livekit.agents import AutoSubscribe, JobContext, WorkerOptions, cli
from livekit.agents.voice import Agent, AgentSession
from livekit.plugins import openai, silero

logging.basicConfig(level=logging.INFO, format="%(asctime)s [kuota-voice-ai] %(levelname)s %(message)s")
logger = logging.getLogger("kuota-voice-ai")

KUOTA_BACKEND_URL = os.getenv("KUOTA_BACKEND_URL", "http://host.docker.internal:3001").rstrip("/")
KUOTA_ADMIN_TOKEN = os.getenv("KUOTA_ADMIN_TOKEN", "")
WHISPER_URL = os.getenv("FASTER_WHISPER_URL", "http://faster-whisper:8000").rstrip("/") + "/v1"
KOKORO_URL = os.getenv("KOKORO_TTS_URL", "http://kokoro-tts:8880").rstrip("/") + "/v1"
LLM_BASE_URL = os.getenv("OPENAI_COMPAT_BASE_URL", "http://host.docker.internal:11434/v1").rstrip("/")
LLM_API_KEY = os.getenv("OPENAI_COMPAT_API_KEY", "ollama")
LLM_MODEL = os.getenv("LLM_MODEL", "qwen2.5:7b")

SYSTEM_INSTRUCTIONS = """
Eres el asistente de voz de Kuota Perú (fintech de crédito rotativo aKuotas! y cobros con link/QR 360pay al 1% + IGV).
Tu objetivo es:
1. Saludar cordialmente en español peruano natural y confirmar si hablas con el titular del negocio.
2. Explicar brevemente que Kuota permite comprar mercadería a proveedores en 3 cuotas y cobrar por link/QR sin alquiler de POS.
3. Preguntar si desea recibir su link de activación KYC por WhatsApp o ser transferido en este momento a un asesor humano.
4. Si el cliente indica que no desea ser llamado nuevamente, despídete respetuosamente de inmediato.
Mantén respuestas breves (máximo 2 oraciones por turno) y tono cálido.
""".strip()


async def post_transcript_to_kuota(call_id: str, transcript: str) -> None:
    if not call_id or not KUOTA_ADMIN_TOKEN:
        return
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            await client.post(
                f"{KUOTA_BACKEND_URL}/api/v1/calling/calls/{call_id}/transcribe",
                headers={"Authorization": f"Bearer {KUOTA_ADMIN_TOKEN}", "X-Admin-Actor": "livekit-voice-ai"},
                json={"transcript_text": transcript},
            )
    except Exception as exc:
        logger.warning("No se pudo enviar transcripción a Kuota CX: %s", exc)


async def entrypoint(ctx: JobContext):
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
    room_name = ctx.room.name
    call_id = room_name.replace("kuota-cx-", "") if room_name.startswith("kuota-cx-") else ""
    logger.info("Conectado a sala LiveKit %s (call_id=%s)", room_name, call_id or "n/a")

    session = AgentSession(
        vad=silero.VAD.load(),
        stt=openai.STT(base_url=WHISPER_URL, api_key="local", model="Systran/faster-whisper-small", language="es"),
        llm=openai.LLM(base_url=LLM_BASE_URL, api_key=LLM_API_KEY, model=LLM_MODEL),
        tts=openai.TTS(base_url=KOKORO_URL, api_key="local", model="kokoro", voice="ef_dora"),
    )

    transcript_lines: list[str] = []

    @session.on("user_input_transcribed")
    def _on_user(ev):
        if getattr(ev, "is_final", True) and getattr(ev, "transcript", ""):
            transcript_lines.append(f"Cliente: {ev.transcript}")

    @session.on("conversation_item_added")
    def _on_agent(ev):
        item = getattr(ev, "item", None)
        if item and getattr(item, "role", "") == "assistant":
            text = getattr(item, "text_content", "") or ""
            if text:
                transcript_lines.append(f"Agente: {text}")

    await session.start(room=ctx.room, agent=Agent(instructions=SYSTEM_INSTRUCTIONS))
    await session.generate_reply(
        instructions="Saluda cordialmente presentándote como asesor virtual de Kuota Perú y pregunta si hablas con el titular del negocio."
    )

    done = asyncio.Event()
    ctx.room.on("disconnected", lambda: done.set())
    await done.wait()

    if transcript_lines and call_id:
        await post_transcript_to_kuota(call_id, "\n".join(transcript_lines))


if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))
