FROM python:3.12-slim
WORKDIR /app
# Pinned on purpose: this release talks to Music Assistant without a pairing
# step. aiosendspin 5+ needs an approved pairing in Music Assistant's own UI.
ADD https://github.com/Sendspin/aiosendspin.git#d488d0b8b1457b1780658b37a35dcfc3102741fc /src
RUN pip install --no-cache-dir /src && rm -rf /src
COPY adapter.py ./
RUN groupadd -g 10251 feed && useradd -u 10251 -g feed -M feed && mkdir -p /app/data && chown feed:feed /app/data
USER feed
EXPOSE 8928 8929
CMD ["python", "adapter.py"]
