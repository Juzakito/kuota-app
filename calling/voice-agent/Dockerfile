FROM python:3.12-slim

RUN useradd --system --create-home --uid 10001 kuota
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=kuota:kuota agent.py .
USER kuota

CMD ["python", "agent.py"]
