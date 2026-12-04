# Browser test image: Chromium for the render screenshot references (D1). See README.md.
#
# Base: Node 22 on Debian 12 (bookworm), pinned by digest of the multi-arch index
# (resolved with `docker pull node:22-bookworm-slim` on 2026-12-04). Built and run as
# linux/amd64 on every machine, like CI, so Linux references compare byte-for-byte alike.
FROM node@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# System packages (Chromium's libraries and the fonts the render falls back to) come from a
# frozen snapshot of the Debian archive, as in tools/visual. To bump: change the date,
# rebuild, then regenerate references with `run.sh update`.
ARG SNAPSHOT=20261123T000000Z
ARG PLAYWRIGHT_VERSION=1.65.2
ARG PNPM_VERSION=10.3.0

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC HOME=/tmp \
    CI=true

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
      fontconfig fonts-liberation fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea \
 && npm install -g "pnpm@${PNPM_VERSION}" "playwright@${PLAYWRIGHT_VERSION}" \
 && playwright install --with-deps chromium \
 && fc-cache -f \
 && rm -rf /var/lib/apt/lists/* /tmp/*

COPY container.sh /usr/local/bin/browser-tests
RUN chmod +x /usr/local/bin/browser-tests

ENTRYPOINT ["/usr/local/bin/browser-tests"]
