# Visual regression harness image. See README.md for the pinning policy.
#
# Base: Debian 12 (bookworm) slim, pinned by digest of the multi-arch index
# (resolved with `docker pull debian:bookworm-slim` on 2026-12-03). The image is
# always built and run as linux/amd64 so that rasterization is identical on
# every machine, including Apple Silicon (which runs it under emulation).
FROM debian@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

# Packages come from a frozen snapshot of the Debian archive, so the pinned
# versions below stay installable forever and nothing else drifts.
# To bump: change the snapshot date, re-resolve versions with `apt-cache policy`,
# rebuild, then regenerate baselines with `run.sh update`.
ARG SNAPSHOT=20261123T000000Z

RUN printf '%s\n' \
      'Types: deb' \
      "URIs: http://snapshot.debian.org/archive/debian/${SNAPSHOT}" \
      'Suites: bookworm bookworm-updates' \
      'Components: main' \
      'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
      '' \
      'Types: deb' \
      "URIs: http://snapshot.debian.org/archive/debian-security/${SNAPSHOT}" \
      'Suites: bookworm-security' \
      'Components: main' \
      'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
      > /etc/apt/sources.list.d/debian.sources \
 && echo 'Acquire::Check-Valid-Until "false";' > /etc/apt/apt.conf.d/99snapshot \
 && apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libreoffice-core=4:7.4.7-1+deb12u14 \
      libreoffice-impress=4:7.4.7-1+deb12u14 \
      libreoffice-draw=4:7.4.7-1+deb12u14 \
      libreoffice-common=4:7.4.7-1+deb12u14 \
      poppler-utils=22.12.0-2+deb12u3 \
      imagemagick=8:6.9.11.60+dfsg-1.6+deb12u15 \
      fontconfig \
      fonts-liberation=1:1.07.4-11 \
      fonts-dejavu-core=2.37-6 \
      fonts-crosextra-carlito \
      fonts-crosextra-caladea \
 && fc-cache -f \
 && rm -rf /var/lib/apt/lists/*

ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC HOME=/tmp

COPY container.sh /usr/local/bin/visual
RUN chmod +x /usr/local/bin/visual

ENTRYPOINT ["/usr/local/bin/visual"]
