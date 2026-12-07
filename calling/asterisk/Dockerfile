FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    asterisk \
    asterisk-modules \
    asterisk-core-sounds-es \
    ca-certificates \
    curl \
    openssl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /etc/asterisk/keys /var/spool/asterisk/monitor \
    && openssl req -x509 -newkey rsa:2048 -nodes \
       -keyout /etc/asterisk/keys/asterisk.key \
       -out /etc/asterisk/keys/asterisk.pem \
       -days 365 -subj "/CN=pbx.kuota.local" \
    && chown -R asterisk:asterisk /etc/asterisk/keys /var/spool/asterisk/monitor

EXPOSE 5060/udp 5060/tcp 8088/tcp 8089/tcp

CMD ["/usr/sbin/asterisk", "-f", "-vvv", "-U", "asterisk", "-G", "asterisk"]
